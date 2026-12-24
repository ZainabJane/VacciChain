require('dotenv').config();
const { initializeSecrets } = require('./secrets');
const config = require('./config');
const express = require('express');
const cors = require('cors');
const swaggerUi = require('swagger-ui-express');
const logger = require('./logger');
const { initDb } = require('./indexer/db');
const { startPoller, stopPoller, getPollerStatus } = require('./indexer/poller');
const swaggerSpec = require('./swagger');
const { getJobStatus } = require('./jobs/status');

const authRoutes = require('./routes/auth');
const vaccinationRoutes = require('./routes/vaccination');
const verifyRoutes = require('./routes/verify');
const adminRoutes = require('./routes/admin');
const eventsRoutes = require('./routes/events');
const patientRoutes = require('./routes/patient');
const consentRoutes = require('./routes/consent');
const onboardingRoutes = require('./routes/onboarding');
const sandboxRoutes = require('./routes/sandbox');
const credentialsRoutes = require('./routes/credentials');
const analyticsProxyRoutes = require('./routes/analyticsProxy');
const feedbackRoutes = require('./routes/feedback');
const apiVersion = require('./middleware/apiVersion');
const securityHeaders = require('./middleware/securityHeaders');
const { getRpcServer } = require('./stellar/soroban');
const { getHealthStatus, getReadinessStatus, startHealthProbe } = require('./health');
const { getDbReadiness } = require('./indexer/db');
const { getLivenessStatus } = require('./health');

const requestId = require('./middleware/requestId');
const { sanitizeInputs } = require('./middleware/sanitize');
const errorHandler = require('./middleware/errorHandler');
const { onboardingLimiter, batchVerifyLimiter, sandboxLimiter, credentialLimiter } = require('./middleware/rateLimit');
const idempotency = require('./middleware/idempotency');
const auditLog = require('./middleware/auditLog');
const auditAccess = require('./middleware/auditAccess');
const { emitSecuritySignal, configureSecuritySignalLogger } = require('./security/signal');

// Configure the operational security signal logger so denied audit access
// (and other security-relevant events) are emitted as structured signals.
configureSecuritySignalLogger(logger);
const telemetryContext = require('./middleware/telemetryContext');
const { redactTelemetry } = require('./telemetry/redaction');
const { initFeatureFlags, featureFlags } = require('./featureFlags');

const app = express();
// Trust only the configured number of proxy hops so client identity (and thus
// rate-limit keys) cannot be spoofed via forwarding headers.
app.set('trust proxy', config.TRUST_PROXY);
// CORS allowlist is validated at startup by config (see config/index.js).
// Never falls back to a wildcard; credentialed access is only granted to
// explicitly configured origins.
const allowedOrigins = config.ALLOWED_ORIGINS;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Determine whether a request's Origin (or, when absent, Referer) matches the
 * configured allowlist. Requests with neither header are treated as
 * non-browser clients and are not subject to CSRF checks.
 *
 * @param {import('express').Request} req
 * @returns {{ trusted: boolean, origin: string | null }}
 */
function checkRequestOrigin(req) {
  const originHeader = req.headers.origin;
  if (originHeader) {
    return { trusted: allowedOrigins.includes(originHeader), origin: originHeader };
  }
  const referer = req.headers.referer;
  if (referer) {
    try {
      const parsed = new URL(referer);
      const origin = parsed.origin;
      return { trusted: allowedOrigins.includes(origin), origin };
    } catch (_err) {
      // Malformed Referer — treat as untrusted.
      return { trusted: false, origin: referer };
    }
  }
  return { trusted: true, origin: null };
}

/**
 * CSRF protection for state-changing requests. Authentication state is
 * bearer-token based (Authorization header), which browsers do not attach
 * automatically cross-site; this middleware adds defense-in-depth by
 * rejecting state-changing requests whose Origin/Referer is not allowlisted.
 */
function csrfProtection(req, res, next) {
  if (SAFE_METHODS.has(req.method)) return next();
  const { trusted, origin } = checkRequestOrigin(req);
  if (!trusted) {
    logger.warn('Rejected state-changing request from untrusted origin', {
      requestId: req.requestId,
      method: req.method,
      route: req.path,
      origin,
    });
    return res.status(403).json({
      error: 'Forbidden',
      message: 'Request origin is not allowed',
    });
  }
  return next();
}

// Initialize server-side feature-flag policy (ownership, targeting, expiry,
// emergency-disable). Flags are evaluated only after authentication and
// authorization middleware have run, so they can never bypass backend
// authorization or contract enforcement.
initFeatureFlags();

// --- Graceful shutdown / in-flight request tracking -------------------------
const DEFAULT_DRAIN_TIMEOUT_MS = 10000;

let shuttingDown = false;
let inFlightRequests = 0;
let drainResolve = null;
let drainPromise = null;

/**
 * Begin draining: reject new requests with 503 and resolve once all in-flight
 * requests have completed or the timeout expires.
 *
 * @param {number} [timeoutMs] - Maximum time to wait for in-flight requests.
 * @returns {Promise<{drained: boolean, remaining: number}>}
 */
function beginDrain(timeoutMs = DEFAULT_DRAIN_TIMEOUT_MS) {
  if (drainPromise) return drainPromise;

  shuttingDown = true;
  logger.info('Draining in-flight requests...', { inFlight: inFlightRequests, timeoutMs });

  drainPromise = new Promise((resolve) => {
    let settled = false;
    const finish = (drained) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      drainResolve = null;
      resolve({ drained, remaining: inFlightRequests });
    };

    const timer = setTimeout(() => {
      logger.warn('Drain timeout reached; remaining requests will be terminated', {
        remaining: inFlightRequests,
      });
      finish(false);
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();

    drainResolve = () => {
      if (inFlightRequests === 0) finish(true);
    };

    // Nothing in flight — resolve immediately.
    if (inFlightRequests === 0) finish(true);
  });

  return drainPromise;
}

/** Whether the app is currently draining / shutting down. */
function isShuttingDown() {
  return shuttingDown;
}

// Registered early so every request (including rejected ones) is accounted for.
// Security headers are applied before the drain check so that even 503
// responses emitted while shutting down carry the full header set.
app.use(securityHeaders);
app.use((req, res, next) => {
  if (shuttingDown) {
    res.setHeader('Connection', 'close');
    res.setHeader('Retry-After', '5');
    return res.status(503).json({ error: 'Service Unavailable', message: 'Server is shutting down' });
  }

  inFlightRequests += 1;
  let finished = false;
  const onDone = () => {
    if (finished) return;
    finished = true;
    inFlightRequests -= 1;
    if (drainResolve) drainResolve();
  };

  res.on('finish', onDone);
  res.on('close', onDone);

  next();
});
// ---------------------------------------------------------------------------

app.use(cors({
  exposedHeaders: ['API-Version', 'Deprecation', 'Link', 'Sunset'],
  origin: (origin, callback) => {
    // Allow requests with no origin (like mobile apps or curl requests).
    // Only explicitly allowlisted origins are reflected; never a wildcard.
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(null, false);
    }
  },
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Authorization', 'Content-Type'],
  credentials: true,
  optionsSuccessStatus: 204,
}));
// Security headers (CSP, HSTS, framing, MIME sniffing, referrer policy) are applied
// globally here, before any route or error handler, so every response — including
// 404s and 500s — carries the policy. Do not duplicate header logic elsewhere.
app.use(securityHeaders);
app.use(csrfProtection);
app.use(express.json({ limit: config.BODY_LIMIT }));
// Request ID must be assigned before audit logging so every audit entry
// can be correlated with the originating request. It also establishes the
// AsyncLocalStorage context that security events and telemetry rely on.
app.use(requestId);
// Attach sanitized/pseudonymized request metadata (no raw wallet addresses,
// tokens, or vaccination fields) for downstream telemetry and security events.
app.use(telemetryContext);
// Sanitize all string inputs at the API boundary (strips HTML tags, control chars, null bytes)
app.use(sanitizeInputs);
// Tamper-evident audit logging for issuer actions (mint, revoke, consent,
// administrative changes). Records actor, request ID, outcome, timestamp.
app.use(auditLog);

app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    // logger redacts sensitive headers/fields before emitting the record.
    // Telemetry redaction additionally strips wallet addresses, tokens and
    // vaccination fields from the emitted payload.
    logger.info('request', redactTelemetry({
      requestId: req.requestId,
      method: req.method,
      route: req.path,
      statusCode: res.statusCode,
      durationMs: Date.now() - start,
      headers: req.headers,
    }));
  });
  next();
});

// Audit access controls: every audit-related path (reads, exports, integrity
// verification, and any write attempts) is gated behind the audit-access
// middleware. Unauthorized reads/writes are blocked and emit an operational
// security signal. No public route exposes audit records.
app.use(
  ['/v1/audit', '/audit', '/v1/admin/audit', '/admin/audit'],
  auditAccess,
  (req, res) => {
    // Reaching this handler means the request was authorized by auditAccess.
    // Audit records are only served through the dedicated, access-controlled
    // audit routes; anything else is rejected rather than falling through to
    // a generic handler.
    if (req.auditAccess && req.auditAccess.authorized) {
      return res.status(404).json({ error: 'Not Found', message: 'Audit resource not found' });
    }
    emitSecuritySignal('audit_access_denied', {
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      reason: 'unauthorized_audit_access',
    });
    return res.status(403).json({ error: 'Forbidden', message: 'Audit access denied' });
  }
);

// v1 routes — all API endpoints are versioned under /v1/
const v1 = express.Router();
v1.use(apiVersion);
v1.use('/vaccination/issue', idempotency);
v1.use('/auth', authRoutes);
v1.use('/vaccination', vaccinationRoutes);
v1.use('/verify', verifyRoutes);
v1.use('/admin', adminRoutes);
v1.use('/patient', patientRoutes);
v1.use('/patient', consentRoutes);
v1.use('/events', eventsRoutes);
v1.use('/onboarding', onboardingLimiter, onboardingRoutes);
v1.use('/sandbox', sandboxLimiter, sandboxRoutes);
v1.use('/credentials', credentialLimiter, credentialsRoutes);
v1.use('/verify/batch', batchVerifyLimiter);
v1.use('/analytics', analyticsProxyRoutes);
// Accessibility feedback channel: categorized reports that can be triaged and
// linked to remediation issues. The route warns users not to include
// credentials or patient data. Feature-flag gated for staged rollout.
v1.use('/feedback', featureFlags.middleware('accessibility_feedback'), feedbackRoutes);
app.use('/v1', v1);

// Legacy unversioned routes: 308 (method, body and query string preserved) to /v1.
// No handlers are mounted here, so both forms always reach the same code.
// Every unversioned API prefix must be listed; health probes and the Swagger UI
// stay unversioned and are never redirected. See docs/api-routes.md.
const LEGACY_API_PREFIXES = [
  '/auth',
  '/vaccination',
  '/verify',
  '/admin',
  '/patient',
  '/events',
  '/onboarding',
  '/analytics',
];

app.use(LEGACY_API_PREFIXES, apiVersion, (req, res) => {
  const target = `/v1${req.originalUrl}`;
  res.setHeader('Deprecation', 'true');
  res.setHeader('Link', `<${encodeURI(target)}>; rel="successor-version"`);
  res.setHeader('API-Version', '1');
  res.redirect(308, target);
});
// Legacy unversioned routes: 308 (method and body preserved) to /v1. No handlers are
// mounted here, so both forms always reach the same code. See docs/api-routes.md.
app.use(
  ['/auth', '/vaccination', '/verify', '/admin', '/patient', '/events', '/onboarding', '/feedback'],
  ['/auth', '/vaccination', '/verify', '/admin', '/patient', '/events', '/onboarding', '/sandbox', '/credentials'],
  apiVersion,
  (req, res) => {
    const target = `/v1${req.originalUrl}`;
    res.setHeader('Deprecation', 'true');
    res.setHeader('Link', `<${encodeURI(target)}>; rel="successor-version"`);
    res.redirect(308, target);
  }
);

// Observable background job status (indexer poller + offloaded batch verification).
// Heavy work is executed by background workers, never synchronously in handlers.
app.get('/admin/jobs/status', (_req, res) => {
  res.json(getJobStatus({ poller: getPollerStatus() }));
});

// Global error handler — must be registered after all routes.
// Re-assert security headers here so responses produced by the error handler
// (or by middleware that bypassed the normal chain) never lose them.
app.use((req, res, next) => {
  securityHeaders(req, res, () => next());
});
app.use(errorHandler);


/**
 * Liveness probe — reports only whether the process is running.
 * Never depends on the database or RPC, so orchestrators restart
 * crashed processes without cycling on temporary dependency outages.
 *
 * @route GET /health/live
 * @returns {Object} 200 - { status: "ok", uptime }
 */
app.get('/health/live', (_req, res) => {
  res.status(200).json(getLivenessStatus());
});

/**
 * Readiness probe — reports whether required dependencies (database and
 * required RPC) are available. Returns 503 when any dependency is down.
 * Responses contain only status booleans and uptime; no secrets or raw
 * error messages are disclosed.
 *
 * @route GET /health/ready
 * @returns {Object} 200 - { status: "ok", uptime, checks: { database, rpc } }
 * @returns {Object} 503 - { status: "degraded", uptime, checks: { database, rpc } }
 */
app.get('/health/ready', async (_req, res) => {
  const body = await getReadinessStatus();
  res.status(body.status === 'ok' ? 200 : 503).json(body);
});

/**
 * Backwards-compatible alias for the readiness probe.
 *
 * @route GET /health
 * @returns {Object} 200 - { status: "ok", uptime, checks: { database, rpc } }
 * @returns {Object} 503 - { status: "degraded", uptime, checks: { database, rpc } }
 */
app.get('/health', async (_req, res) => {
  const body = getHealthStatus();
  const db = getDbReadiness();
  body.database = { status: db.status, schemaVersion: db.schemaVersion };
  if (db.status !== 'ok') {
    body.status = 'degraded';
  }
  res.status(body.status === 'ok' ? 200 : 503).json(body);
});

/**
 * Readiness check endpoint for ECS container health checks and target groups.
 *
 * Returns 200 only when all dependencies (database, secrets, poller) are ready;
 * otherwise 503 so the task is removed from traffic without masking crashes.
 *
 * @route GET /ready
 * @returns {Object} 200 - { status: "ready", checks: {...} }
 * @returns {Object} 503 - { status: "not_ready", checks: {...} }
 */
app.get('/ready', async (_req, res) => {
  const body = getReadinessStatus();
  res.status(body.status === 'ready' ? 200 : 503).json(body);
});

// Catch-all 404 handler — registered after all routes so unknown paths still
// receive the security header set before the error handler formats the body.
app.use((req, res, next) => {
  const err = new Error('Not Found');
  err.status = 404;
  next(err);
});

if (require.main === module) {
  runStartup()
    .then(() => {
      startHealthProbe();
      const server = app.listen(config.PORT, () => {
        logger.info(`Backend running on port ${config.PORT}`);
      });

      const gracefulShutdown = (signal) => {
        logger.info(`${signal} received. Starting graceful shutdown...`);

        stopPoller();

        server.close(() => {
          logger.info('Http server closed.');
          process.exit(0);
        });

        // Force exit after 10 seconds
        setTimeout(() => {
          logger.error('Could not close connections in time, forcefully shutting down');
          process.exit(1);
        }, 10000);
      };

      process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
      process.on('SIGINT', () => gracefulShutdown('SIGINT'));
    })
    .catch((error) => {
      logger.error('Startup failed', {
        step: error && error.step,
        code: error && error.code,
        message: error && error.message,
      });
      process.exit(1);
    });
}

module.exports = app;
module.exports.beginDrain = beginDrain;
module.exports.isShuttingDown = isShuttingDown;
module.exports.getInFlightCount = () => inFlightRequests;
module.exports.allowedOrigins = allowedOrigins;
module.exports.csrfProtection = csrfProtection;
