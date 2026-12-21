'use strict';

const crypto = require('crypto');
const StellarSdk = require('@stellar/stellar-sdk');
const config = require('../config');
const nonceStore = require('./nonceStore');
const stellarClient = require('./client');

const NETWORK_PASSPHRASE =
  config.STELLAR_NETWORK === 'mainnet'
    ? StellarSdk.Networks.PUBLIC
    : StellarSdk.Networks.TESTNET;

// SEP-10 challenge validity window (seconds).
const CHALLENGE_TIMEOUT_SECONDS = 300;
// Tolerance for clock skew when validating time bounds (seconds).
const CLOCK_SKEW_SECONDS = 5;
// SEP-10 requires the nonce value to be exactly 64 bytes (48 random bytes, base64).
const NONCE_BYTE_LENGTH = 64;
// Maximum number of signatures we are willing to inspect on a challenge.
const MAX_SIGNATURES = 20;
=======

// All Horizon access goes through the shared client wrapper so calls get
// bounded timeouts, safe retries, and classified errors with correlation IDs.
const server = stellarClient.getHorizonServer();

/**
 * Build a SEP-10 challenge transaction.
 *
 * Spec compliance (SEP-10 v3.4.1):
 *  - sequence number 0 (invalid — cannot be submitted to the network)
 *  - first op: manage_data, source=client, key='<home_domain> auth',
 *              value=base64(48 random bytes) = 64 bytes
 *  - second op: manage_data, source=server, key='web_auth_domain',
 *               value=WEB_AUTH_DOMAIN
 *  - timeBounds: [now, now+300] (5-minute window)
 *  - signed by server keypair
 *
 * Returns { transaction, nonce, network_passphrase }.
 *
 * @param {string} clientPublicKey - Client Stellar account (G...)
 * @param {string} [requestId] - Correlation ID for tracing (defaults to the
 *   current request context, if any)
 */
async function buildChallenge(clientPublicKey, requestId) {
  const correlationId = requestId || getRequestId();
  const serverKeypair = StellarSdk.Keypair.fromSecret(config.SEP10_SERVER_KEY);

  // SEP-10 requires sequence number 0. Use a synthetic account so the builder
  // does not fetch the real sequence from Horizon.
  const serverAccount = new StellarSdk.Account(serverKeypair.publicKey(), '-1');

  // 48 cryptographic-quality random bytes → base64 → exactly 64 bytes
  const nonce = crypto.randomBytes(48).toString('base64');
  if (Buffer.from(nonce, 'base64').length !== NONCE_BYTE_LENGTH) {
    throw new Error('Failed to generate a spec-compliant challenge nonce');
  }

  const tx = new StellarSdk.TransactionBuilder(serverAccount, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    // First op: client account, key = '<home_domain> auth', value = 64-byte nonce
    .addOperation(
      StellarSdk.Operation.manageData({
        name: `${config.HOME_DOMAIN} auth`,
        value: nonce,
        source: clientPublicKey,
      })
    )
    // Second op: server account, key = 'web_auth_domain'
    .addOperation(
      StellarSdk.Operation.manageData({
        name: 'web_auth_domain',
        value: config.WEB_AUTH_DOMAIN,
        source: serverKeypair.publicKey(),
      })
    )
    .setTimeout(CHALLENGE_TIMEOUT_SECONDS) // 5-minute expiry
    .build();

  tx.sign(serverKeypair);

  // Persist the nonce before returning the challenge. If the store is
  // unavailable this throws (fail closed) so no unverifiable challenge is issued.
  await nonceStore.set(nonce, clientPublicKey);

  return { transaction: tx.toXDR(), nonce, network_passphrase: NETWORK_PASSPHRASE };
}

/**
 * Verify a signed SEP-10 challenge transaction.
 *
 * Checks (SEP-10 v3.4.1):
 *  1. Nonce is valid, unexpired, and single-use
 *  2. network_passphrase matches server config
 *  3. sequence number is 0
 *  4. Server signature is present and valid
 *  5. First op is manage_data with key '<home_domain> auth'
 *  6. Client signature is present and valid
 *
 * Returns the verified client public key on success.
 *
 * @param {string} transactionXDR - Base64-encoded challenge transaction
 * @param {string} nonce - Nonce issued by buildChallenge
 * @param {string} [requestId] - Correlation ID for tracing (defaults to the
 *   current request context, if any)
 */
async function verifyChallenge(transactionXDR, nonce) {
  // 0. Validate inputs before touching the nonce store so malformed requests
  //    cannot burn a legitimate nonce or trigger unexpected store errors.
  if (typeof transactionXDR !== 'string' || transactionXDR.length === 0) {
    throw new Error('Challenge transaction is required');
  }
  if (typeof nonce !== 'string' || nonce.length === 0) {
    throw new Error('Challenge nonce is required');
  }
  if (Buffer.from(nonce, 'base64').length !== NONCE_BYTE_LENGTH) {
    throw new Error('Invalid challenge nonce');
  }

  // 1. Consume nonce atomically before any other checks. This is the single
  //    point of truth for replay protection: it throws if the nonce is
  //    unknown, expired, or already used, and is safe under concurrent
  //    verification attempts and multi-instance deployment. The nonce is
  //    consumed even if later signature checks fail, so a failed attempt
  //    cannot be retried with the same challenge.
  let storedClientPublicKey;
  try {
    storedClientPublicKey = await nonceStore.consume(nonce);
  } catch (err) {
    if (err && err.name === 'NonceStoreUnavailableError') {
      // Fail closed: if we cannot prove the nonce is unused, reject.
      throw new Error('Challenge verification unavailable: nonce store error');
    }
    throw err;
  }

  const serverKeypair = StellarSdk.Keypair.fromSecret(config.SEP10_SERVER_KEY);

  // 2. Parse with the expected network passphrase (rejects wrong-network transactions)
  let tx;
  try {
    tx = new StellarSdk.Transaction(transactionXDR, NETWORK_PASSPHRASE);
  } catch {
    throw new Error('Invalid challenge transaction');
  }

  // 3. Sequence number must be 0
  if (tx.sequence !== '0') {
    throw new Error('Challenge transaction sequence number must be 0');
  }

  // Time bounds are mandatory for SEP-10 challenges and must be bounded.
  const now = Math.floor(Date.now() / 1000);
  if (!tx.timeBounds) {
    throw new Error('Challenge transaction is missing time bounds');
  }
  const minTime = Number(tx.timeBounds.minTime);
  const maxTime = Number(tx.timeBounds.maxTime);
  if (!Number.isFinite(minTime) || !Number.isFinite(maxTime)) {
    throw new Error('Challenge transaction has invalid time bounds');
  }
  if (maxTime <= minTime) {
    throw new Error('Challenge transaction has invalid time bounds');
  }
  if (maxTime - minTime > CHALLENGE_TIMEOUT_SECONDS + CLOCK_SKEW_SECONDS) {
    throw new Error('Challenge transaction time bounds exceed allowed window');
  }
  if (now + CLOCK_SKEW_SECONDS < minTime || now - CLOCK_SKEW_SECONDS > maxTime) {
    throw new Error('Challenge transaction has expired');
  }

  // Bound the number of signatures we inspect to avoid CPU abuse.
  if (!Array.isArray(tx.signatures) || tx.signatures.length === 0) {
    throw new Error('Challenge transaction is not signed');
  }
  if (tx.signatures.length > MAX_SIGNATURES) {
    throw new Error('Challenge transaction has too many signatures');
  }

  // 4. Verify server signature
  const txHash = tx.hash();
  const serverSigned = tx.signatures.some((sig) => {
    try {
      return serverKeypair.verify(txHash, sig.signature());
    } catch {
      return false;
    }
  });
  if (!serverSigned) throw new Error('Invalid server signature');

  // 5. Challenge must contain exactly the two spec-mandated manage_data ops.
  if (!Array.isArray(tx.operations) || tx.operations.length !== 2) {
    throw new Error('Invalid challenge format');
  }

  const op = tx.operations[0];
  if (!op || op.type !== 'manageData') throw new Error('Invalid challenge format');
  const expectedKey = `${config.HOME_DOMAIN} auth`;
  if (op.name !== expectedKey) {
    throw new Error(`Invalid manage_data key: expected "${expectedKey}", got "${op.name}"`);
  }
  if (!op.value || Buffer.from(op.value).length !== NONCE_BYTE_LENGTH) {
    throw new Error('Invalid challenge nonce value');
  }
  // The nonce embedded in the transaction must match the nonce being verified.
  if (!crypto.timingSafeEqual(Buffer.from(op.value), Buffer.from(nonce, 'base64'))) {
    throw new Error('Challenge nonce mismatch');
  }

  const webAuthOp = tx.operations[1];
  if (!webAuthOp || webAuthOp.type !== 'manageData') {
    throw new Error('Invalid challenge format');
  }
  if (webAuthOp.name !== 'web_auth_domain') {
    throw new Error('Invalid web_auth_domain operation');
  }
  if (webAuthOp.source !== serverKeypair.publicKey()) {
    throw new Error('Invalid web_auth_domain source');
  }
  if (!webAuthOp.value || Buffer.from(webAuthOp.value).toString('utf8') !== config.WEB_AUTH_DOMAIN) {
    throw new Error('Invalid web_auth_domain value');
  }

  // 6. Verify client signature
  const clientPublicKey = op.source;
  if (typeof clientPublicKey !== 'string' || clientPublicKey.length === 0) {
    throw new Error('Challenge operation is missing a client source');
  }
  // The client key must match the key the nonce was issued for.
  if (storedClientPublicKey && storedClientPublicKey !== clientPublicKey) {
    throw new Error('Challenge client key mismatch');
  }
  let clientKeypair;
  try {
    clientKeypair = StellarSdk.Keypair.fromPublicKey(clientPublicKey);
  } catch {
    throw new Error('Invalid client public key');
  }
  const clientSigned = tx.signatures.some((sig) => {
    try {
      return clientKeypair.verify(txHash, sig.signature());
    } catch {
      return false;
    }
  });
  if (!clientSigned) throw new Error('Client signature missing or invalid');

  return clientPublicKey;
}

module.exports = {
  buildChallenge,
  verifyChallenge,
  NETWORK_PASSPHRASE,
  CHALLENGE_TIMEOUT_SECONDS,
  NONCE_BYTE_LENGTH,
};
