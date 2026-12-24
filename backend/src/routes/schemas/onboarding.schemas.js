const { z } = require('zod');

/**
 * Validation schemas for onboarding routes.
 * Co-located with onboarding.js for easy maintenance.
 */

/**
 * Bounded string helper: enforces min/max length and rejects
 * oversized inputs with a stable 4xx validation error.
 */
const boundedString = ({ min = 0, max, message } = {}) => {
  let schema = z.string();
  if (min > 0) {
    schema = schema.min(min, message || `must be at least ${min} characters`);
  }
  if (typeof max === 'number') {
    schema = schema.max(max, message || `must not exceed ${max} characters`);
  }
  return schema;
};

const applySchema = z.object({
  name: boundedString({
    min: 2,
    max: 120,
    message: 'name must be between 2 and 120 characters',
  }).describe('Organization name'),
  license_number: boundedString({
    min: 1,
    max: 60,
    message: 'license_number must be between 1 and 60 characters',
  }).describe('Healthcare provider license number'),
  country: boundedString({
    min: 2,
    max: 60,
    message: 'country must be between 2 and 60 characters',
  }).describe('Country of operation'),
  wallet: boundedString({
    min: 56,
    max: 56,
    message: 'wallet must be exactly 56 characters (Stellar address)',
  }).describe('Stellar public key for the issuer'),
});

const reviewSchema = z.object({
  decision: z.enum(['approved', 'rejected'], {
    errorMap: () => ({ message: "decision must be either 'approved' or 'rejected'" }),
  })
    .describe('Approval decision'),
  reviewer_note: boundedString({
    max: 500,
    message: 'reviewer_note must not exceed 500 characters',
  })
    .optional()
    .describe('Optional note from reviewer'),
});

/**
 * Query schema for GET /applications.
 * Bounds the status filter and pagination values so oversized or
 * invalid query parameters return a stable 4xx response.
 */
const listApplicationsQuerySchema = z.object({
  status: z.enum(['pending', 'approved', 'rejected'])
    .optional()
    .describe('Filter applications by status'),
  limit: z.coerce.number()
    .int('limit must be an integer')
    .min(1, 'limit must be at least 1')
    .max(100, 'limit must not exceed 100')
    .optional()
    .describe('Maximum number of results to return'),
  offset: z.coerce.number()
    .int('offset must be an integer')
    .min(0, 'offset must be at least 0')
    .max(100000, 'offset must not exceed 100000')
    .optional()
    .describe('Number of results to skip'),
});

/**
 * Sandbox reset request schema.
 * Strict object: only an optional reason may be supplied; unknown
 * fields are rejected so callers cannot smuggle extra state.
 */
const sandboxResetSchema = z.object({
  reason: boundedString({
    max: 200,
    message: 'reason must not exceed 200 characters',
  })
    .optional()
    .describe('Optional reason for resetting the sandbox'),
}).strict();

/**
 * Query schema for credential status lookups.
 * Bounds the optional organization filter and pagination values.
 */
const credentialStatusQuerySchema = z.object({
  organization_id: boundedString({
    min: 1,
    max: 64,
    message: 'organization_id must be between 1 and 64 characters',
  })
    .optional()
    .describe('Filter credential status by organization id'),
  limit: z.coerce.number()
    .int('limit must be an integer')
    .min(1, 'limit must be at least 1')
    .max(100, 'limit must not exceed 100')
    .optional()
    .describe('Maximum number of results to return'),
  offset: z.coerce.number()
    .int('offset must be an integer')
    .min(0, 'offset must be at least 0')
    .max(100000, 'offset must not exceed 100000')
    .optional()
    .describe('Number of results to skip'),
}).strict();

/**
 * Credential rotation confirmation payload.
 * Requires an explicit confirmation flag and a bounded reason.
 */
const credentialRotationSchema = z.object({
  credential_id: boundedString({
    min: 1,
    max: 64,
    message: 'credential_id must be between 1 and 64 characters',
  }).describe('Identifier of the credential to rotate'),
  confirm: z.literal(true, {
    errorMap: () => ({ message: 'confirm must be true to rotate a credential' }),
  }).describe('Explicit confirmation of the rotation'),
  reason: boundedString({
    min: 3,
    max: 200,
    message: 'reason must be between 3 and 200 characters',
  }).describe('Reason for requesting rotation'),
}).strict();

/**
 * Credential revocation confirmation payload.
 * Requires an explicit confirmation flag and a bounded reason.
 */
const credentialRevocationSchema = z.object({
  credential_id: boundedString({
    min: 1,
    max: 64,
    message: 'credential_id must be between 1 and 64 characters',
  }).describe('Identifier of the credential to revoke'),
  confirm: z.literal(true, {
    errorMap: () => ({ message: 'confirm must be true to revoke a credential' }),
  }).describe('Explicit confirmation of the revocation'),
  reason: boundedString({
    min: 3,
    max: 200,
    message: 'reason must be between 3 and 200 characters',
  }).describe('Reason for revoking the credential'),
}).strict();

module.exports = {
  boundedString,
  applySchema,
  reviewSchema,
  listApplicationsQuerySchema,
  sandboxResetSchema,
  credentialStatusQuerySchema,
  credentialRotationSchema,
  credentialRevocationSchema,
};