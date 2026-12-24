const express = require('express');
const StellarSdk = require('@stellar/stellar-sdk');
const authMiddleware = require('../middleware/auth');
const { invokeContract } = require('../stellar/soroban');
const { resolveContractErrorMessage } = require('../stellar/contractErrors');
const { audit } = require('../middleware/auditLog');
const validate = require('../middleware/validate');
const { registerSchema } = require('./schemas/patient.schemas');
const { requireConsent } = require('../middleware/consent');
const accessHistory = require('../services/accessHistory');
const { getPatientExport } = require('../services/patientExport');

const router = express.Router();

const DEFAULT_PAGE_LIMIT = 20;
const MAX_PAGE_LIMIT = 100;

// Public chain queries cannot be attributed to an individual verifier, so the
// history endpoint always surfaces this limitation alongside recorded events.
const ACCESS_HISTORY_LIMITATIONS =
  'Events listed here are limited to off-chain record data access that was technically recorded by this service. ' +
  'Public chain queries (e.g. direct Soroban contract reads) cannot be attributed to an individual verifier and are not included.';
=======

/**
 * @swagger
 * /v1/patient/export:
 *   get:
 *     summary: Download a portable JSON copy of the connected patient's records
 *     description: >
 *       Returns a versioned JSON document containing only the data authorized for
 *       the authenticated patient. The response includes a `schema` block describing
 *       the export format and per-section `status` fields (`ok`, `empty`, `partial`,
 *       `unavailable`) so callers can distinguish missing data from failures.
 *     tags:
 *       - Patient
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Export generated (may contain partial or unavailable sections)
 *       401:
 *         description: Unauthorized
 *       503:
 *         description: Export could not be generated at all
 */
router.get('/export', authMiddleware, async (req, res) => {
  const { publicKey } = req.user;

  try {
    const payload = await getPatientExport(publicKey);

    audit({
      actor: publicKey,
      action: 'patient.export',
      target: publicKey,
      result: payload.status === 'unavailable' ? 'failure' : 'success',
      meta: { status: payload.status },
    });

    if (payload.status === 'unavailable') {
      return res.status(503).json(payload);
    }

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="patient-export-${payload.exportedAt.slice(0, 10)}.json"`
    );
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json(payload);
  } catch (err) {
    audit({
      actor: publicKey,
      action: 'patient.export',
      target: publicKey,
      result: 'failure',
      meta: { error: err && err.message ? err.message : 'unknown' },
    });
    return res.status(503).json({
      error: 'Patient data export is temporarily unavailable',
    });
  }
});

/**
 * @swagger
 * /v1/patient/register:
 *   post:
 *     summary: Self-register a wallet into the on-chain patient allowlist
 *     tags:
 *       - Patient
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               wallet:
 *                 type: string
 *             required:
 *               - wallet
 *     responses:
 *       200:
 *         description: Patient registered
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Contract invocation failed
 */

// POST /patient/register — self-register wallet into the on-chain allowlist.
// Requires a valid patient JWT (SEP-10 authenticated). Registration is the
// patient's own action on their own wallet, so it does not require an existing
// consent grant; consent is enforced on all read/exposure paths below.
router.post('/register', authMiddleware, validate(registerSchema), async (req, res) => {
  const { publicKey } = req.user;

  try {
    const args = [StellarSdk.Address.fromString(publicKey).toScVal()];
    await invokeContract(process.env.ADMIN_SECRET_KEY, 'register_patient', args);

    audit({
      actor: publicKey,
      action: 'patient.register',
      target: publicKey,
      result: 'success',
    });

    res.json({ success: true, wallet: publicKey });
  } catch (err) {
    const errorMessage = resolveContractErrorMessage(err);
    audit({
      actor: publicKey,
      action: 'patient.register',
      target: publicKey,
      result: 'failure',
      meta: { error: errorMessage },
    });
    res.status(500).json({ error: errorMessage });
  }
});

// GET /patient/me — return the authenticated patient's own profile data.
// Consent policy: issuer/verifier access to patient data requires an active
// (non-revoked) consent grant; missing or revoked consent is rejected here,
// server-side, regardless of frontend state.
router.get('/me', authMiddleware, requireConsent('patient.read'), async (req, res) => {
  const { publicKey } = req.user;

  audit({
    actor: publicKey,
    action: 'patient.read',
    target: publicKey,
    result: 'success',
  });

  res.json({ success: true, wallet: publicKey });
/**
 * @swagger
 * /v1/patient/access-history:
 *   get:
 *     summary: List recorded off-chain record data access events for the authenticated patient
 *     tags:
 *       - Patient
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 100
 *           default: 20
 *       - in: query
 *         name: offset
 *         schema:
 *           type: integer
 *           minimum: 0
 *           default: 0
 *     responses:
 *       200:
 *         description: Patient-scoped access history
 *       401:
 *         description: Unauthorized
 */

// GET /patient/access-history — patient-scoped access history for #232.
// Only events for the authenticated patient's wallet are returned; unrelated
// patient data is redacted before leaving the service.
router.get('/access-history', authMiddleware, (req, res) => {
  const { publicKey } = req.user;

  const parsedLimit = Number.parseInt(req.query.limit, 10);
  const parsedOffset = Number.parseInt(req.query.offset, 10);
  const limit = Number.isFinite(parsedLimit)
    ? Math.min(Math.max(parsedLimit, 1), MAX_PAGE_LIMIT)
    : DEFAULT_PAGE_LIMIT;
  const offset = Number.isFinite(parsedOffset) && parsedOffset > 0 ? parsedOffset : 0;

  const { events, total } = accessHistory.listForPatient(publicKey, { limit, offset });

  const redactedEvents = events.map((event) => ({
    purpose: event.purpose,
    actor_category: event.actorCategory,
    timestamp: event.timestamp,
    source: event.source,
  }));

  audit({
    actor: publicKey,
    action: 'patient.access_history.read',
    target: publicKey,
    result: 'success',
    meta: { limit, offset, returned: redactedEvents.length },
  });

  res.json({
    success: true,
    wallet: publicKey,
    events: redactedEvents,
    pagination: {
      limit,
      offset,
      total,
      hasMore: offset + redactedEvents.length < total,
    },
    limitations: ACCESS_HISTORY_LIMITATIONS,
  });
});

module.exports = router;
module.exports.getPatientExport = getPatientExport;
