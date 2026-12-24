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