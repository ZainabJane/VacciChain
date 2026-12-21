const { z } = require('zod');

/**
 * Validation schemas for patient routes.
 * Co-located with patient.js for easy maintenance.
 */

// Shared limits for request bodies (kept in sync with global body limits).
const MAX_DEPTH = 5;
const MAX_KEYS = 50;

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

// POST /patient/register has no body parameters, but we define an empty schema for consistency
const registerSchema = depthLimitedObject({});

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
  depthLimitedObject,
  ISSUER_METADATA_VERIFICATION_STATUSES,
  RECORD_HISTORY_STATUSES,
  issuerMetadataVerificationSchema,
  issuerMetadataSchema,
  recordHistoryEventSchema,
  patientRecordResponseSchema,
};