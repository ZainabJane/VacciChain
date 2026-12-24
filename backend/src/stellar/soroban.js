const https = require('https');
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

/**
 * Raised when a transaction was submitted to the network but its on-chain
 * status could not be verified as SUCCESS within the polling window.
 * Callers MUST NOT present such a write as confirmed; it is retryable in the
 * sense that the outcome should be re-checked (by hash) rather than re-submitted.
 */
class SorobanTransactionUnconfirmedError extends SorobanTransactionError {
  constructor(message, details = {}) {
    super(message || 'Transaction submitted but confirmation could not be verified');
    this.name = 'SorobanTransactionUnconfirmedError';
    this.code = 'TX_UNCONFIRMED';
    this.retryable = true;
    this.unconfirmed = true;
    this.hash = details.hash || null;
    this.lastStatus = details.lastStatus || null;
    this.pollAttempts = details.pollAttempts || 0;
  }
}

/**
 * Freshness / data-source descriptors. These MUST NOT be collapsed into a
 * boolean: callers and UI need to distinguish authoritative live verification
 * from cached or stale data, especially during blockchain outages.
 */
const DataSource = Object.freeze({
  LIVE: 'live',
  CACHED: 'cached',
  STALE: 'stale',
});

// Connectivity tracking for RPC and Horizon. Kept in-process; health checks and
// routes read this to decide degraded-mode messaging.
const DEFAULT_STALE_AFTER_MS = Number(process.env.STELLAR_STALE_AFTER_MS || 60_000);
const DEGRADED_FAILURE_THRESHOLD = Number(process.env.STELLAR_DEGRADED_FAILURES || 3);

const connectivityState = {
  rpc: {
    lastSuccessAt: null,
    lastFailureAt: null,
    consecutiveFailures: 0,
    lastError: null,
  },
  horizon: {
    lastSuccessAt: null,
    lastFailureAt: null,
    consecutiveFailures: 0,
    lastError: null,
  },
};

function _serviceState(service) {
  const key = service === 'horizon' ? 'horizon' : 'rpc';
  return connectivityState[key];
}

function recordRpcSuccess(service = 'rpc') {
  const state = _serviceState(service);
  state.lastSuccessAt = Date.now();
  state.consecutiveFailures = 0;
  state.lastError = null;
  return getConnectivityState();
}

function recordRpcFailure(error, service = 'rpc') {
  const state = _serviceState(service);
  state.lastFailureAt = Date.now();
  state.consecutiveFailures += 1;
  state.lastError = error && error.message ? error.message : String(error || 'unknown error');
  return getConnectivityState();
}

function recordHorizonSuccess() {
  return recordRpcSuccess('horizon');
}

function recordHorizonFailure(error) {
  return recordRpcFailure(error, 'horizon');
}

function _isServiceDegraded(state, now) {
  if (!state) return true;
  if (state.consecutiveFailures >= DEGRADED_FAILURE_THRESHOLD) return true;
  if (state.lastFailureAt && (!state.lastSuccessAt || state.lastFailureAt > state.lastSuccessAt)) {
    return true;
  }
  if (state.lastSuccessAt && now - state.lastSuccessAt > DEFAULT_STALE_AFTER_MS) {
    return true;
  }
  return false;
}

/**
 * Snapshot of RPC/Horizon reachability for health checks and degraded-mode UI.
 */
function getConnectivityState() {
  const now = Date.now();
  const rpcDegraded = _isServiceDegraded(connectivityState.rpc, now);
  const horizonDegraded = _isServiceDegraded(connectivityState.horizon, now);
  return {
    rpc: { ...connectivityState.rpc, degraded: rpcDegraded },
    horizon: { ...connectivityState.horizon, degraded: horizonDegraded },
    degraded: rpcDegraded || horizonDegraded,
    checkedAt: now,
  };
}

/**
 * Build a freshness descriptor for a read result.
 * @param {Object} [options]
 * @param {'live'|'cached'|'stale'} [options.dataSource]
 * @param {number|null} [options.lastVerifiedAt]
 */
function buildFreshness(options = {}) {
  const state = getConnectivityState();
  const dataSource = options.dataSource || DataSource.LIVE;
  const lastVerifiedAt = options.lastVerifiedAt != null
    ? options.lastVerifiedAt
    : (dataSource === DataSource.LIVE ? Date.now() : null);
  return {
    dataSource,
    lastVerifiedAt,
    degraded: state.degraded,
  };
}

/**
 * Wrap a cached read result with freshness metadata. If the underlying
 * connectivity is degraded, cached data is reported as stale.
 */
function withFreshness(payload, options = {}) {
  const state = getConnectivityState();
  let dataSource = options.dataSource || DataSource.CACHED;
  if (dataSource === DataSource.CACHED && state.degraded) {
    dataSource = DataSource.STALE;
  }
  const freshness = buildFreshness({
    dataSource,
    lastVerifiedAt: options.lastVerifiedAt != null ? options.lastVerifiedAt : null,
  });
  return { ...payload, freshness };
}
=======

const {
  SOROBAN_RPC_URL,
  STELLAR_NETWORK_PASSPHRASE: NETWORK_PASSPHRASE,
  VACCINATIONS_CONTRACT_ID: CONTRACT_ID,
} = config;

// Signing backend selection. Defaults to the legacy env-based secret key path.
const SIGNING_BACKEND = (process.env.SIGNING_BACKEND || 'env').toLowerCase();
const KMS_SIGNING_KEY_ID = process.env.KMS_SIGNING_KEY_ID || '';
const KMS_SIGNING_REGION = process.env.KMS_SIGNING_REGION || process.env.AWS_REGION || '';
// Optional: KMS key IDs per role (issuer/admin). Falls back to KMS_SIGNING_KEY_ID.
const KMS_ISSUER_KEY_ID = process.env.KMS_ISSUER_KEY_ID || KMS_SIGNING_KEY_ID;
const KMS_ADMIN_KEY_ID = process.env.KMS_ADMIN_KEY_ID || KMS_SIGNING_KEY_ID;
// Optional: public key (G...) corresponding to the KMS key, used to build the
// transaction source account without exporting the private key.
const KMS_ISSUER_PUBLIC_KEY = process.env.KMS_ISSUER_PUBLIC_KEY || '';
const KMS_ADMIN_PUBLIC_KEY = process.env.KMS_ADMIN_PUBLIC_KEY || '';

let kmsClient = null;
function getKmsClient() {
  if (kmsClient) return kmsClient;
  // Lazy require so the env-based path does not depend on the AWS SDK.
  const { KMSClient } = require('@aws-sdk/client-kms');
  kmsClient = new KMSClient(KMS_SIGNING_REGION ? { region: KMS_SIGNING_REGION } : {});
  return kmsClient;
}

/**
 * Record an auditable signing authorization event. Never includes key
 * material — only the actor, key identifier, operation, transaction hash and
 * correlation ID.
 */
function recordSigningAuthorization(event) {
  const entry = {
    event: 'signing_authorization',
    backend: SIGNING_BACKEND,
    actor: event.actor || 'unknown',
    keyId: event.keyId || null,
    operation: event.operation || null,
    transactionHash: event.transactionHash || null,
    requestId: event.requestId || getRequestId() || null,
    timestamp: new Date().toISOString(),
  };
  logger.info('Signing authorization recorded', entry);
  return entry;
}

/**
 * Sign a transaction hash using AWS KMS Sign API. The private key never leaves
 * KMS; only the digest is sent and a signature returned.
 * @param {Buffer} payload - Transaction hash bytes to sign
 * @param {string} keyId - KMS key ID/ARN
 * @param {string} signingAlgorithm - KMS signing algorithm (default ECDSA_SHA_256)
 * @returns {Promise<Buffer>} raw signature bytes
 */
async function signWithKms(payload, keyId, signingAlgorithm = 'ECDSA_SHA_256') {
  if (!keyId) throw new Error('KMS signing key ID not configured');
  const { SignCommand } = require('@aws-sdk/client-kms');
  const client = getKmsClient();
  const response = await client.send(
    new SignCommand({
      KeyId: keyId,
      Message: payload,
      MessageType: 'DIGEST',
      SigningAlgorithm: signingAlgorithm,
    })
  );
  if (!response || !response.Signature) {
    throw new Error('KMS Sign returned no signature');
  }
  return Buffer.from(response.Signature);
}

/**
 * Resolve signing material for a role. When SIGNING_BACKEND=kms, returns a
 * signer that delegates to KMS and never loads a long-lived secret key.
 * Otherwise returns the legacy env-based secret key signer.
 */
function resolveSigner(role, secretKey) {
  if (SIGNING_BACKEND === 'kms') {
    const keyId = role === 'admin' ? KMS_ADMIN_KEY_ID : KMS_ISSUER_KEY_ID;
    const publicKey = role === 'admin' ? KMS_ADMIN_PUBLIC_KEY : KMS_ISSUER_PUBLIC_KEY;
    if (!keyId) throw new Error(`KMS signing key ID not configured for role: ${role}`);
    if (!publicKey) throw new Error(`KMS public key not configured for role: ${role}`);
    return {
      backend: 'kms',
      keyId,
      publicKey,
      sign: async (payload) => signWithKms(payload, keyId),
    };
  }
  if (!secretKey) throw new Error(`Secret key not configured for role: ${role}`);
  const keypair = StellarSdk.Keypair.fromSecret(secretKey);
  return {
    backend: 'env',
    keyId: null,
    publicKey: keypair.publicKey(),
    sign: async (payload) => keypair.sign(payload),
  };
}
// Roles that are permitted to sign contract invocations.
const SIGNING_ROLES = Object.freeze({
  ISSUER: 'issuer',
  ADMIN: 'admin',
});

// Network passphrases that identify the Stellar test networks.
const TESTNET_PASSPHRASES = [
  'Test SDF Network ; September 2015',
  'Test SDF Future Network ; October 2022',
];

/**
 * Determine the environment implied by the configured network passphrase.
 * @returns {'mainnet'|'testnet'|'unknown'}
 */
function getConfiguredEnvironment() {
  if (TESTNET_PASSPHRASES.includes(NETWORK_PASSPHRASE)) return 'testnet';
  if (NETWORK_PASSPHRASE === 'Public Global Stellar Network ; September 2015') return 'mainnet';
  return 'unknown';
}

/**
 * Validate that a signing key is allowed to sign for the given role in the
 * currently configured environment. Rejects testnet keys on mainnet and keys
 * whose inventory role does not match the requested operation.
 * @param {string} secretKey - Secret key to validate
 * @param {string} role - Expected inventory role ('issuer' | 'admin')
 */
function validateSigningKey(secretKey, role) {
  if (!secretKey) {
    throw new SorobanPermanentError(`Signing key required for role: ${role}`);
  }
  if (!Object.values(SIGNING_ROLES).includes(role)) {
    throw new SorobanPermanentError(`Unknown signing role: ${role}`);
  }

  const environment = getConfiguredEnvironment();
  if (environment === 'unknown') {
    throw new SorobanPermanentError(
      'Unable to determine Stellar environment from network passphrase'
    );
  }

  // Resolve the key inventory entry (if available) without exposing secrets.
  let inventoryEntry = null;
  try {
    // Lazy require to avoid a hard dependency cycle at module load time.
    const keyInventory = require('./keyInventory');
    if (keyInventory && typeof keyInventory.findBySecret === 'function') {
      inventoryEntry = keyInventory.findBySecret(secretKey);
    }
  } catch (_) {
    inventoryEntry = null;
  }

  if (inventoryEntry) {
    if (inventoryEntry.environment && inventoryEntry.environment !== environment) {
      throw new SorobanPermanentError(
        `Signing key environment mismatch: key is registered for ${inventoryEntry.environment}, ` +
        `but the configured environment is ${environment}`
      );
    }
    if (inventoryEntry.role && inventoryEntry.role !== role) {
      throw new SorobanPermanentError(
        `Signing key role mismatch: key is registered for ${inventoryEntry.role}, ` +
        `but this operation requires ${role}`
      );
    }
    if (Array.isArray(inventoryEntry.permittedOperations) &&
        !inventoryEntry.permittedOperations.includes(role)) {
      throw new SorobanPermanentError(
        `Signing key is not permitted to perform ${role} operations`
      );
    }
  }

  // On mainnet, reject any key explicitly tagged as a testnet key.
  if (environment === 'mainnet' && inventoryEntry && inventoryEntry.environment === 'testnet') {
    throw new SorobanPermanentError('Testnet signing keys are not permitted on mainnet');
  }
=======
// Issue #189: certificate validation must never be disabled at runtime.
// Any insecure TLS override (e.g. NODE_TLS_REJECT_UNAUTHORIZED=0) is rejected
// outright rather than silently honoured.
const INSECURE_TLS_ENV_VARS = [
  'NODE_TLS_REJECT_UNAUTHORIZED',
  'SOROBAN_TLS_REJECT_UNAUTHORIZED',
  'STELLAR_TLS_REJECT_UNAUTHORIZED',
];

function assertTlsVerificationEnabled() {
  for (const name of INSECURE_TLS_ENV_VARS) {
    const value = process.env[name];
    if (value === undefined || value === '') continue;
    const normalized = String(value).trim().toLowerCase();
    if (normalized === '0' || normalized === 'false' || normalized === 'no') {
      throw new SorobanPermanentError(
        `Insecure TLS configuration rejected: ${name}=${value}. ` +
        'Certificate validation cannot be disabled (issue #189).'
      );
    }
  }
  if (typeof process.env.NODE_TLS_REJECT_UNAUTHORIZED === 'undefined') {
    // Default to strict verification when unset.
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '1';
  }
}

/**
 * Build the HTTPS agent used for all outbound Soroban RPC calls.
 * Always verifies peer certificates; there is no runtime switch to disable it.
 */
function buildVerifiedHttpsAgent() {
  assertTlsVerificationEnabled();
  return new https.Agent({
    rejectUnauthorized: true,
    keepAlive: true,
  });
}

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
 * Test-friendly seam: an injectable RPC client factory and endpoint override.
 * Integration tests can point the module at an isolated ledger (or a stub
 * client) without mutating process-wide configuration.
 */
let rpcClientFactory = null;
let rpcEndpointOverride = null;

/**
 * Install a custom RPC client factory (used by integration tests to target an
 * isolated ledger or a fake client). Pass null/undefined to restore default.
 * @param {Function|null} factory - (endpoint, requestId) => SorobanRpc.Server-like
 */
function setRpcClientFactory(factory) {
  rpcClientFactory = typeof factory === 'function' ? factory : null;
}

/**
 * Override the Soroban RPC endpoint for subsequent calls. Pass null/undefined
 * to fall back to the configured SOROBAN_RPC_URL.
 * @param {string|null} endpoint
 */
function setRpcEndpoint(endpoint) {
  rpcEndpointOverride = endpoint || null;
}

/**
 * Resolve the effective RPC endpoint (override wins over config).
 */
function getRpcEndpoint() {
  return rpcEndpointOverride || SOROBAN_RPC_URL;
}

/**
 * Build a Soroban RPC server whose underlying HTTP client forwards the
 * correlation ID as an X-Request-ID header on every downstream call.
 * @param {string} [requestId] - Correlation ID for this workflow
 */
function getRpcServer(requestId) {
  const endpoint = getRpcEndpoint();
  assertTlsVerificationEnabled();
  const server = new StellarSdk.SorobanRpc.Server(SOROBAN_RPC_URL, {
    allowHttp: false,
    httpsAgent: buildVerifiedHttpsAgent(),
  });
  const correlationId = requestId || getRequestId();
  const server = rpcClientFactory
    ? rpcClientFactory(endpoint, correlationId)
    : new StellarSdk.SorobanRpc.Server(endpoint);
  if (correlationId && server && server.httpClient && server.httpClient.defaults) {
    server.httpClient.defaults.headers = server.httpClient.defaults.headers || {};
    server.httpClient.defaults.headers['X-Request-ID'] = correlationId;
    // Hard-block any attempt to relax TLS verification on the shared client.
    server.httpClient.defaults.httpsAgent = buildVerifiedHttpsAgent();
  }
  return server;
}

/**
 * Probe the configured ledger/RPC endpoint and fail clearly when it is
 * unreachable. Used by integration tests to distinguish "dependency down"
 * from "assertion failed".
 * @param {Object} [options]
 * @param {number} [options.timeoutMs] - Bounded probe timeout
 * @returns {Promise<{available: boolean, endpoint: string, error?: string}>}
 */
async function checkLedgerAvailability(options = {}) {
  const endpoint = getRpcEndpoint();
  const timeoutMs = options.timeoutMs || 5000;
  try {
    const rpc = getRpcServer();
    const probe = async () => {
      if (typeof rpc.getHealth === 'function') {
        return rpc.getHealth();
      }
      if (typeof rpc.getLatestLedger === 'function') {
        return rpc.getLatestLedger();
      }
      throw new Error('RPC client exposes no health or ledger probe method');
    };
    await withTimeout(probe, 'ledgerAvailability', { timeoutMs });
    return { available: true, endpoint };
  } catch (error) {
    return { available: false, endpoint, error: error.message };
  }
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
  try {
    const result = await withRetry(fn, context, { idempotent: true });
    recordRpcSuccess('rpc');
    return result;
  } catch (error) {
    recordRpcFailure(error, 'rpc');
    throw error;
  }
}

/**
 * Invoke a Soroban contract function.
 * @param {string} secretKey - Caller's secret key (used only when SIGNING_BACKEND=env)
 * @param {string} method - Contract method name
 * @param {StellarSdk.xdr.ScVal[]} args - Method arguments
 * @param {Object} [options]
 * @param {string} [options.requestId] - Correlation ID for this workflow
 * @param {string} [options.role] - Signing role ('issuer' | 'admin') for KMS key selection
 * @param {string} [options.actor] - Actor recorded in the signing authorization audit event
 * @param {string} [options.nonce] - Optional idempotency key / nonce
 */
async function invokeContract(secretKey, method, args, options = {}) {
  // Guard against invoking against the wrong network or contract.
  validateDeploymentConfig();
  const requestId = options.requestId || getRequestId();
  const role = options.role || 'issuer';
  const signer = resolveSigner(role, secretKey);
  const rpc = getRpcServer(requestId);
  const account = await callRead(() => rpc.getAccount(signer.publicKey), 'getAccount');
  const rpc = getRpcServer(options.requestId);
  // Validate the signing key against the key inventory role/environment.
  validateSigningKey(secretKey, options.role || SIGNING_ROLES.ISSUER);
  const rpc = getRpcServer();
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

  // Sign the transaction hash. With SIGNING_BACKEND=kms the digest is signed
  // by KMS and the private key never enters the task process.
  const txHash = prepared.hash();
  const signature = await signer.sign(txHash);
  prepared.addSignature(signer.publicKey, signature.toString('base64'));

  recordSigningAuthorization({
    actor: options.actor || role,
    keyId: signer.keyId,
    operation: method,
    transactionHash: txHash.toString('hex'),
    requestId,
  });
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

  // Poll for result (read-only, safe to retry). A write is only reported as
  // confirmed once the network reports SUCCESS for this hash.
  let result;
  let pollAttempts = 0;
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    pollAttempts += 1;
    result = await callRead(() => rpc.getTransaction(response.hash), 'getTransaction');
    if (result.status !== 'NOT_FOUND') break;
  }

  if (!result || result.status === 'NOT_FOUND') {
    // Submission was accepted but confirmation could not be verified in time.
    throw new SorobanTransactionUnconfirmedError(
      `Transaction ${response.hash} submitted but confirmation could not be verified within the polling window`,
      { hash: response.hash, lastStatus: result ? result.status : 'NOT_FOUND', pollAttempts }
    );
  }

  if (result.status !== 'SUCCESS') {
    const error = new SorobanTransactionError(`Transaction failed: ${result.status}`);
    error.sorobanResultXdr = result.resultXdr;
    error.sorobanStatus = result.status;
    throw error;
  }

  return {
    returnValue: result.returnValue,
    hash: response.hash,
    ledger: result.ledger,
    confirmed: true,
    freshness: buildFreshness({ dataSource: DataSource.LIVE }),
  };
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
    const issuerSigner = resolveSigner('issuer', issuerSecret);
    const args = [
      StellarSdk.Address.fromString(patient).toScVal(),
      StellarSdk.xdr.ScVal.scvString(vaccineName),
      StellarSdk.xdr.ScVal.scvString(dateAdministered),
      StellarSdk.Address.fromString(issuerSigner.publicKey).toScVal(),
      toOptionalU32(options.doseNumber),
      toOptionalU32(options.doseSeries),
    ];

    const result = await invokeContract(issuerSecret, 'mint_vaccination', args, { requestId });
    if (!result || result.confirmed !== true) {
      throw new SorobanTransactionUnconfirmedError(
        'Vaccination mint submitted but not confirmed on-chain',
        { hash: result && result.hash }
      );
    }
    const result = await invokeContract(issuerSecret, 'mint_vaccination', args, {
      requestId,
      role: 'issuer',
      actor: options.actor || 'issuer',
    const result = await invokeContract(issuerSecret, 'mint_vaccination', args, {
      requestId,
      nonce: options.nonce,
    const result = await invokeContract(issuerSecret, 'mint_vaccination', args, {
      requestId,
      role: SIGNING_ROLES.ISSUER,
    });
    const tokenId = StellarSdk.scValToNative(result.returnValue);
    return {
      tokenId,
      hash: result.hash,
      ledger: result.ledger,
      confirmed: true,
      freshness: result.freshness || buildFreshness({ dataSource: DataSource.LIVE }),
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
        freshness: buildFreshness({ dataSource: DataSource.LIVE }),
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
      freshness: buildFreshness({ dataSource: DataSource.LIVE }),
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
      freshness: buildFreshness({ dataSource: DataSource.STALE, lastVerifiedAt: null }),
    };
  }
}
>>>>>>>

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
 * Read-only contract call that returns both the raw value and a freshness
 * descriptor, so routes can distinguish live verification from cached data.
 */
async function simulateContractWithFreshness(method, args, options = {}) {
  const value = await simulateContract(method, args, options);
  return {
    value,
    freshness: buildFreshness({ dataSource: DataSource.LIVE }),
  };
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
  if (SIGNING_BACKEND !== 'kms' && !adminSecret) {
    throw new Error('ADMIN_SECRET_KEY not configured');
  }
  try {
    const args = [
      StellarSdk.xdr.ScVal.scvAddress(
        StellarSdk.Address.fromString(newAdminWallet).toScAddress()
      ),
    ];
    return await invokeContract(adminSecret, 'propose_admin', args, {
      role: 'admin',
      actor: options.actor || 'admin',
      requestId: options.requestId,
    });
    return await invokeContract(adminSecret, 'propose_admin', args, { nonce: options.nonce });
      role: SIGNING_ROLES.ADMIN,
    });
  } catch (error) {
    if (error instanceof SorobanError) throw error;
    throw buildContractError(error.message, 'Failed to propose admin rotation');
  }
}

/**
 * Accept a pending admin rotation (signed by the proposed admin).
 * @param {string} newAdminSecret - Secret key of the proposed admin
 */
async function acceptAdmin(newAdminSecret, options = {}) {
  if (SIGNING_BACKEND !== 'kms' && !newAdminSecret) {
    throw new Error('Proposed admin secret key required');
  }
  try {
    return await invokeContract(newAdminSecret, 'accept_admin', [], {
      role: 'admin',
      actor: options.actor || 'proposed-admin',
      requestId: options.requestId,
      role: SIGNING_ROLES.ADMIN,
    });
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
  if (SIGNING_BACKEND !== 'kms' && !adminSecret) {
    throw new Error('ADMIN_SECRET_KEY not configured');
  }
  try {
    return await invokeContract(adminSecret, 'cancel_admin', [], {
      role: 'admin',
      actor: options.actor || 'admin',
      requestId: options.requestId,
      role: SIGNING_ROLES.ADMIN,
    });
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
  getRpcEndpoint,
  setRpcEndpoint,
  setRpcClientFactory,
  checkLedgerAvailability,
  assertTlsVerificationEnabled,
  buildVerifiedHttpsAgent,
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
  resolveSigner,
  signWithKms,
  recordSigningAuthorization,
  validateSigningKey,
  getConfiguredEnvironment,
  SIGNING_ROLES,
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
  DataSource,
  getConnectivityState,
  recordRpcSuccess,
  recordRpcFailure,
  recordHorizonSuccess,
  recordHorizonFailure,
  buildFreshness,
  withFreshness,
  simulateContractWithFreshness,
  SorobanError,
  SorobanRpcError,
  SorobanTransactionError,
  SorobanTransactionUnconfirmedError,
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
  if (SIGNING_BACKEND !== 'kms' && !adminSecret) {
    throw new Error('ADMIN_SECRET_KEY not configured');
  }
  const args = [StellarSdk.xdr.ScVal.scvAddress(
    StellarSdk.Address.fromString(issuerWallet).toScAddress()
  )];
  return invokeContract(adminSecret, 'add_issuer', args, {
    requestId,
    role: 'admin',
    actor: options.actor || 'admin',
  });
  return invokeContract(adminSecret, 'add_issuer', args, { requestId, nonce: options.nonce });
    role: SIGNING_ROLES.ADMIN,
  });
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
  if (SIGNING_BACKEND !== 'kms' && !adminSecret) {
    throw new Error('ADMIN_SECRET_KEY not configured');
  }
  const args = [StellarSdk.xdr.ScVal.scvAddress(
    StellarSdk.Address.fromString(issuerWallet).toScAddress()
  )];
  return invokeContract(adminSecret, 'revoke_issuer', args, {
    requestId,
    role: 'admin',
    actor: options.actor || 'admin',
  });
}
  return invokeContract(adminSecret, 'revoke_issuer', args, { requestId, nonce: options.nonce });
    role: SIGNING_ROLES.ADMIN,
  });
}
