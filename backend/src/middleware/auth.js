const jwt = require('jsonwebtoken');
const jwtKeys = require('../jwtKeys');
const { ERROR_CODES, sendError } = require('../errors');
const securityEvents = require('../security/securityEvents');

const REQUIRED_CLAIMS = ['sub', 'role', 'wallet', 'exp'];

// Roles permitted to read or export audit records (#200). Overridable via env
// so deployments can narrow the set without a code change.
const DEFAULT_AUDIT_ACCESS_ROLES = ['admin', 'auditor'];

function getAuditAccessRoles() {
  const configured = process.env.AUDIT_ACCESS_ROLES;
  if (!configured) return DEFAULT_AUDIT_ACCESS_ROLES;
  const roles = configured.split(',').map((r) => r.trim()).filter(Boolean);
  return roles.length ? roles : DEFAULT_AUDIT_ACCESS_ROLES;
}

/**
 * Emit an operational security signal for a denied audit-log access attempt
 * (#200). Never throws: a logging failure must not mask the 403/401 response.
 */
function emitAuditSecuritySignal(req, details = {}) {
  const signal = {
    type: 'audit_access_denied',
    severity: 'warning',
    requestId: req?.requestId || null,
    method: req?.method || null,
    path: req?.originalUrl || req?.url || null,
    actorWallet: req?.user?.wallet || null,
    actorRole: req?.user?.role || null,
    ip: req?.ip || null,
    ...details,
  };
  try {
    const logger = require('../logger');
    if (logger && typeof logger.warn === 'function') {
      logger.warn('security_signal', signal);
    } else if (logger && typeof logger.error === 'function') {
      logger.error('security_signal', signal);
    }
  } catch (_) {
    // Swallow logging errors; the caller still returns the denial response.
  }
  return signal;
}

/**
 * Helper for routes that mutate audit records: emits the security signal for
 * an unauthorized write attempt. Returns the signal for callers that want to
 * include it in a response or test assertion.
 */
function signalUnauthorizedAuditWrite(req, details = {}) {
  return emitAuditSecuritySignal(req, { action: 'write', ...details });
}

/**
 * Network binding (#210): when the deployment pins a Stellar network
 * passphrase, tokens must carry a matching `net` claim so a token minted on
 * one network cannot be replayed against another. Tokens minted from SEP-10
 * verification carry `net` (passphrase) and `acct` (verified account).
 */
function expectedNetworkPassphrase() {
  return process.env.STELLAR_NETWORK_PASSPHRASE || process.env.NETWORK_PASSPHRASE || null;
}

function checkNetworkBinding(decoded) {
  const expected = expectedNetworkPassphrase();
  if (!expected) return null;
  if (!decoded.net) {
    return { status: 401, code: ERROR_CODES.TOKEN_INVALID, message: 'Token is not bound to a network' };
  }
  if (decoded.net !== expected) {
    return { status: 401, code: ERROR_CODES.TOKEN_INVALID, message: 'Token network does not match this deployment' };
  }
  return null;
}

function checkAccountBinding(decoded) {
  if (decoded.acct && decoded.acct !== decoded.wallet) {
    return { status: 401, code: ERROR_CODES.TOKEN_INVALID, message: 'Token account does not match wallet claim' };
  }
  return null;
}

/**
 * Emit a privacy-safe authentication failure event. Only the reason code and
 * request correlation are recorded — never the token, header or claims.
 */
function emitAuthFailure(req, reason) {
  securityEvents.emitAuthFailure(req, reason);
}

/**
 * Emit a repeated-authorization-denial event when the caller has exceeded the
 * configured denial threshold within the configured window.
 */
function emitDenial(req, resource, reason) {
  securityEvents.recordAuthorizationDenial(req, { resource, reason });
}

/**
 * Credential transport (#192): authentication state is carried exclusively in
 * the `Authorization: Bearer <jwt>` header. No cookie is ever read or set by
 * this middleware, so the browser does not attach credentials automatically
 * and classic cookie-based CSRF does not apply to these routes.
 *
 * As defence in depth for state-changing requests, `requireTrustedOrigin`
 * rejects requests whose `Origin` (or, when absent, `Referer`) is not in the
 * configured allowlist. Requests with neither header (e.g. server-to-server
 * clients) are allowed only when they do not carry browser session hints.
 */
function getAllowedOrigins() {
  const raw = process.env.ALLOWED_ORIGINS || process.env.CORS_ORIGIN || '';
  return raw
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
}

function originOf(value) {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch (_) {
    return null;
  }
}

/**
 * Reject state-changing requests coming from an untrusted browser origin.
 * Safe methods (GET/HEAD/OPTIONS) pass through untouched.
 */
function requireTrustedOrigin(req, res, next) {
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return next();

  const allowed = getAllowedOrigins();
  const origin = originOf(req.headers.origin) || originOf(req.headers.referer);

  if (!origin) {
    // No browser origin information: allow non-browser clients (no cookies are
    // used for auth), but refuse if a cookie header is present since that
    // would indicate a credentialed browser flow we do not support.
    if (req.headers.cookie) {
      return sendError(req, res, 403, ERROR_CODES.FORBIDDEN, 'Cross-site request blocked: untrusted origin');
    }
    return next();
  }

  if (allowed.length === 0) {
    // Fail closed when no allowlist is configured and a browser origin is sent.
    return sendError(req, res, 403, ERROR_CODES.FORBIDDEN, 'Cross-site request blocked: origin not allowed');
  }

  if (!allowed.includes(origin)) {
    return sendError(req, res, 403, ERROR_CODES.FORBIDDEN, 'Cross-site request blocked: untrusted origin');
  }
  return next();
}

/**
 * Verify a bearer token against the active keys (#47).
 *
 * The matching `kid` is tried first, then the other active keys so tokens
 * issued before a rotation stay valid during the overlap window. Algorithm,
 * issuer and audience are pinned via `verifyOptions()`, and identity comes
 * only from verified claims: `sub` must equal `wallet`.
 *
 * @returns {{ user: object } | { status: number, code: string, message: string }}
 */
function verifyBearer(req, allowedRoles) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    emitAuthFailure(req, 'missing_authorization_header');
    return { status: 401, code: ERROR_CODES.UNAUTHENTICATED, message: 'Missing authorization header' };
  }
  const token = header.slice(7);

  let preferredKid = null;
  try {
    preferredKid = jwt.decode(token, { complete: true })?.header?.kid || null;
  } catch (_) {
    // malformed — verification below fails
  }

  const keys = jwtKeys.getVerificationKeys();
  const ordered = preferredKid ? [...keys].sort((a) => (a.kid === preferredKid ? -1 : 1)) : keys;
  // Older test doubles of jwtKeys only stub the key getters.
  const options = typeof jwtKeys.verifyOptions === 'function' ? jwtKeys.verifyOptions() : { algorithms: ['HS256'] };

  let decoded = null;
  for (const key of ordered) {
    try {
      decoded = jwt.verify(token, key.secret, options);
      break;
    } catch (_) {
      // try the next active key
    }
  }
  if (!decoded || typeof decoded !== 'object') {
  if (!decoded) {
    emitAuthFailure(req, 'invalid_or_expired_token');
    return { status: 401, code: ERROR_CODES.TOKEN_INVALID, message: 'Invalid or expired token' };
  }

  for (const claim of REQUIRED_CLAIMS) {
    const value = decoded[claim];
    if (typeof value !== 'string' || value.trim() === '') {
    if (!decoded[claim]) {
      emitAuthFailure(req, 'missing_claim');
      return { status: 401, code: ERROR_CODES.TOKEN_INVALID, message: `Missing or empty claim: ${claim}` };
    }
  }
  if (decoded.sub !== decoded.wallet) {
    emitAuthFailure(req, 'subject_wallet_mismatch');
    return { status: 401, code: ERROR_CODES.TOKEN_INVALID, message: 'Token subject does not match wallet claim' };
  }
  const networkError = checkNetworkBinding(decoded);
  if (networkError) return networkError;
  const accountError = checkAccountBinding(decoded);
  if (accountError) return accountError;
  if (!allowedRoles.includes(decoded.role)) {
  if (!Array.isArray(allowedRoles) || !allowedRoles.includes(decoded.role)) {
    emitAuthFailure(req, 'invalid_role_claim');
    return { status: 401, code: ERROR_CODES.TOKEN_INVALID, message: 'Invalid role claim' };
  }

  // `publicKey` is kept as an alias of the verified wallet for existing route code.
  return { user: { ...decoded, publicKey: decoded.wallet } };
}

function middlewareFor(allowedRoles) {
  return function authenticate(req, res, next) {
    const result = verifyBearer(req, allowedRoles);
    if (!result.user) return sendError(req, res, result.status, result.code, result.message);
    req.user = result.user;
    next();
  };
}

/** JWT authentication for patient and issuer routes. */
const authMiddleware = middlewareFor(['patient', 'issuer']);

/** Variant that also accepts the 'admin' role. Use only on admin-only routes. */
const adminAuthMiddleware = middlewareFor(['patient', 'issuer', 'admin']);

/**
 * Object-level authorization (#45): the wallet in `req.params[param]` must be
 * the caller's own verified wallet, unless the caller's role is listed in
 * `privilegedRoles`. Never trusts a wallet sent by the client.
 */
function requireWalletAccess(param = 'wallet', privilegedRoles = ['issuer', 'admin']) {
  return async function walletAccess(req, res, next) {
    if (!req.user) {
      emitAuthFailure(req, 'missing_authorization_header');
      return sendError(req, res, 401, ERROR_CODES.UNAUTHENTICATED, 'Missing authorization header');
    }
    if (req.params[param] === req.user.wallet) return next();
    if (!privilegedRoles.includes(req.user.role)) {
      emitDenial(req, `wallet:${param}`, 'role_not_privileged');
      return sendError(req, res, 403, ERROR_CODES.FORBIDDEN, "You don't have access to this wallet's records");
    }
    if (req.user.role !== 'issuer') return next();

    // An issuer token can outlive the issuer's on-chain authorization, so the
    // allowlist is re-checked on every cross-wallet read.
    try {
      const { isAuthorizedIssuer } = require('../stellar/issuerCache');
      if (await isAuthorizedIssuer(req.user.wallet)) return next();
      emitDenial(req, `wallet:${param}`, 'issuer_authorization_revoked');
      return sendError(req, res, 403, ERROR_CODES.FORBIDDEN, 'Issuer authorization revoked or not found on-chain');
    } catch (_) {
      return sendError(req, res, 502, ERROR_CODES.RPC_ERROR, 'Failed to verify issuer authorization');
    }
  };
}

/**
 * Strict admin-only middleware for sensitive transitions (e.g. onboarding review).
 * Requires the token role to be exactly 'admin' — no other role is accepted.
 * Propagates the request correlation ID onto req.user for audit logging.
 *
 * Verification reuses `verifyBearer` so algorithm/issuer/audience pinning,
 * key rotation overlap and the `sub === wallet` identity check are identical
 * to every other authenticated route.
 */
function requireAdmin(req, res, next) {
  const result = verifyBearer(req, ['admin']);
  if (!result.user) {
    const status = result.status === 401 ? 401 : 403;
    const code = status === 403 ? ERROR_CODES.FORBIDDEN : result.code;
    const message = status === 403 ? 'Admin role required' : result.message;
    return sendError(req, res, status, code, message);
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    emitAuthFailure(req, 'missing_authorization_header');
    return res.status(401).json({ error: 'Missing authorization header' });
  }

  // The token must carry the exact designated admin role; any other role
  // (including a stale role claim) is rejected.
  if (result.user.role !== 'admin') {
    return sendError(req, res, 403, ERROR_CODES.FORBIDDEN, 'Admin role required');
  }

  req.user = { ...result.user };
  const token = header.slice(7);
  const keys = jwtKeys.getVerificationKeys();
  const keys = typeof jwtKeys.getVerificationKeys === 'function' ? jwtKeys.getVerificationKeys() : [];
  let decoded = null;

  let preferredKid = null;
  try {
    const unverified = jwt.decode(token, { complete: true });
    preferredKid = unverified?.header?.kid || null;
  } catch (_) {}

  const ordered = preferredKid
    ? [...keys].sort((a) => (a.kid === preferredKid ? -1 : 1))
    : keys;
  const options = typeof jwtKeys.verifyOptions === 'function' ? jwtKeys.verifyOptions() : { algorithms: ['HS256'] };

  for (const key of ordered) {
    try {
      decoded = jwt.verify(token, key.secret, options);
      break;
    } catch (_) {}
  }

  if (!decoded) {
    emitAuthFailure(req, 'invalid_or_expired_token');
    return res.status(401).json({ error: 'Invalid or expired token' });
  }

  const requiredClaims = ['sub', 'role', 'wallet', 'exp'];
  for (const claim of requiredClaims) {
    if (!decoded[claim]) {
      emitAuthFailure(req, 'missing_claim');
      return res.status(401).json({ error: `Missing or empty claim: ${claim}` });
    }
  }

  if (decoded.sub !== decoded.wallet) {
    return res.status(401).json({ error: 'Token subject does not match wallet claim' });
  }
  const networkError = checkNetworkBinding(decoded);
  if (networkError) {
    return res.status(401).json({ error: networkError.message });
  }
  const accountError = checkAccountBinding(decoded);
  if (accountError) {
    return res.status(401).json({ error: accountError.message });
  }

  if (decoded.role !== 'admin') {
    emitDenial(req, 'admin', 'admin_role_required');
    return res.status(403).json({ error: 'Admin role required' });
  }

  req.user = decoded;
    return sendError(req, res, result.status, result.code, result.message);
  }

  req.user = result.user;
  if (req.requestId) {
    req.user.requestId = req.requestId;
  }
  next();
}

/**
 * Audit-log access control (#200): only roles in the configured audit access
 * set (admin/auditor by default) may read or export audit records. Denials
 * emit an operational security signal.
 */
function requireAuditAccess(req, res, next) {
  if (!req.user) {
    emitAuditSecuritySignal(req, { action: 'read', reason: 'unauthenticated' });
    return sendError(req, res, 401, ERROR_CODES.UNAUTHENTICATED, 'Missing authorization header');
  }
  const allowed = getAuditAccessRoles();
  if (!allowed.includes(req.user.role)) {
    emitAuditSecuritySignal(req, { action: 'read', reason: 'role_not_permitted' });
    return sendError(req, res, 403, ERROR_CODES.FORBIDDEN, 'Audit log access requires an authorized role');
  }
  return next();
}

module.exports = authMiddleware;
module.exports.adminAuthMiddleware = adminAuthMiddleware;
module.exports.requireWalletAccess = requireWalletAccess;
module.exports.requireAdmin = requireAdmin;
module.exports.verifyBearer = verifyBearer;
module.exports.requireAdmin = requireAdmin;
module.exports.checkNetworkBinding = checkNetworkBinding;
module.exports.checkAccountBinding = checkAccountBinding;
module.exports.requireAuditAccess = requireAuditAccess;
module.exports.getAuditAccessRoles = getAuditAccessRoles;
module.exports.emitAuditSecuritySignal = emitAuditSecuritySignal;
module.exports.signalUnauthorizedAuditWrite = signalUnauthorizedAuditWrite;
module.exports.requireTrustedOrigin = requireTrustedOrigin;
module.exports.getAllowedOrigins = getAllowedOrigins;
