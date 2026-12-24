const logger = require('../logger');
const { errorBody } = require('../errors');
const { redactTelemetry, pseudonymize } = require('../telemetry/redaction');

/**
 * Patterns that match sensitive values which must never reach logs.
 * Each entry replaces the matched secret with a redaction marker.
 */
const SENSITIVE_PATTERNS = [
  // JSON Web Tokens (three base64url segments separated by dots)
  {
    regex: /\beyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
    replacement: '[REDACTED_JWT]',
  },
  // Bearer tokens in header-like strings
  {
    regex: /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi,
    replacement: 'Bearer [REDACTED_TOKEN]',
  },
  // key=value / key: value pairs for common secret field names
  {
    regex: /\b(secret|secretKey|secret_key|apiKey|api_key|privateKey|private_key|password|passwd|token|accessToken|access_token|refreshToken|refresh_token|authorization)\b\s*[:=]\s*("[^"]*"|'[^']*'|[^\s,;&}]+)/gi,
    replacement: '$1=[REDACTED]',
  },
  // Signed transaction payloads (hex blobs of 64+ chars)
  {
    regex: /\b0x[0-9a-fA-F]{64,}\b/g,
    replacement: '[REDACTED_SIGNED_PAYLOAD]',
  },
  // Long raw hex blobs (signed payloads without 0x prefix)
  {
    regex: /\b[0-9a-fA-F]{128,}\b/g,
    replacement: '[REDACTED_SIGNED_PAYLOAD]',
  },
  // Wallet addresses (Ethereum-style 0x + 40 hex chars)
  {
    regex: /\b0x[0-9a-fA-F]{40}\b/g,
    replacement: '[REDACTED_WALLET]',
  },
  // Stellar-style public keys (G followed by 55 base32 chars)
  {
    regex: /\bG[A-Z2-7]{55}\b/g,
    replacement: '[REDACTED_WALLET]',
  },
  // Vaccination fields (e.g. vaccinationStatus=..., vaccineLot: "...")
  {
    regex: /\b(vaccinationStatus|vaccination_status|vaccinationDate|vaccination_date|vaccineName|vaccine_name|vaccineLot|vaccine_lot|vaccineBatch|vaccine_batch|immunizationRecord|immunization_record)\b\s*[:=]\s*("[^"]*"|'[^']*'|[^\s,;&}]+)/gi,
    replacement: '$1=[REDACTED]',
  },
];

/**
 * Redact sensitive values (JWTs, secret keys, signed payloads) from a string.
 *
 * @param {unknown} value
 * @returns {unknown} redacted string, or the original value if not a string
 */
function redactSensitive(value) {
  if (typeof value !== 'string') {
    return value;
  }

  let redacted = value;
  for (const { regex, replacement } of SENSITIVE_PATTERNS) {
    redacted = redacted.replace(regex, replacement);
  }
  return redacted;
}

/**
 * Recursively sanitize an arbitrary telemetry payload (crash report, trace
 * attributes, metric labels) so wallet addresses, tokens, and vaccination
 * fields are removed or pseudonymized before emission.
 *
 * @param {unknown} payload
 * @param {object} [options]
 * @param {string} [options.requestId] correlation id attached to the report
 * @returns {unknown} sanitized copy of the payload
 */
function sanitizeTelemetryPayload(payload, options = {}) {
  const sanitized = redactTelemetry(payload);
  if (sanitized && typeof sanitized === 'object' && !Array.isArray(sanitized)) {
    if (options.requestId && sanitized.requestId === undefined) {
      sanitized.requestId = options.requestId;
    }
  }
  return sanitized;
}

/**
 * Build a sanitized crash/error report payload suitable for error reporting
 * and trace attributes. Never includes raw headers or bodies.
 *
 * @param {Error} err
 * @param {object} [req]
 * @returns {object}
 */
function buildCrashReport(err, req) {
  const requestId = req && req.requestId;
  const report = {
    name: err && err.name ? String(err.name) : 'Error',
    message: redactSensitive(err && err.message),
    stack: redactSensitive(err && err.stack),
    code: err && typeof err.code === 'string' ? err.code : undefined,
    statusCode: err && Number.isInteger(err.statusCode) ? err.statusCode : undefined,
    metadata: sanitizeTelemetryPayload(err && err.metadata ? err.metadata : {}, { requestId }),
    labels: sanitizeTelemetryPayload(err && err.labels ? err.labels : {}, { requestId }),
  };
  if (requestId) {
    report.requestId = requestId;
  }
  if (req && req.user && req.user.id !== undefined) {
    report.userId = pseudonymize(String(req.user.id));
  }
  return report;
}

/**
 * Global error handler middleware (#42 — see docs/api-errors.md).
 *
 * Operational errors (statusCode 4xx set on the error object) are returned
 * with their message and stable `code`. Unexpected errors (5xx) log the full
 * stack but only return a generic message, so internals are never exposed.
 *
 * Sensitive values (JWTs, secret keys, signed payloads) are redacted from the
 * logged message and stack. Raw request headers and bodies are never logged.
 *
 * Operational errors (4xx) return their safe message. Unexpected errors
 * (5xx) return a generic message; the full stack is logged server-side and
 * never leaked to the client.
 */
/**
 * Stable error codes for authorization failures. Any 401/403/404 response is
 * normalized to one of these so clients can branch on `code` without relying
 * on messages, and so the response never reveals whether a protected record
 * exists.
 */
const UNAUTHORIZED_CODES = {
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
};

/**
 * Generic messages paired with the normalized codes. They are intentionally
 * identical regardless of the underlying cause (missing record, wrong owner,
 * missing credential) so existence of protected records is never disclosed.
 */
const UNAUTHORIZED_MESSAGES = {
  401: 'Authentication required',
  403: 'Access denied',
  404: 'Resource not found',
};

/**
 * Normalize 401/403/404 responses to a single stable envelope.
 *
 * @param {number} statusCode
 * @param {string|undefined} code
 * @returns {{ code: string, message: string }}
 */
function normalizeAuthError(statusCode, code) {
  const normalizedCode = UNAUTHORIZED_CODES[statusCode];
  if (!normalizedCode) {
    return { code, message: undefined };
  }
  return { code: normalizedCode, message: UNAUTHORIZED_MESSAGES[statusCode] };
}

function errorHandler(err, req, res, _next) {
  // express.json() parse failures and body-limit errors carry `status`.
  const raw = Number.isInteger(err.statusCode) ? err.statusCode : err.status;
  const statusCode = Number.isInteger(raw) && raw >= 400 && raw < 600 ? raw : 500;

  const crashReport = buildCrashReport(err, req);
  crashReport.statusCode = statusCode;

  logger.error('unhandled error', {
    requestId: req.requestId,
    message: crashReport.message,
    stack: crashReport.stack,
    statusCode,
    telemetry: sanitizeTelemetryPayload(
      { metadata: crashReport.metadata, labels: crashReport.labels },
      { requestId: req.requestId }
    ),
  });

  const rawCode = typeof err.code === 'string' && /^[A-Z_]+$/.test(err.code) ? err.code : undefined;
  const { code, message } = normalizeAuthError(statusCode, rawCode);

  if (UNAUTHORIZED_CODES[statusCode]) {
    // Never forward details (e.g. record ids, ownership info) on auth failures.
    res.status(statusCode).json(errorBody(req, statusCode, code, message));
    return;
  }

  res.status(statusCode).json(errorBody(req, statusCode, code, err.message, err.details));
}

module.exports = errorHandler;
module.exports.redactSensitive = redactSensitive;
module.exports.sanitizeTelemetryPayload = sanitizeTelemetryPayload;
module.exports.buildCrashReport = buildCrashReport;
module.exports.normalizeAuthError = normalizeAuthError;
module.exports.UNAUTHORIZED_CODES = UNAUTHORIZED_CODES;
module.exports.UNAUTHORIZED_MESSAGES = UNAUTHORIZED_MESSAGES;
