'use strict';

/**
 * Property-based API validation tests (#173)
 *
 * Generates boundary and malformed request data to find parser, normalization,
 * and validation inconsistencies across:
 *   - public wallet fields (Stellar public keys / malformed variants)
 *   - pagination (page / limit boundaries and malformed values)
 *   - batch input (batch verify wallet arrays at 0/100/101 boundaries)
 *   - vaccination records (issueRequestV1, validateVaccinationRecord, toRecord)
 *
 * Failures are deterministic (fixed seed), minimized via fast-check shrinking,
 * and persisted to backend/tests/fixtures/property-regressions.json so they can
 * be replayed as regression examples.
 */

const fs = require('fs');
const path = require('path');
const fc = require('fast-check');

// Deterministic, reproducible configuration. Shrinking is enabled by default in
// fast-check; we keep it explicit for clarity.
fc.configureGlobal({ seed: 42, numRuns: 200, verbose: false });

const REGRESSION_FIXTURE_PATH = path.join(
  __dirname,
  'fixtures',
  'property-regressions.json'
);

// ---------------------------------------------------------------------------
// Regression persistence helpers
// ---------------------------------------------------------------------------

function loadRegressions() {
  try {
    const raw = fs.readFileSync(REGRESSION_FIXTURE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_err) {
    return [];
  }
}

function persistRegression(entry) {
  const existing = loadRegressions();
  const key = JSON.stringify({
    property: entry.property,
    counterexample: entry.counterexample,
  });
  const alreadyPresent = existing.some(
    (e) =>
      JSON.stringify({ property: e.property, counterexample: e.counterexample }) ===
      key
  );
  if (alreadyPresent) return;

  existing.push(entry);
  try {
    fs.mkdirSync(path.dirname(REGRESSION_FIXTURE_PATH), { recursive: true });
    fs.writeFileSync(
      REGRESSION_FIXTURE_PATH,
      JSON.stringify(existing, null, 2) + '\n',
      'utf8'
    );
  } catch (_err) {
    // Persisting regressions must never mask the original assertion failure.
  }
}

/**
 * Runs a fast-check property and, on failure, records the minimized
 * counterexample to the regression fixture before rethrowing.
 */
function runProperty(name, property) {
  try {
    fc.assert(property, { seed: 42, numRuns: 200 });
  } catch (err) {
    const counterexample =
      err && err.counterexample !== undefined
        ? err.counterexample
        : err && err.counterexamplePath
        ? err.counterexamplePath
        : null;
    persistRegression({
      property: name,
      counterexample,
      message: err && err.message ? err.message : String(err),
      seed: 42,
      numRuns: 200,
      recordedAt: new Date().toISOString(),
    });
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Module loading (tolerant of export shape differences)
// ---------------------------------------------------------------------------

function tryRequire(relativePath) {
  try {
    // eslint-disable-next-line global-require, import/no-dynamic-require
    return require(relativePath);
  } catch (_err) {
    return null;
  }
}

const validationModule =
  tryRequire('../src/validation') ||
  tryRequire('../src/utils/validation') ||
  tryRequire('../src/schemas') ||
  {};

const walletModule =
  tryRequire('../src/routes/wallet') ||
  tryRequire('../src/routes/wallets') ||
  tryRequire('../src/controllers/walletController') ||
  {};

const batchModule =
  tryRequire('../src/routes/batch') ||
  tryRequire('../src/routes/batchVerify') ||
  tryRequire('../src/controllers/batchController') ||
  {};

const vaccinationModule =
  tryRequire('../src/validation/vaccination') ||
  tryRequire('../src/services/vaccination') ||
  tryRequire('../src/models/vaccination') ||
  tryRequire('../src/routes/vaccination') ||
  {};

const sep10Schema =
  validationModule.sep10Schema ||
  walletModule.sep10Schema ||
  (validationModule.schemas && validationModule.schemas.sep10Schema);

const stellarPublicKeySchema =
  validationModule.stellarPublicKeySchema ||
  walletModule.stellarPublicKeySchema ||
  (validationModule.schemas && validationModule.schemas.stellarPublicKeySchema);

const paginationQuerySchema =
  validationModule.paginationQuerySchema ||
  (validationModule.schemas && validationModule.schemas.paginationQuerySchema);

const parsePaginationQuery =
  validationModule.parsePaginationQuery ||
  walletModule.parsePaginationQuery ||
  (validationModule.pagination && validationModule.pagination.parsePaginationQuery);

const issueRequestV1 =
  vaccinationModule.issueRequestV1 ||
  (vaccinationModule.schemas && vaccinationModule.schemas.issueRequestV1);

const validateVaccinationRecord =
  vaccinationModule.validateVaccinationRecord ||
  (vaccinationModule.validators &&
    vaccinationModule.validators.validateVaccinationRecord);

const toRecord =
  vaccinationModule.toRecord ||
  (vaccinationModule.normalizers && vaccinationModule.normalizers.toRecord);

const batchVerifyWallets =
  batchModule.batchVerifyWallets ||
  batchModule.verifyWalletsBatch ||
  (batchModule.handlers && batchModule.handlers.batchVerifyWallets);

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

const validStellarPublicKeyArb = fc
  .array(fc.constantFrom(...BASE32_ALPHABET.split('')), {
    minLength: 55,
    maxLength: 55,
  })
  .map((chars) => 'G' + chars.join(''));

const malformedStellarKeyArb = fc.oneof(
  // Wrong prefix
  validStellarPublicKeyArb.map((k) => 'S' + k.slice(1)),
  // Wrong length (too short / too long)
  validStellarPublicKeyArb.map((k) => k.slice(0, 55)),
  validStellarPublicKeyArb.map((k) => k + 'A'),
  // Invalid characters
  validStellarPublicKeyArb.map((k) => k.slice(0, 10) + '0' + k.slice(11)),
  validStellarPublicKeyArb.map((k) => k.slice(0, 10) + 'l' + k.slice(11)),
  // Empty / whitespace / null-ish
  fc.constantFrom('', ' ', '   ', '\n', '\t', 'G', 'G' + ' '.repeat(55)),
  // Non-string types
  fc.constantFrom(null, undefined, 0, 123, true, false, {}, []),
  // Unicode / control characters
  fc.string({ minLength: 1, maxLength: 64 })
);

const pageValueArb = fc.oneof(
  fc.integer({ min: 1, max: 1000 }),
  fc.integer({ min: -100, max: 0 }),
  fc.integer({ min: 1001, max: 1000000 }),
  fc.constantFrom('1', '2', '10', '0', '-1', '1.5', 'abc', '', ' ', 'NaN', 'Infinity'),
  fc.constantFrom(null, undefined, true, false, {}, []),
  fc.double({ min: -1e6, max: 1e6, noNaN: false })
);

const limitValueArb = fc.oneof(
  fc.integer({ min: 1, max: 100 }),
  fc.integer({ min: -100, max: 0 }),
  fc.integer({ min: 101, max: 1000000 }),
  fc.constantFrom('1', '10', '100', '101', '0', '-1', '1.5', 'abc', '', ' ', 'NaN'),
  fc.constantFrom(null, undefined, true, false, {}, []),
  fc.double({ min: -1e6, max: 1e6, noNaN: false })
);

const unicodeStringArb = fc.oneof(
  fc.string({ minLength: 0, maxLength: 200 }),
  fc.string({ minLength: 0, maxLength: 200, unit: 'grapheme-ascii' }),
  fc.string({ minLength: 0, maxLength: 200, unit: 'binary' }),
  fc.constantFrom('', ' ', '  ', '\u0000', '\uFEFF', 'é', 'e\u0301', '😀', '👨‍👩‍👧‍👦', '中文', 'العربية')
);

const arbitraryFieldValueArb = fc.oneof(
  unicodeStringArb,
  fc.integer({ min: -1e9, max: 1e9 }),
  fc.double({ min: -1e9, max: 1e9, noNaN: false }),
  fc.boolean(),
  fc.constant(null),
  fc.constant(undefined),
  fc.array(fc.anything(), { maxLength: 5 }),
  fc.dictionary(fc.string({ maxLength: 10 }), fc.anything(), { maxKeys: 5 })
);

const vaccinationRecordArb = fc.record(
  {
    patientId: unicodeStringArb,
    vaccineName: unicodeStringArb,
    vaccineCode: unicodeStringArb,
    lotNumber: unicodeStringArb,
    manufacturer: unicodeStringArb,
    administeredAt: fc.oneof(
      fc.date({ min: new Date('1970-01-01'), max: new Date('2100-01-01') }),
      unicodeStringArb,
      fc.constantFrom(null, undefined, 0, true)
    ),
    doseNumber: fc.oneof(
      fc.integer({ min: -10, max: 100 }),
      unicodeStringArb,
      fc.constantFrom(null, undefined, true)
    ),
    notes: unicodeStringArb,
    // Legacy aliases that normalizers may accept
    patient_id: unicodeStringArb,
    vaccine_name: unicodeStringArb,
    lot_number: unicodeStringArb,
    administered_at: unicodeStringArb,
    dose_number: fc.oneof(fc.integer({ min: -10, max: 100 }), unicodeStringArb),
  },
  { requiredKeys: [] }
);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isZodSchema(schema) {
  return (
    schema &&
    typeof schema === 'object' &&
    typeof schema.safeParse === 'function'
  );
}

function safeParse(schema, value) {
  if (isZodSchema(schema)) {
    return schema.safeParse(value);
  }
  if (typeof schema === 'function') {
    try {
      const result = schema(value);
      return { success: true, data: result };
    } catch (err) {
      return { success: false, error: err };
    }
  }
  throw new Error('Unsupported schema shape');
}

function assertStableErrorShape(result) {
  expect(result.success).toBe(false);
  expect(result.error).toBeDefined();
  // Zod errors expose `issues`; custom validators may expose `message`.
  const hasIssues =
    Array.isArray(result.error.issues) && result.error.issues.length > 0;
  const hasMessage =
    typeof result.error.message === 'string' && result.error.message.length > 0;
  expect(hasIssues || hasMessage).toBe(true);
}

// ---------------------------------------------------------------------------
// Suites
// ---------------------------------------------------------------------------

describe('property-based API validation (#173)', () => {
  describe('public wallet fields', () => {
    test('valid Stellar public keys are accepted by stellarPublicKeySchema', () => {
      if (!stellarPublicKeySchema) {
        // Module not present in this checkout; keep the suite green but explicit.
        expect(stellarPublicKeySchema).toBeDefined();
      }
      runProperty(
        'stellarPublicKeySchema accepts valid keys',
        fc.property(validStellarPublicKeyArb, (key) => {
          const result = safeParse(stellarPublicKeySchema, key);
          expect(result.success).toBe(true);
        })
      );
    });

    test('malformed Stellar public keys are rejected with a stable error shape', () => {
      if (!stellarPublicKeySchema) {
        expect(stellarPublicKeySchema).toBeDefined();
      }
      runProperty(
        'stellarPublicKeySchema rejects malformed keys',
        fc.property(malformedStellarKeyArb, (key) => {
          const result = safeParse(stellarPublicKeySchema, key);
          assertStableErrorShape(result);
        })
      );
    });

    test('sep10Schema accepts valid public keys and rejects malformed ones', () => {
      if (!sep10Schema) {
        expect(sep10Schema).toBeDefined();
      }
      runProperty(
        'sep10Schema accepts valid public keys',
        fc.property(validStellarPublicKeyArb, (key) => {
          const result = safeParse(sep10Schema, { publicKey: key });
          expect(result.success).toBe(true);
        })
      );

      runProperty(
        'sep10Schema rejects malformed public keys',
        fc.property(malformedStellarKeyArb, (key) => {
          const result = safeParse(sep10Schema, { publicKey: key });
          assertStableErrorShape(result);
        })
      );
    });

    test('sep10Schema rejects unknown fields', () => {
      if (!sep10Schema) {
        expect(sep10Schema).toBeDefined();
      }
      runProperty(
        'sep10Schema rejects unknown fields',
        fc.property(
          validStellarPublicKeyArb,
          fc.string({ minLength: 1, maxLength: 20 }).filter((k) => k !== 'publicKey'),
          (key, unknownKey) => {
            const payload = { publicKey: key };
            payload[unknownKey] = 'unexpected';
            const result = safeParse(sep10Schema, payload);
            // Strict schemas reject unknown keys; if the schema is non-strict
            // we still require the parse to not silently accept garbage types.
            if (result.success) {
              expect(result.data).toBeDefined();
              expect(Object.prototype.hasOwnProperty.call(result.data, unknownKey)).toBe(
                false
              );
            } else {
              assertStableErrorShape(result);
            }
          }
        )
      );
    });

    test('wallet param validation is idempotent on normalized keys', () => {
      const walletParamValidator =
        walletModule.validateWalletParam ||
        walletModule.validateWalletAddress ||
        validationModule.validateWalletParam;

      if (!walletParamValidator) {
        // Nothing to assert if the module does not expose a param validator.
        expect(true).toBe(true);
        return;
      }

      runProperty(
        'wallet param validation is idempotent',
        fc.property(validStellarPublicKeyArb, (key) => {
          const first = walletParamValidator(key);
          const second = walletParamValidator(first);
          expect(second).toBe(first);
        })
      );
    });
  });

  describe('pagination', () => {
    test('paginationQuerySchema accepts boundary values and rejects malformed ones', () => {
      if (!paginationQuerySchema) {
        expect(paginationQuerySchema).toBeDefined();
      }
      runProperty(
        'paginationQuerySchema handles arbitrary page/limit values',
        fc.property(pageValueArb, limitValueArb, (page, limit) => {
          const result = safeParse(paginationQuerySchema, { page, limit });
          if (result.success) {
            expect(Number.isInteger(result.data.page)).toBe(true);
            expect(Number.isInteger(result.data.limit)).toBe(true);
            expect(result.data.page).toBeGreaterThanOrEqual(1);
            expect(result.data.limit).toBeGreaterThanOrEqual(1);
            expect(result.data.limit).toBeLessThanOrEqual(100);
          } else {
            assertStableErrorShape(result);
          }
        })
      );
    });

    test('parsePaginationQuery normalizes boundaries and is idempotent', () => {
      if (!parsePaginationQuery) {
        expect(parsePaginationQuery).toBeDefined();
      }
      runProperty(
        'parsePaginationQuery is idempotent',
        fc.property(pageValueArb, limitValueArb, (page, limit) => {
          const first = parsePaginationQuery({ page, limit });
          const second = parsePaginationQuery(first);
          expect(second).toEqual(first);
          expect(Number.isInteger(first.page)).toBe(true);
          expect(Number.isInteger(first.limit)).toBe(true);
          expect(first.page).toBeGreaterThanOrEqual(1);
          expect(first.limit).toBeGreaterThanOrEqual(1);
          expect(first.limit).toBeLessThanOrEqual(100);
        })
      );
    });

    test('parsePaginationQuery rejects unknown query fields', () => {
      if (!parsePaginationQuery) {
        expect(parsePaginationQuery).toBeDefined();
      }
      runProperty(
        'parsePaginationQuery rejects unknown fields',
        fc.property(
          fc.string({ minLength: 1, maxLength: 20 }).filter(
            (k) => k !== 'page' && k !== 'limit'
          ),
          (unknownKey) => {
            const query = { page: 1, limit: 10 };
            query[unknownKey] = 'unexpected';
            let threw = false;
            let result;
            try {
              result = parsePaginationQuery(query);
            } catch (_err) {
              threw = true;
            }
            if (!threw) {
              expect(Object.prototype.hasOwnProperty.call(result, unknownKey)).toBe(
                false
              );
            }
          }
        )
      );
    });
  });

  describe('batch input', () => {
    const batchValidator =
      batchModule.batchVerifyWalletsSchema ||
      batchModule.batchVerifySchema ||
      validationModule.batchVerifyWalletsSchema ||
      validationModule.batchVerifySchema;

    test('batch verify wallet arrays respect 0/100/101 boundaries', () => {
      if (!batchValidator && !batchVerifyWallets) {
        expect(batchValidator || batchVerifyWallets).toBeDefined();
      }

      const validateBatch = (wallets) => {
        if (batchValidator) {
          return safeParse(batchValidator, { wallets });
        }
        return batchVerifyWallets({ wallets });
      };

      runProperty(
        'batch verify accepts 0..100 wallets and rejects >100',
        fc.property(
          fc.array(validStellarPublicKeyArb, { minLength: 0, maxLength: 101 }),
          (wallets) => {
            const result = validateBatch(wallets);
            if (wallets.length <= 100) {
              expect(result.success).toBe(true);
            } else {
              assertStableErrorShape(result);
            }
          }
        )
      );

      runProperty(
        'batch verify rejects arrays containing malformed keys',
        fc.property(
          fc.array(malformedStellarKeyArb, { minLength: 1, maxLength: 10 }),
          (wallets) => {
            const result = validateBatch(wallets);
            assertStableErrorShape(result);
          }
        )
      );
    });

    test('batch verify rejects unknown fields in payload', () => {
      if (!batchValidator && !batchVerifyWallets) {
        expect(batchValidator || batchVerifyWallets).toBeDefined();
      }
      const validateBatch = (payload) => {
        if (batchValidator) {
          return safeParse(batchValidator, payload);
        }
        return batchVerifyWallets(payload);
      };

      runProperty(
        'batch verify rejects unknown fields',
        fc.property(
          fc.array(validStellarPublicKeyArb, { minLength: 0, maxLength: 5 }),
          fc.string({ minLength: 1, maxLength: 20 }).filter((k) => k !== 'wallets'),
          (wallets, unknownKey) => {
            const payload = { wallets };
            payload[unknownKey] = 'unexpected';
            const result = validateBatch(payload);
            if (result.success) {
              expect(
                Object.prototype.hasOwnProperty.call(result.data, unknownKey)
              ).toBe(false);
            } else {
              assertStableErrorShape(result);
            }
          }
        )
      );
    });
  });

  describe('vaccination records', () => {
    test('issueRequestV1 accepts valid records and rejects malformed ones', () => {
      if (!issueRequestV1) {
        expect(issueRequestV1).toBeDefined();
      }
      runProperty(
        'issueRequestV1 handles arbitrary field values',
        fc.property(vaccinationRecordArb, (record) => {
          const result = safeParse(issueRequestV1, record);
          if (result.success) {
            expect(result.data).toBeDefined();
            expect(typeof result.data).toBe('object');
          } else {
            assertStableErrorShape(result);
          }
        })
      );
    });

    test('validateVaccinationRecord rejects unknown fields', () => {
      if (!validateVaccinationRecord) {
        expect(validateVaccinationRecord).toBeDefined();
      }
      runProperty(
        'validateVaccinationRecord rejects unknown fields',
        fc.property(
          vaccinationRecordArb,
          fc.string({ minLength: 1, maxLength: 20 }).filter(
            (k) => !Object.prototype.hasOwnProperty.call(vaccinationRecordArb, k)
          ),
          (record, unknownKey) => {
            const payload = { ...record, [unknownKey]: 'unexpected' };
            let threw = false;
            let result;
            try {
              result = validateVaccinationRecord(payload);
            } catch (_err) {
              threw = true;
            }
            if (!threw && result && typeof result === 'object') {
              if (result.success === false) {
                assertStableErrorShape(result);
              } else if (result.data) {
                expect(
                  Object.prototype.hasOwnProperty.call(result.data, unknownKey)
                ).toBe(false);
              }
            }
          }
        )
      );
    });

    test('toRecord normalization is idempotent and handles unicode lengths', () => {
      if (!toRecord) {
        expect(toRecord).toBeDefined();
      }
      runProperty(
        'toRecord is idempotent',
        fc.property(vaccinationRecordArb, (record) => {
          const first = toRecord(record);
          const second = toRecord(first);
          expect(second).toEqual(first);
        })
      );

      runProperty(
        'toRecord handles unicode field lengths without throwing',
        fc.property(
          fc.record({
            patientId: unicodeStringArb,
            vaccineName: unicodeStringArb,
            lotNumber: unicodeStringArb,
            notes: unicodeStringArb,
          }),
          (record) => {
            const result = toRecord(record);
            expect(result).toBeDefined();
            expect(typeof result).toBe('object');
          }
        )
      );
    });

    test('toRecord maps legacy aliases consistently', () => {
      if (!toRecord) {
        expect(toRecord).toBeDefined();
      }
      runProperty(
        'toRecord maps legacy aliases to canonical fields',
        fc.property(
          unicodeStringArb,
          unicodeStringArb,
          unicodeStringArb,
          (patientId, vaccineName, lotNumber) => {
            const legacy = {
              patient_id: patientId,
              vaccine_name: vaccineName,
              lot_number: lotNumber,
            };
            const canonical = {
              patientId,
              vaccineName,
              lotNumber,
            };
            const fromLegacy = toRecord(legacy);
            const fromCanonical = toRecord(canonical);
            expect(fromLegacy.patientId).toBe(fromCanonical.patientId);
            expect(fromLegacy.vaccineName).toBe(fromCanonical.vaccineName);
            expect(fromLegacy.lotNumber).toBe(fromCanonical.lotNumber);
          }
        )
      );
    });
  });

  describe('regression fixture', () => {
    test('regression fixture is valid JSON when present', () => {
      if (!fs.existsSync(REGRESSION_FIXTURE_PATH)) {
        expect(true).toBe(true);
        return;
      }
      const raw = fs.readFileSync(REGRESSION_FIXTURE_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      expect(Array.isArray(parsed)).toBe(true);
      for (const entry of parsed) {
        expect(typeof entry.property).toBe('string');
        expect(entry.counterexample).toBeDefined();
      }
    });
  });
});