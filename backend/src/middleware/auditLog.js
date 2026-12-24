const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('../db');
const logger = require('../logger');

const AUDIT_LOG_PATH = process.env.AUDIT_LOG_PATH || path.join(__dirname, '../../audit.log');
const AUDIT_LOG_DIR = path.dirname(AUDIT_LOG_PATH);
const AUDIT_LOG_BASENAME = path.basename(AUDIT_LOG_PATH);

// Rotation / retention configuration.
const MAX_LOG_BYTES = parseInt(process.env.AUDIT_LOG_MAX_BYTES || String(10 * 1024 * 1024), 10);
const MAX_ROTATED_FILES = parseInt(process.env.AUDIT_LOG_MAX_ROTATED || '5', 10);
const RETENTION_DAYS = parseInt(process.env.AUDIT_LOG_RETENTION_DAYS || '30', 10);

// Keys that must never be written to the audit log (sensitive data guard).
const SENSITIVE_KEY_PATTERN = /(password|passwd|secret|token|private[_-]?key|seed|mnemonic|authorization|cookie|api[_-]?key|credential)/i;

// Patient-data minimization policy (Backlog #187): patient identifiers and
// clinical metadata beyond the documented audit purpose must never be
// persisted in the audit trail. These keys are redacted from `meta`.
const PATIENT_DATA_KEY_PATTERN = /(patient|dob|date[_-]?of[_-]?birth|birth[_-]?date|ssn|national[_-]?id|passport|medical[_-]?record|mrn|diagnosis|condition|medication|prescription|allerg|blood[_-]?type|phone|mobile|email|address|zip|postal|insurance|vaccine[_-]?lot|lot[_-]?number|batch[_-]?number|latitude|longitude|geo|ip[_-]?address|user[_-]?agent)/i;

// Documented audit entry schema. Only these fields are ever written; any
// other property supplied by a caller is dropped.
const AUDIT_ENTRY_FIELDS = Object.freeze(['timestamp', 'actor', 'requestId', 'action', 'target', 'result', 'meta']);

// Maximum serialized size of `meta` (bytes) to prevent unbounded payloads.
const MAX_META_BYTES = parseInt(process.env.AUDIT_LOG_MAX_META_BYTES || '2048', 10);

// Genesis hash used as the "previous hash" for the very first entry.
const GENESIS_HASH = '0'.repeat(64);

/**
 * Roles permitted to read, export, or write audit records.
 *
 * Audit records are restricted to privileged roles only; ordinary
 * application users must never be able to read or bulk-export the trail.
 * Configurable via AUDIT_ACCESS_ROLES (comma-separated).
 */
const AUDIT_ACCESS_ROLES = new Set(
  (process.env.AUDIT_ACCESS_ROLES || 'admin,auditor')
    .split(',')
    .map(r => r.trim().toLowerCase())
    .filter(Boolean)
);

/**
 * Emit a structured operational security signal for a denied audit access
 * attempt. Never throws — a logging failure must not mask the denial.
 */
function emitAuditAccessDenied({ actor = null, action = null, path: reqPath = null, role = null, reason = null } = {}) {
  try {
    logger.warn({
      event: 'audit.access_denied',
      actor,
      action,
      path: reqPath,
      role,
      reason,
      timestamp: new Date().toISOString(),
    });
  } catch {
    // eslint-disable-next-line no-console
    console.error('audit: failed to emit access_denied security signal');
  }
}

/**
 * Normalize a role value (string or array of strings) to lowercase strings.
 */
function normalizeRoles(role) {
  if (!role) return [];
  const list = Array.isArray(role) ? role : [role];
  return list.filter(Boolean).map(r => String(r).trim().toLowerCase());
}

/**
 * Determine whether the supplied role(s) may access audit records.
 * @param {string|string[]} role
 * @returns {boolean}
 */
function hasAuditAccess(role) {
  return normalizeRoles(role).some(r => AUDIT_ACCESS_ROLES.has(r));
}

/**
 * Assert read permission for audit records. Emits a security signal and
 * returns false when the role is not authorized.
 */
function canReadAudit({ role, actor = null, path: reqPath = null } = {}) {
  if (hasAuditAccess(role)) return true;
  emitAuditAccessDenied({ actor, action: 'audit.read', path: reqPath, role: normalizeRoles(role).join(',') || null, reason: 'role_not_authorized' });
  return false;
}

/**
 * Assert export permission for audit records. Export is a bulk-exfiltration
 * risk, so it is gated the same way as reads and emits a signal on denial.
 */
function canExportAudit({ role, actor = null, path: reqPath = null } = {}) {
  if (hasAuditAccess(role)) return true;
  emitAuditAccessDenied({ actor, action: 'audit.export', path: reqPath, role: normalizeRoles(role).join(',') || null, reason: 'role_not_authorized' });
  return false;
}

/**
 * Assert write permission for audit records. Ordinary application users
 * must not be able to write or tamper with audit records directly.
 */
function canWriteAudit({ role, actor = null, path: reqPath = null } = {}) {
  if (hasAuditAccess(role)) return true;
  emitAuditAccessDenied({ actor, action: 'audit.write', path: reqPath, role: normalizeRoles(role).join(',') || null, reason: 'role_not_authorized' });
  return false;
}

/**
 * Recursively redact sensitive values from an arbitrary object so that
 * secrets and patient data never end up in the audit trail.
 */
function redactSensitive(value, depth = 0) {
  if (depth > 8) return '[redacted:depth]';
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(v => redactSensitive(v, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(k) || PATIENT_DATA_KEY_PATTERN.test(k)) {
        out[k] = '[redacted]';
      } else {
        out[k] = redactSensitive(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

/**
 * Build the minimal, policy-compliant audit entry from caller input.
 * Drops undocumented fields, redacts sensitive/patient data, and caps the
 * size of `meta` so the audit trail cannot become a secondary patient store.
 */
function buildAuditEntry({ actor, requestId = null, action, target = null, result, meta = {} }) {
  const sanitizedMeta = redactSensitive(meta || {});
  let metaJson = JSON.stringify(sanitizedMeta);
  if (metaJson && Buffer.byteLength(metaJson, 'utf8') > MAX_META_BYTES) {
    metaJson = JSON.stringify({ truncated: true });
  }
  const entry = {
    timestamp: new Date().toISOString(),
    actor,
    requestId,
    action,
    target,
    result,
    meta: JSON.parse(metaJson),
  };
  if (!requestId) delete entry.requestId;
  return entry;
}

/**
 * Compute the tamper-evident hash for an entry. The hash covers the entry
 * content plus the previous entry's hash, forming a hash chain.
 */
function computeEntryHash(entry, prevHash) {
  const payload = JSON.stringify({
    prevHash,
    timestamp: entry.timestamp,
    actor: entry.actor,
    requestId: entry.requestId,
    action: entry.action,
    target: entry.target,
    reason: entry.reason,
    result: entry.result,
    meta: entry.meta,
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

/**
 * Read the last line of the audit log to recover the current chain head.
 * Returns GENESIS_HASH when the log is empty or missing.
 */
function readLastHash() {
  try {
    if (!fs.existsSync(AUDIT_LOG_PATH)) return GENESIS_HASH;
    const raw = fs.readFileSync(AUDIT_LOG_PATH, 'utf8');
    const lines = raw.split('\n').filter(Boolean);
    if (lines.length === 0) return GENESIS_HASH;
    const last = JSON.parse(lines[lines.length - 1]);
    return last.hash || GENESIS_HASH;
  } catch (err) {
    // A corrupt tail must not silently break the chain; surface it.
    throw new Error(`audit: unable to read chain head: ${err.message}`);
  }
}

/**
 * Rotate the active log file when it exceeds MAX_LOG_BYTES, pruning old
 * rotated files beyond MAX_ROTATED_FILES / RETENTION_DAYS.
 * Rotation is best-effort: failures are logged to stderr but never throw,
 * so a rotation problem cannot take down the request path.
 */
function rotateIfNeeded() {
  try {
    if (!fs.existsSync(AUDIT_LOG_PATH)) return;
    const { size } = fs.statSync(AUDIT_LOG_PATH);
    if (size < MAX_LOG_BYTES) return;

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const rotated = path.join(AUDIT_LOG_DIR, `${AUDIT_LOG_BASENAME}.${stamp}`);
    fs.renameSync(AUDIT_LOG_PATH, rotated);
    pruneRotatedFiles();
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(`audit: rotation failed: ${err.message}`);
  }
}

/**
 * Remove rotated files that exceed the retention window or count limit.
 */
function pruneRotatedFiles() {
  try {
    const prefix = `${AUDIT_LOG_BASENAME}.`;
    const cutoff = Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000;
    const rotated = fs
      .readdirSync(AUDIT_LOG_DIR)
      .filter(f => f.startsWith(prefix) && f !== AUDIT_LOG_BASENAME)
      .map(f => {
        const full = path.join(AUDIT_LOG_DIR, f);
        return { full, mtime: fs.statSync(full).mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime);

    rotated.forEach((file, idx) => {
      const tooOld = file.mtime < cutoff;
      const tooMany = idx >= MAX_ROTATED_FILES;
      if (tooOld || tooMany) {
        try { fs.unlinkSync(file.full); } catch { /* ignore */ }
      }
    });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(`audit: retention pruning failed: ${err.message}`);
  }
}

/**
 * Audit log retention policy.
 *
 * Data class: AUDIT (compliance / security audit trail).
 * Retention: AUDIT_RETENTION_DAYS (default 2555 days ≈ 7 years).
 * Constraints:
 *   - The audit log is append-only. Entries are never updated or deleted
 *     by application code paths; the only deletion mechanism is the
 *     scheduled retention job (see `purgeAuditLog`) operating under policy.
 *   - Entries flagged as required for compliance or recovery
 *     (`meta.retain === true`, or actions listed in
 *     AUDIT_PROTECTED_ACTIONS) are never purged, regardless of age.
 *   - Entries newer than the retention window are always kept.
 */
const AUDIT_RETENTION_DAYS = parseInt(process.env.AUDIT_RETENTION_DAYS || '2555', 10);

// Actions that must be retained for compliance/recovery and are exempt from purge.
// Break-glass and access-review events are always protected so that emergency
// access remains auditable for post-incident review.
const AUDIT_PROTECTED_ACTIONS = new Set(
  (process.env.AUDIT_PROTECTED_ACTIONS ||
    'auth.login,recovery.restore,recovery.initiate,breakglass.use,breakglass.revoke,access.review')
    .split(',')
    .map(a => a.trim())
    .filter(Boolean)
);
AUDIT_PROTECTED_ACTIONS.add('breakglass.use');
AUDIT_PROTECTED_ACTIONS.add('breakglass.revoke');
AUDIT_PROTECTED_ACTIONS.add('access.review');

/**
 * Accepted audit actions.
 *
 * The audit log is schema-agnostic (any string is accepted as `action`), but
 * the following actions are documented as the canonical set so that operators
 * and downstream tooling can rely on stable names:
 *
 *   - 'vaccination.issue'   - a vaccination record was issued
 *   - 'auth.login'          - a wallet authenticated
 *   - 'indexer.pause'       - operator paused the background poller
 *   - 'indexer.resume'      - operator resumed the background poller
 *   - 'indexer.reconcile'   - a reconciliation run and/or repair was performed
 *   - 'anomaly_alert.dismiss'  - a reviewer dismissed an issuer anomaly alert
 *   - 'anomaly_alert.escalate' - a reviewer escalated an issuer anomaly alert
 *   - 'verifier_key.provision' - a verifier API key was provisioned
 *   - 'verifier_key.rotate'    - a verifier API key rotation was requested/completed
 *   - 'verifier_key.revoke'    - a verifier API key was revoked
 *   - 'sandbox.reset'          - the verifier sandbox was reset
 *   - 'issuer.metadata.update'     - issuer organization/location metadata changed
 *   - 'issuer.metadata.verify'     - issuer metadata verification status changed
 *   - 'issuer.metadata.reject'     - issuer metadata verification was rejected
 *
 * Operational actions (indexer.*) are expected to populate:
 *   - actor:  privileged operator wallet (or 'system' for automated runs)
 *   - action: one of the indexer.* actions above
 *   - target: the poller/indexer identifier or reconciled ledger range
 *   - result: 'success' | 'failure'
 *   - meta:   extra context, e.g. { fromLedger, toLedger, repaired, differences }
 *
 * Anomaly review actions (anomaly_alert.*) are expected to populate:
 *   - actor:     reviewer wallet (or 'system' for automated transitions)
 *   - action:    'anomaly_alert.dismiss' | 'anomaly_alert.escalate'
 *   - target:    the anomaly alert identifier
 *   - result:    'success' | 'failure'
 *   - meta:      { reason, priorStatus, newStatus, timestamp, ... }
 * Credential self-service actions (verifier_key.*) are expected to populate:
 *   - actor:  the credential owner (organization/wallet) performing the action
 *   - action: one of the verifier_key.* actions above
 *   - target: the key identifier (never the secret itself)
 *   - result: 'success' | 'failure'
 *   - meta:   safe context only, e.g. { scopes, reason, keyId, lastUsedAt }
 *
 * Sandbox actions (sandbox.*) are expected to populate:
 *   - actor:  the integrator/organization performing the reset
 *   - action: 'sandbox.reset'
 *   - target: the sandbox identifier
 *   - result: 'success' | 'failure'
 *   - meta:   safe context only, e.g. { recordsRemoved, reason }
 * Issuer metadata governance actions (issuer.metadata.*) are expected to
 * populate (see `auditIssuerMetadata`):
 *   - actor:  wallet or operator that performed the change
 *   - action: one of the issuer.metadata.* actions above
 *   - target: the issuer identifier (e.g. issuer wallet / organization id)
 *   - result: 'success' | 'failure'
 *   - meta:   { field, trustedSource, previousValue, newValue,
 *               previousStatus, newStatus, verificationStatus, reason }
 */
const ACCEPTED_ACTIONS = Object.freeze([
  'vaccination.issue',
  'auth.login',
  'indexer.pause',
  'indexer.resume',
  'indexer.reconcile',
  'anomaly_alert.dismiss',
  'anomaly_alert.escalate',
  'signing.authorize',
  'admin.issuer.approve',
  'admin.issuer.reject',
  'admin.role.grant',
  'admin.role.revoke',
  'admin.revocation.create',
  'admin.revocation.lift',
  'admin.mutation',
  'record.access',
  'verifier_key.provision',
  'verifier_key.rotate',
  'verifier_key.revoke',
  'sandbox.reset',
  'issuer.metadata.update',
  'issuer.metadata.verify',
  'issuer.metadata.reject',
]);

// Stable action names for the issuer anomaly review workflow.
const ANOMALY_REVIEW_ACTIONS = Object.freeze({
  DISMISS: 'anomaly_alert.dismiss',
  ESCALATE: 'anomaly_alert.escalate',
});

/**
 * Administrative actions that must be recorded with actor, target, reason
 * and outcome. Every entry written for these actions is required to carry a
 * non-empty `reason` so the audit trail is traceable.
 */
const ADMIN_ACTIONS = Object.freeze(
  ACCEPTED_ACTIONS.filter(a => a.startsWith('admin.'))
);

/**
 * Determine whether an action is an administrative mutation.
 */
function isAdminAction(action) {
  if (!action || typeof action !== 'string') return false;
  return action.startsWith('admin.');
}

/**
 * Canonical actions recorded for patient off-chain data access history (#232).
 * These events are scoped to the patient wallet (`target`) and carry only
 * access metadata (purpose, actor category, source, timestamp) — never the
 * record contents themselves.
 */
const ACCESS_HISTORY_ACTIONS = Object.freeze([
  'record.access',
]);

// Allowed actor categories for access-history events.
const ACCESS_ACTOR_CATEGORIES = Object.freeze([
  'patient',
  'provider',
  'verifier',
  'admin',
  'system',
]);

// Allowed access purposes for access-history events.
const ACCESS_PURPOSES = Object.freeze([
  'treatment',
  'verification',
  'emergency',
  'research',
  'audit',
  'administration',
  'other',
]);

// Keys that must never be written into access-history metadata, in addition to
// the generic sensitive-key guard. These would leak unrelated patient data.
const ACCESS_SENSITIVE_KEY_PATTERN = /(record|payload|content|data|diagnosis|vaccin|patient[_-]?name|dob|birth|address|email|phone|ssn|medical|history|note)/i;

/**
 * Redact access-history metadata so that only access descriptors survive.
 * Any key that looks like patient/record content is dropped entirely.
 */
function redactAccessMeta(meta, depth = 0) {
  if (depth > 6) return '[redacted:depth]';
  if (meta === null || meta === undefined) return meta;
  if (Array.isArray(meta)) return meta.map(v => redactAccessMeta(v, depth + 1));
  if (typeof meta === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(meta)) {
      if (SENSITIVE_KEY_PATTERN.test(k) || ACCESS_SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[redacted]';
      } else {
        out[k] = redactAccessMeta(v, depth + 1);
      }
    }
    return out;
  }
  return meta;
}

/**
 * Record a structured off-chain data access event for a patient's access
 * history (#232).
 *
 * The event is scoped to the patient wallet (`target`) and records:
 *   - purpose:        why the data was accessed (see ACCESS_PURPOSES)
 *   - actorCategory:  category of the actor (see ACCESS_ACTOR_CATEGORIES)
 *   - timestamp:      ISO time of access (set by `audit`)
 *   - source:         originating system/channel (e.g. 'api', 'verifier-portal')
 *
 * Only access descriptors are persisted; record contents and unrelated
 * patient data are redacted. The resulting entry is queryable via
 * `queryAuditLog({ action: 'record.access', actor: patientWallet })` or by
 * `target` through the patient access-history endpoint.
 *
 * @param {object} opts
 * @param {string} opts.patientWallet - Patient wallet the access relates to (target)
 * @param {string} opts.actor         - Identifier of the accessing actor
 * @param {string} opts.actorCategory - One of ACCESS_ACTOR_CATEGORIES
 * @param {string} opts.purpose       - One of ACCESS_PURPOSES
 * @param {string} [opts.source]      - Originating system/channel
 * @param {string} [opts.requestId]   - Correlation ID for the request
 * @param {string} [opts.result]      - 'success' | 'failure' (default 'success')
 * @param {object} [opts.meta]        - Extra access descriptors (redacted)
 */
function auditAccess({
  patientWallet,
  actor,
  actorCategory,
  purpose,
  source = null,
  requestId = null,
  result = 'success',
  meta = {},
}) {
  const category = ACCESS_ACTOR_CATEGORIES.includes(actorCategory) ? actorCategory : 'other';
  const normalizedPurpose = ACCESS_PURPOSES.includes(purpose) ? purpose : 'other';
  audit({
    actor: actor || 'unknown',
    requestId,
    action: 'record.access',
    target: patientWallet || null,
    result,
    meta: {
      ...redactAccessMeta(meta),
      purpose: normalizedPurpose,
      actorCategory: category,
      source: source || 'unknown',
    },
  });
}

/**
 * Append a single audit entry to the append-only NDJSON log file.
 * This is the only write path — there is no update or delete.
 *
 * Kept for backward compatibility; database audit entries are the
 * authoritative, transactionally-committed record.
 * The entry is hash-chained to the previous entry for tamper evidence.
 */
function writeAuditEntry(entry) {
  rotateIfNeeded();
  const prevHash = readLastHash();
  const hash = computeEntryHash(entry, prevHash);
  // Only documented fields are persisted (plus chain metadata).
  const record = {};
  for (const field of AUDIT_ENTRY_FIELDS) {
    if (entry[field] !== undefined) record[field] = entry[field];
  }
  record.prevHash = prevHash;
  record.hash = hash;
  const line = JSON.stringify(record) + '\n';
  // appendFileSync keeps writes atomic enough for a single-process server
  fs.appendFileSync(AUDIT_LOG_PATH, line, 'utf8');
}

/**
 * Insert an audit entry into the database using the supplied client.
 *
 * The caller is responsible for the surrounding transaction (BEGIN/COMMIT/
 * ROLLBACK) so that the audit record commits atomically with the other
 * writes it accompanies. If no client is supplied, a standalone connection
 * is used and the insert is committed on its own.
 *
 * @param {object} entry
 * @param {object} [client] - pg client participating in an existing transaction
 * @returns {Promise<object>} the persisted entry
 */
async function writeAuditEntryTx(entry, client) {
  const sql = `
    INSERT INTO audit_log (timestamp, actor, action, target, result, meta)
    VALUES ($1, $2, $3, $4, $5, $6)
    RETURNING id, timestamp, actor, action, target, result, meta
  `;
  // `reason` is persisted inside meta so the schema stays backward compatible
  // while remaining queryable via meta->>'reason'.
  const meta = { ...(entry.meta || {}) };
  if (entry.reason !== undefined && entry.reason !== null) {
    meta.reason = entry.reason;
  }
  // Re-sanitize at the persistence boundary so no caller can bypass the
  // patient-data minimization policy.
  const safeMeta = redactSensitive(entry.meta || {});
  const params = [
    entry.timestamp,
    entry.actor,
    entry.action,
    entry.target,
    entry.result,
    JSON.stringify(meta),
    JSON.stringify(safeMeta),
  ];

  if (client) {
    const { rows } = await client.query(sql, params);
    return rows[0];
  }

  // Standalone: run inside its own transaction so the insert is atomic.
  const ownClient = await db.getClient();
  try {
    await ownClient.query('BEGIN');
    const { rows } = await ownClient.query(sql, params);
    await ownClient.query('COMMIT');
    return rows[0];
  } catch (err) {
    await ownClient.query('ROLLBACK');
    throw err;
  } finally {
    ownClient.release();
  }
}

/**
 * Build and persist an audit log entry.
 *
 * @param {object} opts
 * @param {string} opts.actor     - Stellar public key of the acting wallet
 * @param {string} [opts.requestId] - Correlation ID for the originating request
 * @param {string} opts.action    - e.g. 'vaccination.issue', 'auth.login'
 * @param {string} [opts.target]  - Subject of the action (patient wallet, etc.)
 * @param {string} opts.result    - 'success' | 'failure'
 * @param {object} [opts.meta]    - Any extra context (token_id, error message, …)
 */
function audit({ actor, requestId = null, action, target = null, result, meta = {} }) {
  assertRequiredFields(action, meta);
function audit({ actor, requestId = null, action, target = null, reason = null, result, meta = {} }) {
  const entry = {
    timestamp: new Date().toISOString(),
    actor,
    requestId,
    action,
    target,
    reason,
    result,
    meta: redactSensitive(meta),
  };
  if (requestId) entry.requestId = requestId;
  const entry = buildAuditEntry({ actor, requestId, action, target, result, meta });
  writeAuditEntry(entry);
}

/**
 * Record an administrative mutation with the full traceability tuple:
 * actor, target, reason and outcome (result).
 *
 * Administrative entries are always flagged with `meta.admin = true` and
 * `meta.retain = true` so they are exempt from retention purges.
 *
 * @param {object} opts
 * @param {string} opts.actor     - Wallet/principal performing the mutation
 * @param {string} [opts.requestId] - Correlation ID for the originating request
 * @param {string} opts.action    - Administrative action (e.g. 'admin.role.grant')
 * @param {string} opts.target    - Subject of the mutation (wallet, issuer, role, …)
 * @param {string} opts.reason    - Human-readable justification (required)
 * @param {string} opts.result    - 'success' | 'failure'
 * @param {object} [opts.meta]    - Any extra context
 */
function auditAdmin({ actor, requestId = null, action, target, reason, result, meta = {} }) {
  if (!action || typeof action !== 'string') {
    throw new Error('auditAdmin: action is required');
  }
  if (!target) {
    throw new Error('auditAdmin: target is required');
  }
  if (!reason || typeof reason !== 'string' || !reason.trim()) {
    throw new Error('auditAdmin: reason is required');
  }
  if (result !== 'success' && result !== 'failure') {
    throw new Error("auditAdmin: result must be 'success' or 'failure'");
  }
  audit({
    actor: actor || 'unknown',
    requestId,
    action,
    target,
    reason: reason.trim(),
    result,
    meta: { ...meta, admin: true, retain: true },
  });
}

/**
 * Record a structured verifier API-key lifecycle event.
 *
 * Lifecycle actions:
 *   'verifier_key.provision', 'verifier_key.rotate', 'verifier_key.revoke'
 *
 * @param {object} opts
 * @param {string} opts.keyId   - Identifier of the verifier API key (actor)
 * @param {string} opts.action  - Lifecycle action (see above)
 * @param {string} [opts.target] - Verifier/org the key belongs to
 * @param {string} opts.result  - 'success' | 'failure'
 * @param {string[]} [opts.scopes] - Scopes attached to the key at event time
 * @param {string} [opts.reason]   - Human-readable reason (e.g. revocation cause)
 * @param {object} [opts.meta]     - Any extra context
 */
function auditVerifierKey({ keyId, action, target = null, result, scopes = [], reason = null, meta = {} }) {
  audit({
    actor: keyId,
    action,
    target,
    result,
    meta: { ...meta, scopes, reason },
  });
}

/**
 * Record a human review decision on an issuer anomaly alert.
 *
 * Emits a structured audit entry with the reviewer (actor), the alert
 * identifier (target), the decision action, and metadata capturing the
 * reason, prior status and decision timestamp. Sensitive values in `meta`
 * are redacted by the underlying `audit` helper and the entry is written
 * through the same hash-chained append path as every other audit record.
 *
 * @param {object} opts
 * @param {string} opts.alertId     - Identifier of the anomaly alert (target)
 * @param {string} opts.decision    - 'dismiss' | 'escalate'
 * @param {string} opts.actor       - Reviewer wallet performing the decision
 * @param {string} [opts.reason]    - Human-readable justification
 * @param {string} [opts.priorStatus] - Alert status before the decision
 * @param {string} [opts.newStatus]   - Alert status after the decision
 * @param {string} [opts.requestId] - Correlation ID for the originating request
 * @param {string} [opts.result]    - 'success' | 'failure' (default 'success')
 * @param {object} [opts.meta]      - Any extra context
 * @returns {object} the audit entry that was written
 */
function auditAnomalyReview({
  alertId,
  decision,
  actor,
  reason = null,
  priorStatus = null,
  newStatus = null,
  requestId = null,
  result = 'success',
  meta = {},
}) {
  const normalized = String(decision || '').toLowerCase();
  let action;
  if (normalized === 'dismiss' || normalized === 'dismissed') {
    action = ANOMALY_REVIEW_ACTIONS.DISMISS;
  } else if (normalized === 'escalate' || normalized === 'escalated') {
    action = ANOMALY_REVIEW_ACTIONS.ESCALATE;
  } else {
    throw new Error(`audit: unknown anomaly review decision: ${decision}`);
  }

  const timestamp = new Date().toISOString();
  const entry = {
    timestamp,
    actor,
    requestId,
    action,
    target: alertId,
    result,
    meta: redactSensitive({
      ...meta,
      reason,
      priorStatus,
      newStatus,
      timestamp,
    }),
  };
  writeAuditEntry(entry);
  return entry;
 * Record a signing authorization event for a high-impact on-chain operation.
 *
 * Signing authorization events capture who authorized a signing operation,
 * which key identifier (never key material) was used, the operation being
 * signed, and the outcome. Any key material passed in `meta` is stripped by
 * the redaction guard before it can reach the audit trail.
 *
 * @param {object} opts
 * @param {string} opts.actor       - Wallet/principal that authorized the signing
 * @param {string} opts.keyId       - Identifier of the signing key (not key material)
 * @param {string} opts.operation   - On-chain operation being authorized
 * @param {string} opts.outcome     - 'success' | 'failure' | 'denied'
 * @param {string} [opts.target]    - Subject of the operation (contract, tx, etc.)
 * @param {string} [opts.requestId] - Correlation ID for the originating request
 * @param {string} [opts.provider]  - Signing provider/custody backend (e.g. 'kms', 'hsm')
 * @param {string} [opts.reason]    - Human-readable reason (e.g. denial cause)
 * @param {object} [opts.meta]      - Any extra context (redacted before writing)
 */
function auditSigningAuthorization({
  actor,
  keyId,
  operation,
  outcome,
  target = null,
  requestId = null,
  provider = null,
 * Record a governance event for issuer organization / location metadata.
 *
 * Captures who changed what, the trusted source of the value, the previous
 * and new values, and the verification status before/after the change so
 * that user-facing records can distinguish verified organization data from
 * unverified display text.
 *
 * @param {object} opts
 * @param {string} opts.actor            - Wallet/operator performing the change
 * @param {string} opts.action           - 'issuer.metadata.update' | 'issuer.metadata.verify' | 'issuer.metadata.reject'
 * @param {string} [opts.target]         - Issuer identifier (wallet / organization id)
 * @param {string} opts.result           - 'success' | 'failure'
 * @param {string} [opts.field]          - Metadata field changed (e.g. 'organization.name', 'location.country')
 * @param {string} [opts.trustedSource]  - Source of truth for the value (e.g. 'registry', 'manual')
 * @param {*}      [opts.previousValue]  - Value before the change
 * @param {*}      [opts.newValue]       - Value after the change
 * @param {string} [opts.previousStatus] - Verification status before the change
 * @param {string} [opts.newStatus]      - Verification status after the change
 * @param {string} [opts.verificationStatus] - Resulting verification status
 * @param {string} [opts.reason]         - Human-readable reason / note
 * @param {object} [opts.meta]           - Any extra context
 */
function auditIssuerMetadata({
  actor,
  action,
  target = null,
  result,
  field = null,
  trustedSource = null,
  previousValue = null,
  newValue = null,
  previousStatus = null,
  newStatus = null,
  verificationStatus = null,
  reason = null,
  meta = {},
}) {
  audit({
    actor,
    requestId,
    action: 'signing.authorize',
    target,
    result: outcome,
    meta: {
      ...meta,
      keyId,
      operation,
      outcome,
      provider,
      reason,
    },
 * Record a sandbox reset event.
 *
 * @param {object} opts
 * @param {string} opts.actor    - Integrator/organization performing the reset
 * @param {string} [opts.target] - Sandbox identifier
 * @param {string} opts.result   - 'success' | 'failure'
 * @param {number} [opts.recordsRemoved] - Number of synthetic records removed
 * @param {string} [opts.reason] - Human-readable reason for the reset
 * @param {object} [opts.meta]   - Any extra safe context
 */
function auditSandboxReset({ actor, target = null, result, recordsRemoved = 0, reason = null, meta = {} }) {
  audit({
    actor,
    action: 'sandbox.reset',
    target,
    result,
    meta: { ...meta, recordsRemoved, reason },
    action,
    target,
    result,
    meta: {
      ...meta,
      field,
      trustedSource,
      previousValue,
      newValue,
      previousStatus,
      newStatus,
      verificationStatus: verificationStatus || newStatus || null,
      reason,
    },
  });
}

/**
 * Persist an audit entry atomically alongside other writes.
 *
 * When a transaction client is provided, the audit row is inserted using that
 * client so it commits (or rolls back) together with the surrounding
 * multi-step operation. The append-only NDJSON log is still written for
 * backward compatibility, but only after the database insert succeeds so a
 * failed transaction does not leave a phantom file entry.
 *
 * @param {object} opts - same shape as `audit`
 * @param {object} [client] - pg client participating in an existing transaction
 * @returns {Promise<object>} the persisted database entry
 */
async function auditTx({ actor, requestId = null, action, target = null, result, meta = {} }, client) {
  assertRequiredFields(action, meta);
async function auditTx({ actor, requestId = null, action, target = null, reason = null, result, meta = {} }, client) {
  const entry = {
    timestamp: new Date().toISOString(),
    actor,
    requestId,
    action,
    target,
    reason,
    result,
    meta: redactSensitive(meta),
  };
  const entry = buildAuditEntry({ actor, requestId, action, target, result, meta });
  const persisted = await writeAuditEntryTx(entry, client);
  writeAuditEntry(entry);
  return persisted;
}

/**
 * Transactional variant of `auditAdmin`. Persists the administrative audit
 * entry atomically with the surrounding mutation.
 */
async function auditAdminTx({ actor, requestId = null, action, target, reason, result, meta = {} }, client) {
  if (!action || typeof action !== 'string') {
    throw new Error('auditAdminTx: action is required');
  }
  if (!target) {
    throw new Error('auditAdminTx: target is required');
  }
  if (!reason || typeof reason !== 'string' || !reason.trim()) {
    throw new Error('auditAdminTx: reason is required');
  }
  if (result !== 'success' && result !== 'failure') {
    throw new Error("auditAdminTx: result must be 'success' or 'failure'");
  }
  return auditTx(
    {
      actor: actor || 'unknown',
      requestId,
      action,
      target,
      reason: reason.trim(),
      result,
      meta: { ...meta, admin: true, retain: true },
    },
    client
  );
}

/**
 * Verify the integrity of the hash chain across the active log file.
 *
 * @returns {{ valid: boolean, entries: number, brokenAt: number|null, reason: string|null }}
 */
function verifyAuditLog() {
  if (!fs.existsSync(AUDIT_LOG_PATH)) {
    return { valid: true, entries: 0, brokenAt: null, reason: null };
  }
  const lines = fs.readFileSync(AUDIT_LOG_PATH, 'utf8').split('\n').filter(Boolean);
  let prevHash = GENESIS_HASH;
  for (let i = 0; i < lines.length; i++) {
    let entry;
    try {
      entry = JSON.parse(lines[i]);
    } catch {
      return { valid: false, entries: lines.length, brokenAt: i, reason: 'unparseable entry' };
    }
    if (entry.prevHash !== prevHash) {
      return { valid: false, entries: lines.length, brokenAt: i, reason: 'prevHash mismatch' };
    }
    const expected = computeEntryHash(entry, prevHash);
    if (entry.hash !== expected) {
      return { valid: false, entries: lines.length, brokenAt: i, reason: 'hash mismatch' };
    }
    prevHash = entry.hash;
  }
  return { valid: true, entries: lines.length, brokenAt: null, reason: null };
}

/**
 * Read all audit entries, optionally filtered by actor and/or date range.
 *
 * @param {object} filters
 * @param {string} [filters.actor]  - exact wallet match
 * @param {string} [filters.action] - exact action match (e.g. 'indexer.pause')
 * @param {string} [filters.from]   - ISO date string (inclusive)
 * @param {string} [filters.to]     - ISO date string (inclusive)
 * @returns {object[]}
 */
function queryAuditLog({ actor, action, target, reason, result, adminOnly, from, to } = {}) {
  if (!fs.existsSync(AUDIT_LOG_PATH)) return [];

  const fromMs = from ? new Date(from).getTime() : null;
  const toMs   = to   ? new Date(to).getTime()   : null;

  const raw = fs.readFileSync(AUDIT_LOG_PATH, 'utf8');
  const entries = raw
    .split('\n')
    .filter(Boolean)
    .map(line => {
      try { return JSON.parse(line); } catch { return null; }
    })
    .filter(Boolean);

  return entries.filter(e => {
    if (actor && e.actor !== actor) return false;
    if (action && e.action !== action) return false;
    if (target && e.target !== target) return false;
    if (result && e.result !== result) return false;
    if (reason) {
      const entryReason = e.reason || (e.meta && e.meta.reason);
      if (entryReason !== reason) return false;
    }
    if (adminOnly && !isAdminAction(e.action) && !(e.meta && e.meta.admin === true)) {
      return false;
    }
    const ts = new Date(e.timestamp).getTime();
    if (fromMs && ts < fromMs) return false;
    if (toMs   && ts > toMs)   return false;
    return true;
  });
}

/**
 * Convenience wrapper returning only administrative audit entries, with the
 * same filtering options as `queryAuditLog`.
 */
function queryAdminAuditLog(filters = {}) {
  return queryAuditLog({ ...filters, adminOnly: true });
}

/**
 * Determine whether an audit entry must be retained regardless of age.
 * Protected entries are those explicitly flagged for retention or whose
 * action is part of the compliance/recovery protected set.
 */
function isProtectedEntry(entry) {
  if (!entry || typeof entry !== 'object') return true; // keep unparseable/unknown
  if (entry.meta && entry.meta.retain === true) return true;
  if (entry.action && AUDIT_PROTECTED_ACTIONS.has(entry.action)) return true;
  return false;
}

/**
 * Retention-aware purge of the audit log.
 *
 * Removes entries older than the configured retention window
 * (AUDIT_RETENTION_DAYS) while refusing to delete entries required for
 * compliance or recovery. The audit log is append-only; this scheduled job
 * is the only sanctioned deletion path.
 *
 * @param {object} [opts]
 * @param {Date}   [opts.now]            - Reference time (defaults to now)
 * @param {number} [opts.retentionDays]  - Override retention window
 * @param {boolean}[opts.dryRun]         - If true, compute but do not write
 * @returns {{purged: number, retained: number, protected: number, dryRun: boolean}}
 */
function purgeAuditLog({ now = new Date(), retentionDays = AUDIT_RETENTION_DAYS, dryRun = false } = {}) {
  const result = { purged: 0, retained: 0, protected: 0, dryRun };

  if (!fs.existsSync(AUDIT_LOG_PATH)) return result;

  const cutoffMs = now.getTime() - retentionDays * 24 * 60 * 60 * 1000;

  const raw = fs.readFileSync(AUDIT_LOG_PATH, 'utf8');
  const lines = raw.split('\n').filter(Boolean);

  const kept = [];
  for (const line of lines) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      // Never drop unparseable lines — they may be needed for recovery.
      kept.push(line);
      result.protected += 1;
      continue;
    }

    const ts = new Date(entry.timestamp).getTime();
    const expired = Number.isFinite(ts) && ts < cutoffMs;

    if (!expired) {
      kept.push(line);
      result.retained += 1;
    } else if (isProtectedEntry(entry)) {
      kept.push(line);
      result.protected += 1;
    } else {
      result.purged += 1;
    }
  }

  if (!dryRun && result.purged > 0) {
    const tmpPath = `${AUDIT_LOG_PATH}.purge.tmp`;
    fs.writeFileSync(tmpPath, kept.length ? kept.join('\n') + '\n' : '', 'utf8');
    fs.renameSync(tmpPath, AUDIT_LOG_PATH);
  }

  return result;
}

/**
 * Export audit entries as NDJSON for authorized operators.
 * Callers must have already passed `canExportAudit`.
 *
 * @param {object} [filters] - same shape as `queryAuditLog`
 * @returns {string} NDJSON payload
 */
function exportAuditLog(filters = {}) {
  const entries = queryAuditLog(filters);
  return entries.map(e => JSON.stringify(e)).join('\n') + (entries.length ? '\n' : '');
}

module.exports = {
  audit,
  auditTx,
  auditAnomalyReview,
  auditSigningAuthorization,
  auditAdmin,
  auditAdminTx,
  auditAccess,
  auditVerifierKey,
  auditIssuerMetadata,
  writeAuditEntryTx,
  auditVerifierKey,
  auditSandboxReset,
  queryAuditLog,
  queryAdminAuditLog,
  purgeAuditLog,
  isProtectedEntry,
  isAdminAction,
  verifyAuditLog,
  exportAuditLog,
  hasAuditAccess,
  canReadAudit,
  canExportAudit,
  canWriteAudit,
  emitAuditAccessDenied,
  AUDIT_ACCESS_ROLES,
  redactSensitive,
  ACCEPTED_ACTIONS,
  AUDIT_RETENTION_DAYS,
  AUDIT_PROTECTED_ACTIONS,
  ACCEPTED_ACTIONS,
  ANOMALY_REVIEW_ACTIONS,
  ADMIN_ACTIONS,
  ACCESS_HISTORY_ACTIONS,
  ACCESS_ACTOR_CATEGORIES,
  ACCESS_PURPOSES,
  redactSensitive,
  AUDIT_RETENTION_DAYS,
  AUDIT_PROTECTED_ACTIONS,
  AUDIT_ENTRY_FIELDS,
};
