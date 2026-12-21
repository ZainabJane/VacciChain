const express = require('express');
const StellarSdk = require('@stellar/stellar-sdk');
const authMiddleware = require('../middleware/auth');
const { invokeContract } = require('../stellar/soroban');
const { resolveContractErrorMessage } = require('../stellar/contractErrors');
const { audit } = require('../middleware/auditLog');
const validate = require('../middleware/validate');
const { registerSchema } = require('./schemas/patient.schemas');
const { getPatientExport } = require('../services/patientExport');

const router = express.Router();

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
// Requires a valid patient JWT (SEP-10 authenticated).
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

module.exports = router;
module.exports.getPatientExport = getPatientExport;
