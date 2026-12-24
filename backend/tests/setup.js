// Set required env vars before any module is loaded in tests
process.env.STELLAR_NETWORK = 'testnet';
process.env.HORIZON_URL = 'https://horizon-testnet.stellar.org';
process.env.SOROBAN_RPC_URL = 'https://soroban-testnet.stellar.org';
process.env.STELLAR_NETWORK_PASSPHRASE = 'Test SDF Network ; September 2015';
process.env.VACCINATIONS_CONTRACT_ID = 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4';
// Ephemeral, per-process test credentials. These are generated at runtime so
// no persistent secrets are committed or shared between test runs.
const crypto = require('crypto');

function ephemeralSecret(prefix) {
  return `${prefix}${crypto.randomBytes(24).toString('hex')}`;
}

process.env.ADMIN_SECRET_KEY = process.env.ADMIN_SECRET_KEY || ephemeralSecret('STEST');
process.env.SEP10_SERVER_KEY = process.env.SEP10_SERVER_KEY || ephemeralSecret('STEST');
process.env.JWT_SECRET = process.env.JWT_SECRET || ephemeralSecret('test-jwt-');
process.env.NODE_ENV = 'test';

// Rate limiting / trusted client identity configuration.
// Tests run against an in-memory store so they are deterministic and do not
// require an external Redis instance. TRUST_PROXY is disabled by default so
// spoofed forwarding headers are ignored unless a test opts in explicitly.
process.env.RATE_LIMIT_STORE = 'memory';
process.env.TRUST_PROXY = 'false';
process.env.TRUSTED_PROXY_HOPS = '0';
process.env.RATE_LIMIT_AUTH_MAX = '10';
process.env.RATE_LIMIT_AUTH_WINDOW_MS = '60000';
process.env.RATE_LIMIT_PUBLIC_VERIFY_MAX = '30';
process.env.RATE_LIMIT_PUBLIC_VERIFY_WINDOW_MS = '60000';
process.env.RATE_LIMIT_ONBOARDING_MAX = '5';
process.env.RATE_LIMIT_ONBOARDING_WINDOW_MS = '60000';
process.env.RATE_LIMIT_BATCH_VERIFY_MAX = '5';
process.env.RATE_LIMIT_BATCH_VERIFY_WINDOW_MS = '60000';

// Database integrity / startup check configuration.
// Point at an isolated test database path and keep integrity checks enabled so
// startup/readiness behavior is exercised deterministically.
// Each test process gets its own in-memory database unless a test explicitly
// opts into a file-backed database, preventing shared state across runs.
process.env.DB_PATH = process.env.DB_PATH || ':memory:';
process.env.DB_INTEGRITY_CHECK_ON_STARTUP = 'true';
process.env.DB_SCHEMA_VERSION = process.env.DB_SCHEMA_VERSION || '1';

// Isolated fixture namespace so parallel/repeated runs never collide.
process.env.TEST_RUN_ID = process.env.TEST_RUN_ID || crypto.randomUUID();
process.env.TEST_FIXTURE_PREFIX = process.env.TEST_FIXTURE_PREFIX || `test-${process.env.TEST_RUN_ID}`;
// ---------------------------------------------------------------------------
// Cross-service integration test support (Backlog #164)
// ---------------------------------------------------------------------------
// Integration tests exercise the full mint -> index -> retrieve -> revoke ->
// verify flow against real external dependencies (Soroban RPC / Horizon and a
// database). They must fail loudly with an actionable diagnostic when those
// dependencies are unavailable, rather than silently passing or timing out.
//
// Set INTEGRATION_TESTS=1 to opt in. When unset, integration suites are skipped
// with a clear message instead of failing the default unit test run.

const INTEGRATION_ENABLED = process.env.INTEGRATION_TESTS === '1';
const INTEGRATION_TIMEOUT_MS = Number(process.env.INTEGRATION_TIMEOUT_MS || 15000);

function integrationSkipReason() {
  if (!INTEGRATION_ENABLED) {
    return 'Integration tests disabled. Set INTEGRATION_TESTS=1 to run cross-service contract-to-API tests.';
  }
  return null;
}

/**
 * Probe a URL with a short timeout. Returns { ok, status, error }.
 */
async function probeEndpoint(url, timeoutMs = INTEGRATION_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method: 'GET', signal: controller.signal });
    return { ok: res.ok || res.status < 500, status: res.status, error: null };
  } catch (err) {
    return { ok: false, status: null, error: err && err.message ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Assert that external dependencies required by integration tests are reachable.
 * Throws an Error with an actionable diagnostic listing every unavailable
 * dependency so the failure is obvious in CI logs.
 */
async function assertIntegrationDependencies() {
  const skip = integrationSkipReason();
  if (skip) {
    throw new Error(skip);
  }

  const failures = [];

  const rpc = await probeEndpoint(process.env.SOROBAN_RPC_URL);
  if (!rpc.ok) {
    failures.push(
      `Soroban RPC unavailable at ${process.env.SOROBAN_RPC_URL} ` +
        `(${rpc.error || `HTTP ${rpc.status}`}). ` +
        'Check network access or set SOROBAN_RPC_URL to a reachable endpoint.'
    );
  }

  const horizon = await probeEndpoint(process.env.HORIZON_URL);
  if (!horizon.ok) {
    failures.push(
      `Horizon unavailable at ${process.env.HORIZON_URL} ` +
        `(${horizon.error || `HTTP ${horizon.status}`}). ` +
        'Check network access or set HORIZON_URL to a reachable endpoint.'
    );
  }

  if (failures.length > 0) {
    throw new Error(
      'Integration test dependencies are unavailable:\n  - ' + failures.join('\n  - ')
    );
  }
}

/**
 * Reset in-memory / isolated database state between integration tests.
 * Uses the configured DB_PATH; for ':memory:' databases the caller is expected
 * to re-open a fresh connection. Returns true when cleanup ran.
 */
async function resetIntegrationDatabase() {
  const dbPath = process.env.DB_PATH;
  if (!dbPath || dbPath === ':memory:') {
    // In-memory DBs are isolated per connection; nothing to clean on disk.
    return true;
  }
  const fs = require('fs');
  try {
    if (fs.existsSync(dbPath)) {
      fs.unlinkSync(dbPath);
    }
    return true;
  } catch (err) {
    throw new Error(
      `Failed to clean integration database at ${dbPath}: ${err.message}. ` +
        'Ensure the test process has write access to the DB_PATH directory.'
    );
  }
}

/**
 * Generate a unique ledger memo/tag so integration runs do not collide with
 * pre-existing ledger state. Callers should record this value and use it to
 * scope cleanup/assertions.
 */
function uniqueLedgerTag(prefix = 'itest') {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now()}-${rand}`;
}

module.exports = {
  INTEGRATION_ENABLED,
  INTEGRATION_TIMEOUT_MS,
  integrationSkipReason,
  probeEndpoint,
  assertIntegrationDependencies,
  resetIntegrationDatabase,
  uniqueLedgerTag,
};
