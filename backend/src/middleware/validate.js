/**
 * Request validation middleware factory.
 *
 * Creates a middleware that validates part of the request (body, query, or
 * params) against a Zod schema. Strips unknown fields and returns detailed
 * validation errors.
 *
 * @param {Object} schema - A Zod schema object for validation
 * @param {string} [source='body'] - Which request property to validate:
 *   'body', 'query', or 'params'
 *
 * @returns {Function} Express middleware function
 *
 * @example
 * const schema = z.object({
 *   email: z.string().email(),
 *   age: z.number().min(0),
 * });
 * app.post('/users', validate(schema), (req, res) => {
 *   // req.body is now validated and typed
 * });
 *
 * @example
 * const paginationSchema = z.object({
 *   page: z.coerce.number().int().min(1).default(1),
 *   limit: z.coerce.number().int().min(1).max(100).default(20),
 * });
 * app.get('/vaccinations', validate(paginationSchema, 'query'), (req, res) => {
 *   // req.query is now validated and typed
 * });
 *
 * @throws {Error} 400 - Validation failed with detailed error messages
 *
 * @side-effects Modifies req[source] to contain only validated fields
 */
const validate = (schema, source = 'body') => (req, res, next) => {
  try {
    // parse and strip unknown fields
    const validated = schema.parse(req[source]);
    req[source] = validated;
    next();
  } catch (err) {
    if (err.issues) {
      return res.status(400).json(buildValidationError(err));
    }
    next(err);
  }
};

/**
 * Query parameter validation middleware factory.
 *
 * Creates a middleware that validates the request query against a Zod schema.
 * Returns the same stable 400 error shape as {@link validate}.
 *
 * @param {Object} schema - A Zod schema object for query validation
 *
 * @returns {Function} Express middleware function
 *
 * @example
 * const schema = boundedPagination();
 * app.get('/items', validateQuery(schema), (req, res) => {
 *   // req.query is now validated and typed
 * });
 *
 * @throws {Error} 400 - Validation failed with detailed error messages
 *
 * @side-effects Replaces req.query with the validated values
 */
const validateQuery = (schema) => (req, res, next) => {
  try {
    // Query strings arrive as strings (or arrays); coerce scalars so bounded
    // numeric filters (e.g. region ids, time-window bounds) validate reliably.
    const input = coerceQueryScalars(req.query);
    const validated = schema.parse(input);
    // req.query may be a getter-only property on some Express versions;
    // assign defensively.
    try {
      req.query = validated;
    } catch (assignErr) {
      Object.defineProperty(req, 'query', {
        value: validated,
        writable: true,
        configurable: true,
        enumerable: true,
      });
    }
    next();
  } catch (err) {
    if (err.issues) {
      return res.status(400).json(buildValidationError(err));
    }
    next(err);
  }
};

/**
 * Normalizes raw query values before schema parsing.
 *
 * - Single-element arrays (e.g. `?region=1`) are unwrapped to their scalar.
 * - Numeric-looking strings are converted to numbers so `.min()/.max()`
 *   bounds apply to the actual value rather than lexicographic comparison.
 * - Empty strings are dropped so optional filters fall back to defaults.
 * - Unknown keys are preserved here and stripped by the Zod schema.
 *
 * @param {Object} query - Raw req.query object
 * @returns {Object} Normalized query object
 */
const coerceQueryScalars = (query) => {
  if (!query || typeof query !== 'object') return query;
  const normalized = {};
  for (const [key, rawValue] of Object.entries(query)) {
    let value = Array.isArray(rawValue) ? rawValue[0] : rawValue;
    if (value === '' || value === undefined) continue;
    if (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value.trim())) {
      const num = Number(value);
      if (Number.isFinite(num)) value = num;
    }
    normalized[key] = value;
  }
  return normalized;
};

module.exports = validate;
module.exports.validateQuery = validateQuery;
module.exports.coerceQueryScalars = coerceQueryScalars;
