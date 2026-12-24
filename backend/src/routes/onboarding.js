/**
 * Issuer onboarding routes.
 *
 * POST /v1/onboarding/apply       — healthcare provider submits application (requires patient/issuer JWT)
 * GET  /v1/onboarding/applications — admin lists all applications (admin JWT required)
 * POST /v1/onboarding/applications/:id/review — admin approves or rejects (admin JWT required)
 */

const express = require('express');
const { ERROR_CODES, sendError } = require('../errors');
const crypto = require('crypto');
const authMiddleware = require('../middleware/auth');
const validate = require('../middleware/validate');
const validateQuery = require('../middleware/validateQuery');
const { audit } = require('../middleware/auditLog');
const { addIssuer } = require('../stellar/soroban');
const { requireMultiSig } = require('../middleware/multiSig');
const {
  insertIssuerApplication,
  getIssuerApplication,
  listIssuerApplications,
  updateIssuerApplicationStatus,
  listVerifierCredentials,
  getVerifierCredential,
  rotateVerifierCredential,
  revokeVerifierCredential,
  resetSandboxDataset,
} = require('../indexer/db');
const { applySchema, reviewSchema } = require('./schemas/onboarding.schemas');
const { createRateLimiter } = require('../middleware/rateLimit');
const { sendOnboardingNotification } = require('../services/notifications');
const { SANDBOX_LIMITS, SANDBOX_OUTCOMES } = require('../sandbox/config');

const router = express.Router();

/**
 * Dispatch an onboarding status notification without ever letting a delivery
 * failure affect the persisted application state. Failures are logged and
 * recorded for administrator visibility.
 */
async function notifyApplicant({ application, status, req }) {
  try {
    await sendOnboardingNotification({
      applicationId: application.id,
      wallet: application.wallet,
      status,
      recipient: application.email || null,
    });
  } catch (err) {
    const meta = {
      applicationId: application.id,
      applicantWallet: application.wallet,
      status,
      error: err?.message || String(err),
    };
    console.error('[onboarding] notification delivery failed', meta);
    audit({
      actor: req?.user?.wallet || 'system',
      action: 'onboarding.notification',
      result: 'failed',
      meta,
    });
  }
}

/**
 * Rate limiters for onboarding endpoints.
 *
 * Client identity is derived from the trusted proxy configuration (see
 * `middleware/rateLimit`), so spoofed `X-Forwarded-For` headers from
 * untrusted sources cannot be used to bypass the limit.
 *
 * On limit exceeded the response is:
 *   429 Too Many Requests
 *   Retry-After: <seconds>
 *   { "error": "Too many requests", "retryAfter": <seconds> }
 */
const applyLimiter = createRateLimiter({
  name: 'onboarding_apply',
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 5,
});

const reviewLimiter = createRateLimiter({
  name: 'onboarding_review',
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 30,
});

function adminOnly(req, res, next) {
  if (req.user?.role !== 'issuer') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  next();
}

/**
 * Credential self-service is limited to the organization that owns the
 * credential. Secrets are never returned by any of these endpoints.
 */
function credentialOwnerOnly(req, res, next) {
  const organizationId = req.user?.organizationId;
  if (!organizationId) {
    return res.status(403).json({ error: 'Credential owner access required' });
  }
  req.credentialOrganizationId = organizationId;
  next();
}

function requireConfirmation(req, res, next) {
  if (req.body?.confirmed !== true) {
    return res.status(400).json({ error: 'Explicit confirmation is required' });
  }
  next();
}

const sandboxResetLimiter = createRateLimiter({
  name: 'sandbox_reset',
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,
});

const credentialMutationLimiter = createRateLimiter({
  name: 'verifier_credential_mutation',
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20,
});

function publicCredentialMetadata(credential) {
  return {
    id: credential.id,
    organizationId: credential.organizationId,
    label: credential.label,
    environment: credential.environment,
    status: credential.status,
    createdAt: credential.createdAt,
    rotatedAt: credential.rotatedAt ?? null,
    revokedAt: credential.revokedAt ?? null,
    lastUsedAt: credential.lastUsedAt ?? null,
    lastUsedIp: credential.lastUsedIp ?? null,
  };
}

/**
 * Any authenticated user can submit an onboarding request.
 */
router.post('/apply', applyLimiter, authMiddleware, validate(applySchema), async (req, res) => {
  const { name, license_number, country, wallet } = req.body;

  // Prevent duplicate applications from the same wallet
  const existing = listIssuerApplications().find(a => a.wallet === wallet && a.status === 'pending');
  if (existing) {
    return res.status(409).json({ error: 'A pending application already exists for this wallet.' });
  }

  const id = crypto.randomUUID();
  insertIssuerApplication({ id, wallet, name, license_number, country, submitted_at: new Date().toISOString() });

  audit({ actor: req.user.wallet, action: 'onboarding.apply', result: 'submitted', meta: { id, wallet } });

  await notifyApplicant({
    application: { id, wallet, email: req.body.email },
    status: 'received',
    req,
  });

  res.status(201).json({ id, status: 'pending', message: 'Application submitted. You will be notified of the outcome.' });
});

/**
 * GET /onboarding/applications
 * Admin only — list all applications, optionally filtered by status.
 */
router.get('/applications', authMiddleware, adminOnly, validateQuery(listApplicationsQuerySchema), (req, res) => {
  const { status } = req.query;
  res.json(listIssuerApplications({ status }));
});

/**
 * POST /onboarding/applications/:id/review
 * Admin only — approve or reject an application.
 * On approval, the wallet is added to the contract issuer allowlist.
 * Requires M-of-N multi-sig approval (see MULTISIG_THRESHOLD env var).
 */
router.post('/applications/:id/review', reviewLimiter, authMiddleware, adminOnly, validate(reviewSchema), requireMultiSig('onboarding_review'), async (req, res) => {
  const application = getIssuerApplication(req.params.id);
  if (!application) {
    return res.status(404).json({ error: 'Application not found' });
  }
  if (application.status !== 'pending') {
    return res.status(409).json({ error: `Application is already ${application.status}` });
  }

  const { decision, reviewer_note } = req.body;

  const previousStatus = application.status;

  if (!isValidTransition(previousStatus, decision)) {
    return res.status(400).json({
      error: `Invalid transition from '${previousStatus}' to '${decision}'`,
      allowed: ALLOWED_TRANSITIONS[previousStatus] || [],
    });
  }

  if (decision === ONBOARDING_STATES.APPROVED) {
    try {
      await addIssuer(application.wallet);
    } catch (err) {
      return sendError(req, res, 502, ERROR_CODES.RPC_ERROR, 'Contract call failed');
    }
  }

  const reviewedAt = new Date().toISOString();
  const reviewedBy = req.user.wallet;

  updateIssuerApplicationStatus(req.params.id, {
    status: decision,
    reviewer_note,
    reviewed_by: reviewedBy,
    reviewed_at: reviewedAt,
  });

  audit({
    actor: reviewedBy,
    action: 'onboarding.review',
    result: decision,
    meta: {
      applicationId: req.params.id,
      applicantWallet: application.wallet,
      previousStatus,
      newStatus: decision,
      reviewer_note: reviewer_note ?? null,
      reviewedAt,
    },
  });

  await notifyApplicant({
    application,
    status: decision === ONBOARDING_STATES.APPROVED
      ? 'approved'
      : decision === ONBOARDING_STATES.REJECTED
        ? 'rejected'
        : 'needs_changes',
    req,
  });

  res.json({
    id: req.params.id,
    status: decision,
    wallet: application.wallet,
    reviewed_by: reviewedBy,
    reviewed_at: reviewedAt,
  });
});

/**
 * GET /onboarding/sandbox/limits
 * Publicly published sandbox limits and the synthetic outcomes integrators
 * can exercise without production credentials.
 */
router.get('/sandbox/limits', (req, res) => {
  res.json({
    environment: 'sandbox',
    isolated: true,
    syntheticRecords: true,
    limits: SANDBOX_LIMITS,
    outcomes: SANDBOX_OUTCOMES,
    reset: {
      method: 'POST',
      path: '/v1/onboarding/sandbox/reset',
      description: 'Restores the isolated synthetic dataset to its initial state.',
    },
  });
});

/**
 * POST /onboarding/sandbox/reset
 * Restores the isolated synthetic sandbox dataset. Requires authentication
 * and explicit confirmation; the reset is recorded in the audit log.
 */
router.post(
  '/sandbox/reset',
  sandboxResetLimiter,
  authMiddleware,
  requireConfirmation,
  async (req, res) => {
    const organizationId = req.user?.organizationId ?? null;
    try {
      const result = await resetSandboxDataset({ organizationId });
      audit({
        actor: req.user.wallet,
        action: 'sandbox.reset',
        result: 'completed',
        meta: { organizationId, resetAt: result.resetAt, recordsRestored: result.recordsRestored },
      });
      res.json({
        status: 'reset',
        environment: 'sandbox',
        resetAt: result.resetAt,
        recordsRestored: result.recordsRestored,
      });
    } catch (err) {
      return sendError(req, res, 500, ERROR_CODES.INTERNAL_ERROR, 'Sandbox reset failed');
    }
  },
);

/**
 * GET /onboarding/credentials
 * Credential owner lists metadata and last-use information for their
 * organization's credentials. Secrets are never returned.
 */
router.get('/credentials', authMiddleware, credentialOwnerOnly, (req, res) => {
  const credentials = listVerifierCredentials({ organizationId: req.credentialOrganizationId });
  res.json({
    credentials: credentials.map(publicCredentialMetadata),
  });
});

/**
 * GET /onboarding/credentials/:id
 * Credential owner views metadata and last-use information for a single
 * credential. Secrets are never returned.
 */
router.get('/credentials/:id', authMiddleware, credentialOwnerOnly, (req, res) => {
  const credential = getVerifierCredential({
    id: req.params.id,
    organizationId: req.credentialOrganizationId,
  });
  if (!credential) {
    return res.status(404).json({ error: 'Credential not found' });
  }
  res.json(publicCredentialMetadata(credential));
});

/**
 * POST /onboarding/credentials/:id/rotate
 * Credential owner requests a rotation. Requires explicit confirmation and
 * writes an audit record. The new secret is never returned by this endpoint.
 */
router.post(
  '/credentials/:id/rotate',
  credentialMutationLimiter,
  authMiddleware,
  credentialOwnerOnly,
  requireConfirmation,
  async (req, res) => {
    const credential = getVerifierCredential({
      id: req.params.id,
      organizationId: req.credentialOrganizationId,
    });
    if (!credential) {
      return res.status(404).json({ error: 'Credential not found' });
    }
    if (credential.status === 'revoked') {
      return res.status(409).json({ error: 'Revoked credentials cannot be rotated' });
    }

    const rotatedAt = new Date().toISOString();
    const updated = await rotateVerifierCredential({
      id: credential.id,
      organizationId: req.credentialOrganizationId,
      rotatedAt,
      rotatedBy: req.user.wallet,
    });

    audit({
      actor: req.user.wallet,
      action: 'verifier.credential.rotate',
      result: 'rotated',
      meta: {
        credentialId: credential.id,
        organizationId: req.credentialOrganizationId,
        rotatedAt,
      },
    });

    res.json(publicCredentialMetadata(updated));
  },
);

/**
 * POST /onboarding/credentials/:id/revoke
 * Credential owner revokes a credential. Requires explicit confirmation and
 * writes an audit record.
 */
router.post(
  '/credentials/:id/revoke',
  credentialMutationLimiter,
  authMiddleware,
  credentialOwnerOnly,
  requireConfirmation,
  async (req, res) => {
    const credential = getVerifierCredential({
      id: req.params.id,
      organizationId: req.credentialOrganizationId,
    });
    if (!credential) {
      return res.status(404).json({ error: 'Credential not found' });
    }
    if (credential.status === 'revoked') {
      return res.status(409).json({ error: 'Credential is already revoked' });
    }

    const revokedAt = new Date().toISOString();
    const updated = await revokeVerifierCredential({
      id: credential.id,
      organizationId: req.credentialOrganizationId,
      revokedAt,
      revokedBy: req.user.wallet,
    });

    audit({
      actor: req.user.wallet,
      action: 'verifier.credential.revoke',
      result: 'revoked',
      meta: {
        credentialId: credential.id,
        organizationId: req.credentialOrganizationId,
        revokedAt,
      },
    });

    res.json(publicCredentialMetadata(updated));
  },
);

module.exports = router;
