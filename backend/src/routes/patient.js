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
 * components:
 *   schemas:
 *     IssuerOrganizationMetadata:
 *       type: object
 *       description: >
 *         Organization and location metadata for an issuer. Fields marked as
 *         verified come from a trusted source; unverified fields are display
 *         text supplied by the issuer and must be presented as unverified.
 *       properties:
 *         organizationName:
 *           type: string
 *           description: Display name of the issuing organization.
 *         organizationNameVerified:
 *           type: boolean
 *           description: True when the name was confirmed against a trusted source.
 *         organizationNameSource:
 *           type: string
 *           nullable: true
 *           description: Trusted source that verified the organization name.
 *         location:
 *           type: object
 *           properties:
 *             addressLine:
 *               type: string
 *             city:
 *               type: string
 *             region:
 *               type: string
 *             country:
 *               type: string
 *             postalCode:
 *               type: string
 *         locationVerified:
 *           type: boolean
 *           description: True when the location was confirmed against a trusted source.
 *         locationSource:
 *           type: string
 *           nullable: true
 *           description: Trusted source that verified the location.
 *         updatePermission:
 *           type: string
 *           description: Role permitted to update this metadata.
 *         auditPolicy:
 *           type: string
 *           description: Audit policy applied to metadata changes.
 *         lastUpdatedAt:
 *           type: string
 *           format: date-time
 *           nullable: true
 *     RecordHistoryEvent:
 *       type: object
 *       description: >
 *         A single chronological event in a patient's record history. Events are
 *         ordered by (occurredAt, sequence) so ordering is stable across requests.
 *       properties:
 *         id:
 *           type: string
 *         type:
 *           type: string
 *           enum: [vaccination, revocation, correction, missing]
 *         occurredAt:
 *           type: string
 *           format: date-time
 *         sequence:
 *           type: integer
 *           description: Monotonic tie-breaker for events with identical timestamps.
 *         issuer:
 *           $ref: '#/components/schemas/IssuerOrganizationMetadata'
 *         recordStatus:
 *           type: string
 *           enum: [active, revoked, corrected, missing]
 *           description: Current status of the record this event belongs to.
 *         isActive:
 *           type: boolean
 *           description: False for missing, corrected, or revoked records.
 *         label:
 *           type: string
 *           description: Accessible, patient-friendly label for the event.
 *         provenance:
 *           type: object
 *           properties:
 *             source:
 *               type: string
 *             verified:
 *               type: boolean
 */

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

    // Minimized payload: only the fields the registration workflow requires.
    res.json({ success: true, wallet: publicKey });
  } catch (err) {
    const errorMessage = resolveContractErrorMessage(err);
    // Audit records only actor/target/action/result; no error metadata is retained.
    audit({
      actor: publicKey,
      action: 'patient.register',
      target: publicKey,
      result: 'failure',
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
const TRUSTED_METADATA_SOURCES = new Set(['registry', 'government', 'accredited-body']);
const METADATA_UPDATE_PERMISSION = 'issuer-admin';
const METADATA_AUDIT_POLICY = 'all-changes-audited';

/**
 * Normalize issuer organization/location metadata so user-facing records
 * clearly distinguish verified organization data from unverified display text.
 */
function normalizeIssuerMetadata(issuer = {}) {
  const organizationName = typeof issuer.organizationName === 'string' ? issuer.organizationName : '';
  const organizationNameSource =
    typeof issuer.organizationNameSource === 'string' ? issuer.organizationNameSource : null;
  const organizationNameVerified =
    Boolean(issuer.organizationNameVerified) &&
    organizationNameSource !== null &&
    TRUSTED_METADATA_SOURCES.has(organizationNameSource);

  const rawLocation = issuer.location && typeof issuer.location === 'object' ? issuer.location : {};
  const location = {
    addressLine: typeof rawLocation.addressLine === 'string' ? rawLocation.addressLine : '',
    city: typeof rawLocation.city === 'string' ? rawLocation.city : '',
    region: typeof rawLocation.region === 'string' ? rawLocation.region : '',
    country: typeof rawLocation.country === 'string' ? rawLocation.country : '',
    postalCode: typeof rawLocation.postalCode === 'string' ? rawLocation.postalCode : '',
  };
  const locationSource = typeof issuer.locationSource === 'string' ? issuer.locationSource : null;
  const locationVerified =
    Boolean(issuer.locationVerified) &&
    locationSource !== null &&
    TRUSTED_METADATA_SOURCES.has(locationSource);

  return {
    organizationName,
    organizationNameVerified,
    organizationNameSource: organizationNameVerified ? organizationNameSource : null,
    location,
    locationVerified,
    locationSource: locationVerified ? locationSource : null,
    updatePermission: METADATA_UPDATE_PERMISSION,
    auditPolicy: METADATA_AUDIT_POLICY,
    lastUpdatedAt: issuer.lastUpdatedAt || null,
  };
}

/**
 * Derive the current status of a record from its events. Missing, corrected,
 * or revoked records must never be presented as active.
 */
function deriveRecordStatus(events) {
  if (!Array.isArray(events) || events.length === 0) {
    return 'missing';
  }
  const sorted = [...events].sort(compareHistoryEvents);
  const latest = sorted[sorted.length - 1];
  switch (latest.type) {
    case 'revocation':
      return 'revoked';
    case 'correction':
      return 'corrected';
    case 'missing':
      return 'missing';
    case 'vaccination':
      return 'active';
    default:
      return 'missing';
  }
}

function compareHistoryEvents(a, b) {
  const timeA = Date.parse(a.occurredAt || '') || 0;
  const timeB = Date.parse(b.occurredAt || '') || 0;
  if (timeA !== timeB) return timeA - timeB;
  const seqA = Number.isFinite(a.sequence) ? a.sequence : 0;
  const seqB = Number.isFinite(b.sequence) ? b.sequence : 0;
  if (seqA !== seqB) return seqA - seqB;
  const idA = String(a.id || '');
  const idB = String(b.id || '');
  return idA < idB ? -1 : idA > idB ? 1 : 0;
}

function eventLabel(type, issuerName, recordStatus) {
  const org = issuerName || 'Unknown issuer';
  switch (type) {
    case 'vaccination':
      return recordStatus === 'active'
        ? `Vaccination recorded by ${org}`
        : `Vaccination recorded by ${org} (${recordStatus})`;
    case 'revocation':
      return `Record revoked by ${org}`;
    case 'correction':
      return `Record corrected by ${org}`;
    case 'missing':
      return `Record missing for ${org}`;
    default:
      return `Record event from ${org}`;
  }
}

/**
 * Build a chronologically ordered, stably sorted history timeline for a
 * patient's records, with issuer metadata and current record status.
 */
function buildRecordHistory(records = []) {
  const events = [];

  for (const record of records) {
    const issuer = normalizeIssuerMetadata(record.issuer || {});
    const recordEvents = Array.isArray(record.events) ? record.events : [];
    const status = deriveRecordStatus(recordEvents);

    if (recordEvents.length === 0) {
      events.push({
        id: `${record.id || 'record'}:missing`,
        type: 'missing',
        occurredAt: record.occurredAt || record.createdAt || null,
        sequence: 0,
        issuer,
        recordStatus: 'missing',
        isActive: false,
        label: eventLabel('missing', issuer.organizationName, 'missing'),
        provenance: {
          source: issuer.organizationNameVerified ? issuer.organizationNameSource : 'unverified',
          verified: issuer.organizationNameVerified,
        },
      });
      continue;
    }

    for (const event of recordEvents) {
      const type = event.type || 'vaccination';
      const isActive = status === 'active' && type === 'vaccination';
      events.push({
        id: event.id || `${record.id || 'record'}:${type}`,
        type,
        occurredAt: event.occurredAt || null,
        sequence: Number.isFinite(event.sequence) ? event.sequence : 0,
        issuer,
        recordStatus: status,
        isActive,
        label: eventLabel(type, issuer.organizationName, status),
        provenance: {
          source: issuer.organizationNameVerified ? issuer.organizationNameSource : 'unverified',
          verified: issuer.organizationNameVerified,
        },
      });
    }
  }

  return events.sort(compareHistoryEvents);
}

/**
 * @swagger
 * /v1/patient/records:
 *   get:
 *     summary: List the authenticated patient's records with issuer metadata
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
 *     responses:
 *       200:
 *         description: Patient records with issuer metadata and verification status
 *       401:
 *         description: Unauthorized
 */
router.get('/records', authMiddleware, async (req, res) => {
  const { publicKey } = req.user;

  try {
    const rawRecords = await invokeContract(
      process.env.ADMIN_SECRET_KEY,
      'get_patient_records',
      [StellarSdk.Address.fromString(publicKey).toScVal()]
    );

    const records = Array.isArray(rawRecords) ? rawRecords : [];
    const normalized = records.map((record) => {
      const issuer = normalizeIssuerMetadata(record.issuer || {});
      const recordEvents = Array.isArray(record.events) ? record.events : [];
      const recordStatus = deriveRecordStatus(recordEvents);
      return {
        id: record.id,
        vaccineName: record.vaccineName,
        administeredAt: record.administeredAt || null,
        issuer,
        recordStatus,
        isActive: recordStatus === 'active',
      };
    });

    res.json({ success: true, records: normalized });
  } catch (err) {
    const errorMessage = resolveContractErrorMessage(err);
    res.status(500).json({ error: errorMessage });
  }
});

/**
 * @swagger
 * /v1/patient/records/history:
 *   get:
 *     summary: Chronological vaccination and revocation history timeline
 *     tags:
 *       - Patient
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Chronologically ordered history events with stable ordering
 *       401:
 *         description: Unauthorized
 */
router.get('/records/history', authMiddleware, async (req, res) => {
  const { publicKey } = req.user;

  try {
    const rawRecords = await invokeContract(
      process.env.ADMIN_SECRET_KEY,
      'get_patient_records',
      [StellarSdk.Address.fromString(publicKey).toScVal()]
    );

    const records = Array.isArray(rawRecords) ? rawRecords : [];
    const events = buildRecordHistory(records);

    res.json({ success: true, events });
  } catch (err) {
    const errorMessage = resolveContractErrorMessage(err);
    res.status(500).json({ error: errorMessage });
  }
});

module.exports = router;
