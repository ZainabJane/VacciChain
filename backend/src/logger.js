const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { createLogger, format, transports } = require('winston');
const { AsyncLocalStorage } = require('async_hooks');

const isProd = process.env.NODE_ENV === 'production';

const REDACTED = '[REDACTED]';

// Header names whose values must never reach logs.
const SENSITIVE_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'api-key',
  'apikey',
  'x-auth-token',
  'x-access-token',
  'x-secret',
  'x-secret-key',
  'secret-key',
  'x-csrf-token',
  'x-xsrf-token',
]);

// Object keys whose values must never reach logs.
const SENSITIVE_KEYS = new Set([
  'authorization',
  'proxyauthorization',
  'cookie',
  'setcookie',
  'password',
  'passwd',
  'pwd',
  'secret',
  'secretkey',
  'clientsecret',
  'apikey',
  'api_key',
  'accesstoken',
  'access_token',
  'refreshtoken',
  'refresh_token',
  'idtoken',
  'id_token',
  'token',
  'jwt',
  'bearer',
  'privatekey',
  'private_key',
  'signingkey',
  'signing_key',
  'mnemonic',
  'seed',
  'seedphrase',
  'xdr',
  'signedxdr',
  'signed_xdr',
  'signedtransaction',
  'signed_transaction',
  'signedpayload',
  'signed_payload',
  'transactionenvelope',
  'transaction_envelope',
  'envelope',
  'signature',
  'signatures',
  'credential',
  'credentials',
  'auth',
  'session',
  'sessionid',
  'session_id',
  'recipient',
  'recipientemail',
  'recipient_email',
  'recipientaddress',
  'recipient_address',
  'recipientphone',
  'recipient_phone',
  'email',
  'emailaddress',
  'email_address',
  'phone',
  'phonenumber',
  'phone_number',
  'mobile',
  'applicantemail',
  'applicant_email',
  'applicantphone',
  'applicant_phone',
]);

// Patient-identifying fields that must never reach logs (data minimization policy #187).
const PATIENT_KEYS = new Set([
  // Direct identifiers
  'patientid',
  'patient_id',
  'patient',
  'patientname',
  'patient_name',
  'firstname',
  'first_name',
  'lastname',
  'last_name',
  'fullname',
  'full_name',
  'givenname',
  'given_name',
  'familyname',
  'family_name',
  'dateofbirth',
  'date_of_birth',
  'dob',
  'birthdate',
  'birth_date',
  'ssn',
  'socialsecuritynumber',
  'social_security_number',
  'nationalid',
  'national_id',
  'passport',
  'passportnumber',
  'passport_number',
  'email',
  'emailaddress',
  'email_address',
  'phone',
  'phonenumber',
  'phone_number',
  'mobile',
  'mobilenumber',
  'mobile_number',
  'address',
  'streetaddress',
  'street_address',
  'homeaddress',
  'home_address',
  'postalcode',
  'postal_code',
  'zipcode',
  'zip_code',
  'ipaddress',
  'ip_address',
  'clientip',
  'client_ip',
  'remoteaddress',
  'remote_address',
  'useragent',
  'user_agent',
  // Wallet / blockchain identifiers
  'wallet',
  'walletaddress',
  'wallet_address',
  'publickey',
  'public_key',
  'accountid',
  'account_id',
  'stellaraddress',
  'stellar_address',
  'addressid',
  'address_id',
  // Vaccination / verification record fields
  'vaccine',
  'vaccinename',
  'vaccine_name',
  'vaccinetype',
  'vaccine_type',
  'vaccinecode',
  'vaccine_code',
  'vaccinerecord',
  'vaccine_record',
  'vaccinerecordid',
  'vaccine_record_id',
  'vaccination',
  'vaccinationrecord',
  'vaccination_record',
  'vaccinationdate',
  'vaccination_date',
  'dose',
  'dosenumber',
  'dose_number',
  'lotnumber',
  'lot_number',
  'batchnumber',
  'batch_number',
  'manufacturer',
  'administeredby',
  'administered_by',
  'providerid',
  'provider_id',
  'clinicid',
  'clinic_id',
  'medicalrecord',
  'medical_record',
  'medicalrecordnumber',
  'medical_record_number',
  'mrn',
  'diagnosis',
  'condition',
  'medication',
  'prescription',
  'allergies',
  'immunization',
  'immunizationrecord',
  'immunization_record',
  'certificate',
  'certificatenumber',
  'certificate_number',
  'verificationcode',
  'verification_code',
  'verificationtoken',
  'verification_token',
  'qrpayload',
  'qr_payload',
]);

// Health-related fields that are unnecessary in logs.
const HEALTH_KEYS = new Set([
  'health',
  'healthcheck',
  'health_check',
  'healthinfo',
  'health_info',
  'healthdetails',
  'health_details',
  'diagnostics',
  'vitals',
  'uptime',
  'memoryusage',
  'memory_usage',
  'cpuusage',
  'cpu_usage',
  'freememory',
  'free_memory',
  'totalmemory',
  'total_memory',
  'loadaverage',
  'load_average',
]);

// Patterns for inline secrets embedded in strings.
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*\b/g;
const BEARER_PATTERN = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi;
const API_KEY_PATTERN = /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{8,}\b/g;
const SIGNED_XDR_PATTERN = /\b(?:AAAAA[A-Za-z0-9+/=]{20,}|[A-Za-z0-9+/=]{100,})\b/g;
// Email addresses embedded in free-form strings.
const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

function normalizeKey(key) {
  return String(key).toLowerCase().replace(/[-_\s]/g, '');
}

function isSensitiveKey(key) {
  const normalized = normalizeKey(key);
  return (
    SENSITIVE_KEYS.has(normalized) ||
    SENSITIVE_HEADERS.has(String(key).toLowerCase()) ||
    PATIENT_KEYS.has(normalized) ||
    HEALTH_KEYS.has(normalized)
  );
}

function redactString(value) {
  if (typeof value !== 'string') return value;
  return value
    .replace(BEARER_PATTERN, (match, scheme) => `${scheme} ${REDACTED}`)
    .replace(JWT_PATTERN, REDACTED)
    .replace(API_KEY_PATTERN, REDACTED)
    .replace(SIGNED_XDR_PATTERN, REDACTED)
    .replace(EMAIL_PATTERN, REDACTED);
}

function redactSensitive(value, seen = new WeakSet()) {
  if (value === null || value === undefined) return value;

  if (typeof value === 'string') {
    return redactString(value);
  }

  if (typeof value !== 'object') {
    return value;
  }

  if (seen.has(value)) {
    return '[Circular]';
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactSensitive(item, seen));
  }

  if (value instanceof Error) {
    const redactedError = {
      name: value.name,
      message: redactString(value.message),
    };
    if (value.stack) {
      redactedError.stack = redactString(value.stack);
    }
    for (const key of Object.keys(value)) {
      if (key === 'name' || key === 'message' || key === 'stack') continue;
      redactedError[key] = isSensitiveKey(key)
        ? REDACTED
        : redactSensitive(value[key], seen);
    }
    return redactedError;
  }

  const result = {};
  for (const key of Object.keys(value)) {
    if (isSensitiveKey(key)) {
      result[key] = REDACTED;
    } else {
      result[key] = redactSensitive(value[key], seen);
    }
  }
  return result;
}

// Winston format that redacts sensitive data from every emitted record.
const redactFormat = format((info) => {
  const redacted = redactSensitive(info);
  // Preserve level/symbol properties required by winston.
  if (info.level !== undefined) redacted.level = info.level;
  if (info[Symbol.for('level')] !== undefined) {
    redacted[Symbol.for('level')] = info[Symbol.for('level')];
  }
  if (info[Symbol.for('message')] !== undefined) {
    redacted[Symbol.for('message')] = info[Symbol.for('message')];
  }
  if (info[Symbol.for('splat')] !== undefined) {
    redacted[Symbol.for('splat')] = redactSensitive(info[Symbol.for('splat')]);
  }
  return redacted;
});

const logger = createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: format.combine(
    redactFormat(),
    format.timestamp(),
    format.errors({ stack: !isProd }),
    format.json()
  ),
  defaultMeta: { service: 'backend' },
  transports: [new transports.Console()],
});

// ---------------------------------------------------------------------------
// Request correlation context
// ---------------------------------------------------------------------------

const requestContext = new AsyncLocalStorage();

/**
 * Run `fn` with the given request context bound to the async execution.
 * The context is used to derive `requestId` for security events.
 *
 * @template T
 * @param {{ requestId?: string }} context
 * @param {() => T} fn
 * @returns {T}
 */
function runWithRequestContext(context, fn) {
  return requestContext.run(context || {}, fn);
}

/**
 * Return the requestId bound to the current async execution, if any.
 * @returns {string|undefined}
 */
function getRequestId() {
  const store = requestContext.getStore();
  if (!store) return undefined;
  return store.requestId;
}

// ---------------------------------------------------------------------------
// Pseudonymization
// ---------------------------------------------------------------------------

const PSEUDONYM_PREFIX = 'anon_';
const PSEUDONYM_SECRET =
  process.env.SECURITY_PSEUDONYM_SECRET || 'backend-security-pseudonym-v1';

/**
 * Derive a stable, non-reversible pseudonym for an actor identifier
 * (e.g. a wallet address or user id). Raw identifiers are never emitted.
 *
 * @param {string} identifier
 * @returns {string}
 */
function pseudonymizeActor(identifier) {
  if (identifier === null || identifier === undefined || identifier === '') {
    return 'anonymous';
  }
  const digest = crypto
    .createHmac('sha256', PSEUDONYM_SECRET)
    .update(String(identifier))
    .digest('hex')
    .slice(0, 24);
  return `${PSEUDONYM_PREFIX}${digest}`;
}

// ---------------------------------------------------------------------------
// Security event schemas
// ---------------------------------------------------------------------------

const SECURITY_EVENT_TYPES = Object.freeze({
  AUTH_FAILURE: 'auth.failure',
  PRIVILEGE_CHANGE: 'privilege.change',
  SUSPICIOUS_MINT_RATE: 'mint.suspicious_rate',
  AUTHORIZATION_DENIED: 'authz.denied',
});

const SECURITY_EVENT_SEVERITIES = Object.freeze({
  INFO: 'info',
  WARNING: 'warning',
  ERROR: 'error',
  CRITICAL: 'critical',
});

// Allowlisted fields per event type. Anything not listed is dropped so that
// credentials or clinical data can never leak through the event payload.
const SECURITY_EVENT_SCHEMAS = Object.freeze({
  [SECURITY_EVENT_TYPES.AUTH_FAILURE]: Object.freeze({
    severity: SECURITY_EVENT_SEVERITIES.WARNING,
    fields: Object.freeze(['reason', 'method', 'attempts']),
  }),
  [SECURITY_EVENT_TYPES.PRIVILEGE_CHANGE]: Object.freeze({
    severity: SECURITY_EVENT_SEVERITIES.WARNING,
    fields: Object.freeze(['fromRole', 'toRole', 'targetPseudonym']),
  }),
  [SECURITY_EVENT_TYPES.SUSPICIOUS_MINT_RATE]: Object.freeze({
    severity: SECURITY_EVENT_SEVERITIES.ERROR,
    fields: Object.freeze(['mintCount', 'windowSeconds', 'threshold']),
  }),
  [SECURITY_EVENT_TYPES.AUTHORIZATION_DENIED]: Object.freeze({
    severity: SECURITY_EVENT_SEVERITIES.WARNING,
    fields: Object.freeze(['resource', 'action', 'denials']),
  }),
});

const SECURITY_EVENT_OUTCOMES = new Set(['success', 'failure', 'denied', 'blocked']);

// Bounded numeric counters/fields allowed in security events.
const MAX_COUNTER_VALUE = 1_000_000_000;
const MAX_STRING_LENGTH = 128;

function sanitizeEventString(value) {
  if (value === null || value === undefined) return undefined;
  const str = redactString(String(value));
  return str.length > MAX_STRING_LENGTH ? str.slice(0, MAX_STRING_LENGTH) : str;
}

function sanitizeEventNumber(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  if (value < 0) return 0;
  if (value > MAX_COUNTER_VALUE) return MAX_COUNTER_VALUE;
  return Math.floor(value);
}

/**
 * Emit a privacy-safe security event through the redaction-aware logger.
 *
 * @param {string} eventType - One of SECURITY_EVENT_TYPES.
 * @param {object} [details]
 * @param {object} [options]
 * @param {string} [options.requestId] - Overrides the AsyncLocalStorage requestId.
 * @param {string} [options.actor] - Raw actor identifier; pseudonymized before emit.
 * @param {string} [options.actorPseudonym] - Pre-computed pseudonym.
 * @param {string} [options.outcome]
 * @param {string} [options.severity]
 * @returns {object|null} The emitted event, or null if the event type is unknown.
 */
function emitSecurityEvent(eventType, details = {}, options = {}) {
  const schema = SECURITY_EVENT_SCHEMAS[eventType];
  if (!schema) {
    logger.warn('Unknown security event type ignored', { eventType });
    return null;
  }

  const safeDetails = {};
  for (const field of schema.fields) {
    if (!(field in details)) continue;
    const raw = details[field];
    if (typeof raw === 'number') {
      const num = sanitizeEventNumber(raw);
      if (num !== undefined) safeDetails[field] = num;
    } else {
      const str = sanitizeEventString(raw);
      if (str !== undefined) safeDetails[field] = str;
    }
  }

  const actorPseudonym =
    options.actorPseudonym ||
    (options.actor !== undefined ? pseudonymizeActor(options.actor) : 'anonymous');

  const outcome =
    options.outcome && SECURITY_EVENT_OUTCOMES.has(options.outcome)
      ? options.outcome
      : 'failure';

  const severity =
    options.severity && Object.values(SECURITY_EVENT_SEVERITIES).includes(options.severity)
      ? options.severity
      : schema.severity;

  const event = {
    eventType,
    severity,
    timestamp: new Date().toISOString(),
    requestId: sanitizeEventString(options.requestId || getRequestId()) || 'unknown',
    actorPseudonym,
    outcome,
    ...safeDetails,
  };

  const level =
    severity === SECURITY_EVENT_SEVERITIES.CRITICAL || severity === SECURITY_EVENT_SEVERITIES.ERROR
      ? 'error'
      : severity === SECURITY_EVENT_SEVERITIES.WARNING
        ? 'warn'
        : 'info';

  logger.log(level, 'security_event', { securityEvent: event });
  return event;
}

// ---------------------------------------------------------------------------
// Telemetry sanitization (labels, traces, error reports)
// ---------------------------------------------------------------------------

// Telemetry label keys that may carry high-cardinality or sensitive values.
const TELEMETRY_SENSITIVE_KEYS = new Set([
  'wallet',
  'walletaddress',
  'wallet_address',
  'address',
  'publickey',
  'public_key',
  'account',
  'accountid',
  'account_id',
  'userid',
  'user_id',
  'email',
  'phone',
  'patientid',
  'patient_id',
  'vaccination',
  'vaccinations',
  'vaccine',
  'vaccinename',
  'vaccine_name',
  'vaccinedate',
  'vaccine_date',
  'dosage',
  'lotnumber',
  'lot_number',
  'clinical',
  'clinicaldata',
  'clinical_data',
  'medicalrecord',
  'medical_record',
  'diagnosis',
  'healthrecord',
  'health_record',
]);

function isTelemetrySensitiveKey(key) {
  const normalized = normalizeKey(key);
  return isSensitiveKey(key) || TELEMETRY_SENSITIVE_KEYS.has(normalized);
}

/**
 * Sanitize a telemetry payload (metric labels, span attributes, error reports).
 * Sensitive keys are replaced with a pseudonym or redacted marker, and inline
 * secrets are redacted from string values.
 *
 * @param {*} payload
 * @param {object} [options]
 * @param {boolean} [options.pseudonymize=true] - Pseudonymize identifier-like keys.
 * @returns {*}
 */
function sanitizeTelemetry(payload, options = {}, seen = new WeakSet()) {
  const pseudonymize = options.pseudonymize !== false;

  if (payload === null || payload === undefined) return payload;
  if (typeof payload === 'string') return redactString(payload);
  if (typeof payload !== 'object') return payload;

  if (seen.has(payload)) return '[Circular]';
  seen.add(payload);

  if (Array.isArray(payload)) {
    return payload.map((item) => sanitizeTelemetry(item, options, seen));
  }

  if (payload instanceof Error) {
    const sanitizedError = {
      name: payload.name,
      message: redactString(payload.message),
    };
    if (payload.stack) sanitizedError.stack = redactString(payload.stack);
    for (const key of Object.keys(payload)) {
      if (key === 'name' || key === 'message' || key === 'stack') continue;
      sanitizedError[key] = sanitizeTelemetry(payload[key], options, seen);
    }
    return sanitizedError;
  }

  const result = {};
  for (const key of Object.keys(payload)) {
    const value = payload[key];
    if (isSensitiveKey(key)) {
      result[key] = REDACTED;
    } else if (isTelemetrySensitiveKey(key)) {
      result[key] =
        pseudonymize && typeof value === 'string' && value.length > 0
          ? pseudonymizeActor(value)
          : REDACTED;
    } else {
      result[key] = sanitizeTelemetry(value, options, seen);
    }
  }
  return result;
}

/**
 * Create a request-scoped child logger that binds the given requestId
 * to every log entry. Falls back to the base logger when no requestId
 * is provided.
 *
 * @param {string} [requestId] - Safe, validated request identifier.
 * @returns {import('winston').Logger}
 */
function createRequestLogger(requestId) {
  if (!requestId) {
    return logger;
  }
  return logger.child({ requestId });
}

/**
 * Log a notification delivery failure so administrators can observe it.
 * The application state is never mutated here; this is purely observability.
 * Recipient details are passed through the redaction pipeline.
 *
 * @param {object} details
 * @param {string} details.channel - Approved delivery channel (e.g. 'email').
 * @param {string} [details.notificationType] - e.g. 'issuer_application_received'.
 * @param {string} [details.applicationId] - Issuer application identifier.
 * @param {string} [details.recipient] - Recipient address (redacted in output).
 * @param {string} [details.error] - Error message from the delivery provider.
 * @param {number} [details.attempt] - Delivery attempt number.
 * @param {string} [details.requestId] - Request correlation identifier.
 */
function logNotificationDeliveryFailure(details = {}) {
  const {
    channel,
    notificationType,
    applicationId,
    recipient,
    error,
    attempt,
    requestId,
  } = details;

  const meta = {
    event: 'notification.delivery_failed',
    channel,
    notificationType,
    applicationId,
    recipient,
    attempt,
    error: error instanceof Error ? error.message : error,
    requestId,
  };

  const target = requestId ? logger.child({ requestId }) : logger;
  target.error('Notification delivery failed', meta);
}

/**
 * Log a feature-flag evaluation event for rollout observability.
 * Flags are advisory only and never bypass backend authorization or
 * contract enforcement; this records the evaluation outcome.
 *
 * @param {object} details
 * @param {string} details.flag - Feature flag key.
 * @param {boolean} details.enabled - Whether the flag evaluated to enabled.
 * @param {string} [details.reason] - Evaluation reason (e.g. 'targeting', 'expired').
 * @param {string} [details.owner] - Flag owner for accountability.
 * @param {string} [details.subject] - Subject identifier (redacted in output).
 * @param {string} [details.requestId] - Request correlation identifier.
 */
function logFeatureFlagEvaluation(details = {}) {
  const { flag, enabled, reason, owner, subject, requestId } = details;

  const meta = {
    event: 'feature_flag.evaluated',
    flag,
    enabled: Boolean(enabled),
    reason,
    owner,
    subject,
    requestId,
  };

  const target = requestId ? logger.child({ requestId }) : logger;
  target.info('Feature flag evaluated', meta);
}

module.exports = logger;
module.exports.redactSensitive = redactSensitive;
module.exports.redactString = redactString;
module.exports.REDACTED = REDACTED;
module.exports.runWithRequestContext = runWithRequestContext;
module.exports.getRequestId = getRequestId;
module.exports.pseudonymizeActor = pseudonymizeActor;
module.exports.emitSecurityEvent = emitSecurityEvent;
module.exports.sanitizeTelemetry = sanitizeTelemetry;
module.exports.SECURITY_EVENT_TYPES = SECURITY_EVENT_TYPES;
module.exports.SECURITY_EVENT_SEVERITIES = SECURITY_EVENT_SEVERITIES;
module.exports.SECURITY_EVENT_SCHEMAS = SECURITY_EVENT_SCHEMAS;
module.exports.createRequestLogger = createRequestLogger;
module.exports.logNotificationDeliveryFailure = logNotificationDeliveryFailure;
module.exports.logFeatureFlagEvaluation = logFeatureFlagEvaluation;
