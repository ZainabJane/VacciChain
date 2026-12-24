const { z } = require('zod');

/**
 * Validation schemas for patient routes.
 * Co-located with patient.js for easy maintenance.
 */

// Shared limits for request bodies (kept in sync with global body limits).
const MAX_DEPTH = 5;
const MAX_KEYS = 50;

// Control characters (C0/C1, excluding common whitespace handled separately) and
// Unicode bidi/format overrides that can be used to spoof or corrupt stored data.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;
const BIDI_OVERRIDE_RE = /[\u202A-\u202E\u2066-\u2069]/;
// Markup payload markers: angle brackets or HTML/script-ish sequences.
const MARKUP_RE = /[<>]|&(?:#\d+|#x[0-9a-fA-F]+|[a-zA-Z]+);/;

/**
 * Validates a free-text value (e.g. a patient name) without mutating it.
 * Legitimate Unicode (accented letters, CJK, emoji, combining marks) is
 * preserved verbatim; control characters, bidi overrides and markup payloads
 * are rejected so output encoding can be applied at the rendering boundary.
 */
function safeTextSchema({ min = 1, max = 200 } = {}) {
  return z
    .string()
    .min(min)
    .max(max)
    .superRefine((value, ctx) => {
      if (CONTROL_CHARS_RE.test(value)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Value must not contain control characters',
        });
      }
      if (BIDI_OVERRIDE_RE.test(value)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Value must not contain bidirectional override characters',
        });
      }
      if (MARKUP_RE.test(value)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Value must not contain markup payloads',
        });
      }
    });
}

/**
 * Builds a strict, depth-limited object schema.
 * Rejects nested objects/arrays beyond MAX_DEPTH and objects with more than
 * MAX_KEYS keys, producing stable 4xx validation errors.
 */
function depthLimitedObject(shape = {}, depth = 0) {
  if (depth > MAX_DEPTH) {
    return z.never();
  }

  const builtShape = {};
  for (const [key, value] of Object.entries(shape)) {
    builtShape[key] = value;
  }

  return z
    .object(builtShape)
    .strict()
    .superRefine((value, ctx) => {
      const keys = Object.keys(value);
      if (keys.length > MAX_KEYS) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Object must not have more than ${MAX_KEYS} keys`,
        });
      }
      for (const key of keys) {
        const field = value[key];
        if (field && typeof field === 'object') {
          if (Array.isArray(field)) {
            if (depth + 1 > MAX_DEPTH) {
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: [key],
                message: `Nesting depth must not exceed ${MAX_DEPTH}`,
              });
            }
          } else if (depth + 1 > MAX_DEPTH) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: [key],
              message: `Nesting depth must not exceed ${MAX_DEPTH}`,
            });
          }
        }
      }
    });
}

/**
 * Data minimization policy (Backlog #187):
 * Patient request schemas accept only the fields required by defined
 * vaccination and verification workflows. Every accepted field must document
 * its purpose, access policy, and retention rule in its `.describe()` text.
 * Unknown keys are rejected by `depthLimitedObject` (strict objects), and no
 * optional identifier or metadata fields (e.g. device info, free-form notes,
 * external IDs) are accepted.
 *
 * Field inventory for this module:
 * - (none) POST /patient/register requires no body fields; the patient is
 *   identified solely by the authenticated session subject.
 *   Purpose: create/lookup the patient record for the authenticated user.
 *   Access: authenticated patient only (own record).
 *   Retention: no request payload is stored or logged.
 */

// POST /patient/register has no body parameters, but we define an empty schema for consistency.
// Strict + empty: any supplied key (including identifiers/metadata) is rejected.
const registerSchema = depthLimitedObject({});

// Limits for access-history pagination (#232).
const ACCESS_HISTORY_DEFAULT_LIMIT = 20;
const ACCESS_HISTORY_MAX_LIMIT = 100;
const ACCESS_HISTORY_MAX_OFFSET = 10000;

// Accepts an ISO-8601 date or date-time string, or a numeric epoch (ms).
const accessHistoryDateSchema = z
  .union([
    z.string().trim().min(1).max(40),
    z.number().int().nonnegative(),
  ])
  .refine(
    (value) => {
      if (typeof value === 'number') {
        return Number.isFinite(value);
      }
      const parsed = Date.parse(value);
      return !Number.isNaN(parsed);
    },
    { message: 'Must be a valid ISO-8601 date or epoch timestamp' }
  );

// GET /patient/access-history query parameters (#232).
// Strict and depth-limited like the other patient schemas; unknown keys are rejected.
const accessHistoryQuerySchema = depthLimitedObject({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(ACCESS_HISTORY_MAX_LIMIT)
    .optional()
    .default(ACCESS_HISTORY_DEFAULT_LIMIT),
  offset: z.coerce
    .number()
    .int()
    .min(0)
    .max(ACCESS_HISTORY_MAX_OFFSET)
    .optional()
    .default(0),
  from: accessHistoryDateSchema.optional(),
  to: accessHistoryDateSchema.optional(),
}).superRefine((value, ctx) => {
  if (value.from !== undefined && value.to !== undefined) {
    const fromMs = typeof value.from === 'number' ? value.from : Date.parse(value.from);
    const toMs = typeof value.to === 'number' ? value.to : Date.parse(value.to);
    if (fromMs > toMs) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['from'],
        message: '"from" must not be later than "to"',
      });
    }
  }
// Supported portable export formats and schema versions for GET /patient/export.
const EXPORT_FORMATS = ['json'];
const EXPORT_SCHEMA_VERSION = '1.0';

// Query parameters for GET /patient/export. All fields are optional; unknown
// parameters are rejected so clients cannot smuggle unexpected options.
const exportQuerySchema = depthLimitedObject({
  format: z
    .enum(EXPORT_FORMATS, {
      errorMap: () => ({
        message: `format must be one of: ${EXPORT_FORMATS.join(', ')}`,
      }),
    })
    .optional(),
  version: z
    .string()
    .regex(/^\d+(\.\d+)?$/, 'version must be a numeric schema version such as 1.0')
    .optional(),
});

// Documented schema for the portable patient export payload. Sections are
// optional because data may be empty, partial, or temporarily unavailable.
const exportDocumentSchema = depthLimitedObject({
  schemaVersion: z.string(),
  generatedAt: z.string(),
  patient: depthLimitedObject({
    id: z.string(),
    name: z.string().optional(),
    email: z.string().optional(),
  }),
  sections: depthLimitedObject({
    profile: z.record(z.any()).optional(),
    appointments: z.array(z.record(z.any())).optional(),
    documents: z.array(z.record(z.any())).optional(),
    prescriptions: z.array(z.record(z.any())).optional(),
  }),
  unavailable: z.array(z.string()).optional(),
});
/**
 * Verification status for issuer organization/location metadata (Backlog #229).
 * - verified: metadata confirmed against a trusted source (e.g. registry lookup).
 * - unverified: display text only; must be clearly distinguished in user-facing records.
 * - pending: verification requested but not yet completed.
 */
const ISSUER_METADATA_VERIFICATION_STATUSES = Object.freeze([
  'verified',
  'unverified',
  'pending',
]);

const issuerMetadataVerificationSchema = z
  .object({
    status: z.enum(ISSUER_METADATA_VERIFICATION_STATUSES),
    source: z.string().trim().min(1).max(200).optional(),
    verifiedAt: z.string().datetime().optional(),
    updatedAt: z.string().datetime().optional(),
  })
  .strict();

/**
 * Issuer organization and location metadata as shown to patients/verifiers.
 * `organizationName` and `location` are display text; their trust level is
 * conveyed by `verification` so unverified text is never presented as verified.
 */
const issuerMetadataSchema = z
  .object({
    organizationName: z.string().trim().min(1).max(200),
    location: z.string().trim().min(1).max(200).optional(),
    verification: issuerMetadataVerificationSchema,
  })
  .strict();

/**
 * Record status values used in the patient-friendly history timeline (Backlog #230).
 * Only `active` records may be presented as currently valid; `missing`,
 * `corrected`, and `revoked` entries must not be shown as active.
 */
const RECORD_HISTORY_STATUSES = Object.freeze([
  'active',
  'missing',
  'corrected',
  'revoked',
]);

const recordHistoryEventSchema = z
  .object({
    // Stable ordering key (ISO-8601 timestamp); ties broken by `sequence`.
    occurredAt: z.string().datetime(),
    sequence: z.number().int().nonnegative().optional(),
    eventType: z.enum(['vaccination', 'correction', 'revocation', 'missing']),
    status: z.enum(RECORD_HISTORY_STATUSES),
    issuer: issuerMetadataSchema,
    label: z.string().trim().min(1).max(200).optional(),
    provenance: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

/**
 * Response schema for patient record endpoints, documenting the issuer
 * metadata verification status and chronological history timeline fields.
 */
const patientRecordResponseSchema = z
  .object({
    issuerMetadata: issuerMetadataSchema.optional(),
    history: z.array(recordHistoryEventSchema).optional(),
  })
  .strict();

module.exports = {
  registerSchema,
  accessHistoryQuerySchema,
  accessHistoryDateSchema,
  ACCESS_HISTORY_DEFAULT_LIMIT,
  ACCESS_HISTORY_MAX_LIMIT,
  ACCESS_HISTORY_MAX_OFFSET,
  depthLimitedObject,
  safeTextSchema,
  exportQuerySchema,
  exportDocumentSchema,
  EXPORT_FORMATS,
  EXPORT_SCHEMA_VERSION,
  ISSUER_METADATA_VERIFICATION_STATUSES,
  RECORD_HISTORY_STATUSES,
  issuerMetadataVerificationSchema,
  issuerMetadataSchema,
  recordHistoryEventSchema,
  patientRecordResponseSchema,
};