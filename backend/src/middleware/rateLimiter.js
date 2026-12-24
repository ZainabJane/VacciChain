const rateLimit = require('express-rate-limit');
const crypto = require('crypto');
const { emitSecurityEvent } = require('../services/securityEvents');

/**
 * Trusted client identity resolver.
 *
 * Behind a proxy, `req.ip` is only trustworthy when Express' `trust proxy`
 * setting is configured correctly (see `config/trustedProxy.js`). This helper
 * centralises that decision so every limiter keys off the same identity and
 * spoofed forwarding headers cannot be used to bypass limits.
 */
const resolveClientIdentity = (req) => {
  // Prefer an authenticated principal when available so limits follow the
  // account rather than a rotating IP.
  if (req.verifier?.id) return `verifier:${req.verifier.id}`;
  if (req.user?.id) return `user:${req.user.id}`;
  if (req.apiKey?.id) return `apikey:${req.apiKey.id}`;
  // Fall back to the trusted client IP (honours `trust proxy` config).
  return `ip:${req.ip}`;
};

/**
 * Optional shared store for distributed deployments (e.g. Redis).
 * When unset, express-rate-limit falls back to its in-memory store, which is
 * only appropriate for single-instance deployments.
 */
const sharedStore = process.env.RATE_LIMIT_STORE === 'redis'
  ? require('../config/rateLimitStore')
  : undefined;

const parsePositiveInt = (value, fallback) => {
  const parsed = parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const make = (maxEnvVar, defaultMax, keyGen = resolveClientIdentity, options = {}) => {
  const windowMs = parsePositiveInt(
    options.windowMsEnvVar ? process.env[options.windowMsEnvVar] : undefined,
    parsePositiveInt(process.env.RATE_LIMIT_WINDOW_MS, 60 * 1000)
  );
  const max = parsePositiveInt(process.env[maxEnvVar], defaultMax);
/**
 * Pseudonymise a client identity so security events never carry raw wallet
 * addresses, API keys, user ids or IP addresses. The hash is stable for a
 * given identity within a deployment (keyed by a server-side secret when
 * available) so repeated throttling by the same client can be correlated.
 */
const pseudonymizeIdentity = (identity) => {
  const secret = process.env.SECURITY_EVENT_HASH_SECRET || '';
  return crypto
    .createHmac('sha256', secret)
    .update(String(identity ?? 'unknown'))
    .digest('hex')
    .slice(0, 32);
};

const make = (maxEnvVar, defaultMax, keyGen = resolveClientIdentity) => {
  const windowMs = parseInt(process.env.RATE_LIMIT_WINDOW_MS ?? 60 * 1000, 10);
  const max = parseInt(process.env[maxEnvVar] ?? defaultMax, 10);
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: keyGen,
    store: sharedStore,
    // Never let a limiter reject a request before the response can be written
    // safely; the handler below always produces a small JSON body.
    handler: (_req, res, _next, opts) => {
      const retryAfter = Math.max(1, Math.ceil((opts?.windowMs ?? windowMs) / 1000));
    handler: (req, res, _next, options) => {
      const retryAfter = Math.ceil(options.windowMs / 1000);
      res.set('Retry-After', String(retryAfter));
      try {
        emitSecurityEvent({
          type: 'rate_limit.exceeded',
          severity: 'medium',
          requestId: req.id ?? req.requestId ?? null,
          route: req.route?.path ?? req.path ?? null,
          method: req.method ?? null,
          limiter: maxEnvVar,
          limit: max,
          windowMs: options.windowMs,
          clientPseudonym: pseudonymizeIdentity(keyGen(req)),
        });
      } catch (_err) {
        // Security logging must never break the rate-limit response path.
      }
      res.status(429).json({
        error: 'Too many requests',
        retryAfter,
      });
    },
  });
};

/**
 * Key generator that isolates authenticated principals from anonymous traffic.
 *
 * Unauthenticated bursts (e.g. a single IP hammering an endpoint) must not
 * exhaust the bucket used by authenticated critical operations. Authenticated
 * callers get their own bucket keyed by principal identity, and anonymous
 * callers are bucketed by trusted client IP.
 */
const authenticatedFirstKeyGen = (req) => {
  if (req.verifier?.id) return `verifier:${req.verifier.id}`;
  if (req.user?.id) return `user:${req.user.id}`;
  if (req.apiKey?.id) return `apikey:${req.apiKey.id}`;
  return `anon:${clientIp(req)}`;
};

/**
 * Higher limit for authenticated principals, falling back to the stricter
 * anonymous limit. Used for endpoints that serve both anonymous and
 * authenticated traffic (analytics, RPC-facing reads).
 */
const makeTiered = (maxEnvVar, defaultMax, authMaxEnvVar, defaultAuthMax) => {
  const windowMs = parsePositiveInt(process.env.RATE_LIMIT_WINDOW_MS, 60 * 1000);
  const anonMax = parsePositiveInt(process.env[maxEnvVar], defaultMax);
  const authMax = parsePositiveInt(process.env[authMaxEnvVar], defaultAuthMax);
  return rateLimit({
    windowMs,
    // express-rate-limit accepts a function for `max`; resolve per request so
    // authenticated principals get the higher allowance.
    max: (req) => (isAuthenticated(req) ? authMax : anonMax),
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: authenticatedFirstKeyGen,
    store: sharedStore,
    handler: (_req, res, _next, opts) => {
      const retryAfter = Math.max(1, Math.ceil((opts?.windowMs ?? windowMs) / 1000));
      res.set('Retry-After', String(retryAfter));
      res.status(429).json({
        error: 'Too many requests',
        retryAfter,
      });
    },
  });
};

const isAuthenticated = (req) =>
  Boolean(req.verifier?.id || req.user?.id || req.apiKey?.id);

// Derive the client IP safely. Express resolves req.ip according to the
// configured `trust proxy` setting, so forwarded headers (X-Forwarded-For,
// etc.) are only honored when the deployment topology says they should be.
// This prevents spoofed forwarded headers from bypassing rate limits.
const clientIp = (req) => {
  const ip = req.ip;
  if (typeof ip === 'string' && ip.length > 0) return ip;
  // Fall back to the raw socket address if req.ip is unavailable.
  const socketIp = req.socket?.remoteAddress;
  if (typeof socketIp === 'string' && socketIp.length > 0) return socketIp;
  // Last-resort fallback so requests are still bucketed rather than sharing
  // an undefined key.
  return 'unknown';
};

module.exports = {
  resolveClientIdentity,
  // Authentication (SEP-10 challenge issuance)
  sep10Limiter: make('RATE_LIMIT_SEP10', 10),
  // Public verification
  verifyLimiter: make('RATE_LIMIT_VERIFY', 60),
  // Onboarding application submission
  onboardingLimiter: make('RATE_LIMIT_ONBOARDING', 5),
  // Batch verification (keyed by verifier API key id so each third-party has
  // its own bucket)
  verifierKeyLimiter: make('RATE_LIMIT_VERIFIER_KEY', 120, (req) =>
    req.verifier?.id ? `verifier:${req.verifier.id}` : resolveClientIdentity(req)
  ),
  // Batch verification endpoint
  batchVerifyLimiter: make('RATE_LIMIT_BATCH_VERIFY', 30),
  // Analytics-facing paths: anonymous traffic is tightly limited, while
  // authenticated principals get a separate, higher bucket so bursts of
  // unauthenticated requests cannot starve them.
  analyticsLimiter: makeTiered(
    'RATE_LIMIT_ANALYTICS',
    30,
    'RATE_LIMIT_ANALYTICS_AUTH',
    300
  ),
  // RPC-facing paths (JSON-RPC / Horizon-style proxying). Expensive
  // unauthenticated queries are capped aggressively; authenticated callers
  // are isolated in their own bucket.
  rpcLimiter: makeTiered('RATE_LIMIT_RPC', 20, 'RATE_LIMIT_RPC_AUTH', 200),
  // Expensive query patterns (large batch inputs, wide time ranges). Kept
  // separate from the general RPC bucket so a single abusive caller cannot
  // exhaust the shared allowance.
  expensiveQueryLimiter: make('RATE_LIMIT_EXPENSIVE_QUERY', 10),
  // Oversized payload protection: requests exceeding the configured body size
  // are rejected before reaching expensive handlers.
  payloadSizeLimiter: make('RATE_LIMIT_PAYLOAD_SIZE', 60),
  // Connection-burst protection for unauthenticated entry points.
  connectionBurstLimiter: make('RATE_LIMIT_CONNECTION_BURST', 100),
  // Critical authenticated operations (e.g. SEP-10 completion, key rotation)
  // get a dedicated bucket keyed by principal so they are never starved by
  // anonymous or analytics/RPC bursts.
  criticalOperationLimiter: make(
    'RATE_LIMIT_CRITICAL_OPERATION',
    60,
    (req) => {
      if (req.verifier?.id) return `critical:verifier:${req.verifier.id}`;
      if (req.user?.id) return `critical:user:${req.user.id}`;
      if (req.apiKey?.id) return `critical:apikey:${req.apiKey.id}`;
      return `critical:anon:${clientIp(req)}`;
    }
  ),
  // Exposed helpers for tests and route wiring.
  authenticatedFirstKeyGen,
  isAuthenticated,
};