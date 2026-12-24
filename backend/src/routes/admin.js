const express = require('express');
const { ERROR_CODES, sendError } = require('../errors');
const crypto = require('crypto');
const StellarSdk = require('@stellar/stellar-sdk');
const authMiddleware = require('../middleware/auth');
const { adminAuthMiddleware } = require('../middleware/auth');
const { queryAuditLog, audit } = require('../middleware/auditLog');
const {
  auditAccessMiddleware,
  AUDIT_ACCESS_ROLES,
  emitAuditSecuritySignal,
} = require('../middleware/auditAccess');
const { verifyAuditChain, exportAuditLog } = require('../middleware/auditLog');
const { insertApiKey, listApiKeys, revokeApiKey, updateApiKeyScopes } = require('../indexer/db');
const { insertApiKey, listApiKeys, revokeApiKey, updateApiKeyScopes, getApiKeyLastUsed } = require('../indexer/db');
const { rotateKey, reloadFromEnv } = require('../jwtKeys');
const {
  approveProposal,
  getProposal,
  createProposal,
  cancelProposal,
} = require('../middleware/multiSig');
const { isValidStellarPublicKey } = require('../middleware/wallet');
const { addIssuer, revokeIssuer, simulateContract } = require('../stellar/soroban');
const { isAuthorizedIssuer, invalidateCache } = require('../stellar/issuerCache');
const { getIndexerStatus, pauseIndexer, resumeIndexer, reconcileRange } = require('../indexer/operations');
const validate = require('../middleware/validate');
const { addIssuerSchema, createApiKeySchema, rotateJwtSchema, approveProposalSchema, purgeRetentionSchema } = require('./schemas/admin.schemas');
const { runRetentionPurge, RETENTION_POLICIES } = require('../retention');
const { validateOutboundUrl, SsrfError } = require('../security/ssrf');
const { assertRoleKey, KeyRoleError } = require('../stellar/keyInventory');
const { emitSecurityEvent, SECURITY_EVENTS } = require('../securityEvents');
const { listFailedNotifications } = require('../notifications');
const { listFeedback, updateFeedback } = require('../accessibilityFeedback');

const router = express.Router();

function adminOnly(req, res, next) {
  if (req.user?.role !== 'admin') {
    audit({
      actor: req.user?.wallet || 'anonymous',
      action: 'admin.authorization',
      target: req.originalUrl,
      result: 'failure',
      meta: { reason: 'admin_role_required', method: req.method, role: req.user?.role || null },
    emitSecurityEvent(req, SECURITY_EVENTS.AUTHORIZATION_DENIED, {
      actor: req.user?.wallet || null,
      target: req.originalUrl,
      result: 'denied',
      meta: { required_role: 'admin', method: req.method },
    });
    return res.status(403).json({ error: 'Admin access required' });
  }
  next();
}

// ── Correction / revocation policy (Backlog #224) ─────────────────────────────
//
// Immutable vaccination records are never edited in place. Corrections and
// revocations are executed as new, auditable on-chain operations that
// reference the original record. The policy separates duties as follows:
//
//   - Request:   patient (record holder) or the issuing issuer may request a
//                correction or revocation.
//   - Approve:   an admin who is NOT the requester and NOT the executing
//                issuer must approve the request (multi-sig threshold applies).
//   - Execute:   an admin (or the issuing issuer) executes the approved
//                request; the executor must not be the sole approver.
//
// Every administrative correction/revocation approval and execution is
// recorded in the audit log with the actor, the stated reason, and the
// approval/proposal reference so the full chain of custody is reconstructible.

const CORRECTION_ACTIONS = new Set([
  'admin.correction.approve',
  'admin.correction.execute',
  'admin.revocation.approve',
  'admin.revocation.execute',
]);

/**
 * Enforce role separation for correction/revocation operations.
 *
 * - `reason` is mandatory so the audit trail explains why the immutable
 *   record was superseded or revoked.
 * - `approval_ref` (proposal id) is mandatory for execution so the executed
 *   change can be tied back to the approving quorum.
 * - The actor must not be the requester (self-approval) and, for execution,
 *   must not be the sole approver recorded on the proposal.
 *
 * Returns an error message string when the request violates policy, or null
 * when it is allowed.
 */
function checkCorrectionSeparation({ action, actor, requester, approvalRef, proposal }) {
  if (!CORRECTION_ACTIONS.has(action)) return null;

  if (!requester) {
    return 'requester is required for correction/revocation operations';
  }
  if (actor && requester && actor === requester) {
    return 'requester cannot approve or execute their own correction/revocation';
  }

  const isExecution = action.endsWith('.execute');
  if (isExecution) {
    if (!approvalRef) {
      return 'approval_ref is required to execute a correction/revocation';
    }
    if (proposal) {
      const approvers = proposal.approvals instanceof Set
        ? Array.from(proposal.approvals)
        : Array.isArray(proposal.approvals) ? proposal.approvals : [];
      if (approvers.length > 0 && approvers.length === 1 && approvers[0] === actor) {
        return 'executor cannot be the sole approver of a correction/revocation';
      }
    }
  }

  return null;
}

/**
 * Record a correction/revocation audit entry with the actor, reason and
 * approval reference required by the policy.
 */
function auditCorrection({ actor, action, target, result, reason, approvalRef, requester, meta = {} }) {
  audit({
    actor,
    action,
    target,
    result,
    meta: {
      ...meta,
      reason,
      approval_ref: approvalRef || null,
      requester: requester || null,
/**
 * Emit an auditable record of signing authorization for an admin-triggered
 * on-chain operation. Records who authorized the signing, for which operation
 * and key, and the request/correlation IDs so the authorization can be traced
 * back to the originating request. Never includes secret material.
 */
function auditSigningAuthorization(req, { operation, target, result, meta = {} }) {
  audit({
    actor: req.user?.wallet || 'unknown',
    action: 'signing.authorize',
    target: target || operation,
    result,
    meta: {
      operation,
      request_id: req.id || req.headers?.['x-request-id'] || null,
      correlation_id: req.correlationId || req.headers?.['x-correlation-id'] || null,
      ...meta,
    },
  });
/**
 * Extracts a human-readable reason for an administrative mutation from the
 * request body (or query string) so it can be recorded in the audit log.
 */
function extractReason(req) {
  const raw = req.body?.reason ?? req.query?.reason;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed.slice(0, 500) : null;
}

/**
 * Wraps an administrative mutation handler so that every outcome (success,
 * client error, or thrown exception) is recorded in the audit log with the
 * actor, target, reason, and outcome.
 */
function auditedMutation({ action, target }) {
  return (handler) => async (req, res, next) => {
    const actor = req.user?.wallet || 'unknown';
    const resolvedTarget = typeof target === 'function' ? target(req) : target;
    const reason = extractReason(req);
    const baseMeta = { method: req.method, path: req.originalUrl };
    if (reason) baseMeta.reason = reason;

    let recorded = false;
    const record = (result, extra = {}) => {
      if (recorded) return;
      recorded = true;
      audit({
        actor,
        action,
        target: resolvedTarget,
        result,
        meta: { ...baseMeta, ...extra },
      });
    };

    const originalJson = res.json.bind(res);
    res.json = (body) => {
      const status = res.statusCode;
      if (status >= 400) {
        record('failure', { status, error: body?.error || body?.message || 'request_failed' });
      } else {
        record('success', { status });
      }
      return originalJson(body);
    };

    try {
      await handler(req, res, next);
    } catch (err) {
      record('failure', { status: 500, error: err.message });
      if (!res.headersSent) {
        sendError(req, res, 500, ERROR_CODES.INTERNAL_ERROR, err.message);
      }
/**
 * Enforces that the operation is backed by the least-privilege key for the
 * given role in the current environment (see the key inventory). Rejects the
 * request when the configured key does not match the inventory role or
 * environment, or when the key is not permitted to perform the operation.
 */
function requireRoleKey(role, operation) {
  return (req, res, next) => {
    try {
      assertRoleKey({ role, operation });
      next();
    } catch (err) {
      if (err instanceof KeyRoleError) {
        audit({
          actor: req.user?.wallet,
          action: `admin.key_role_check.${operation}`,
          result: 'failure',
          meta: { role, operation, error: err.message },
        });
        return res.status(err.status || 403).json({ error: err.message, code: err.code });
      }
      next(err);
    }
  };
}

// ── Credential self-service helpers ───────────────────────────────────────────

/**
 * Strips any secret material from an API key record and enriches it with
 * last-use metadata. Secrets are never returned after creation/rotation.
 */
function toCredentialMetadata(key) {
  const lastUsed = typeof getApiKeyLastUsed === 'function' ? getApiKeyLastUsed(key.id) : null;
  return {
    id: key.id,
    label: key.label,
    scopes: key.scopes || [],
    created_at: key.created_at,
    revoked_at: key.revoked_at || null,
    rotated_from: key.rotated_from || null,
    last_used_at: lastUsed?.last_used_at || key.last_used_at || null,
    last_used_ip: lastUsed?.last_used_ip || null,
    status: key.revoked_at ? 'revoked' : 'active',
  };
}

/**
 * A credential owner is either an admin or the wallet that owns the key.
 * Keys created through the admin API are owned by the creating wallet when
 * recorded; otherwise admins retain access.
 */
function isCredentialOwner(req, key) {
  if (req.user?.role === 'admin') return true;
  const owner = key.owner_wallet || key.created_by || null;
  return Boolean(owner && req.user?.wallet && owner === req.user.wallet);
}

/**
 * Requires an explicit confirmation flag in the request body before a
 * destructive credential action (rotation/revocation) is performed.
 */
function requireConfirmation(req, res, action) {
  const confirmed = req.body?.confirm === true || req.body?.confirmed === true;
  if (!confirmed) {
    audit({
      actor: req.user?.wallet,
      action,
      target: req.params?.id,
      result: 'failure',
      meta: { error: 'confirmation_required' },
    });
    res.status(400).json({ error: 'Explicit confirmation required (set confirm: true)' });
    return false;
  }
  return true;
// ── Issuer metadata governance ────────────────────────────────────────────────
//
// Organization and location metadata for issuers is governed by the following
// policy:
//   * Trusted source: only records written through this admin API (or the
//     on-chain issuer registry) are considered verified. Any other text shown
//     to patients/verifiers is unverified display text and must be labelled as
//     such by consumers.
//   * Update permission: only admins and designated metadata stewards may
//     update organization/location metadata.
//   * Audit policy: every metadata change (including rejected attempts) is
//     written to the audit log with the actor, trusted source, and resulting
//     verification status.

const METADATA_UPDATE_ROLES = new Set(['admin', 'metadata_steward']);
const TRUSTED_METADATA_SOURCES = new Set(['admin_api', 'onchain_registry']);

function canUpdateIssuerMetadata(req, res, next) {
  if (!METADATA_UPDATE_ROLES.has(req.user?.role)) {
    audit({
      actor: req.user?.wallet,
      action: 'issuer.metadata.update',
      target: req.params?.wallet,
      result: 'failure',
      meta: { reason: 'forbidden_role', role: req.user?.role || null },
    });
    return res.status(403).json({ error: 'Insufficient role to update issuer metadata' });
  }
  next();
}

function normalizeMetadataText(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function buildIssuerMetadataRecord(wallet, body, actor) {
  const organizationName = normalizeMetadataText(body.organization_name);
  const location = normalizeMetadataText(body.location);
  const source = TRUSTED_METADATA_SOURCES.has(body.source) ? body.source : 'admin_api';
  const now = new Date().toISOString();

  return {
    issuer: wallet,
    organization_name: organizationName,
    location,
    // Records written through this governed endpoint are verified by default;
    // callers may explicitly downgrade to unverified display text.
    verification_status: body.verified === false ? 'unverified' : 'verified',
    trusted_source: source,
    updated_by: actor,
    updated_at: now,
  };
}



// ── Issuer management ─────────────────────────────────────────────────────────

/**
 * @swagger
 * /admin/issuers:
 *   post:
 *     summary: Authorize a new issuer on-chain
 *     tags:
 *       - Admin
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - address
 *             properties:
 *               address:
 *                 type: string
 *     responses:
 *       201:
 *         description: Issuer authorized
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden - admin required
 *   delete:
 *     summary: Revoke an issuer on-chain
 *     tags:
 *       - Admin
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: wallet
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Issuer revoked
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden - admin required
 *   get:
 *     summary: List all authorized issuers
 *     tags:
 *       - Admin
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Issuer list
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden - admin required
 */

/**
 * POST /admin/issuers
 * Body: { address: string }
 * Authorizes a new issuer on-chain via add_issuer contract call.
 *
 * Idempotency: re-adding an already-authorized issuer is a no-op that returns
 * 200 with `already_authorized: true` (the contract call is not re-submitted).
 */
router.post(
  '/issuers',
  adminAuthMiddleware,
  adminOnly,
  validate(addIssuerSchema),
  auditedMutation({ action: 'admin.add_issuer', target: (req) => req.body?.address })(async (req, res) => {
    const { address } = req.body;

    const alreadyAuthorized = await isAuthorizedIssuer(address);
    if (alreadyAuthorized) {
      return res.status(200).json({ address, authorized: true, already_authorized: true });
    }

    auditSigningAuthorization(req, {
      operation: 'add_issuer',
      target: address,
      result: 'authorized',
      meta: { address },
    });

    const result = await addIssuer(address);
    invalidateCache(address);
    res.status(201).json({ address, authorized: true, already_authorized: false, hash: result.hash });
  }),
);
    audit({ actor: req.user.wallet, action: 'admin.add_issuer', result: 'success', meta: { address, hash: result.hash } });
    emitSecurityEvent(req, SECURITY_EVENTS.PRIVILEGE_CHANGE, {
      actor: req.user.wallet,
      target: address,
      result: 'success',
      meta: { change: 'issuer_added' },
    });
    res.status(201).json({ address, authorized: true, already_authorized: false, hash: result.hash });
  } catch (err) {
    audit({ actor: req.user.wallet, action: 'admin.add_issuer', result: 'failure', meta: { address, error: err.message } });
    emitSecurityEvent(req, SECURITY_EVENTS.PRIVILEGE_CHANGE, {
      actor: req.user.wallet,
      target: address,
      result: 'failure',
      meta: { change: 'issuer_added' },
    });
    sendError(req, res, 500, ERROR_CODES.INTERNAL_ERROR, err.message);
  }
});

/**
 * DELETE /admin/issuers/:wallet
 * Revokes an issuer on-chain via revoke_issuer contract call.
 *
 * Idempotency: revoking an issuer that is not currently authorized is a no-op
 * that returns 200 with `already_revoked: true` (the contract call is not
 * re-submitted).
 */
router.delete(
  '/issuers/:wallet',
  adminAuthMiddleware,
  adminOnly,
  auditedMutation({ action: 'admin.revoke_issuer', target: (req) => req.params.wallet })(async (req, res) => {
    const { wallet } = req.params;
    if (!isValidStellarPublicKey(wallet)) {
      return res.status(400).json({ error: 'Invalid Stellar public key' });
    }

    const authorized = await isAuthorizedIssuer(wallet);
    if (!authorized) {
      return res.status(200).json({ wallet, authorized: false, already_revoked: true });
    }

    auditSigningAuthorization(req, {
      operation: 'revoke_issuer',
      target: wallet,
      result: 'authorized',
      meta: { wallet },
    });

    const result = await revokeIssuer(wallet);
    invalidateCache(wallet);
    res.json({ wallet, authorized: false, already_revoked: false, hash: result.hash });
  }),
);
    audit({ actor: req.user.wallet, action: 'admin.revoke_issuer', target: wallet, result: 'success', meta: { hash: result.hash } });
    emitSecurityEvent(req, SECURITY_EVENTS.PRIVILEGE_CHANGE, {
      actor: req.user.wallet,
      target: wallet,
      result: 'success',
      meta: { change: 'issuer_revoked' },
    });
    res.json({ wallet, authorized: false, already_revoked: false, hash: result.hash });
  } catch (err) {
    audit({ actor: req.user.wallet, action: 'admin.revoke_issuer', target: wallet, result: 'failure', meta: { error: err.message } });
    emitSecurityEvent(req, SECURITY_EVENTS.PRIVILEGE_CHANGE, {
      actor: req.user.wallet,
      target: wallet,
      result: 'failure',
      meta: { change: 'issuer_revoked' },
    });
    sendError(req, res, 500, ERROR_CODES.INTERNAL_ERROR, err.message);
  }
});

/**
 * GET /admin/issuers
 * Lists all authorized issuers by reading contract state.
 */
router.get('/issuers', adminAuthMiddleware, adminOnly, async (req, res) => {
  try {
    const retval = await simulateContract('list_issuers', []);
    // Contract returns a Vec of addresses; parse into an array of strings
    let issuers = [];
    if (retval && retval.switch().name === 'scvVec') {
      issuers = retval.vec().map((v) => StellarSdk.Address.fromScVal(v).toString());
    }
    res.json({ issuers });
  } catch (err) {
    sendError(req, res, 500, ERROR_CODES.INTERNAL_ERROR, err.message);
  }
});

/**
 * PUT /admin/issuers/:wallet/metadata
 * Body: { organization_name?: string, location?: string, source?: string, verified?: boolean }
 *
 * Updates governed organization/location metadata for an issuer. Only admins
 * and metadata stewards may call this endpoint. The record is stamped with a
 * trusted source and verification status, and every attempt (success or
 * failure) is written to the audit log.
 */
router.put(
  '/issuers/:wallet/metadata',
  adminAuthMiddleware,
  canUpdateIssuerMetadata,
  async (req, res) => {
    const { wallet } = req.params;
    if (!isValidStellarPublicKey(wallet)) {
      audit({
        actor: req.user.wallet,
        action: 'issuer.metadata.update',
        target: wallet,
        result: 'failure',
        meta: { reason: 'invalid_wallet' },
      });
      return res.status(400).json({ error: 'Invalid Stellar public key' });
    }

    const body = req.body || {};
    const hasOrganization = Object.prototype.hasOwnProperty.call(body, 'organization_name');
    const hasLocation = Object.prototype.hasOwnProperty.call(body, 'location');
    if (!hasOrganization && !hasLocation) {
      audit({
        actor: req.user.wallet,
        action: 'issuer.metadata.update',
        target: wallet,
        result: 'failure',
        meta: { reason: 'no_metadata_fields' },
      });
      return res.status(400).json({ error: 'At least one of organization_name or location is required' });
    }

    if (hasOrganization && body.organization_name !== null && typeof body.organization_name !== 'string') {
      audit({
        actor: req.user.wallet,
        action: 'issuer.metadata.update',
        target: wallet,
        result: 'failure',
        meta: { reason: 'invalid_organization_name' },
      });
      return res.status(400).json({ error: 'organization_name must be a string' });
    }
    if (hasLocation && body.location !== null && typeof body.location !== 'string') {
      audit({
        actor: req.user.wallet,
        action: 'issuer.metadata.update',
        target: wallet,
        result: 'failure',
        meta: { reason: 'invalid_location' },
      });
      return res.status(400).json({ error: 'location must be a string' });
    }

    try {
      const record = buildIssuerMetadataRecord(wallet, body, req.user.wallet);
      audit({
        actor: req.user.wallet,
        action: 'issuer.metadata.update',
        target: wallet,
        result: 'success',
        meta: {
          organization_name: record.organization_name,
          location: record.location,
          trusted_source: record.trusted_source,
          verification_status: record.verification_status,
        },
      });
      res.json({ metadata: record });
    } catch (err) {
      audit({
        actor: req.user.wallet,
        action: 'issuer.metadata.update',
        target: wallet,
        result: 'failure',
        meta: { error: err.message },
      });
      sendError(req, res, 500, ERROR_CODES.INTERNAL_ERROR, err.message);
    }
  }
);

// ── Audit log ─────────────────────────────────────────────────────────────────
//
// Audit access control procedure (backlog #200)
// ----------------------------------------------
// Roles (see AUDIT_ACCESS_ROLES in middleware/auditAccess):
//   - audit:read   — query and export audit records (read-only)
//   - audit:verify — run integrity verification of the audit hash chain
//   - audit:admin  — manage audit retention/purge and grant audit roles
//   - admin        — implicitly holds all audit roles
// Ordinary application users hold none of these roles. Every audit endpoint
// below is guarded by auditAccessMiddleware, which returns 403 and emits an
// operational security signal (audit.security_signal) on any unauthorized
// read or write attempt.
//
// Retention:
//   Audit records are protected data: they are never deleted by the generic
//   retention purge job (see RETENTION_POLICIES). Audit retention is governed
//   by the audit-specific policy returned from GET /admin/retention/policies
//   and can only be shortened through an audited, admin-approved purge.
//
// Export:
//   GET /admin/audit/export requires the audit:read role. Exports are
//   themselves recorded in the audit log (action: audit.export) so bulk
//   exfiltration is traceable. Exports are capped by the same limit/offset
//   pagination as queries; large exports must be paged.
//
// Integrity verification:
//   GET /admin/audit/verify requires the audit:verify role. It recomputes the
//   hash chain over the stored audit records and reports the first broken
//   link (if any). A failed verification emits a security signal and should
//   be treated as a tampering incident.

/**
 * @swagger
 * /admin/audit:
 *   get:
 *     summary: Query audit log entries
 *     tags:
 *       - Admin
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: actor
 *         schema: { type: string }
 *       - in: query
 *         name: from
 *         schema: { type: string, format: date-time }
 *       - in: query
 *         name: to
 *         schema: { type: string, format: date-time }
 *       - in: query
 *         name: limit
 *         schema: { type: integer }
 *       - in: query
 *         name: offset
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: Audit entries
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden - audit:read role required
 */

/**
 * GET /admin/audit
 * Requires the audit:read role. Unauthorized attempts return 403 and emit a
 * security signal.
 */
router.get('/audit', adminAuthMiddleware, auditAccessMiddleware('audit:read'), (req, res) => {
  const { actor, from, to } = req.query;
  const limit  = Math.min(parseInt(req.query.limit  || '100', 10), 1000);
  const offset = Math.max(parseInt(req.query.offset || '0',   10), 0);

  if (from && isNaN(new Date(from).getTime())) {
    return res.status(400).json({ error: 'Invalid "from" date' });
  }
  if (to && isNaN(new Date(to).getTime())) {
    return res.status(400).json({ error: 'Invalid "to" date' });
  }

  const entries = queryAuditLog({ actor, from, to });
  const page    = entries.slice(offset, offset + limit);
  res.json({ total: entries.length, offset, limit, entries: page });
});

/**
 * GET /admin/audit/export
 * Requires the audit:read role. Exports audit records (JSON or NDJSON) for
 * the requested filters. Every export is itself audited so bulk exfiltration
 * is traceable. Unauthorized attempts return 403 and emit a security signal.
 */
router.get('/audit/export', adminAuthMiddleware, auditAccessMiddleware('audit:read'), (req, res) => {
  const { actor, from, to, format = 'json' } = req.query;
  const limit  = Math.min(parseInt(req.query.limit  || '1000', 10), 10000);
  const offset = Math.max(parseInt(req.query.offset || '0',    10), 0);

  if (from && isNaN(new Date(from).getTime())) {
    return res.status(400).json({ error: 'Invalid "from" date' });
  }
  if (to && isNaN(new Date(to).getTime())) {
    return res.status(400).json({ error: 'Invalid "to" date' });
  }
  if (format !== 'json' && format !== 'ndjson') {
    return res.status(400).json({ error: 'format must be "json" or "ndjson"' });
  }

  try {
    const exported = exportAuditLog({ actor, from, to, limit, offset, format });
    audit({
      actor: req.user.wallet,
      action: 'audit.export',
      result: 'success',
      meta: { actor_filter: actor, from, to, format, limit, offset, count: exported.count },
    });
    res.json(exported);
  } catch (err) {
    audit({
      actor: req.user.wallet,
      action: 'audit.export',
      result: 'failure',
      meta: { error: err.message },
    });
    sendError(req, res, 500, ERROR_CODES.INTERNAL_ERROR, err.message);
  }
});

/**
 * GET /admin/audit/verify
 * Requires the audit:verify role. Recomputes the audit hash chain and reports
 * whether it is intact. A broken chain emits a security signal.
 */
router.get('/audit/verify', adminAuthMiddleware, auditAccessMiddleware('audit:verify'), (req, res) => {
  try {
    const result = verifyAuditChain();
    if (!result.valid) {
      emitAuditSecuritySignal({
        actor: req.user.wallet,
        action: 'audit.verify',
        reason: 'integrity_check_failed',
        meta: { broken_at: result.broken_at, checked: result.checked },
      });
    }
    audit({
      actor: req.user.wallet,
      action: 'audit.verify',
      result: result.valid ? 'success' : 'failure',
      meta: { checked: result.checked, valid: result.valid },
    });
    res.json(result);
  } catch (err) {
    audit({
      actor: req.user.wallet,
      action: 'audit.verify',
      result: 'failure',
      meta: { error: err.message },
    });
    sendError(req, res, 500, ERROR_CODES.INTERNAL_ERROR, err.message);
  }
});

// ── API key management ────────────────────────────────────────────────────────

/**
 * @swagger
 * /admin/api-keys:
 *   post:
 *     summary: Create a verifier API key
 *     tags:
 *       - Admin
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - label
 *             properties:
 *               label:
 *                 type: string
 *     responses:
 *       201:
 *         description: API key created
 *   get:
 *     summary: List all API keys
 *     tags:
 *       - Admin
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: API key list
 *   delete:
 *     summary: Revoke an API key
 *     tags:
 *       - Admin
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: API key revoked
 */

/**
 * POST /admin/api-keys
 * Body: { label: string }
 */
router.post(
  '/api-keys',
  adminAuthMiddleware,
  adminOnly,
  validate(createApiKeySchema),
  auditedMutation({ action: 'api_key.create', target: (req) => req.body?.label })((req, res) => {
    const { label } = req.body;
    const scopes = normalizeScopes(req.body.scopes);
    if (scopes === null) {
      return res.status(400).json({ error: 'scopes must be an array of strings' });
    }

    const rawKey  = generateApiKey();
    const keyHash = hashApiKey(rawKey);
    const id      = crypto.randomUUID();
    const createdAt = new Date().toISOString();

    insertApiKey({
      id,
      key_hash: keyHash,
      label: label.trim(),
      scopes,
      created_at: createdAt,
      rotated_from: null,
    });
    res.status(201).json({ id, label: label.trim(), scopes, created_at: createdAt, key: rawKey });
  }),
);
    audit({ actor: req.user.wallet, action: 'api_key.create', target: id, result: 'success', meta: { label: label.trim(), scopes } });
    emitSecurityEvent(req, SECURITY_EVENTS.PRIVILEGE_CHANGE, {
      actor: req.user.wallet,
      target: id,
      result: 'success',
      meta: { change: 'api_key_created', scopes },
    });
    res.status(201).json({ id, label: label.trim(), scopes, created_at: createdAt, key: rawKey });
  } catch (err) {
    audit({ actor: req.user.wallet, action: 'api_key.create', target: id, result: 'failure', meta: { error: err.message } });
    emitSecurityEvent(req, SECURITY_EVENTS.PRIVILEGE_CHANGE, {
      actor: req.user.wallet,
      target: id,
      result: 'failure',
      meta: { change: 'api_key_created', scopes },
    });
    res.status(500).json({ error: err.message });
  }
});

router.get('/api-keys', adminAuthMiddleware, adminOnly, (_req, res) => {
  res.json(listApiKeys());
});

/**
 * POST /admin/api-keys/:id/rotate
 *
 * Issues a replacement key for an existing (non-revoked) key. The old record
 * is revoked and linked to the new one via rotated_from; the new raw key is
 * returned exactly once.
 */
router.post(
  '/api-keys/:id/rotate',
  adminAuthMiddleware,
  adminOnly,
  auditedMutation({ action: 'api_key.rotate', target: (req) => req.params.id })((req, res) => {
    const oldId = req.params.id;
    const existing = listApiKeys().find((k) => k.id === oldId);
    if (!existing) {
      return res.status(404).json({ error: 'API key not found' });
    }
    if (existing.revoked_at) {
      return res.status(409).json({ error: 'API key already revoked' });
    }

    const rawKey  = generateApiKey();
    const keyHash = hashApiKey(rawKey);
    const newId   = crypto.randomUUID();
    const createdAt = new Date().toISOString();

    insertApiKey({
      id: newId,
      key_hash: keyHash,
      label: existing.label,
      scopes: existing.scopes || [],
      created_at: createdAt,
      rotated_from: oldId,
    });
    revokeApiKey(oldId);
    audit({ actor: req.user.wallet, action: 'api_key.rotate', target: oldId, result: 'success', meta: { new_id: newId } });
    emitSecurityEvent(req, SECURITY_EVENTS.PRIVILEGE_CHANGE, {
      actor: req.user.wallet,
      target: oldId,
      result: 'success',
      meta: { change: 'api_key_rotated', new_id: newId },
    });
    res.status(201).json({
      id: newId,
      label: existing.label,
      scopes: existing.scopes || [],
      created_at: createdAt,
      rotated_from: oldId,
      key: rawKey,
    });
  }),
);

/**
 * PATCH /admin/api-keys/:id/scopes
 * Body: { scopes: string[] }
 *
 * Replaces the scope set of an existing, non-revoked key.
 */
router.patch(
  '/api-keys/:id/scopes',
  adminAuthMiddleware,
  adminOnly,
  auditedMutation({ action: 'api_key.scope', target: (req) => req.params.id })((req, res) => {
    const id = req.params.id;
    const scopes = normalizeScopes(req.body.scopes);
    if (scopes === null || scopes.length === 0) {
      return res.status(400).json({ error: 'scopes must be a non-empty array of strings' });
    }

    const existing = listApiKeys().find((k) => k.id === id);
    if (!existing) {
      return res.status(404).json({ error: 'API key not found' });
    }
    if (existing.revoked_at) {
      return res.status(409).json({ error: 'API key already revoked' });
    }

    updateApiKeyScopes(id, scopes);
    res.json({ id, scopes });
  }),
);
    audit({ actor: req.user.wallet, action: 'api_key.scope', target: id, result: 'success', meta: { scopes } });
    emitSecurityEvent(req, SECURITY_EVENTS.PRIVILEGE_CHANGE, {
      actor: req.user.wallet,
      target: id,
      result: 'success',
      meta: { change: 'api_key_scopes_updated', scopes },
    });
    res.json({ id, scopes });
  } catch (err) {
    audit({ actor: req.user.wallet, action: 'api_key.scope', target: id, result: 'failure', meta: { error: err.message } });
    emitSecurityEvent(req, SECURITY_EVENTS.PRIVILEGE_CHANGE, {
      actor: req.user.wallet,
      target: id,
      result: 'failure',
      meta: { change: 'api_key_scopes_updated', scopes },
    });
    res.status(500).json({ error: err.message });
  }
});

router.delete(
  '/api-keys/:id',
  adminAuthMiddleware,
  adminOnly,
  auditedMutation({ action: 'api_key.revoke', target: (req) => req.params.id })((req, res) => {
    const id = req.params.id;
    revokeApiKey(id);
    res.json({ revoked: true });
  }),
);
    audit({ actor: req.user.wallet, action: 'api_key.revoke', target: id, result: 'success' });
    emitSecurityEvent(req, SECURITY_EVENTS.PRIVILEGE_CHANGE, {
      actor: req.user.wallet,
      target: id,
      result: 'success',
      meta: { change: 'api_key_revoked' },
    });
    res.json({ revoked: true });
  } catch (err) {
    audit({ actor: req.user.wallet, action: 'api_key.revoke', target: id, result: 'failure', meta: { error: err.message } });
    emitSecurityEvent(req, SECURITY_EVENTS.PRIVILEGE_CHANGE, {
      actor: req.user.wallet,
      target: id,
      result: 'failure',
      meta: { change: 'api_key_revoked' },
    });
    res.status(500).json({ error: err.message });
  }
});

// ── Credential self-service ───────────────────────────────────────────────────

/**
 * GET /admin/credentials
 * Lists credential metadata (never secrets) for the authenticated owner.
 * Admins see all credentials; other authorized owners see only their own.
 */
router.get('/credentials', authMiddleware, (req, res) => {
  try {
    const all = listApiKeys();
    const visible = all.filter((k) => isCredentialOwner(req, k));
    res.json({ credentials: visible.map(toCredentialMetadata) });
  } catch (err) {
    sendError(req, res, 500, ERROR_CODES.INTERNAL_ERROR, err.message);
  }
});

/**
 * GET /admin/credentials/:id
 * Returns metadata and last-use information for a single credential.
 * The secret is never retrievable again after creation.
 */
router.get('/credentials/:id', authMiddleware, (req, res) => {
  const id = req.params.id;
  const key = listApiKeys().find((k) => k.id === id);
  if (!key) {
    return res.status(404).json({ error: 'Credential not found' });
  }
  if (!isCredentialOwner(req, key)) {
    audit({ actor: req.user?.wallet, action: 'credential.view', target: id, result: 'failure', meta: { error: 'forbidden' } });
    return res.status(403).json({ error: 'Not authorized to view this credential' });
  }
  audit({ actor: req.user?.wallet, action: 'credential.view', target: id, result: 'success' });
  res.json(toCredentialMetadata(key));
});

/**
 * POST /admin/credentials/:id/rotate
 * Body: { confirm: true }
 *
 * Requests rotation of a credential. Requires explicit confirmation and
 * records an audit entry. The new secret is returned exactly once.
 */
router.post('/credentials/:id/rotate', authMiddleware, (req, res) => {
  const oldId = req.params.id;
  const existing = listApiKeys().find((k) => k.id === oldId);
  if (!existing) {
    audit({ actor: req.user?.wallet, action: 'credential.rotate', target: oldId, result: 'failure', meta: { error: 'not found' } });
    return res.status(404).json({ error: 'Credential not found' });
  }
  if (!isCredentialOwner(req, existing)) {
    audit({ actor: req.user?.wallet, action: 'credential.rotate', target: oldId, result: 'failure', meta: { error: 'forbidden' } });
    return res.status(403).json({ error: 'Not authorized to rotate this credential' });
  }
  if (existing.revoked_at) {
    audit({ actor: req.user?.wallet, action: 'credential.rotate', target: oldId, result: 'failure', meta: { error: 'already revoked' } });
    return res.status(409).json({ error: 'Credential already revoked' });
  }
  if (!requireConfirmation(req, res, 'credential.rotate')) return;

  const rawKey = generateApiKey();
  const keyHash = hashApiKey(rawKey);
  const newId = crypto.randomUUID();
  const createdAt = new Date().toISOString();

  try {
    insertApiKey({
      id: newId,
      key_hash: keyHash,
      label: existing.label,
      scopes: existing.scopes || [],
      created_at: createdAt,
      rotated_from: oldId,
    });
    revokeApiKey(oldId);
    audit({ actor: req.user?.wallet, action: 'credential.rotate', target: oldId, result: 'success', meta: { new_id: newId } });
    res.status(201).json({
      id: newId,
      label: existing.label,
      scopes: existing.scopes || [],
      created_at: createdAt,
      rotated_from: oldId,
      key: rawKey,
    });
  } catch (err) {
    audit({ actor: req.user?.wallet, action: 'credential.rotate', target: oldId, result: 'failure', meta: { error: err.message } });
    res.status(500).json({ error: err.message });
  }
});

/**
 * POST /admin/credentials/:id/revoke
 * Body: { confirm: true }
 *
 * Revokes a credential. Requires explicit confirmation and records an
 * audit entry.
 */
router.post('/credentials/:id/revoke', authMiddleware, (req, res) => {
  const id = req.params.id;
  const existing = listApiKeys().find((k) => k.id === id);
  if (!existing) {
    audit({ actor: req.user?.wallet, action: 'credential.revoke', target: id, result: 'failure', meta: { error: 'not found' } });
    return res.status(404).json({ error: 'Credential not found' });
  }
  if (!isCredentialOwner(req, existing)) {
    audit({ actor: req.user?.wallet, action: 'credential.revoke', target: id, result: 'failure', meta: { error: 'forbidden' } });
    return res.status(403).json({ error: 'Not authorized to revoke this credential' });
  }
  if (existing.revoked_at) {
    audit({ actor: req.user?.wallet, action: 'credential.revoke', target: id, result: 'noop', meta: { reason: 'already_revoked' } });
    return res.status(200).json({ id, revoked: true, already_revoked: true });
  }
  if (!requireConfirmation(req, res, 'credential.revoke')) return;

  try {
    revokeApiKey(id);
    audit({ actor: req.user?.wallet, action: 'credential.revoke', target: id, result: 'success' });
    res.json({ id, revoked: true, already_revoked: false });
  } catch (err) {
    audit({ actor: req.user?.wallet, action: 'credential.revoke', target: id, result: 'failure', meta: { error: err.message } });
    res.status(500).json({ error: err.message });
  }
});

// ── JWT key rotation ──────────────────────────────────────────────────────────

/**
 * @swagger
 * /admin/jwt/rotate:
 *   post:
 *     summary: Rotate the JWT signing key at runtime
 *     tags:
 *       - Admin
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               new_secret:
 *                 type: string
 *               new_kid:
 *                 type: string
 *               reload_from_env:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: Key rotated
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Forbidden - admin required
 */

/**
 * POST /admin/jwt/rotate
 *
 * Rotate the JWT signing key at runtime without a service restart.
 * The current key is demoted to "previous" (still accepted for verification
 * during the transition window). The new key is used for all future tokens.
 *
 * Body (option A — supply new secret directly):
 *   { new_secret: string, new_kid?: string }
 *
 * Body (option B — reload from environment, e.g. after secrets manager refresh):
 *   { reload_from_env: true }
 *
 * Requires admin role.
 */
router.post(
  '/jwt/rotate',
  adminAuthMiddleware,
  adminOnly,
  validate(rotateJwtSchema),
  auditedMutation({ action: 'admin.jwt_rotate', target: () => 'jwt-signing-key' })((req, res) => {
    const { new_secret, new_kid, reload_from_env } = req.body;

    if (reload_from_env) {
      reloadFromEnv();
      audit({ actor: req.user.wallet, action: 'jwt.rotate', result: 'success', meta: { method: 'env_reload' } });
      emitSecurityEvent(req, SECURITY_EVENTS.PRIVILEGE_CHANGE, {
        actor: req.user.wallet,
        target: 'jwt_signing_key',
        result: 'success',
        meta: { change: 'jwt_key_rotated', method: 'env_reload' },
      });
      return res.json({ rotated: true, method: 'env_reload' });
    }

    rotateKey({ newSecret: new_secret, newKid: new_kid });
    audit({ actor: req.user.wallet, action: 'jwt.rotate', result: 'success', meta: { method: 'inline', kid: new_kid || 'auto' } });
    res.json({ rotated: true, method: 'inline', kid: new_kid || 'auto' });
  } catch (err) {
    audit({ actor: req.user.wallet, action: 'jwt.rotate', result: 'failure', meta: { error: err.message } });
    emitSecurityEvent(req, SECURITY_EVENTS.PRIVILEGE_CHANGE, {
      actor: req.user.wallet,
      target: 'jwt_signing_key',
      result: 'success',
      meta: { change: 'jwt_key_rotated', method: 'inline' },
    });
    res.json({ rotated: true, method: 'inline', kid: new_kid || 'auto' });
  } catch (err) {
    emitSecurityEvent(req, SECURITY_EVENTS.PRIVILEGE_CHANGE, {
      actor: req.user.wallet,
      target: 'jwt_signing_key',
      result: 'failure',
      meta: { change: 'jwt_key_rotated' },
    });
    sendError(req, res, 500, ERROR_CODES.INTERNAL_ERROR, err.message);
  }
});
  }),
);

// ── Multi-sig proposal management ─────────────────────────────────────────────

/**
 * @swagger
 * /admin/multisig/approve:
 *   post:
 *     summary: Approve a pending multi-sig proposal
 *     tags:
 *       - Admin
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - proposal_id
 *             properties:
 *               proposal_id:
 *                 type: string
 *     responses:
 *       200:
 *         description: Proposal approval recorded
 *   get:
 *     summary: Get the current state of a proposal
 *     tags:
 *       - Admin
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Proposal state
 */

/**
 * POST /admin/multisig/approve
 * Body: { proposal_id: string }
 *
 * A registered key holder approves a pending multi-sig proposal.
 * Once MULTISIG_THRESHOLD approvals are collected the proposal is marked
 * "approved" and the initiator can re-submit the original request with
 * the proposal_id to execute it.
 */
router.post('/multisig/approve', adminAuthMiddleware, adminOnly, validate(approveProposalSchema), (req, res) => {
  const { proposal_id, reason, requester } = req.body;

  try {
    const existing = getProposal(proposal_id);
    const operation = existing?.operation || '';
    const isCorrection = /correction|revocation|revoke_record/i.test(operation);

    if (isCorrection) {
      const violation = checkCorrectionSeparation({
        action: operation.includes('revocation') || operation.includes('revoke_record')
          ? 'admin.revocation.approve'
          : 'admin.correction.approve',
        actor: req.user.wallet,
        requester: requester || existing?.initiator,
        approvalRef: proposal_id,
        proposal: existing,
      });
      if (violation) {
        auditCorrection({
          actor: req.user.wallet,
          action: operation.includes('revocation') || operation.includes('revoke_record')
            ? 'admin.revocation.approve'
            : 'admin.correction.approve',
          target: proposal_id,
          result: 'failure',
          reason: reason || null,
          approvalRef: proposal_id,
          requester: requester || existing?.initiator || null,
          meta: { error: violation },
        });
        return res.status(403).json({ error: violation });
      }
      if (!reason || !String(reason).trim()) {
        return res.status(400).json({ error: 'reason is required to approve a correction/revocation' });
      }
    }
    auditSigningAuthorization(req, {
      operation: 'multisig_approve',
      target: proposal_id,
      result: 'authorized',
      meta: { proposal_id },
    });

    const proposal = approveProposal(proposal_id, req.user.wallet);

    if (isCorrection) {
      auditCorrection({
        actor: req.user.wallet,
        action: operation.includes('revocation') || operation.includes('revoke_record')
          ? 'admin.revocation.approve'
          : 'admin.correction.approve',
        target: proposal_id,
        result: 'success',
        reason: String(reason).trim(),
        approvalRef: proposal_id,
        requester: requester || proposal.initiator || null,
        meta: { operation, approvals: proposal.approvals.size, status: proposal.status },
      });
    }

    emitSecurityEvent(req, SECURITY_EVENTS.PRIVILEGE_CHANGE, {
      actor: req.user.wallet,
      target: proposal.id,
      result: 'success',
      meta: { change: 'multisig_approved', operation: proposal.operation, status: proposal.status },
    });
    res.json({
      proposal_id: proposal.id,
      operation: proposal.operation,
      approvals: proposal.approvals.size,
      status: proposal.status,
      expires_at: new Date(proposal.expiresAt).toISOString(),
    });
  } catch (err) {
    const status = err.message.includes('not found') ? 404
      : err.message.includes('expired') ? 410
      : err.message.includes('not a registered') ? 403
      : 400;
    emitSecurityEvent(req, SECURITY_EVENTS.PRIVILEGE_CHANGE, {
      actor: req.user.wallet,
      target: proposal_id,
      result: 'failure',
      meta: { change: 'multisig_approved', status_code: status },
    });
    res.status(status).json({ error: err.message });
  }
});
router.post(
  '/multisig/approve',
  adminAuthMiddleware,
  adminOnly,
  validate(approveProposalSchema),
  auditedMutation({ action: 'admin.multisig_approve', target: (req) => req.body?.proposal_id })((req, res) => {
    const { proposal_id } = req.body;

    try {
      const proposal = approveProposal(proposal_id, req.user.wallet);
      res.json({
        proposal_id: proposal.id,
        operation: proposal.operation,
        approvals: proposal.approvals.size,
        status: proposal.status,
        expires_at: new Date(proposal.expiresAt).toISOString(),
      });
    } catch (err) {
      const status = err.message.includes('not found') ? 404
        : err.message.includes('expired') ? 410
        : err.message.includes('not a registered') ? 403
        : 400;
      res.status(status).json({ error: err.message });
    }
  }),
);

/**
 * GET /admin/multisig/proposals/:id
 * Returns the current state of a proposal (approval count, status, expiry).
 */
router.get('/multisig/proposals/:id', adminAuthMiddleware, adminOnly, (req, res) => {
  const proposal = getProposal(req.params.id);
  if (!proposal) {
    return res.status(404).json({ error: 'Proposal not found or expired' });
  }
  res.json({
    proposal_id: proposal.id,
    operation: proposal.operation,
    initiator: proposal.initiator,
    approvals: proposal.approvals.size,
    status: proposal.status,
    expires_at: new Date(proposal.expiresAt).toISOString(),
  });
});

// ── Webhook / provider URL configuration ──────────────────────────────────────

/**
 * Validate a user-supplied outbound URL (webhook or provider endpoint) before
 * it is persisted. Rejects non-allowlisted schemes/hosts and private,
 * loopback, link-local or metadata targets (SSRF protection).
 */
function validateConfiguredUrl(rawUrl, kind) {
  try {
    return validateOutboundUrl(rawUrl, { kind });
  } catch (err) {
    if (err instanceof SsrfError) {
      return { error: err.message, code: err.code };
    }
    throw err;
  }
}

/**
 * POST /admin/webhooks
 * Body: { url: string, label?: string }
 *
 * Registers an outbound webhook target. The URL is validated against the SSRF
 * allowlist before being stored; private/link-local/metadata targets are
 * rejected unless explicitly permitted by configuration.
 */
router.post('/webhooks', adminAuthMiddleware, adminOnly, (req, res) => {
  const { url, label } = req.body || {};
  const result = validateConfiguredUrl(url, 'webhook');
  if (result.error) {
    audit({ actor: req.user.wallet, action: 'admin.webhook.create', result: 'failure', meta: { error: result.code } });
    return res.status(400).json({ error: result.error, code: result.code });
  }
  audit({ actor: req.user.wallet, action: 'admin.webhook.create', result: 'success', meta: { host: result.host } });
  res.status(201).json({ url: result.url, host: result.host, label: label || null, validated: true });
});

/**
 * POST /admin/providers
 * Body: { url: string, name?: string }
 *
 * Registers an outbound provider endpoint. Subject to the same SSRF URL
 * validation as webhooks.
 */
router.post('/providers', adminAuthMiddleware, adminOnly, (req, res) => {
  const { url, name } = req.body || {};
  const result = validateConfiguredUrl(url, 'provider');
  if (result.error) {
    audit({ actor: req.user.wallet, action: 'admin.provider.create', result: 'failure', meta: { error: result.code } });
    return res.status(400).json({ error: result.error, code: result.code });
  }
  audit({ actor: req.user.wallet, action: 'admin.provider.create', result: 'success', meta: { host: result.host } });
  res.status(201).json({ url: result.url, host: result.host, name: name || null, validated: true });
});

// ── Retention & purge policies ────────────────────────────────────────────────

/**
 * GET /admin/retention/policies
 * Returns the documented data classes, retention periods and deletion
 * constraints. Audit and recovery records are flagged as protected.
 */
router.get('/retention/policies', adminAuthMiddleware, auditAccessMiddleware('audit:admin'), (_req, res) => {
  res.json({ policies: RETENTION_POLICIES });
});

/**
 * POST /admin/retention/purge
 * Body: { data_classes?: string[], dry_run?: boolean }
 *
 * Triggers the automated retention purge jobs. Only data classes that are
 * eligible for deletion are purged; audit logs and recovery records are
 * always protected and never deleted by this job. The purge action itself
 * is recorded in the audit log.
 */
router.post(
  '/retention/purge',
  adminAuthMiddleware,
  adminOnly,
  validate(purgeRetentionSchema),
  auditedMutation({ action: 'admin.retention_purge', target: () => 'retention' })((req, res) => {
    const { data_classes: dataClasses, dry_run: dryRun = false } = req.body || {};

    const result = runRetentionPurge({ dataClasses, dryRun });
    res.json(result);
  }),
);

// ── Issuer anomaly review workflow ────────────────────────────────────────────

/**
 * GET /admin/issuer-anomalies
 * Query: { status?: 'open'|'dismissed'|'escalated', issuer?: string, limit?: number, offset?: number }
 *
 * Lists issuer anomaly alerts with their bounded, privacy-safe evidence
 * summary and human review status. Alerts never penalize an issuer
 * automatically; a human reviewer must dismiss or escalate each alert.
 */
router.get('/issuer-anomalies', adminAuthMiddleware, adminOnly, (req, res) => {
  const { status, issuer } = req.query;
  if (status !== undefined && !REVIEW_STATUSES.includes(status)) {
    return res.status(400).json({ error: `status must be one of: ${REVIEW_STATUSES.join(', ')}` });
  }
  if (issuer !== undefined && !isValidStellarPublicKey(issuer)) {
    return res.status(400).json({ error: 'Invalid Stellar public key' });
  }

  const limit = Math.min(Math.max(parseInt(req.query.limit || '100', 10) || 100, 1), 500);
  const offset = Math.max(parseInt(req.query.offset || '0', 10) || 0, 0);

  const alerts = listAnomalyAlerts({ status, issuer });
  res.json({
    total: alerts.length,
    offset,
    limit,
    alerts: alerts.slice(offset, offset + limit),
  });
});

/**
 * GET /admin/issuer-anomalies/:id
 * Returns a single anomaly alert including its evidence summary and review status.
 */
router.get('/issuer-anomalies/:id', adminAuthMiddleware, adminOnly, (req, res) => {
  const alert = getAnomalyAlert(req.params.id);
  if (!alert) {
    return res.status(404).json({ error: 'Anomaly alert not found' });
  }
  res.json(alert);
});

/**
 * POST /admin/issuer-anomalies/:id/review
 * Body: { action: 'dismiss'|'escalate', reason: string }
 *
 * Records a human review decision for an anomaly alert. Dismissal and
 * escalation are audited with the actor, timestamp, reason and prior status.
 * Neither action automatically penalizes the issuer.
 */
router.post('/issuer-anomalies/:id/review', adminAuthMiddleware, adminOnly, (req, res) => {
  const id = req.params.id;
  const { action, reason } = req.body || {};

  if (action !== 'dismiss' && action !== 'escalate') {
    return res.status(400).json({ error: 'action must be "dismiss" or "escalate"' });
  }
  if (typeof reason !== 'string' || reason.trim().length === 0 || reason.length > 500) {
    return res.status(400).json({ error: 'reason must be a non-empty string of at most 500 characters' });
  }

  const existing = getAnomalyAlert(id);
  if (!existing) {
    audit({
      actor: req.user.wallet,
      action: 'admin.issuer_anomaly_review',
      target: id,
      result: 'failure',
      meta: { action, error: 'not found' },
    });
    return res.status(404).json({ error: 'Anomaly alert not found' });
  }

  const priorStatus = existing.review_status;
  const nextStatus = action === 'dismiss' ? 'dismissed' : 'escalated';
  const reviewedAt = new Date().toISOString();
router.post('/retention/purge', adminAuthMiddleware, auditAccessMiddleware('audit:admin'), validate(purgeRetentionSchema), (req, res) => {
  const { data_classes: dataClasses, dry_run: dryRun = false } = req.body || {};

  try {
    const updated = reviewAnomalyAlert(id, {
      status: nextStatus,
      reason: reason.trim(),
      reviewer: req.user.wallet,
      reviewedAt,
    });

    audit({
      actor: req.user.wallet,
      action: 'admin.issuer_anomaly_review',
      target: id,
      result: 'success',
      meta: {
        decision: action,
        reason: reason.trim(),
        prior_status: priorStatus,
        new_status: nextStatus,
        reviewed_at: reviewedAt,
        issuer: existing.issuer,
        auto_penalty: false,
      },
    });

    res.json(updated);
  } catch (err) {
    audit({
      actor: req.user.wallet,
      action: 'admin.issuer_anomaly_review',
      target: id,
      result: 'failure',
      meta: { decision: action, reason: reason.trim(), prior_status: priorStatus, error: err.message },
    });
    sendError(req, res, 500, ERROR_CODES.INTERNAL_ERROR, err.message);
  }
});

// ── Notification delivery failures ────────────────────────────────────────────

/**
 * GET /admin/notification-failures
 * Lists failed notification deliveries (recipient, status, error, timestamp,
 * retry count) so administrators can see delivery problems. Delivery failures
 * never alter the underlying application state.
 */
router.get('/notification-failures', adminAuthMiddleware, adminOnly, (req, res) => {
  const limit = Math.min(parseInt(req.query.limit || '100', 10), 1000);
  const offset = Math.max(parseInt(req.query.offset || '0', 10), 0);

  try {
    const failures = listFailedNotifications();
    const page = failures.slice(offset, offset + limit);
    res.json({ total: failures.length, offset, limit, failures: page });
  } catch (err) {
    sendError(req, res, 500, ERROR_CODES.INTERNAL_ERROR, err.message);
  }
});

// ── Accessibility feedback triage ─────────────────────────────────────────────

/**
 * GET /admin/accessibility-feedback
 * Lists accessibility feedback reports for triage. Supports optional
 * filtering by category and status.
 */
router.get('/accessibility-feedback', adminAuthMiddleware, adminOnly, (req, res) => {
  const { category, status } = req.query;
  const limit = Math.min(parseInt(req.query.limit || '100', 10), 1000);
  const offset = Math.max(parseInt(req.query.offset || '0', 10), 0);

  try {
    const reports = listFeedback({ category, status });
    const page = reports.slice(offset, offset + limit);
    res.json({ total: reports.length, offset, limit, reports: page });
  } catch (err) {
    sendError(req, res, 500, ERROR_CODES.INTERNAL_ERROR, err.message);
  }
});

/**
 * PATCH /admin/accessibility-feedback/:id
 * Body: { category?: string, status?: string, remediation_issue?: string }
 *
 * Updates the triage state of an accessibility feedback report and optionally
 * links it to a remediation issue reference.
 */
router.patch('/accessibility-feedback/:id', adminAuthMiddleware, adminOnly, (req, res) => {
  const id = req.params.id;
  const { category, status, remediation_issue: remediationIssue } = req.body || {};

  if (category === undefined && status === undefined && remediationIssue === undefined) {
    return res.status(400).json({ error: 'At least one of category, status or remediation_issue is required' });
  }

  try {
    const updated = updateFeedback(id, {
      category,
      status,
      remediation_issue: remediationIssue,
      updated_by: req.user.wallet,
    });
    if (!updated) {
      audit({ actor: req.user.wallet, action: 'accessibility_feedback.update', target: id, result: 'failure', meta: { error: 'not found' } });
      return res.status(404).json({ error: 'Feedback report not found' });
    }
    audit({
      actor: req.user.wallet,
      action: 'accessibility_feedback.update',
      target: id,
      result: 'success',
      meta: { category: updated.category, status: updated.status, remediation_issue: updated.remediation_issue },
    });
    res.json(updated);
  } catch (err) {
    audit({ actor: req.user.wallet, action: 'accessibility_feedback.update', target: id, result: 'failure', meta: { error: err.message } });
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
