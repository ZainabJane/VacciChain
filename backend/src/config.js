const { z } = require('zod');
const fs = require('fs');
const path = require('path');

const schema = z.object({
  // Stellar / Soroban
  STELLAR_NETWORK: z.enum(['testnet', 'mainnet']).default('testnet'),
  HORIZON_URL: z.string().url(),
  SOROBAN_RPC_URL: z.string().url(),
  SOROBAN_RPC_MAX_RETRIES: z.coerce.number().int().nonnegative().default(3),
  SOROBAN_RPC_TIMEOUT_MS: z.coerce.number().int().positive().default(10000),
  STELLAR_NETWORK_PASSPHRASE: z.string().min(1),

  // Stellar call timeouts and retry policy (Horizon + Soroban RPC)
  // Only idempotent/read operations are retried; transaction submissions are not.
  STELLAR_RPC_TIMEOUT_MS: z.coerce.number().int().positive().default(10000),
  STELLAR_RPC_MAX_RETRIES: z.coerce.number().int().nonnegative().default(3),
  STELLAR_RETRY_BASE_DELAY_MS: z.coerce.number().int().nonnegative().default(250),
  STELLAR_RETRY_MAX_DELAY_MS: z.coerce.number().int().nonnegative().default(5000),

  // Contract
  VACCINATIONS_CONTRACT_ID: z.string().min(1),

  // Backend
  ADMIN_SECRET_KEY: z.string().min(1).refine(v => v.startsWith('S'), {
    message: 'ADMIN_SECRET_KEY must start with S',
  }),
  SEP10_SERVER_KEY: z.string().min(1),
  JWT_SECRET: z.string().min(1),
  PORT: z.coerce.number().int().positive().default(4000),
  // Comma-separated list of allowed origins, e.g. https://app.example.com,https://admin.example.com
  ALLOWED_ORIGINS: z.string().default('http://localhost:3000'),

  // SEP-10: home domain used as the manage_data key prefix ('<HOME_DOMAIN> auth')
  HOME_DOMAIN: z.string().min(1).default('localhost'),
  // SEP-10: domain of this auth server, included in the web_auth_domain manage_data op
  WEB_AUTH_DOMAIN: z.string().min(1).default('localhost'),

  // Transaction fees (stroops; 1 XLM = 10_000_000 stroops)
  SOROBAN_FEE: z.coerce.number().int().positive().default(100),
  SOROBAN_TIP: z.coerce.number().int().min(0).default(0),

  // Health probe interval for cached dependency status
  HEALTH_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(15000),

  // Request limits
  BODY_LIMIT: z.string().default('10kb'),

  // Rate limiting / trusted proxy configuration.
  // TRUST_PROXY accepts either a boolean ('true'/'false') or a comma-separated
  // list of trusted proxy CIDRs/IPs. When false, forwarding headers are ignored.
  TRUST_PROXY: z
    .string()
    .default('false')
    .transform(v => {
      const trimmed = v.trim();
      if (trimmed === 'true') return true;
      if (trimmed === 'false' || trimmed === '') return false;
      return trimmed
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);
    }),
  RATE_LIMIT_ONBOARDING: z.coerce.number().int().positive().default(10),
  RATE_LIMIT_BATCH_VERIFY: z.coerce.number().int().positive().default(5),
  RATE_LIMIT_STORE: z.enum(['memory', 'redis']).default('memory'),

  // Indexer
  EVENT_POLL_INTERVAL_MS: z.coerce.number().int().positive().default(15000),
  // Maximum number of consecutive failed poll attempts before giving up (bounded retries)
  EVENT_POLL_MAX_RETRIES: z.coerce.number().int().nonnegative().default(5),
  // Base delay for exponential backoff between failed poll attempts
  EVENT_POLL_BACKOFF_BASE_MS: z.coerce.number().int().positive().default(500),
  // Upper bound for exponential backoff delay between failed poll attempts
  EVENT_POLL_BACKOFF_MAX_MS: z.coerce.number().int().positive().default(30000),
  DATABASE_PATH: z.string().default('/data/vaccichain.db'),

  // Persistence strategy (see docs/persistence-strategy.md)
  // 'sqlite' = single-writer SQLite index; 'postgres' = multi-writer database
  DB_BACKEND: z.enum(['sqlite', 'postgres']).default('sqlite'),
  // Connection string for the multi-writer backend (required when DB_BACKEND=postgres)
  DATABASE_URL: z.string().optional(),
  // Milliseconds to wait for a write lock before failing the operation
  DB_LOCK_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  // Interval between automatic index backups (0 disables scheduled backups)
  DB_BACKUP_INTERVAL_MS: z.coerce.number().int().nonnegative().default(3600000),
  // Directory where index backups are written
  DB_BACKUP_PATH: z.string().default('/data/backups'),
  // Number of most recent backups to retain
  DB_BACKUP_RETENTION: z.coerce.number().int().positive().default(7),
  // Run pending schema migrations on startup
  DB_MIGRATE_ON_START: z.coerce.boolean().default(true),
  // Fail startup instead of continuing when migrations cannot be applied
  DB_MIGRATE_STRICT: z.coerce.boolean().default(true),

  // Public verification response limits
  // Maximum number of history entries returned for a single record
  MAX_RECORD_HISTORY: z.coerce.number().int().positive().default(100),
  // Default page size for paginated record/history responses
  DEFAULT_PAGE_SIZE: z.coerce.number().int().positive().default(20),
  // Maximum number of items accepted in a single batch verification request
  MAX_BATCH_SIZE: z.coerce.number().int().positive().default(50),

  // Proxy / client IP derivation
  // Express trust-proxy setting: 'false', 'true', a hop count, or a subnet list
  TRUST_PROXY: z.string().default('false'),

  // Audit logging
  AUDIT_LOG_PATH: z.string().default('/data/audit/audit.log'),
  // Maximum size of a single audit log file before rotation, in bytes
  AUDIT_LOG_MAX_BYTES: z.coerce.number().int().positive().default(10485760),
  // Number of rotated audit log files to retain
  AUDIT_LOG_RETENTION: z.coerce.number().int().positive().default(10),
  // Secret used to compute the tamper-evident hash chain over audit entries
  AUDIT_LOG_INTEGRITY_KEY: z.string().min(1).optional(),

  // Vaccination list pagination (#44)
  // Hard upper bound on page size; requests above this are rejected/clamped.
  VACCINATION_MAX_PAGE_SIZE: z.coerce.number().int().positive().default(100),
  // Page size used when the client does not specify a limit.
  VACCINATION_DEFAULT_PAGE_SIZE: z.coerce.number().int().positive().default(20),

  // Issuer authorization cache (#48)
  // TTL of cached issuer permissions. This is also the documented revocation
  // consistency window: a revoked issuer may be accepted for at most this long.
  ISSUER_CACHE_TTL_MS: z.coerce.number().int().nonnegative().default(30000),

  // Mint idempotency (#49)
  // How long idempotency records are retained (and persisted) so retries after
  // timeouts or restarts return the original outcome.
  IDEMPOTENCY_TTL_MS: z.coerce.number().int().positive().default(86400000),

  // SEP-10 challenge nonce store (#46)
  // 'memory' is single-instance only; 'redis' is required for multi-instance.
  NONCE_STORE_BACKEND: z.enum(['memory', 'redis']).default('memory'),
  NONCE_STORE_REDIS_URL: z.string().url().optional(),

  // Database migrations directory (repeatable, reversible schema upgrades)
  MIGRATIONS_DIR: z.string().min(1).default('./migrations'),

  // Graceful shutdown: maximum time to drain in-flight work before forcing exit
  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().positive().default(10000),

  // Key inventory (#197): path to a JSON inventory describing Stellar keys by
  // role, environment, custody method and permitted operations. The inventory
  // must never contain secret values.
  KEY_INVENTORY_PATH: z.string().min(1).optional(),
  // Optional inline JSON inventory (used when KEY_INVENTORY_PATH is not set).
  KEY_INVENTORY: z.string().optional(),
}).superRefine((val, ctx) => {
  if (val.VACCINATION_DEFAULT_PAGE_SIZE > val.VACCINATION_MAX_PAGE_SIZE) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['VACCINATION_DEFAULT_PAGE_SIZE'],
      message: 'must be less than or equal to VACCINATION_MAX_PAGE_SIZE',
    });
  }
  if (val.NONCE_STORE_BACKEND === 'redis' && !val.NONCE_STORE_REDIS_URL) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['NONCE_STORE_REDIS_URL'],
      message: 'is required when NONCE_STORE_BACKEND is "redis"',
    });
  }
  if (val.DB_BACKEND === 'postgres' && !val.DATABASE_URL) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['DATABASE_URL'],
      message: 'DATABASE_URL is required when DB_BACKEND=postgres',
    });
  }
  if (val.DEFAULT_PAGE_SIZE > val.MAX_RECORD_HISTORY) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['DEFAULT_PAGE_SIZE'],
      message: 'DEFAULT_PAGE_SIZE must not exceed MAX_RECORD_HISTORY',
    });
  }
});

// Expected network passphrases for each Stellar network.
const NETWORK_PASSPHRASES = {
  testnet: 'Test SDF Network ; September 2015',
  mainnet: 'Public Global Stellar Network ; September 2015',
};

// Hostname fragments that identify a network's Horizon / Soroban RPC endpoints.
const NETWORK_HOST_HINTS = {
  testnet: ['testnet', 'horizon-testnet', 'soroban-testnet', 'futurenet'],
  mainnet: ['horizon.stellar.org', 'soroban.stellar.org', 'mainnet'],
};

// Sane ranges for numeric limits.
const NUMERIC_RANGES = {
  PORT: [1, 65535],
  SOROBAN_RPC_MAX_RETRIES: [0, 20],
  SOROBAN_RPC_TIMEOUT_MS: [100, 300000],
  SOROBAN_FEE: [1, 10000000],
  SOROBAN_TIP: [0, 10000000],
  HEALTH_POLL_INTERVAL_MS: [1000, 3600000],
  EVENT_POLL_INTERVAL_MS: [1000, 3600000],
};

// --- Key inventory (#197) ---------------------------------------------------

// Recognised key roles. Each role has a distinct blast radius and must be
// backed by a distinct Stellar key pair.
const KEY_ROLES = ['server-signing', 'issuer', 'admin', 'sep10-server'];

// Recognised environments for a key.
const KEY_ENVIRONMENTS = ['testnet', 'mainnet'];

// Recognised custody methods for a key.
const CUSTODY_METHODS = ['env', 'hsm', 'kms', 'vault', 'file'];

// Permitted operations per role. A key may only be used for operations listed
// for its role; anything else is an unnecessary privilege.
const ROLE_PERMITTED_OPERATIONS = {
  'server-signing': ['submit-transaction', 'fee-bump'],
  issuer: ['mint', 'burn', 'authorize-trustline', 'set-issuer-flags'],
  admin: ['set-contract-admin', 'upgrade-contract', 'manage-roles'],
  'sep10-server': ['sign-sep10-challenge', 'manage-auth-data'],
};

// Operations that are considered privileged and must never be granted to a
// non-admin role.
const PRIVILEGED_OPERATIONS = ['set-contract-admin', 'upgrade-contract', 'manage-roles'];

// Roles that must never share the same Stellar key.
const MUTUALLY_EXCLUSIVE_ROLES = [
  ['admin', 'issuer'],
  ['admin', 'sep10-server'],
  ['admin', 'server-signing'],
  ['issuer', 'sep10-server'],
  ['issuer', 'server-signing'],
  ['sep10-server', 'server-signing'],
];

// Map config secret env vars to the inventory role they represent.
const SECRET_ENV_TO_ROLE = {
  ADMIN_SECRET_KEY: 'admin',
  SEP10_SERVER_KEY: 'sep10-server',
};

function hostMatchesNetwork(url, network) {
  let hostname;
  try {
    hostname = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  const hints = NETWORK_HOST_HINTS[network] || [];
  return hints.some(hint => hostname.includes(hint));
}

function isWritableDir(dir) {
  try {
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Derive the public key ("G...") from a Stellar secret key ("S...").
 * Uses the Stellar SDK when available; returns null when it cannot be derived
 * (e.g. the value is not a valid Stellar secret or the SDK is unavailable).
 */
function derivePublicKey(secret) {
  if (typeof secret !== 'string' || !secret.startsWith('S')) return null;
  try {
    // Lazy require so config loading does not hard-depend on the SDK.
    // eslint-disable-next-line global-require
    const StellarSdk = require('@stellar/stellar-sdk');
    const Keypair = StellarSdk.Keypair || (StellarSdk.default && StellarSdk.default.Keypair);
    if (!Keypair) return null;
    return Keypair.fromSecret(secret).publicKey();
  } catch {
    return null;
  }
}

/**
 * Load the raw key inventory from KEY_INVENTORY_PATH or KEY_INVENTORY.
 * Returns { entries, errors } where entries is an array of inventory records.
 * Secret values are never read from the inventory; any entry that appears to
 * carry a secret ("S..." key or a `secret` field) is rejected.
 */
function loadKeyInventory(cfg) {
  const errors = [];
  let raw = null;

  if (cfg.KEY_INVENTORY_PATH) {
    try {
      raw = fs.readFileSync(cfg.KEY_INVENTORY_PATH, 'utf8');
    } catch (err) {
      errors.push(
        `KEY_INVENTORY_PATH="${cfg.KEY_INVENTORY_PATH}" could not be read: ${err.message}`
      );
      return { entries: [], errors };
    }
  } else if (cfg.KEY_INVENTORY) {
    raw = cfg.KEY_INVENTORY;
  } else {
    return { entries: [], errors };
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    errors.push(`Key inventory is not valid JSON: ${err.message}`);
    return { entries: [], errors };
  }

  const list = Array.isArray(parsed) ? parsed : parsed && Array.isArray(parsed.keys) ? parsed.keys : null;
  if (!list) {
    errors.push('Key inventory must be an array of key records or an object with a "keys" array.');
    return { entries: [], errors };
  }

  const entries = [];
  list.forEach((entry, idx) => {
    const label = `key inventory entry #${idx + 1}`;
    if (!entry || typeof entry !== 'object') {
      errors.push(`${label} is not an object.`);
      return;
    }
    if ('secret' in entry || 'secretKey' in entry || 'secret_key' in entry) {
      errors.push(`${label} must not contain a secret value.`);
      return;
    }
    const { role, environment, custody, operations, publicKey } = entry;
    if (!KEY_ROLES.includes(role)) {
      errors.push(
        `${label} has unknown role "${role}" (expected one of: ${KEY_ROLES.join(', ')}).`
      );
    }
    if (!KEY_ENVIRONMENTS.includes(environment)) {
      errors.push(
        `${label} has unknown environment "${environment}" (expected one of: ${KEY_ENVIRONMENTS.join(', ')}).`
      );
    }
    if (!CUSTODY_METHODS.includes(custody)) {
      errors.push(
        `${label} has unknown custody method "${custody}" (expected one of: ${CUSTODY_METHODS.join(', ')}).`
      );
    }
    if (typeof publicKey !== 'string' || !/^G[A-Z0-9]{55}$/.test(publicKey)) {
      errors.push(`${label} must include a valid publicKey ("G" followed by 55 characters).`);
    } else if (publicKey.startsWith('S')) {
      errors.push(`${label} publicKey must not be a secret key.`);
    }
    if (!Array.isArray(operations) || operations.length === 0) {
      errors.push(`${label} must list at least one permitted operation.`);
    } else {
      const allowed = ROLE_PERMITTED_OPERATIONS[role] || [];
      for (const op of operations) {
        if (!allowed.includes(op)) {
          errors.push(
            `${label} (role "${role}") lists operation "${op}" which is not permitted for that role ` +
              `(allowed: ${allowed.join(', ')}).`
          );
        }
      }
      if (role !== 'admin') {
        for (const op of operations) {
          if (PRIVILEGED_OPERATIONS.includes(op)) {
            errors.push(
              `${label} (role "${role}") must not be granted privileged operation "${op}".`
            );
          }
        }
      }
    }
    entries.push({
      role,
      environment,
      custody,
      operations: Array.isArray(operations) ? operations : [],
      publicKey,
    });
  });

  return { entries, errors };
}

/**
 * Look up an inventory entry by role and environment.
 * @param {Array} entries
 * @param {string} role
 * @param {string} [environment]
 */
function findInventoryEntry(entries, role, environment) {
  if (!Array.isArray(entries)) return null;
  return (
    entries.find(
      e => e.role === role && (environment === undefined || e.environment === environment)
    ) || null
  );
}

/**
 * Look up an inventory entry by public key.
 * @param {Array} entries
 * @param {string} publicKey
 */
function findInventoryEntryByPublicKey(entries, publicKey) {
  if (!Array.isArray(entries) || !publicKey) return null;
  return entries.find(e => e.publicKey === publicKey) || null;
}

/**
 * Return the environment recorded for a public key in the inventory, or null.
 */
function getKeyEnvironment(entries, publicKey) {
  const entry = findInventoryEntryByPublicKey(entries, publicKey);
  return entry ? entry.environment : null;
}

/**
 * Return the role recorded for a public key in the inventory, or null.
 */
function getKeyRole(entries, publicKey) {
  const entry = findInventoryEntryByPublicKey(entries, publicKey);
  return entry ? entry.role : null;
}

/**
 * Enforce cross-field constraints on an already Zod-parsed config object.
 * Throws a single aggregated, actionable error if any constraint fails.
 */
function validateConfig(cfg) {
  const errors = [];

  // --- Network / contract consistency ---
  const network = cfg.STELLAR_NETWORK;
  const expectedPassphrase = NETWORK_PASSPHRASES[network];
  if (expectedPassphrase && cfg.STELLAR_NETWORK_PASSPHRASE !== expectedPassphrase) {
    errors.push(
      `STELLAR_NETWORK_PASSPHRASE does not match STELLAR_NETWORK="${network}". ` +
        `Expected "${expectedPassphrase}".`
    );
  }

  for (const key of ['HORIZON_URL', 'SOROBAN_RPC_URL']) {
    if (!hostMatchesNetwork(cfg[key], network)) {
      errors.push(
        `${key}="${cfg[key]}" does not look like a ${network} endpoint. ` +
          `Expected host to contain one of: ${(NETWORK_HOST_HINTS[network] || []).join(', ')}.`
      );
    }
  }

  if (cfg.VACCINATIONS_CONTRACT_ID && !/^C[A-Z0-9]{55}$/.test(cfg.VACCINATIONS_CONTRACT_ID)) {
    errors.push(
      `VACCINATIONS_CONTRACT_ID="${cfg.VACCINATIONS_CONTRACT_ID}" is not a valid Soroban contract ID ` +
        `(expected "C" followed by 55 uppercase alphanumeric characters).`
    );
  }

  // --- Secret combination checks ---
  if (cfg.ADMIN_SECRET_KEY === cfg.SEP10_SERVER_KEY) {
    errors.push('ADMIN_SECRET_KEY and SEP10_SERVER_KEY must be distinct keys.');
  }
  if (cfg.JWT_SECRET === cfg.ADMIN_SECRET_KEY || cfg.JWT_SECRET === cfg.SEP10_SERVER_KEY) {
    errors.push('JWT_SECRET must not reuse ADMIN_SECRET_KEY or SEP10_SERVER_KEY.');
  }

  // --- Key inventory / least-privilege checks (#197) ---
  const { entries: inventory, errors: inventoryErrors } = loadKeyInventory(cfg);
  errors.push(...inventoryErrors);

  // Reject duplicate public keys across roles in the inventory.
  const seenPublicKeys = new Map();
  for (const entry of inventory) {
    if (!entry.publicKey) continue;
    const existing = seenPublicKeys.get(entry.publicKey);
    if (existing && existing.role !== entry.role) {
      errors.push(
        `Key inventory reuses public key ${entry.publicKey} across roles "${existing.role}" and "${entry.role}".`
      );
    } else if (existing && existing.environment !== entry.environment) {
      errors.push(
        `Key inventory reuses public key ${entry.publicKey} across environments "${existing.environment}" and "${entry.environment}".`
      );
    } else {
      seenPublicKeys.set(entry.publicKey, entry);
    }
  }

  // Reject mutually exclusive role pairs sharing a key.
  for (const [roleA, roleB] of MUTUALLY_EXCLUSIVE_ROLES) {
    const a = findInventoryEntry(inventory, roleA);
    const b = findInventoryEntry(inventory, roleB);
    if (a && b && a.publicKey && a.publicKey === b.publicKey) {
      errors.push(
        `Key inventory assigns the same key to roles "${roleA}" and "${roleB}"; roles must use distinct keys.`
      );
    }
  }

  // Production/mainnet must not use testnet keys.
  const isProduction = network === 'mainnet';
  if (isProduction) {
    for (const entry of inventory) {
      if (entry.environment === 'testnet') {
        errors.push(
          `Key inventory entry for role "${entry.role}" (${entry.publicKey}) is registered for testnet ` +
            `but STELLAR_NETWORK="mainnet" requires mainnet keys.`
        );
      }
    }
  }

  // Validate configured secret keys against the inventory.
  for (const [envVar, role] of Object.entries(SECRET_ENV_TO_ROLE)) {
    const secret = cfg[envVar];
    if (!secret) continue;
    const publicKey = derivePublicKey(secret);
    if (!publicKey) continue;

    const entry = findInventoryEntryByPublicKey(inventory, publicKey);
    if (!entry) {
      if (isProduction) {
        errors.push(
          `${envVar} (${publicKey}) is not registered in the key inventory for mainnet.`
        );
      }
      continue;
    }

    if (entry.role !== role) {
      errors.push(
        `${envVar} is registered in the key inventory as role "${entry.role}" but is used as "${role}". ` +
          `Keys must not be reused across roles.`
      );
    }

    if (isProduction && entry.environment !== 'mainnet') {
      errors.push(
        `${envVar} (${publicKey}) is registered for environment "${entry.environment}" ` +
          `but STELLAR_NETWORK="mainnet" requires a mainnet key.`
      );
    }

    if (role !== 'admin') {
      const ops = entry.operations || [];
      for (const op of ops) {
        if (PRIVILEGED_OPERATIONS.includes(op)) {
          errors.push(
            `${envVar} (role "${role}") is granted privileged operation "${op}" in the key inventory.`
          );
        }
      }
    }
  }

  // --- Numeric limit ranges ---
  for (const [key, [min, max]] of Object.entries(NUMERIC_RANGES)) {
    const value = cfg[key];
    if (typeof value === 'number' && (value < min || value > max)) {
      errors.push(`${key}=${value} is out of range (expected ${min}..${max}).`);
    }
  }

  // --- ALLOWED_ORIGINS entries must be valid URLs ---
  const origins = String(cfg.ALLOWED_ORIGINS || '')
    .split(',')
    .map(o => o.trim())
    .filter(Boolean);
  if (origins.length === 0) {
    errors.push('ALLOWED_ORIGINS must contain at least one origin.');
  }
  for (const origin of origins) {
    try {
      // eslint-disable-next-line no-new
      new URL(origin);
    } catch {
      errors.push(`ALLOWED_ORIGINS entry "${origin}" is not a valid URL.`);
    }
  }

  // --- DATABASE_PATH parent directory must be writable ---
  const dbPath = cfg.DATABASE_PATH;
  if (dbPath) {
    const parent = path.dirname(dbPath);
    if (!fs.existsSync(parent)) {
      errors.push(`DATABASE_PATH parent directory "${parent}" does not exist.`);
    } else if (!isWritableDir(parent)) {
      errors.push(`DATABASE_PATH parent directory "${parent}" is not writable.`);
    }
  }

  if (errors.length > 0) {
    throw new Error(
      `[config] Invalid configuration:\n${errors.map(e => `  - ${e}`).join('\n')}`
    );
  }

  return cfg;
}

function validateEnv(env) {
  const result = schema.safeParse(env);
  if (!result.success) {
    const missing = result.error.issues.map(i => `  ${i.path[0]}: ${i.message}`).join('\n');
    throw new Error(`[config] Missing or invalid environment variables:\n${missing}`);
  }
  return validateConfig(result.data);
}

/**
 * Validate configuration and return a structured diagnostic instead of throwing
 * or exiting. Used by startup initialization so failures are observable and
 * recoverable.
 *
 * @param {object} [env=process.env]
 * @returns {{ ok: true, config: object } | { ok: false, error: { code: string, message: string, issues: Array<{ path: string, message: string }> } }}
 */
function validateConfig(env = process.env) {
  const result = schema.safeParse(env);
  if (result.success) {
    return { ok: true, config: result.data };
  }
  const issues = result.error.issues.map(i => ({
    path: String(i.path[0] ?? ''),
    message: i.message,
  }));
  const detail = issues.map(i => `  ${i.path}: ${i.message}`).join('\n');
  return {
    ok: false,
    error: {
      code: 'CONFIG_INVALID',
      message: `[config] Missing or invalid environment variables:\n${detail}`,
      issues,
    },
  };
}

const config = (() => {
  const result = validateConfig(process.env);
  if (!result.ok) {
    console.error(result.error.message);
    process.exit(1);
  }
  return result.config;
})();

/**
 * Normalise an IP address for comparison (strips IPv4-mapped IPv6 prefix).
 */
function normalizeIp(ip) {
  if (!ip) return '';
  let value = String(ip).trim();
  if (value.startsWith('::ffff:')) value = value.slice('::ffff:'.length);
  return value;
}

/**
 * Parse a CIDR or plain IP into { base, bits } for IPv4, or null if unsupported.
 */
function parseCidr(entry) {
  const [addr, bitsRaw] = entry.split('/');
  const ip = normalizeIp(addr);
  const parts = ip.split('.');
  if (parts.length !== 4 || parts.some(p => !/^\d+$/.test(p) || Number(p) > 255)) {
    return null;
  }
  const bits = bitsRaw === undefined ? 32 : Number(bitsRaw);
  if (!Number.isInteger(bits) || bits < 0 || bits > 32) return null;
  const base =
    ((Number(parts[0]) << 24) |
      (Number(parts[1]) << 16) |
      (Number(parts[2]) << 8) |
      Number(parts[3])) >>>
    0;
  return { base, bits };
}

function ipToInt(ip) {
  const parts = normalizeIp(ip).split('.');
  if (parts.length !== 4 || parts.some(p => !/^\d+$/.test(p) || Number(p) > 255)) {
    return null;
  }
  return (
    ((Number(parts[0]) << 24) |
      (Number(parts[1]) << 16) |
      (Number(parts[2]) << 8) |
      Number(parts[3])) >>>
    0
  );
}

/**
 * Determine whether an IP matches the configured trusted proxy list.
 */
function isTrustedProxy(ip, trustProxy) {
  if (trustProxy === true) return true;
  if (!Array.isArray(trustProxy) || trustProxy.length === 0) return false;
  const target = ipToInt(ip);
  if (target === null) return false;
  return trustProxy.some(entry => {
    const cidr = parseCidr(entry);
    if (!cidr) return false;
    if (cidr.bits === 0) return true;
    const mask = cidr.bits === 32 ? 0xffffffff : (0xffffffff << (32 - cidr.bits)) >>> 0;
    return (target & mask) === (cidr.base & mask);
  });
}

/**
 * Resolve the trusted client identity for a request.
 *
 * Forwarding headers (X-Forwarded-For / X-Real-IP) are only honoured when the
 * immediate peer (req.socket.remoteAddress) is a trusted proxy. The right-most
 * untrusted hop in X-Forwarded-For is used, so spoofed left-most entries from
 * untrusted clients are ignored.
 *
 * @param {object} req Express-style request
 * @param {boolean|string[]} [trustProxy] Override for config.TRUST_PROXY
 * @returns {string} resolved client IP (or '' when unknown)
 */
function resolveClientIp(req, trustProxy = config.TRUST_PROXY) {
  if (!req) return '';
  const socket = req.socket || req.connection || {};
  const peer = normalizeIp(socket.remoteAddress || req.ip || '');
  if (!isTrustedProxy(peer, trustProxy)) {
    return peer;
  }

  const forwarded = req.headers && req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    const hops = forwarded
      .split(',')
      .map(h => normalizeIp(h))
      .filter(Boolean);
    // Walk from the closest hop to the client, stopping at the first
    // untrusted address; that address is the real client.
    for (let i = hops.length - 1; i >= 0; i -= 1) {
      if (!isTrustedProxy(hops[i], trustProxy)) return hops[i];
    }
    if (hops.length > 0) return hops[0];
  }

  const realIp = req.headers && req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return normalizeIp(realIp);
  }

  return peer;
}

module.exports = config;
module.exports.validateEnv = validateEnv;
module.exports.resolveClientIp = resolveClientIp;
module.exports.isTrustedProxy = isTrustedProxy;
module.exports.KEY_ROLES = KEY_ROLES;
module.exports.KEY_ENVIRONMENTS = KEY_ENVIRONMENTS;
module.exports.CUSTODY_METHODS = CUSTODY_METHODS;
module.exports.ROLE_PERMITTED_OPERATIONS = ROLE_PERMITTED_OPERATIONS;
module.exports.PRIVILEGED_OPERATIONS = PRIVILEGED_OPERATIONS;
module.exports.loadKeyInventory = loadKeyInventory;
module.exports.findInventoryEntry = findInventoryEntry;
module.exports.findInventoryEntryByPublicKey = findInventoryEntryByPublicKey;
module.exports.getKeyEnvironment = getKeyEnvironment;
module.exports.getKeyRole = getKeyRole;
module.exports.derivePublicKey = derivePublicKey;