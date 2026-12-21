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
});

module.exports = {
  registerSchema,
  accessHistoryQuerySchema,
  accessHistoryDateSchema,
  ACCESS_HISTORY_DEFAULT_LIMIT,
  ACCESS_HISTORY_MAX_LIMIT,
  ACCESS_HISTORY_MAX_OFFSET,
  depthLimitedObject,
};