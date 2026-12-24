const { z } = require('zod');

/**
 * Versioned vaccination record schema + mapping layer (#41).
 *
 * Keeps API request payloads, stored index data, and contract record
 * representations aligned as fields evolve. Each version defines required,
 * optional and legacy fields; `normalizeVaccinationRecord` maps older records
 * forward to the current version while `validateVaccinationRecord` rejects
 * records that carry unknown or invalid fields.
 */

const SCHEMA_VERSIONS = ['1', '2'];
const CURRENT_VERSION = '2';

// Governed vaccine vocabulary (#233). Codes are stable identifiers; display
// names are localized and resolved from the vocabulary version.
const VOCABULARY_VERSION_PATTERN = /^\d{4}\.\d{1,2}(\.\d{1,2})?$/;
const VACCINE_CODE_PATTERN = /^[A-Z0-9][A-Z0-9._-]{1,63}$/;
const LOCALE_PATTERN = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

// Fields allowed on any record version. Anything not in this set is rejected.
const ALLOWED_FIELDS = new Set([
  'token_id',
  'patient_address',
  'vaccine_name',
  'vaccine_code',
  'vocabulary_version',
  'vaccine_display_names',
  'date_administered',
  'dose_number',
  'dose_series',
  'issuer',
  'timestamp',
  'version',
]);

// Interoperability export/mapping requirements (#234).
//
// Target standards, required fields, trust model and conformance tests are
// still being selected by stakeholders. This module therefore does NOT claim
// support for any health credential standard; it only defines which fields
// may be considered for future mappings.
//
// Data minimization: identifiers that can single out an individual
// (`token_id`, `patient_address`) are treated as private identifiers. They
// are never included in an export/mapping payload unless the caller
// explicitly opts in, and they are never exposed by default.
const PRIVATE_IDENTIFIER_FIELDS = new Set(['token_id', 'patient_address']);

// Fields that may be shared by default in a future export/mapping payload.
// Derived from ALLOWED_FIELDS minus PRIVATE_IDENTIFIER_FIELDS so new fields
// must be classified explicitly before they can be exported.
const EXPORTABLE_FIELDS = new Set(
  [...ALLOWED_FIELDS].filter(field => !PRIVATE_IDENTIFIER_FIELDS.has(field))
);
// Localized display names keyed by BCP-47-ish locale tag.
const LocalizedNamesSchema = z
  .record(z.string().regex(LOCALE_PATTERN, 'Invalid locale tag'), z.string().min(1).max(256))
  .refine(names => Object.keys(names).length > 0, 'At least one localized display name is required');

// Legacy v1 record shape (pre-versioning).
const LegacyRecordSchema = z.object({
  token_id: z.string().min(1),
  patient_address: z.string().min(1),
  vaccine_name: z.string().min(1).max(256),
  vaccine_code: z.string().regex(VACCINE_CODE_PATTERN, 'Invalid vaccine code').optional(),
  vocabulary_version: z
    .string()
    .regex(VOCABULARY_VERSION_PATTERN, 'Invalid vocabulary version')
    .optional(),
  vaccine_display_names: LocalizedNamesSchema.optional(),
  date_administered: z.string().datetime({ offset: true }),
  issuer: z.string().min(1),
  timestamp: z.string().datetime({ offset: true }),
  version: z.literal('1').optional(),
});

// Current v2 record shape. Either a legacy vaccine_name or a governed
// vaccine_code must be present; both may be supplied during migration.
const RecordSchema = z
  .object({
    token_id: z.string().min(1),
    patient_address: z.string().min(1),
    vaccine_name: z.string().min(1).max(256).optional(),
    vaccine_code: z.string().regex(VACCINE_CODE_PATTERN, 'Invalid vaccine code').optional(),
    vocabulary_version: z
      .string()
      .regex(VOCABULARY_VERSION_PATTERN, 'Invalid vocabulary version')
      .optional(),
    vaccine_display_names: LocalizedNamesSchema.optional(),
    date_administered: z.string().datetime({ offset: true }),
    dose_number: z.number().int().min(1).optional(),
    dose_series: z.number().int().min(1).optional(),
    issuer: z.string().min(1),
    timestamp: z.string().datetime({ offset: true }),
    version: z.union([z.literal('1'), z.literal('2')]).optional(),
  })
  .refine(
    record => Boolean(record.vaccine_name || record.vaccine_code),
    'Either vaccine_name or vaccine_code is required'
  );

/**
 * Normalize a stored/ingested record to the current schema version.
 * v1 records gain the optional v2 fields as null and are marked version 2.
 * Legacy vaccine_name values are preserved and, when a governed code is
 * present, exposed as the canonical display name for the default locale.
 * @param {Object} raw - raw record object
 * @returns {Object} normalized record
 */
function normalizeVaccinationRecord(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  const wasV1 = raw.version === '1';
  const normalized = { ...raw, version: CURRENT_VERSION };
  if (wasV1) {
    normalized.dose_number = normalized.dose_number ?? null;
    normalized.dose_series = normalized.dose_series ?? null;
  }
  // Keep legacy vaccine_name readable even when only a controlled code exists.
  if (!normalized.vaccine_name && normalized.vaccine_code) {
    const names = normalized.vaccine_display_names;
    normalized.vaccine_name =
      (names && (names.en || Object.values(names)[0])) || normalized.vaccine_code;
  }
  // Backfill localized display names from the legacy name when absent.
  if (normalized.vaccine_name && !normalized.vaccine_display_names) {
    normalized.vaccine_display_names = { en: normalized.vaccine_name };
  }
  return normalized;
}

/**
 * Validate a vaccination record and normalize it to the current version.
 * Rejects unknown fields and records that fail the current shape.
 * @param {Object} raw - raw record object
 * @returns {{ valid: boolean, data?: Object, error?: string | string[] }}
 */
function validateVaccinationRecord(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'Record must be a non-null object' };
  }

  const unknown = Object.keys(raw).filter(key => !ALLOWED_FIELDS.has(key));
  if (unknown.length) {
    return { valid: false, error: `Unknown field(s): ${unknown.join(', ')}` };
  }

  const parsed = RecordSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      valid: false,
      error: parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`),
    };
  }

  return { valid: true, data: normalizeVaccinationRecord(parsed.data) };
}

/**
 * Build a minimized export/mapping view of a vaccination record (#234).
 *
 * Only fields in EXPORTABLE_FIELDS are copied. Private identifiers
 * (`token_id`, `patient_address`) are omitted unless `options.includePrivate`
 * is explicitly true, so callers cannot leak them by default. No output of
 * this function is claimed to conform to any health credential standard.
 * @param {Object} record - validated or normalized record
 * @param {{ includePrivate?: boolean }} [options]
 * @returns {Object} minimized export view
 */
function toExportView(record, options = {}) {
  if (!record || typeof record !== 'object') return {};
  const includePrivate = options.includePrivate === true;
  const view = {};
  for (const [key, value] of Object.entries(record)) {
    if (!ALLOWED_FIELDS.has(key)) continue;
    if (PRIVATE_IDENTIFIER_FIELDS.has(key) && !includePrivate) continue;
    if (!includePrivate && !EXPORTABLE_FIELDS.has(key)) continue;
    view[key] = value;
  }
  return view;
}

module.exports = {
  SCHEMA_VERSIONS,
  CURRENT_VERSION,
  ALLOWED_FIELDS,
  PRIVATE_IDENTIFIER_FIELDS,
  EXPORTABLE_FIELDS,
  VOCABULARY_VERSION_PATTERN,
  VACCINE_CODE_PATTERN,
  LOCALE_PATTERN,
  LocalizedNamesSchema,
  LegacyRecordSchema,
  RecordSchema,
  normalizeVaccinationRecord,
  validateVaccinationRecord,
  toExportView,
};
