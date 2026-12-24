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
  // Long-lived signing secrets (#198). These are only required when
  // SIGNING_BACKEND='env'. In 'kms' mode, signing is delegated to a managed
  // key that never leaves the KMS boundary, so ADMIN_SECRET_KEY and
  // ISSUER_SECRET_KEY are not required (and should not be provisioned).
  ADMIN_SECRET_KEY: z
    .string()
    .min(1)
    .refine(v => v.startsWith('S'), {
      message: 'ADMIN_SECRET_KEY must start with S',
    })
    .optional(),
  ISSUER_SECRET_KEY: z
    .string()
    .min(1)
    .refine(v => v.startsWith('S'), {
      message: 'ISSUER_SECRET_KEY must start with S',
    })
    .optional(),
  SEP10_SERVER_KEY: z.string().min(1),
  JWT_SECRET: z.string().min(1),

  // Managed signing (#198)
  // 'env' = sign with long-lived secrets from the environment (legacy default).
  // 'kms' = sign via a managed KMS key; the private key is never exported.
  SIGNING_BACKEND: z.enum(['env', 'kms']).default('env'),
  // Identifier of the managed signing key (required when SIGNING_BACKEND='kms').
  AWS_KMS_SIGNING_KEY_ID: z.string().min(1).optional(),
  // Region hosting the managed signing key (required when SIGNING_BACKEND='kms').
  AWS_KMS_REGION: z.string().min(1).optional(),
  // When true, signing authorization must be recorded in the audit log before
  // a signature is produced; startup fails if audit logging is unavailable.
  SIGNING_AUTH_AUDIT_REQUIRED: z.coerce.boolean().default(false),
  PORT: z.coerce.number().int().positive().default(4000),
  // Comma-separated list of allowed origins, e.g. https://app.example.com,https://admin.example.com
  ALLOWED_ORIGINS: z.string().default('http://localhost:3000'),
  // Whether cross-origin requests may carry credentials (cookies / auth headers).
  // A wildcard origin is never permitted when this is enabled.
  CORS_CREDENTIALS: z
    .string()
    .default('false')
    .transform(v => String(v).trim().toLowerCase() === 'true'),

  // TLS / transport security (#189)
  // Runtime environment: 'production' enables strict TLS enforcement.
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  // Require HTTPS for outbound service/provider URLs. Defaults to true in production.
  TLS_REQUIRE_HTTPS: z
    .string()
    .optional()
    .transform(v => {
      if (v === undefined || v === '') return undefined;
      return String(v).trim().toLowerCase() === 'true';
    }),
  // Path to a PEM CA bundle used to verify outbound TLS connections.
  TLS_CA_CERT_PATH: z.string().optional(),
  // Path to a client certificate/key pair for mutual TLS to internal services.
  TLS_CLIENT_CERT_PATH: z.string().optional(),
  TLS_CLIENT_KEY_PATH: z.string().optional(),
  // Path to the server certificate/key when the process terminates TLS itself.
  TLS_SERVER_CERT_PATH: z.string().optional(),
  TLS_SERVER_KEY_PATH: z.string().optional(),
  // Minimum TLS protocol version accepted for outbound/inbound connections.
  TLS_MIN_VERSION: z.enum(['TLSv1.2', 'TLSv1.3']).default('TLSv1.2'),
  // Extra hostnames permitted to use plain HTTP even when HTTPS is required
  // (e.g. a loopback sidecar). Comma-separated, exact host matches only.
  TLS_INSECURE_HOST_ALLOWLIST: z.string().default(''),
=======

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

  // Security incident logging (#212)
  // Thresholds for emitting privacy-safe security events. Each threshold is the
  // number of matching events within the corresponding sliding window that
  // triggers an alert. Defaults are tuned to tolerate noisy but legitimate
  // usage (e.g. a user retrying a failed login a few times).
  SECURITY_AUTH_FAILURE_THRESHOLD: z.coerce.number().int().positive().default(10),
  SECURITY_AUTH_FAILURE_WINDOW_MS: z.coerce.number().int().positive().default(300000),
  SECURITY_DENIAL_THRESHOLD: z.coerce.number().int().positive().default(20),
  SECURITY_DENIAL_WINDOW_MS: z.coerce.number().int().positive().default(300000),
  SECURITY_MINT_RATE_THRESHOLD: z.coerce.number().int().positive().default(100),
  SECURITY_MINT_RATE_WINDOW_MS: z.coerce.number().int().positive().default(60000),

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

  // SSRF protections (#194)
  // Comma-separated list of hosts (exact or *.suffix wildcards) that outbound
  // webhook/provider requests are allowed to target. Empty = no host allowlist
  // (scheme + address-range checks still apply).
  OUTBOUND_URL_ALLOWED_HOSTS: z.string().default(''),
  // Comma-separated list of schemes permitted for outbound URLs. `http` is
  // only accepted when explicitly listed here.
  OUTBOUND_URL_ALLOWED_SCHEMES: z.string().default('https'),
  // Explicit opt-in to allow private/loopback/link-local targets (e.g. local dev).
  OUTBOUND_URL_ALLOW_PRIVATE: z.coerce.boolean().default(false),
  // Maximum number of redirects followed for outbound requests.
  OUTBOUND_URL_MAX_REDIRECTS: z.coerce.number().int().nonnegative().default(3),
  // Webhook delivery target URL (optional; validated when set).
  WEBHOOK_URL: z.string().optional(),
  // Provider API base URL (optional; validated when set).
  PROVIDER_URL: z.string().optional(),
  // Patient consent policy (#208)
  // Master switch for server-side consent enforcement. When true (default),
  // reads and issuance paths require a valid, non-revoked consent record for
  // any operation the policy marks as consent-gated. Public chain visibility
  // claims (e.g. on-chain proof existence) are never consent-gated.
  CONSENT_ENFORCEMENT_ENABLED: z.coerce.boolean().default(true),
  // How long consent records are cached before re-reading from the store.
  // This is the documented revocation consistency window for consent.
  CONSENT_CACHE_TTL_MS: z.coerce.number().int().nonnegative().default(30000),
  // Default consent scope applied when a record does not specify one.
  // Comma-separated list of operation scopes, e.g. "read:record,issue:record".
  CONSENT_DEFAULT_SCOPES: z
    .string()
    .default('read:record,issue:record')
    .transform(v =>
      v
        .split(',')
        .map(s => s.trim())
        .filter(Boolean)
    ),
  // When true, missing consent is treated as denied for all consent-gated
  // operations (fail-closed). When false, missing consent is allowed but
  // revoked consent is still denied. Defaults to fail-closed.
  CONSENT_FAIL_CLOSED: z.coerce.boolean().default(true),

  // Third-party verifier access (#209)
  // Default per-key request quota within VERIFIER_QUOTA_WINDOW_MS.
  VERIFIER_DEFAULT_QUOTA: z.coerce.number().int().positive().default(1000),
  // Length of the quota window in milliseconds (default: 1 hour).
  VERIFIER_QUOTA_WINDOW_MS: z.coerce.number().int().positive().default(3600000),
  // Comma-separated list of response fields verifiers are allowed to receive.
  // Anything not listed is stripped from verifier responses (minimum necessary).
  VERIFIER_ALLOWED_RESPONSE_FIELDS: z
    .string()
    .default('recordId,status,issuedAt,issuerPublicKey,proofHash')
    .transform(v =>
      v
        .split(',')
        .map(s => s.trim())
        .filter(Boolean)
    ),
  // Maximum lifetime of a verifier API key before it must be rotated, in ms.
  // 0 disables automatic expiry.
  VERIFIER_KEY_MAX_AGE_MS: z.coerce.number().int().nonnegative().default(7776000000),
  // When true, revoked verifier keys are rejected immediately (no cache grace).
  VERIFIER_REVOCATION_STRICT: z.coerce.boolean().default(true),
  // Key inventory (#197): path to a JSON inventory describing Stellar keys by
  // role, environment, custody method and permitted operations. The inventory
  // must never contain secret values.
  KEY_INVENTORY_PATH: z.string().min(1).optional(),
  // Optional inline JSON inventory (used when KEY_INVENTORY_PATH is not set).
  KEY_INVENTORY: z.string().optional(),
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
  // Verifier onboarding sandbox (#226)
  // When enabled, integrators can exercise the API against isolated synthetic
  // records without production credentials.
  SANDBOX_ENABLED: z.coerce.boolean().default(false),
  // Maximum number of synthetic records the sandbox may hold at once.
  SANDBOX_MAX_RECORDS: z.coerce.number().int().positive().default(100),
  // Requests per minute allowed for sandbox credentials.
  SANDBOX_RATE_LIMIT: z.coerce.number().int().positive().default(60),
  // Prefix used to distinguish sandbox credentials from production credentials.
  SANDBOX_API_KEY_PREFIX: z.string().min(1).default('sbx_'),
}).superRefine((val, ctx) => {
  if (val.DEMO_RESET_MODE && val.APP_ENV === 'production') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['DEMO_RESET_MODE'],
      message: 'DEMO_RESET_MODE must not be enabled when APP_ENV=production',
    });
  }
  if (val.DEMO_RESET_MODE && val.STELLAR_NETWORK === 'mainnet') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['DEMO_RESET_MODE'],
      message: 'DEMO_RESET_MODE must not be enabled against STELLAR_NETWORK=mainnet',
    });
  }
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
  if (val.VERIFIER_ALLOWED_RESPONSE_FIELDS.length === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['VERIFIER_ALLOWED_RESPONSE_FIELDS'],
      message: 'must contain at least one allowed response field',
    });
  }
  if (val.CONSENT_DEFAULT_SCOPES.length === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['CONSENT_DEFAULT_SCOPES'],
      message: 'must contain at least one consent scope',
    });
  }
});

// --- SSRF protection helpers (#194) ---

// Address ranges that must never be targeted by outbound requests unless
// explicitly allowed via OUTBOUND_URL_ALLOW_PRIVATE.
const FORBIDDEN_IPV4_RANGES = [
  ['0.0.0.0', 8], // "this" network
  ['10.0.0.0', 8], // RFC1918 private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local (incl. cloud metadata 169.254.169.254)
  ['172.16.0.0', 12], // RFC1918 private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.168.0.0', 16], // RFC1918 private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved
  ['255.255.255.255', 32], // broadcast
];

// Hostnames that resolve to metadata/loopback services and must be blocked.
const FORBIDDEN_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata',
  'metadata.google.internal',
  'instance-data',
  '169.254.169.254',
]);

function ipv4ToInt(ip) {
  const parts = String(ip).split('.');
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

function isForbiddenIpv4(ip) {
  const target = ipv4ToInt(ip);
  if (target === null) return false;
  return FORBIDDEN_IPV4_RANGES.some(([base, bits]) => {
    const baseInt = ipv4ToInt(base);
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (target & mask) === (baseInt & mask);
  });
}

function isForbiddenIpv6(ip) {
  const value = String(ip).toLowerCase().replace(/^\[|\]$/g, '');
  if (value === '::' || value === '::1') return true;
  // Unique local (fc00::/7), link-local (fe80::/10), multicast (ff00::/8)
  if (/^f[cd][0-9a-f]{2}:/.test(value)) return true;
  if (/^fe[89ab][0-9a-f]:/.test(value)) return true;
  if (/^ff[0-9a-f]{2}:/.test(value)) return true;
  // IPv4-mapped addresses (::ffff:a.b.c.d) delegate to the IPv4 checks
  const mapped = value.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isForbiddenIpv4(mapped[1]);
  return false;
}

/**
 * Determine whether an IP literal targets a private, loopback, link-local,
 * multicast, or cloud metadata address.
 */
function isForbiddenAddress(ip) {
  const value = normalizeIp(ip);
  if (!value) return false;
  if (value.includes(':')) return isForbiddenIpv6(value);
  return isForbiddenIpv4(value);
}

function parseHostAllowlist(raw) {
  return String(raw || '')
    .split(',')
    .map(h => h.trim().toLowerCase())
    .filter(Boolean);
}

function parseSchemeAllowlist(raw) {
  return String(raw || '')
    .split(',')
    .map(s => s.trim().toLowerCase().replace(/:$/, ''))
    .filter(Boolean);
}

function hostAllowed(hostname, allowlist) {
  if (allowlist.length === 0) return true;
  const host = hostname.toLowerCase();
  return allowlist.some(entry => {
    if (entry.startsWith('*.')) {
      const suffix = entry.slice(1); // ".example.com"
      return host.endsWith(suffix) && host.length > suffix.length;
    }
    return host === entry;
  });
}

/**
 * Validate a user-controlled outbound URL against SSRF protections.
 *
 * @param {string} rawUrl
 * @param {object} [options]
 * @param {string[]} [options.allowedSchemes]
 * @param {string[]} [options.allowedHosts]
 * @param {boolean} [options.allowPrivate]
 * @returns {{ ok: boolean, url?: URL, reason?: string }}
 */
function validateOutboundUrl(rawUrl, options = {}) {
  const allowedSchemes = options.allowedSchemes || ['https'];
  const allowedHosts = options.allowedHosts || [];
  const allowPrivate = options.allowPrivate === true;

  let parsed;
  try {
    parsed = new URL(String(rawUrl));
  } catch {
    return { ok: false, reason: 'is not a valid URL' };
  }

  const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
  if (!allowedSchemes.includes(scheme)) {
    return {
      ok: false,
      reason: `uses scheme "${scheme}" which is not allowed (allowed: ${allowedSchemes.join(', ')})`,
    };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'must not contain embedded credentials' };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname) {
    return { ok: false, reason: 'must include a hostname' };
  }

  if (!hostAllowed(hostname, allowedHosts)) {
    return {
      ok: false,
      reason: `host "${hostname}" is not in the allowlist (${allowedHosts.join(', ')})`,
    };
  }

  if (!allowPrivate) {
    if (FORBIDDEN_HOSTNAMES.has(hostname)) {
      return { ok: false, reason: `host "${hostname}" is a forbidden internal/metadata host` };
    }
    if (isForbiddenAddress(hostname)) {
      return { ok: false, reason: `host "${hostname}" resolves to a forbidden address range` };
    }
  }

  return { ok: true, url: parsed };
}

/**
 * Resolver hook for DNS rebinding protection. Resolves a hostname and rejects
 * the request if any returned address falls in a forbidden range.
 *
 * @param {string} hostname
 * @param {object} [options]
 * @param {Function} [options.lookup] async (hostname) => string[] (defaults to dns.lookup)
 * @param {boolean} [options.allowPrivate]
 * @returns {Promise<{ ok: boolean, addresses?: string[], reason?: string }>}
 */
async function resolveAndValidateHost(hostname, options = {}) {
  const allowPrivate = options.allowPrivate === true;
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return { ok: false, reason: 'hostname is required' };

  if (!allowPrivate && FORBIDDEN_HOSTNAMES.has(host)) {
    return { ok: false, reason: `host "${host}" is a forbidden internal/metadata host` };
  }

  // IP literals do not need DNS resolution.
  if (ipv4ToInt(host) !== null || host.includes(':')) {
    if (!allowPrivate && isForbiddenAddress(host)) {
      return { ok: false, reason: `host "${host}" is in a forbidden address range` };
    }
    return { ok: true, addresses: [host] };
  }

  const lookup = options.lookup || defaultLookup;
  let addresses;
  try {
    addresses = await lookup(host);
  } catch (err) {
    return { ok: false, reason: `DNS resolution failed for "${host}": ${err.message}` };
  }
  if (!Array.isArray(addresses) || addresses.length === 0) {
    return { ok: false, reason: `DNS resolution returned no addresses for "${host}"` };
  }
  if (!allowPrivate) {
    for (const addr of addresses) {
      if (isForbiddenAddress(addr)) {
        return {
          ok: false,
          reason: `host "${host}" resolves to forbidden address "${addr}"`,
        };
      }
    }
  }
  return { ok: true, addresses };
}

function defaultLookup(hostname) {
  // Lazy require so config loading does not pull in dns unnecessarily.
  // eslint-disable-next-line global-require
  const dns = require('dns');
  return new Promise((resolve, reject) => {
    dns.lookup(hostname, { all: true }, (err, records) => {
      if (err) return reject(err);
      resolve((records || []).map(r => r.address));
    });
  });
}

/**
 * Validate a redirect target against the same SSRF policy as the initial URL.
 * Redirects to disallowed schemes/hosts/addresses are rejected.
 */
function validateRedirectTarget(location, options = {}) {
  return validateOutboundUrl(location, options);
}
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
  if (val.SIGNING_BACKEND === 'kms') {
    if (!val.AWS_KMS_SIGNING_KEY_ID) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['AWS_KMS_SIGNING_KEY_ID'],
        message: 'is required when SIGNING_BACKEND is "kms"',
      });
    }
    if (!val.AWS_KMS_REGION) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['AWS_KMS_REGION'],
        message: 'is required when SIGNING_BACKEND is "kms"',
      });
    }
  } else {
    // 'env' backend: long-lived signing secrets are required.
    if (!val.ADMIN_SECRET_KEY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ADMIN_SECRET_KEY'],
        message: 'is required when SIGNING_BACKEND is "env"',
      });
    }
    if (!val.ISSUER_SECRET_KEY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ISSUER_SECRET_KEY'],
        message: 'is required when SIGNING_BACKEND is "env"',
      });
    }
  }
=======
  // Certificate validation must never be disabled via ordinary runtime config.
  const rejectUnauthorized = String(process.env.NODE_TLS_REJECT_UNAUTHORIZED ?? '').trim();
  if (rejectUnauthorized === '0') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['NODE_TLS_REJECT_UNAUTHORIZED'],
      message:
        'NODE_TLS_REJECT_UNAUTHORIZED=0 is not permitted; certificate validation cannot be disabled.',
    });
  }
  if (val.TLS_CLIENT_CERT_PATH && !val.TLS_CLIENT_KEY_PATH) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['TLS_CLIENT_KEY_PATH'],
      message: 'is required when TLS_CLIENT_CERT_PATH is set',
    });
  }
  if (val.TLS_CLIENT_KEY_PATH && !val.TLS_CLIENT_CERT_PATH) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['TLS_CLIENT_CERT_PATH'],
      message: 'is required when TLS_CLIENT_KEY_PATH is set',
    });
  }
  if (val.TLS_SERVER_CERT_PATH && !val.TLS_SERVER_KEY_PATH) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['TLS_SERVER_KEY_PATH'],
      message: 'is required when TLS_SERVER_CERT_PATH is set',
    });
  }
  if (val.TLS_SERVER_KEY_PATH && !val.TLS_SERVER_CERT_PATH) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['TLS_SERVER_CERT_PATH'],
      message: 'is required when TLS_SERVER_KEY_PATH is set',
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
  ANOMALY_THRESHOLD: [1, 100000000],
  ANOMALY_WINDOW_MS: [1000, 86400000],
  ANOMALY_REVIEW_EVIDENCE_MAX_ITEMS: [1, 1000],
  ANOMALY_REVIEW_EVIDENCE_MAX_BYTES: [256, 1048576],
  VERIFIER_DEFAULT_QUOTA: [1, 1000000],
  VERIFIER_QUOTA_WINDOW_MS: [1000, 86400000],
  CONSENT_CACHE_TTL_MS: [0, 3600000],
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
  SANDBOX_MAX_RECORDS: [1, 10000],
  SANDBOX_RATE_LIMIT: [1, 10000],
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
  if (cfg.ADMIN_SECRET_KEY && cfg.ADMIN_SECRET_KEY === cfg.SEP10_SERVER_KEY) {
    errors.push('ADMIN_SECRET_KEY and SEP10_SERVER_KEY must be distinct keys.');
  }
  if (cfg.ISSUER_SECRET_KEY && cfg.ISSUER_SECRET_KEY === cfg.SEP10_SERVER_KEY) {
    errors.push('ISSUER_SECRET_KEY and SEP10_SERVER_KEY must be distinct keys.');
  }
  if (
    cfg.ADMIN_SECRET_KEY &&
    cfg.ISSUER_SECRET_KEY &&
    cfg.ADMIN_SECRET_KEY === cfg.ISSUER_SECRET_KEY
  ) {
    errors.push('ADMIN_SECRET_KEY and ISSUER_SECRET_KEY must be distinct keys.');
  }
  if (
    cfg.JWT_SECRET === cfg.ADMIN_SECRET_KEY ||
    cfg.JWT_SECRET === cfg.ISSUER_SECRET_KEY ||
    cfg.JWT_SECRET === cfg.SEP10_SERVER_KEY
  ) {
    errors.push(
      'JWT_SECRET must not reuse ADMIN_SECRET_KEY, ISSUER_SECRET_KEY or SEP10_SERVER_KEY.'
    );
  }

  // --- Managed signing (#198) ---
  if (cfg.SIGNING_BACKEND === 'kms') {
    if (!cfg.AWS_KMS_SIGNING_KEY_ID) {
      errors.push('AWS_KMS_SIGNING_KEY_ID is required when SIGNING_BACKEND="kms".');
    }
    if (!cfg.AWS_KMS_REGION) {
      errors.push('AWS_KMS_REGION is required when SIGNING_BACKEND="kms".');
    }
    if (cfg.ADMIN_SECRET_KEY || cfg.ISSUER_SECRET_KEY) {
      errors.push(
        'ADMIN_SECRET_KEY/ISSUER_SECRET_KEY must not be set when SIGNING_BACKEND="kms"; ' +
          'remove the long-lived signing secrets.'
      );
    }
  }

  // --- Demo reset / production isolation (#219) ---
  const isProduction =
    cfg.APP_ENV === 'production' || cfg.STELLAR_NETWORK === 'mainnet';
  if (cfg.DEMO_RESET_MODE && isProduction) {
    errors.push(
      'DEMO_RESET_MODE cannot be enabled in a production context ' +
        `(APP_ENV="${cfg.APP_ENV}", STELLAR_NETWORK="${cfg.STELLAR_NETWORK}").`
    );
  }
  if (cfg.DEMO_RESET_MODE) {
    const fingerprints = String(cfg.PRODUCTION_KEY_FINGERPRINTS || '')
      .split(',')
      .map(f => f.trim().toLowerCase())
      .filter(Boolean);
    if (fingerprints.length > 0) {
      const crypto = require('crypto');
      const secrets = {
        ADMIN_SECRET_KEY: cfg.ADMIN_SECRET_KEY,
        SEP10_SERVER_KEY: cfg.SEP10_SERVER_KEY,
        JWT_SECRET: cfg.JWT_SECRET,
        AUDIT_LOG_INTEGRITY_KEY: cfg.AUDIT_LOG_INTEGRITY_KEY,
      };
      for (const [name, value] of Object.entries(secrets)) {
        if (!value) continue;
        const digest = crypto.createHash('sha256').update(String(value)).digest('hex');
        if (fingerprints.includes(digest)) {
          errors.push(
            `${name} matches a configured PRODUCTION_KEY_FINGERPRINTS entry; ` +
              'production keys must never be reused in a demo reset.'
          );
        }
      }
    }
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

  // --- ALLOWED_ORIGINS entries must be valid origins (#190) ---
  const origins = String(cfg.ALLOWED_ORIGINS || '')
    .split(',')
    .map(o => o.trim())
    .filter(Boolean);
  if (origins.length === 0) {
    errors.push('ALLOWED_ORIGINS must contain at least one origin.');
  }
  for (const origin of origins) {
    if (origin === '*') {
      if (cfg.CORS_CREDENTIALS) {
        errors.push(
          'ALLOWED_ORIGINS must not contain a wildcard ("*") when CORS_CREDENTIALS is enabled.'
        );
      }
      continue;
    }
    let parsed;
    try {
      parsed = new URL(origin);
    } catch {
      errors.push(`ALLOWED_ORIGINS entry "${origin}" is not a valid URL.`);
      continue;
    }
    if (parsed.origin !== origin.replace(/\/$/, '')) {
      errors.push(
        `ALLOWED_ORIGINS entry "${origin}" must be a bare origin (scheme://host[:port]) with no path, query or fragment.`
      );
    }
    if (cfg.NODE_ENV === 'production' && parsed.protocol !== 'https:') {
      errors.push(
        `ALLOWED_ORIGINS entry "${origin}" must use https in production.`
      );
    }
  }

  // --- TLS enforcement (#189) ---
  const rejectUnauthorized = String(process.env.NODE_TLS_REJECT_UNAUTHORIZED ?? '').trim();
  if (rejectUnauthorized === '0') {
    errors.push(
      'NODE_TLS_REJECT_UNAUTHORIZED=0 is not permitted; certificate validation cannot be disabled.'
    );
  }

  const requireHttps =
    cfg.TLS_REQUIRE_HTTPS !== undefined ? cfg.TLS_REQUIRE_HTTPS : cfg.NODE_ENV === 'production';
  if (requireHttps) {
    const insecureAllowlist = String(cfg.TLS_INSECURE_HOST_ALLOWLIST || '')
      .split(',')
      .map(h => h.trim().toLowerCase())
      .filter(Boolean);
    for (const key of ['HORIZON_URL', 'SOROBAN_RPC_URL', 'NONCE_STORE_REDIS_URL', 'DATABASE_URL']) {
      const value = cfg[key];
      if (!value) continue;
      let parsed;
      try {
        parsed = new URL(value);
      } catch {
        continue;
      }
      if (parsed.protocol === 'https:' || parsed.protocol === 'rediss:') continue;
      if (insecureAllowlist.includes(parsed.hostname.toLowerCase())) continue;
      errors.push(
        `${key} must use a TLS-protected scheme (https:// or rediss://) when HTTPS is required; got "${parsed.protocol}".`
      );
    }
  }

  for (const key of ['TLS_CA_CERT_PATH', 'TLS_CLIENT_CERT_PATH', 'TLS_CLIENT_KEY_PATH', 'TLS_SERVER_CERT_PATH', 'TLS_SERVER_KEY_PATH']) {
    const value = cfg[key];
    if (value && !fs.existsSync(value)) {
      errors.push(`${key} points to a file that does not exist: "${value}".`);
    }
  }

  // --- SSRF-safe outbound URL configuration (#194) ---
  const outboundOptions = {
    allowedSchemes: parseSchemeAllowlist(cfg.OUTBOUND_URL_ALLOWED_SCHEMES),
    allowedHosts: parseHostAllowlist(cfg.OUTBOUND_URL_ALLOWED_HOSTS),
    allowPrivate: cfg.OUTBOUND_URL_ALLOW_PRIVATE === true,
  };
  if (outboundOptions.allowedSchemes.length === 0) {
    errors.push('OUTBOUND_URL_ALLOWED_SCHEMES must list at least one scheme.');
  }
  for (const key of ['WEBHOOK_URL', 'PROVIDER_URL']) {
    if (cfg[key]) {
      const check = validateOutboundUrl(cfg[key], outboundOptions);
      if (!check.ok) {
        errors.push(`${key}="${cfg[key]}" ${check.reason}.`);
      }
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

  // --- Verifier response field allowlist sanity ---
  const allowedFields = Array.isArray(cfg.VERIFIER_ALLOWED_RESPONSE_FIELDS)
    ? cfg.VERIFIER_ALLOWED_RESPONSE_FIELDS
    : [];
  if (allowedFields.length === 0) {
    errors.push('VERIFIER_ALLOWED_RESPONSE_FIELDS must contain at least one field.');
  }
  const duplicateFields = allowedFields.filter((f, i) => allowedFields.indexOf(f) !== i);
  if (duplicateFields.length > 0) {
    errors.push(
      `VERIFIER_ALLOWED_RESPONSE_FIELDS contains duplicate entries: ${[...new Set(duplicateFields)].join(', ')}.`
    );
  }

  // --- Consent policy sanity ---
  const consentScopes = Array.isArray(cfg.CONSENT_DEFAULT_SCOPES)
    ? cfg.CONSENT_DEFAULT_SCOPES
    : [];
  if (consentScopes.length === 0) {
    errors.push('CONSENT_DEFAULT_SCOPES must contain at least one scope.');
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
    try {
      return { ok: true, config: validateConfig(result.data) };
    } catch (err) {
      return {
        ok: false,
        error: {
          code: 'CONFIG_INVALID',
          message: err.message,
          issues: [],
        },
      };
    }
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

/**
 * Whether the current configuration represents a production context.
 * Fails closed: anything ambiguous is treated as production.
 */
function isProductionContext(cfg = config) {
  if (!cfg) return true;
  if (cfg.APP_ENV === 'production') return true;
  if (cfg.STELLAR_NETWORK === 'mainnet') return true;
  return false;
}

/**
 * Whether the safe demo reset mode is active. Always false in production.
 */
function isDemoResetMode(cfg = config) {
  if (!cfg) return false;
  if (isProductionContext(cfg)) return false;
  return cfg.DEMO_RESET_MODE === true;
}
 * Security incident alert thresholds (#212).
 *
 * Exposed as a structured object so the security-event emitter and monitoring
 * alerts can consume the validated values without re-reading process.env.
 */
const securityAlertThresholds = Object.freeze({
  authFailure: Object.freeze({
    threshold: config.SECURITY_AUTH_FAILURE_THRESHOLD,
    windowMs: config.SECURITY_AUTH_FAILURE_WINDOW_MS,
  }),
  authorizationDenial: Object.freeze({
    threshold: config.SECURITY_DENIAL_THRESHOLD,
    windowMs: config.SECURITY_DENIAL_WINDOW_MS,
  }),
  mintRate: Object.freeze({
    threshold: config.SECURITY_MINT_RATE_THRESHOLD,
    windowMs: config.SECURITY_MINT_RATE_WINDOW_MS,
  }),
});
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

 * Determine whether a credential belongs to the sandbox rather than production.
 * Sandbox credentials carry the configured prefix (default `sbx_`).
 *
 * @param {string} credential
 * @param {string} [prefix] Override for config.SANDBOX_API_KEY_PREFIX
 * @returns {boolean}
 */
function isSandboxCredential(credential, prefix = config.SANDBOX_API_KEY_PREFIX) {
  if (typeof credential !== 'string' || credential.length === 0) return false;
  if (typeof prefix !== 'string' || prefix.length === 0) return false;
  return credential.startsWith(prefix);
}

/**
 * Sandbox settings exported for routes and middleware.
 */
const sandbox = Object.freeze({
  enabled: config.SANDBOX_ENABLED,
  maxRecords: config.SANDBOX_MAX_RECORDS,
  rateLimit: config.SANDBOX_RATE_LIMIT,
  apiKeyPrefix: config.SANDBOX_API_KEY_PREFIX,
});

 * Build the TLS options used for outbound service/provider calls.
 * Certificate validation is always enabled; there is no configuration path
 * that can turn it off.
 *
 * @param {object} [cfg=config]
 * @returns {object} Node.js tls.connect / https.request options
 */
function getTlsOptions(cfg = config) {
  const options = {
    rejectUnauthorized: true,
    minVersion: cfg.TLS_MIN_VERSION || 'TLSv1.2',
  };
  if (cfg.TLS_CA_CERT_PATH) {
    options.ca = fs.readFileSync(cfg.TLS_CA_CERT_PATH);
  }
  if (cfg.TLS_CLIENT_CERT_PATH && cfg.TLS_CLIENT_KEY_PATH) {
    options.cert = fs.readFileSync(cfg.TLS_CLIENT_CERT_PATH);
    options.key = fs.readFileSync(cfg.TLS_CLIENT_KEY_PATH);
  }
  return options;
}

/**
 * Parse the configured CORS allowlist into a normalised array of origins.
 *
 * @param {object} [cfg=config]
 * @returns {string[]}
 */
function getAllowedOrigins(cfg = config) {
  return String(cfg.ALLOWED_ORIGINS || '')
    .split(',')
    .map(o => o.trim())
    .filter(Boolean);
}

module.exports = config;
module.exports.validateEnv = validateEnv;
module.exports.resolveClientIp = resolveClientIp;
module.exports.isTrustedProxy = isTrustedProxy;
module.exports.validateOutboundUrl = validateOutboundUrl;
module.exports.validateRedirectTarget = validateRedirectTarget;
module.exports.resolveAndValidateHost = resolveAndValidateHost;
module.exports.isForbiddenAddress = isForbiddenAddress;
module.exports.FORBIDDEN_IPV4_RANGES = FORBIDDEN_IPV4_RANGES;
module.exports.FORBIDDEN_HOSTNAMES = FORBIDDEN_HOSTNAMES;
module.exports.validateConfig = validateConfig;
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
module.exports.securityAlertThresholds = securityAlertThresholds;
module.exports.parseFeatureFlags = parseFeatureFlags;
module.exports.isFeatureEnabled = isFeatureEnabled;
module.exports.isSandboxCredential = isSandboxCredential;
module.exports.sandbox = sandbox;
module.exports.getTlsOptions = getTlsOptions;
module.exports.getAllowedOrigins = getAllowedOrigins;
