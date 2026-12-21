const StellarSdk = require('@stellar/stellar-sdk');
const config = require('../config');
const logger = require('../logger');
const {
  withTimeout,
  withRetry,
  classifyError,
  getCorrelationId,
  SorobanError,
  SorobanRpcError,
  SorobanTransactionError,
  SorobanSimulationError,
  SorobanTimeoutError,
  SorobanTransientError,
  SorobanPermanentError,
} = require('./client');

const {
  SOROBAN_RPC_URL,
  STELLAR_NETWORK_PASSPHRASE: NETWORK_PASSPHRASE,
  VACCINATIONS_CONTRACT_ID: CONTRACT_ID,
} = config;

// Fee in stroops (1 XLM = 10_000_000 stroops). Minimum is 100.
const TX_FEE = String(process.env.SOROBAN_FEE || 100);
// Inclusion tip in stroops for priority during congestion (0 = no tip).
const TX_TIP = process.env.SOROBAN_TIP ? String(process.env.SOROBAN_TIP) : undefined;

// Maximum allowed transaction lifetime (seconds). Bounds replay windows.
const MAX_TX_TIMEOUT_SECONDS = Number(process.env.SOROBAN_MAX_TX_TIMEOUT || 60);
// Default transaction lifetime (seconds).
const DEFAULT_TX_TIMEOUT_SECONDS = 30;
// Maximum clock skew tolerated when validating expiration (seconds).
const MAX_CLOCK_SKEW_SECONDS = Number(process.env.SOROBAN_MAX_CLOCK_SKEW || 5);

// In-memory replay cache of consumed nonces/idempotency keys.
// Entries expire once the associated transaction can no longer be valid.
const consumedNonces = new Map();

function getRequestId() {
  return getCorrelationId();
}

/**
 * Validate that the deployment configuration is coherent: a network passphrase
 * and contract ID must be present. Prevents signing for an unknown network.
 */
function validateDeploymentConfig() {
  if (!NETWORK_PASSPHRASE || typeof NETWORK_PASSPHRASE !== 'string') {
    throw new SorobanPermanentError(
      'STELLAR_NETWORK_PASSPHRASE is not configured; refusing to sign transactions'
    );
  }
  if (!CONTRACT_ID || typeof CONTRACT_ID !== 'string') {
    throw new SorobanPermanentError(
      'VACCINATIONS_CONTRACT_ID is not configured; refusing to invoke contracts'
    );
  }
}

/**
 * Compute the network-bound transaction hash for a transaction. The hash is
 * derived from the network passphrase, so a signature valid on one network is
 * never valid on another.
 */
function computeNetworkBoundHash(tx) {
  return tx.hash().toString('hex');
}

/**
 * Validate a built (and possibly signed) transaction at the trust boundary.
 *
 * Checks:
 *  - network passphrase matches the configured network
 *  - source account matches the expected signer
 *  - sequence number matches the account's current sequence
 *  - transaction is not expired and its lifetime is bounded
 *  - nonce/idempotency key (if present) has not been consumed
 *
 * @param {StellarSdk.Transaction} tx
 * @param {Object} expected
 * @param {string} expected.sourceAccount - Expected source public key
 * @param {string} [expected.sequence] - Expected sequence number (string)
 * @param {string} [expected.nonce] - Optional nonce/idempotency key
 * @param {number} [expected.now] - Current unix time in seconds (for tests)
 */
function validateTransactionBoundary(tx, expected = {}) {
  if (!tx || typeof tx !== 'object') {
    throw new SorobanPermanentError('Transaction payload is missing or malformed');
  }

  // 1. Network passphrase check. The transaction's networkPassphrase is set
  //    by the builder; verify it matches the configured network exactly.
  if (tx.networkPassphrase !== NETWORK_PASSPHRASE) {
    throw new SorobanPermanentError(
      'Transaction network passphrase does not match the configured network'
    );
  }

  // 2. Source account check.
  const source = tx.source;
  if (!source) {
    throw new SorobanPermanentError('Transaction source account is missing');
  }
  if (expected.sourceAccount && source !== expected.sourceAccount) {
    throw new SorobanPermanentError(
      'Transaction source account does not match the expected signer'
    );
  }

  // 3. Sequence number check.
  if (expected.sequence != null) {
    const txSeq = String(tx.sequence);
    if (txSeq !== String(expected.sequence)) {
      throw new SorobanPermanentError(
        'Transaction sequence number does not match the account sequence'
      );
    }
  }

  // 4. Expiration / time bounds check.
  const now = expected.now != null ? expected.now : Math.floor(Date.now() / 1000);
  const timeBounds = tx.timeBounds;
  if (!timeBounds) {
    throw new SorobanPermanentError('Transaction is missing time bounds');
  }
  const minTime = Number(timeBounds.minTime || 0);
  const maxTime = Number(timeBounds.maxTime || 0);
  if (maxTime <= 0) {
    throw new SorobanPermanentError('Transaction has no expiration (maxTime)');
  }
  if (maxTime - minTime > MAX_TX_TIMEOUT_SECONDS) {
    throw new SorobanPermanentError(
      `Transaction lifetime exceeds maximum allowed (${MAX_TX_TIMEOUT_SECONDS}s)`
    );
  }
  if (now > maxTime + MAX_CLOCK_SKEW_SECONDS) {
    throw new SorobanPermanentError('Transaction has expired');
  }
  if (minTime > 0 && now + MAX_CLOCK_SKEW_SECONDS < minTime) {
    throw new SorobanPermanentError('Transaction is not yet valid');
  }

  // 5. Nonce / idempotency key replay check.
  if (expected.nonce != null) {
    const nonceKey = String(expected.nonce);
    if (consumedNonces.has(nonceKey)) {
      throw new SorobanPermanentError('Transaction nonce has already been used (replay detected)');
    }
  }

  return true;
}

/**
 * Record a nonce/idempotency key as consumed so it cannot be replayed.
 * @param {string} nonce
 * @param {number} [expiresAt] - Unix seconds after which the entry may be pruned
 */
function consumeNonce(nonce, expiresAt) {
  if (nonce == null) return;
  const key = String(nonce);
  const expiry = expiresAt != null ? Number(expiresAt) : Math.floor(Date.now() / 1000) + MAX_TX_TIMEOUT_SECONDS;
  consumedNonces.set(key, expiry);
  pruneConsumedNonces();
}

/**
 * Remove expired nonce entries from the replay cache.
 */
function pruneConsumedNonces() {
  const now = Math.floor(Date.now() / 1000);
  for (const [key, expiry] of consumedNonces.entries()) {
    if (expiry < now) consumedNonces.delete(key);
  }
}

/**
 * Build a transaction with bounded time bounds and an optional memo nonce.
 * @param {StellarSdk.Account} account
 * @param {Function} addOperations - callback receiving the TransactionBuilder
 * @param {Object} [options]
 * @param {string} [options.nonce] - Optional nonce/idempotency key (memo text)
 */
function buildBoundedTransaction(account, addOperations, options = {}) {
  const builder = new StellarSdk.TransactionBuilder(account, {
    fee: TX_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  });
  addOperations(builder);
  builder.setTimeout(DEFAULT_TX_TIMEOUT_SECONDS);
  if (options.nonce) {
    // Encode the nonce as a memo so it is covered by the transaction signature.
    builder.addMemo(StellarSdk.Memo.text(String(options.nonce).slice(0, 28)));
  }
  return builder.build();
}

/**
 * Build a Soroban RPC server whose underlying HTTP client forwards the
 * correlation ID as an X-Request-ID header on every downstream call.
 * @param {string} [requestId] - Correlation ID for this workflow
 */
function getRpcServer(requestId) {
  const server = new StellarSdk.SorobanRpc.Server(SOROBAN_RPC_URL);
  const correlationId = requestId || getRequestId();
  if (correlationId && server && server.httpClient && server.httpClient.defaults) {
    server.httpClient.defaults.headers = server.httpClient.defaults.headers || {};
    server.httpClient.defaults.headers['X-Request-ID'] = correlationId;
  }
  return server;
}

/**
 * Execute a single-attempt RPC call (used for non-idempotent operations such as
 * transaction submission). Applies a bounded timeout but never retries, so a
 * transaction is never submitted twice.
 */
async function callOnce(fn, context) {
  return withTimeout(fn, context);
}

/**
 * Execute an idempotent read-only RPC call with bounded timeout and retries.
 * Only safe-to-retry operations should use this.
 */
async function callRead(fn, context) {
  return withRetry(fn, context, { idempotent: true });
}

/**
 * Invoke a Soroban contract function.
 * @param {string} secretKey - Caller's secret key
 * @param {string} method - Contract method name
 * @param {StellarSdk.xdr.ScVal[]} args - Method arguments
 * @param {Object} [options]
 * @param {string} [options.requestId] - Correlation ID for this workflow
 * @param {string} [options.nonce] - Optional idempotency key / nonce
 */
async function invokeContract(secretKey, method, args, options = {}) {
  // Guard against invoking against the wrong network or contract.
  validateDeploymentConfig();
  const rpc = getRpcServer(options.requestId);
  const keypair = StellarSdk.Keypair.fromSecret(secretKey);
  const account = await callRead(() => rpc.getAccount(keypair.publicKey()), 'getAccount');

  const contract = new StellarSdk.Contract(CONTRACT_ID);

  const txBuilderOpts = {
    fee: TX_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  };
  if (TX_TIP) txBuilderOpts.sorobanData = undefined; // tip applied via fee bump if needed

  const tx = new StellarSdk.TransactionBuilder(account, txBuilderOpts)
    .addOperation(contract.call(method, ...args))
    .setTimeout(DEFAULT_TX_TIMEOUT_SECONDS)
    .build();

  // Trust-boundary validation before signing/submitting.
  validateTransactionBoundary(tx, {
    sourceAccount: keypair.publicKey(),
    sequence: account.sequenceNumber(),
    nonce: options.nonce,
  });

  const prepared = await callRead(() => rpc.prepareTransaction(tx), 'prepareTransaction');

  // Re-validate the prepared transaction: prepareTransaction may alter the
  // payload (e.g. fee/soroban data), so re-check network and bounds.
  validateTransactionBoundary(prepared, {
    sourceAccount: keypair.publicKey(),
    nonce: options.nonce,
  });

  prepared.sign(keypair);

  // Consume the nonce only after the transaction is signed and about to be sent.
  if (options.nonce != null) {
    consumeNonce(options.nonce, prepared.timeBounds ? Number(prepared.timeBounds.maxTime) : undefined);
  }

  // Submission is NOT idempotent: single attempt only, bounded by timeout.
  const response = await callOnce(() => rpc.sendTransaction(prepared), 'sendTransaction');
  if (response.status === 'ERROR') {
    const errDetail = JSON.stringify(response.errorResult);
    if (errDetail.includes('txINSUFFICIENT_FEE') || errDetail.includes('fee')) {
      throw new SorobanPermanentError(
        `Transaction rejected: fee too low (current: ${TX_FEE} stroops). ` +
        `Increase SOROBAN_FEE in your environment. Details: ${errDetail}`
      );
    }
    const error = new SorobanTransactionError(`Contract invocation failed: ${errDetail}`);
    error.sorobanErrorResult = response.errorResult;
    throw error;
  }

  // Poll for result (read-only, safe to retry)
  let result;
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    result = await callRead(() => rpc.getTransaction(response.hash), 'getTransaction');
    if (result.status !== 'NOT_FOUND') break;
  }

  if (result.status !== 'SUCCESS') {
    const error = new SorobanTransactionError(`Transaction failed: ${result.status}`);
    error.sorobanResultXdr = result.resultXdr;
    error.sorobanStatus = result.status;
    throw error;
  }

  return { returnValue: result.returnValue, hash: response.hash, ledger: result.ledger };
}

function toOptionalU32(value) {
  return value != null
    ? StellarSdk.xdr.ScVal.scvVec([StellarSdk.xdr.ScVal.scvU32(value)])
    : StellarSdk.xdr.ScVal.scvVoid();
}

/**
 * Mint a vaccination record and submit a signed transaction.
 * @param {string} patient - Stellar address of the patient
 * @param {string} vaccineName - Vaccine name
 * @param {string} dateAdministered - ISO-8601 timestamp
 * @param {string} issuerSecret - Issuer secret key for signing
 * @param {Object} [options]
 * @param {number|null} [options.doseNumber]
 * @param {number|null} [options.doseSeries]
 * @param {string} [options.requestId] - Correlation ID for this workflow
 * @param {string} [options.nonce] - Optional idempotency key / nonce
 */
async function mintVaccination(patient, vaccineName, dateAdministered, issuerSecret, options = {}) {
  const requestId = options.requestId || getRequestId();
  try {
    const issuerKeypair = StellarSdk.Keypair.fromSecret(issuerSecret);
    const args = [
      StellarSdk.Address.fromString(patient).toScVal(),
      StellarSdk.xdr.ScVal.scvString(vaccineName),
      StellarSdk.xdr.ScVal.scvString(dateAdministered),
      StellarSdk.Address.fromString(issuerKeypair.publicKey()).toScVal(),
      toOptionalU32(options.doseNumber),
      toOptionalU32(options.doseSeries),
    ];

    const result = await invokeContract(issuerSecret, 'mint_vaccination', args, {
      requestId,
      nonce: options.nonce,
    });
    const tokenId = StellarSdk.scValToNative(result.returnValue);
    return {
      tokenId,
      hash: result.hash,
      ledger: result.ledger,
    };
  } catch (error) {
    if (error instanceof SorobanError) throw error;
    throw new SorobanTransactionError('Failed to mint vaccination record', error);
  }
}

/**
 * Explicit verification statuses. These MUST NOT be collapsed into a boolean:
 * a missing, revoked, or unavailable record is never a positive verification.
 */
const VerificationStatus = Object.freeze({
  VALID: 'valid',
  REVOKED: 'revoked',
  ABSENT: 'absent',
  UNAVAILABLE: 'unavailable',
});

/**
 * Verify vaccination status via a read-only contract call.
 *
 * Returns an explicit status rather than a boolean so callers cannot
 * misinterpret missing/revoked/unavailable data as a positive result.
 * RPC and simulation failures are mapped to UNAVAILABLE (never VALID).
 *
 * @param {string} wallet - Stellar wallet address to verify
 * @param {Object} [options]
 * @param {string} [options.requestId] - Correlation ID for this workflow
 * @returns {Promise<{wallet: string, status: string, vaccinated: boolean, records: Array, error?: string}>}
 */
async function verifyVaccination(wallet, options = {}) {
  const requestId = options.requestId || getRequestId();
  try {
    const args = [StellarSdk.Address.fromString(wallet).toScVal()];
    const rawResult = await simulateContract('verify_vaccination', args, { requestId });

    if (rawResult == null) {
      // No return value from the contract: treat as absent, never positive.
      return {
        wallet,
        status: VerificationStatus.ABSENT,
        vaccinated: false,
        records: [],
      };
    }

    const [vaccinated, records] = StellarSdk.scValToNative(rawResult);
    const recordList = Array.isArray(records) ? records : [];

    let status;
    if (vaccinated === true && recordList.length > 0) {
      status = VerificationStatus.VALID;
    } else if (recordList.length > 0) {
      // Records exist but are not currently valid (e.g. revoked).
      status = VerificationStatus.REVOKED;
    } else {
      status = VerificationStatus.ABSENT;
    }

    return {
      wallet,
      status,
      vaccinated: status === VerificationStatus.VALID,
      records: recordList,
    };
  } catch (error) {
    // Any RPC/simulation failure means data is unavailable — never positive.
    logger.warn('Vaccination verification unavailable', {
      wallet,
      message: error.message,
    });
    return {
      wallet,
      status: VerificationStatus.UNAVAILABLE,
      vaccinated: false,
      records: [],
      error: error.message,
    };
  }
}

/**
 * Read-only contract call (no signing needed).
 * @param {string} method - Contract method name
 * @param {StellarSdk.xdr.ScVal[]} args - Method arguments
 * @param {Object} [options]
 * @param {string} [options.requestId] - Correlation ID for this workflow
 */
async function simulateContract(method, args) {
  // Guard against simulating against the wrong network or contract.
  validateDeploymentConfig();
  const rpc = getRpcServer();
  const contract = new StellarSdk.Contract(CONTRACT_ID);

  // Use a dummy account for simulation
  const dummyKeypair = StellarSdk.Keypair.random();
  const account = new StellarSdk.Account(dummyKeypair.publicKey(), '0');

  const tx = new StellarSdk.TransactionBuilder(account, {
    fee: TX_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(DEFAULT_TX_TIMEOUT_SECONDS)
    .build();

  // Validate the simulated transaction is bound to the configured network.
  validateTransactionBoundary(tx, { sourceAccount: dummyKeypair.publicKey() });

  const sim = await callRead(() => rpc.simulateTransaction(tx), 'simulateTransaction');
  if (StellarSdk.SorobanRpc.Api.isSimulationError(sim)) {
    const error = new SorobanSimulationError(`Simulation failed: ${sim.error}`);
    error.simulationError = sim.error;
    throw error;
  }

  return sim.result?.retval;
}

/**
 * Send a 503 RPC timeout response. Use in route catch blocks when err is SorobanTimeoutError.
 */
function sendRpcTimeout(res) {
  return res.status(503).json({
    error: 'RPC timeout',
    retryAfter: 5,
    correlationId: getCorrelationId(),
  });
}

/**
 * Map known contract error codes/messages to descriptive Soroban errors.
 * Contract errors surface either as simulation errors (read paths) or as
 * errorResult XDR strings (write paths). We normalize both into a stable
 * shape so callers can branch on `error.contractError`.
 */
const CONTRACT_ERROR_MAP = {
  // Admin rotation / recovery
  AdminAlreadyProposed: 'An admin rotation proposal is already pending',
  NoPendingAdmin: 'No pending admin rotation proposal exists',
  ProposalExpired: 'Admin rotation proposal has expired',
  ProposalNotYetValid: 'Admin rotation proposal delay has not elapsed',
  Unauthorized: 'Caller is not authorized for this admin operation',
  InvalidAdmin: 'Proposed admin address is invalid',
  SelfRotation: 'Cannot propose the current admin as the new admin',
  // Duplicate detection
  DuplicateRecord: 'A matching vaccination record already exists',
  DuplicateDose: 'This dose number has already been recorded for the series',
};

function mapContractError(rawMessage) {
  if (!rawMessage) return null;
  const text = String(rawMessage);
  for (const [code, description] of Object.entries(CONTRACT_ERROR_MAP)) {
    if (text.includes(code)) {
      return { code, description };
    }
  }
  return null;
}

function buildContractError(rawMessage, fallbackMessage) {
  const mapped = mapContractError(rawMessage);
  const message = mapped
    ? `${fallbackMessage}: ${mapped.description} (${mapped.code})`
    : `${fallbackMessage}: ${rawMessage}`;
  const error = new SorobanTransactionError(message);
  error.contractError = mapped ? mapped.code : null;
  error.rawContractError = rawMessage;
  return error;
}

/**
 * Propose a new admin for the contract (current admin-signed).
 * Starts the rotation delay window; the proposal must be accepted by the
 * proposed admin after the delay and before expiry.
 * @param {string} newAdminWallet - Stellar public key of the proposed admin
 * @param {Object} [options]
 * @param {string} [options.adminSecret] - Override for ADMIN_SECRET_KEY
 */
async function proposeAdmin(newAdminWallet, options = {}) {
  const adminSecret = options.adminSecret || process.env.ADMIN_SECRET_KEY;
  if (!adminSecret) throw new Error('ADMIN_SECRET_KEY not configured');
  try {
    const args = [
      StellarSdk.xdr.ScVal.scvAddress(
        StellarSdk.Address.fromString(newAdminWallet).toScAddress()
      ),
    ];
    return await invokeContract(adminSecret, 'propose_admin', args, { nonce: options.nonce });
  } catch (error) {
    if (error instanceof SorobanError) throw error;
    throw buildContractError(error.message, 'Failed to propose admin rotation');
  }
}

/**
 * Accept a pending admin rotation (signed by the proposed admin).
 * @param {string} newAdminSecret - Secret key of the proposed admin
 */
async function acceptAdmin(newAdminSecret) {
  if (!newAdminSecret) throw new Error('Proposed admin secret key required');
  try {
    return await invokeContract(newAdminSecret, 'accept_admin', []);
  } catch (error) {
    if (error instanceof SorobanError) throw error;
    throw buildContractError(error.message, 'Failed to accept admin rotation');
  }
}

/**
 * Cancel a pending admin rotation (current admin-signed).
 * @param {Object} [options]
 * @param {string} [options.adminSecret] - Override for ADMIN_SECRET_KEY
 */
async function cancelAdmin(options = {}) {
  const adminSecret = options.adminSecret || process.env.ADMIN_SECRET_KEY;
  if (!adminSecret) throw new Error('ADMIN_SECRET_KEY not configured');
  try {
    return await invokeContract(adminSecret, 'cancel_admin', []);
  } catch (error) {
    if (error instanceof SorobanError) throw error;
    throw buildContractError(error.message, 'Failed to cancel admin rotation');
  }
}

/**
 * Read the pending admin rotation proposal, if any (read-only).
 * Returns { pendingAdmin, proposedAt, expiresAt } or null.
 */
async function getPendingAdmin() {
  try {
    const rawResult = await simulateContract('get_pending_admin', []);
    if (rawResult == null) return null;
    const native = StellarSdk.scValToNative(rawResult);
    if (!native) return null;
    return {
      pendingAdmin: native.pending_admin ?? native.pendingAdmin ?? null,
      proposedAt: native.proposed_at ?? native.proposedAt ?? null,
      expiresAt: native.expires_at ?? native.expiresAt ?? null,
    };
  } catch (error) {
    if (error instanceof SorobanError) throw error;
    throw new SorobanSimulationError('Failed to read pending admin', error);
  }
}

module.exports = {
  getRpcServer,
  invokeContract,
  simulateContract,
  mintVaccination,
  verifyVaccination,
  addIssuer,
  revokeIssuer,
  proposeAdmin,
  acceptAdmin,
  cancelAdmin,
  getPendingAdmin,
  mapContractError,
  sendRpcTimeout,
  classifyError,
  validateDeploymentConfig,
  validateTransactionBoundary,
  computeNetworkBoundHash,
  consumeNonce,
  pruneConsumedNonces,
  buildBoundedTransaction,
  VerificationStatus,
  SorobanError,
  SorobanRpcError,
  SorobanTransactionError,
  SorobanSimulationError,
  SorobanTimeoutError,
  SorobanTransientError,
  SorobanPermanentError,
};

/**
 * Add a new issuer to the contract allowlist (admin-signed).
 * @param {string} issuerWallet - Stellar public key to authorize as issuer
 * @param {Object} [options]
 * @param {string} [options.requestId] - Correlation ID for this workflow
 */
async function addIssuer(issuerWallet, options = {}) {
  const requestId = options.requestId || getRequestId();
  const adminSecret = process.env.ADMIN_SECRET_KEY;
  if (!adminSecret) throw new Error('ADMIN_SECRET_KEY not configured');
  const args = [StellarSdk.xdr.ScVal.scvAddress(
    StellarSdk.Address.fromString(issuerWallet).toScAddress()
  )];
  return invokeContract(adminSecret, 'add_issuer', args, { requestId, nonce: options.nonce });
}

/**
 * Revoke an issuer from the contract allowlist (admin-signed).
 * @param {string} issuerWallet - Stellar public key to deauthorize
 * @param {Object} [options]
 * @param {string} [options.requestId] - Correlation ID for this workflow
 */
async function revokeIssuer(issuerWallet, options = {}) {
  const requestId = options.requestId || getRequestId();
  const adminSecret = process.env.ADMIN_SECRET_KEY;
  if (!adminSecret) throw new Error('ADMIN_SECRET_KEY not configured');
  const args = [StellarSdk.xdr.ScVal.scvAddress(
    StellarSdk.Address.fromString(issuerWallet).toScAddress()
  )];
  return invokeContract(adminSecret, 'revoke_issuer', args, { requestId, nonce: options.nonce });
}