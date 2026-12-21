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

  // Feature flags (#239) — staged product rollouts.
  // See docs/feature-flags.md for ownership, targeting, expiry and
  // emergency-disable policy. Flags gate UI/API *behavior only*; they must
  // never be consulted before or instead of authorization or contract
  // enforcement.
  //
  // JSON array of flag definitions:
  //   [{
  //     "name": "new-verification-ui",          // required, unique, kebab-case
  //     "enabled": true,                        // required, default state
  //     "owner": "team-verification",           // required, accountable owner
  //     "description": "Staged rollout of ...", // optional
  //     "expiresAt": "2025-12-31",              // required, ISO date (YYYY-MM-DD)
  //     "targeting": {                          // optional
  //       "environments": ["testnet"],          //   allow-list of STELLAR_NETWORK
  //       "roles": ["admin"],                   //   allow-list of caller roles
  //       "accounts": ["G..."],                 //   allow-list of Stellar accounts
  //       "percentage": 10                      //   0..100 deterministic bucket
  //     }
  //   }]
  FEATURE_FLAGS: z.string().default('[]'),
  // Global emergency kill-switch: when true, every flag evaluates to false
  // regardless of its own definition. Intended for incident response.
  FEATURE_FLAGS_KILL_SWITCH: z.coerce.boolean().default(false),
  // Fail startup when a flag definition is malformed, unowned, or expired.
  // Set to false only to keep a degraded instance serving during an incident.
  FEATURE_FLAGS_STRICT: z.coerce.boolean().default(true),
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

  // --- Feature flag definitions (#239) ---
  const flagResult = parseFeatureFlags(cfg.FEATURE_FLAGS);
  if (!flagResult.ok) {
    errors.push(...flagResult.errors);
  } else {
    const today = new Date().toISOString().slice(0, 10);
    for (const flag of flagResult.flags) {
      if (flag.expiresAt < today) {
        const msg = `FEATURE_FLAGS: flag "${flag.name}" expired on ${flag.expiresAt}; remove it or extend expiresAt.`;
        if (cfg.FEATURE_FLAGS_STRICT) {
          errors.push(msg);
        } else {
          console.warn(`[config] ${msg}`);
        }
      }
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

// ---------------------------------------------------------------------------
// Feature flags (#239)
// ---------------------------------------------------------------------------

const FLAG_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Parse and validate the FEATURE_FLAGS JSON string.
 *
 * @param {string} raw
 * @returns {{ ok: true, flags: Array<object> } | { ok: false, errors: string[] }}
 */
function parseFeatureFlags(raw) {
  const errors = [];
  let parsed;
  try {
    parsed = JSON.parse(raw === undefined || raw === null || raw === '' ? '[]' : raw);
  } catch (err) {
    return { ok: false, errors: [`FEATURE_FLAGS is not valid JSON: ${err.message}`] };
  }
  if (!Array.isArray(parsed)) {
    return { ok: false, errors: ['FEATURE_FLAGS must be a JSON array of flag definitions.'] };
  }

  const seen = new Set();
  const flags = [];

  parsed.forEach((entry, index) => {
    const where = `FEATURE_FLAGS[${index}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push(`${where} must be an object.`);
      return;
    }

    const { name, enabled, owner, description, expiresAt, targeting } = entry;

    if (typeof name !== 'string' || !FLAG_NAME_RE.test(name)) {
      errors.push(`${where}.name must be a kebab-case string (got ${JSON.stringify(name)}).`);
    } else if (seen.has(name)) {
      errors.push(`${where}.name "${name}" is duplicated.`);
    } else {
      seen.add(name);
    }

    if (typeof enabled !== 'boolean') {
      errors.push(`${where}.enabled must be a boolean.`);
    }

    if (typeof owner !== 'string' || owner.trim() === '') {
      errors.push(`${where}.owner is required (accountable team or person).`);
    }

    if (description !== undefined && typeof description !== 'string') {
      errors.push(`${where}.description must be a string when provided.`);
    }

    if (typeof expiresAt !== 'string' || !ISO_DATE_RE.test(expiresAt)) {
      errors.push(`${where}.expiresAt is required and must be an ISO date (YYYY-MM-DD).`);
    } else {
      const date = new Date(`${expiresAt}T00:00:00Z`);
      if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== expiresAt) {
        errors.push(`${where}.expiresAt "${expiresAt}" is not a valid calendar date.`);
      }
    }

    if (targeting !== undefined) {
      if (!targeting || typeof targeting !== 'object' || Array.isArray(targeting)) {
        errors.push(`${where}.targeting must be an object when provided.`);
      } else {
        const { environments, roles, accounts, percentage } = targeting;
        for (const key of ['environments', 'roles', 'accounts']) {
          if (targeting[key] !== undefined) {
            if (
              !Array.isArray(targeting[key]) ||
              targeting[key].some(v => typeof v !== 'string' || v.trim() === '')
            ) {
              errors.push(`${where}.targeting.${key} must be an array of non-empty strings.`);
            }
          }
        }
        if (percentage !== undefined) {
          if (
            typeof percentage !== 'number' ||
            !Number.isFinite(percentage) ||
            percentage < 0 ||
            percentage > 100
          ) {
            errors.push(`${where}.targeting.percentage must be a number between 0 and 100.`);
          }
        }
      }
    }

    flags.push(entry);
  });

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, flags };
}

/**
 * Deterministic 0..99 bucket for a flag/subject pair, so a given subject
 * consistently lands on the same side of a percentage rollout.
 */
function flagBucket(flagName, subject) {
  const input = `${flagName}:${subject || ''}`;
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 100;
}

/**
 * Evaluate a feature flag for a request context.
 *
 * IMPORTANT: flags gate UI/API *behavior only*. Callers must run
 * authentication, authorization and contract enforcement first; a flag must
 * never be used to skip or weaken those checks.
 *
 * @param {string} name Flag name
 * @param {object} [context]
 * @param {string} [context.account] Stellar account (G...) of the caller
 * @param {string} [context.role] Caller role, e.g. 'admin'
 * @param {string} [context.environment] Override for STELLAR_NETWORK
 * @param {object} [options]
 * @param {object} [options.config] Config object (defaults to loaded config)
 * @param {Date} [options.now] Clock override for tests
 * @returns {boolean}
 */
function isFeatureEnabled(name, context = {}, options = {}) {
  const cfg = options.config || config;
  const now = options.now || new Date();

  // Emergency kill-switch disables every flag.
  if (cfg.FEATURE_FLAGS_KILL_SWITCH) return false;

  const parsed = parseFeatureFlags(cfg.FEATURE_FLAGS);
  if (!parsed.ok) return false;

  const flag = parsed.flags.find(f => f.name === name);
  if (!flag) return false;

  // Expired flags evaluate to false so stale flags cannot linger.
  const today = now.toISOString().slice(0, 10);
  if (typeof flag.expiresAt === 'string' && flag.expiresAt < today) return false;

  if (!flag.enabled) return false;

  const targeting = flag.targeting;
  if (!targeting) return true;

  const environment = context.environment || cfg.STELLAR_NETWORK;
  if (Array.isArray(targeting.environments) && targeting.environments.length > 0) {
    if (!targeting.environments.includes(environment)) return false;
  }

  if (Array.isArray(targeting.roles) && targeting.roles.length > 0) {
    if (!context.role || !targeting.roles.includes(context.role)) return false;
  }

  if (Array.isArray(targeting.accounts) && targeting.accounts.length > 0) {
    if (!context.account || !targeting.accounts.includes(context.account)) return false;
  }

  if (typeof targeting.percentage === 'number') {
    const subject = context.account || context.role || '';
    if (flagBucket(flag.name, subject) >= targeting.percentage) return false;
  }

  return true;
}

module.exports = config;
module.exports.validateEnv = validateEnv;
module.exports.resolveClientIp = resolveClientIp;
module.exports.isTrustedProxy = isTrustedProxy;
module.exports.parseFeatureFlags = parseFeatureFlags;
module.exports.isFeatureEnabled = isFeatureEnabled;