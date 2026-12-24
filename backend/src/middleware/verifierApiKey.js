const crypto = require('crypto');
const { getApiKeyByHash, touchApiKeyLastUsed } = require('../indexer/db');
const auditLog = require('../auditLog');

const SANDBOX_SCOPE = 'sandbox';

/**
 * Determine whether a key record is sandbox-scoped. A key is sandbox-scoped
 * when it carries the 'sandbox' scope or an explicit `sandbox: true` metadata
 * flag (e.g. record.metadata.sandbox or record.sandbox).
 */
function isSandboxKey(record, scopes) {
  if (scopes.includes(SANDBOX_SCOPE)) return true;
  if (record.sandbox === true) return true;
  if (record.metadata && record.metadata.sandbox === true) return true;
  return false;
}

/**
 * Middleware: validate X-API-Key header against the api_keys table.
 *
 * Least-privilege lifecycle behavior:
 *  - Provisioning: keys are stored as SHA-256 hashes; the raw key is never persisted.
 *  - Rotation: rotating a key creates a new hashed record; the old record is revoked.
 *  - Scopes: each key carries a list of scopes; the route may declare req.requiredScope.
 *    A key without the required scope is rejected with 403.
 *  - Response fields: each key may declare an allow-list of response fields
 *    (record.allowedFields). Only those fields are exposed to the verifier; when
 *    absent, the verifier receives no extra fields beyond the route's own output.
 *  - Quotas: each key may declare a request quota (record.quota = { limit, windowMs }).
 *    Defaults come from VERIFIER_DEFAULT_QUOTA_LIMIT / VERIFIER_DEFAULT_QUOTA_WINDOW_MS.
 *    Requests over quota are rejected with 429 and never reach protected handlers.
 *  - Revocation: revoked or expired keys are rejected.
 *
 * On success, attaches req.verifier = { id, label, scopes, allowedFields, quota }
 * and calls next().
 * On failure, returns 401 (missing/invalid/revoked/expired), 403 (insufficient scope)
 * or 429 (quota exceeded).
 * Every accepted and rejected attempt emits an audit entry with action
 * 'verifier.api_key.auth'.
 */

const DEFAULT_QUOTA_LIMIT = Number(process.env.VERIFIER_DEFAULT_QUOTA_LIMIT) > 0
  ? Number(process.env.VERIFIER_DEFAULT_QUOTA_LIMIT)
  : 1000;
const DEFAULT_QUOTA_WINDOW_MS = Number(process.env.VERIFIER_DEFAULT_QUOTA_WINDOW_MS) > 0
  ? Number(process.env.VERIFIER_DEFAULT_QUOTA_WINDOW_MS)
  : 60 * 1000;

// In-memory sliding-window counters keyed by API key id.
// Each entry is { windowStart, count }.
const quotaState = new Map();

function resolveQuota(record) {
  const configured = record && record.quota && typeof record.quota === 'object'
    ? record.quota
    : {};
  const limit = Number(configured.limit) > 0 ? Number(configured.limit) : DEFAULT_QUOTA_LIMIT;
  const windowMs = Number(configured.windowMs) > 0
    ? Number(configured.windowMs)
    : DEFAULT_QUOTA_WINDOW_MS;
  return { limit, windowMs };
}

/**
 * Consume one unit of quota for the given key id.
 * Returns { allowed, remaining, resetAt, limit, windowMs }.
 */
function consumeQuota(keyId, quota, now = Date.now()) {
  const { limit, windowMs } = quota;
  let entry = quotaState.get(keyId);

  if (!entry || now - entry.windowStart >= windowMs) {
    entry = { windowStart: now, count: 0 };
    quotaState.set(keyId, entry);
  }

  const resetAt = entry.windowStart + windowMs;

  if (entry.count >= limit) {
    return { allowed: false, remaining: 0, resetAt, limit, windowMs };
  }

  entry.count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, limit - entry.count),
    resetAt,
    limit,
    windowMs,
  };
}

/** Test helper: clear in-memory quota counters. */
function resetQuotaState() {
  quotaState.clear();
}

function verifierApiKey(req, res, next) {
  const raw = req.headers['x-api-key'];

  const emitAudit = (outcome, extra = {}) => {
    try {
      auditLog.audit({
        action: 'verifier.api_key.auth',
        outcome,
        ip: req.ip,
        method: req.method,
        path: req.originalUrl || req.url,
        ...extra,
      });
    } catch (err) {
      // Auditing must never break request handling.
    }
  };

  if (!raw) {
    emitAudit('rejected', { reason: 'missing_key' });
    return res.status(401).json({ error: 'Missing X-API-Key header' });
  }

  const hash = crypto.createHash('sha256').update(raw).digest('hex');
  const record = getApiKeyByHash(hash);

  if (!record) {
    emitAudit('rejected', { reason: 'invalid_key' });
    return res.status(401).json({ error: 'Invalid or revoked API key' });
  }

  if (record.revoked) {
    emitAudit('rejected', { reason: 'revoked_key', keyId: record.id });
    return res.status(401).json({ error: 'Invalid or revoked API key' });
  }

  if (record.expiresAt && new Date(record.expiresAt).getTime() <= Date.now()) {
    emitAudit('rejected', { reason: 'expired_key', keyId: record.id });
    return res.status(401).json({ error: 'Invalid or revoked API key' });
  }

  const scopes = Array.isArray(record.scopes) ? record.scopes : [];

  const requiredScope = req.requiredScope;
  if (requiredScope && !scopes.includes(requiredScope)) {
    emitAudit('rejected', {
      reason: 'insufficient_scope',
      keyId: record.id,
      requiredScope,
    });
    return res.status(403).json({ error: 'Insufficient scope for this API key' });
  }

  const quota = resolveQuota(record);
  const quotaResult = consumeQuota(record.id, quota);

  if (!quotaResult.allowed) {
    emitAudit('rejected', {
      reason: 'quota_exceeded',
      keyId: record.id,
      requiredScope: requiredScope || null,
      limit: quotaResult.limit,
      windowMs: quotaResult.windowMs,
    });
    res.set('Retry-After', String(Math.max(1, Math.ceil((quotaResult.resetAt - Date.now()) / 1000))));
    return res.status(429).json({ error: 'API key quota exceeded' });
  }

  const allowedFields = Array.isArray(record.allowedFields)
    ? record.allowedFields.slice()
    : [];

  req.verifier = {
    id: record.id,
    label: record.label,
    scopes,
    allowedFields,
    quota: {
      limit: quotaResult.limit,
      windowMs: quotaResult.windowMs,
      remaining: quotaResult.remaining,
      resetAt: quotaResult.resetAt,
    },
  };

  emitAudit('accepted', {
    keyId: record.id,
    label: record.label,
    requiredScope: requiredScope || null,
    quotaRemaining: quotaResult.remaining,
  });

  next();
}

verifierApiKey.resetQuotaState = resetQuotaState;
verifierApiKey.consumeQuota = consumeQuota;
verifierApiKey.resolveQuota = resolveQuota;

module.exports = verifierApiKey;