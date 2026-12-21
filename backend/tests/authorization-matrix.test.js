'use strict';

/**
 * Authorization matrix tests (Backlog #161)
 *
 * Data-driven coverage of every private route class in the API against the
 * patient, issuer, admin, verifier and anonymous principals.
 *
 * For each principal/route combination we assert:
 *   - the expected HTTP status code
 *   - a stable error envelope shape for denied requests
 *   - that responses for existing vs. non-existing protected records are
 *     indistinguishable (no existence disclosure)
 */

const request = require('supertest');
const jwt = require('jsonwebtoken');

const app = require('../src/app');
const config = require('../src/config');
const db = require('../src/db');

// ---------------------------------------------------------------------------
// JWT factory
// ---------------------------------------------------------------------------

const TEST_SECRET = config.jwtSecret || 'test-jwt-secret';

function signToken(payload, options = {}) {
  return jwt.sign(payload, TEST_SECRET, {
    expiresIn: '1h',
    issuer: config.jwtIssuer || 'test-issuer',
    ...options,
  });
}

const PRINCIPALS = {
  anonymous: () => null,
  patient: () =>
    signToken({
      sub: 'patient-1',
      role: 'patient',
      patientId: 'patient-1',
    }),
  issuer: () =>
    signToken({
      sub: 'issuer-1',
      role: 'issuer',
      issuerId: 'issuer-1',
    }),
  admin: () =>
    signToken({
      sub: 'admin-1',
      role: 'admin',
    }),
  verifier: () =>
    signToken({
      sub: 'verifier-1',
      role: 'verifier',
      verifierId: 'verifier-1',
    }),
};

const PRINCIPAL_NAMES = Object.keys(PRINCIPALS);

// ---------------------------------------------------------------------------
// Route inventory
//
// Each entry describes a private route class. `path` may be a function that
// receives a record id so we can exercise both existing and non-existing
// records. `allowed` lists the principals expected to be permitted.
// ---------------------------------------------------------------------------

const ROUTE_CLASSES = [
  {
    name: 'GET /api/patients/:id',
    method: 'get',
    path: (id) => `/api/patients/${id}`,
    allowed: ['patient', 'admin'],
    ownerPrincipal: 'patient',
  },
  {
    name: 'PATCH /api/patients/:id',
    method: 'patch',
    path: (id) => `/api/patients/${id}`,
    body: { displayName: 'Updated Name' },
    allowed: ['patient', 'admin'],
    ownerPrincipal: 'patient',
  },
  {
    name: 'GET /api/patients/:id/records',
    method: 'get',
    path: (id) => `/api/patients/${id}/records`,
    allowed: ['patient', 'admin', 'issuer', 'verifier'],
    ownerPrincipal: 'patient',
  },
  {
    name: 'POST /api/patients/:id/records',
    method: 'post',
    path: (id) => `/api/patients/${id}/records`,
    body: { type: 'lab-result', value: 'ok' },
    allowed: ['issuer', 'admin'],
    ownerPrincipal: 'patient',
  },
  {
    name: 'GET /api/records/:id',
    method: 'get',
    path: (id) => `/api/records/${id}`,
    allowed: ['patient', 'admin', 'issuer', 'verifier'],
    ownerPrincipal: 'patient',
  },
  {
    name: 'DELETE /api/records/:id',
    method: 'delete',
    path: (id) => `/api/records/${id}`,
    allowed: ['admin'],
    ownerPrincipal: 'patient',
  },
  {
    name: 'GET /api/issuers/:id',
    method: 'get',
    path: (id) => `/api/issuers/${id}`,
    allowed: ['issuer', 'admin'],
    ownerPrincipal: 'issuer',
  },
  {
    name: 'PATCH /api/issuers/:id',
    method: 'patch',
    path: (id) => `/api/issuers/${id}`,
    body: { name: 'Updated Issuer' },
    allowed: ['issuer', 'admin'],
    ownerPrincipal: 'issuer',
  },
  {
    name: 'GET /api/verifiers/:id',
    method: 'get',
    path: (id) => `/api/verifiers/${id}`,
    allowed: ['verifier', 'admin'],
    ownerPrincipal: 'verifier',
  },
  {
    name: 'POST /api/verifications',
    method: 'post',
    path: () => '/api/verifications',
    body: { recordId: 'record-1' },
    allowed: ['verifier', 'admin'],
  },
  {
    name: 'GET /api/admin/users',
    method: 'get',
    path: () => '/api/admin/users',
    allowed: ['admin'],
  },
  {
    name: 'GET /api/admin/audit-log',
    method: 'get',
    path: () => '/api/admin/audit-log',
    allowed: ['admin'],
  },
];

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const EXISTING_IDS = {
  patient: 'patient-1',
  issuer: 'issuer-1',
  verifier: 'verifier-1',
  record: 'record-1',
};

const NON_EXISTING_ID = 'does-not-exist-0000';

function idForRoute(route, existing) {
  if (route.ownerPrincipal) {
    return existing ? EXISTING_IDS[route.ownerPrincipal] : NON_EXISTING_ID;
  }
  return existing ? EXISTING_IDS.record : NON_EXISTING_ID;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function authHeader(principalName) {
  const token = PRINCIPALS[principalName]();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function performRequest(route, principalName, recordId) {
  const path = route.path(recordId);
  const req = request(app)[route.method](path).set(authHeader(principalName));
  if (route.body) {
    req.send(route.body);
  }
  return req;
}

function expectErrorEnvelope(res) {
  expect(res.body).toBeDefined();
  expect(typeof res.body).toBe('object');
  // Stable envelope shape: { error: { code, message } } or { error: string }
  if (typeof res.body.error === 'object' && res.body.error !== null) {
    expect(res.body.error).toHaveProperty('code');
    expect(res.body.error).toHaveProperty('message');
    expect(typeof res.body.error.code).toBe('string');
    expect(typeof res.body.error.message).toBe('string');
  } else {
    expect(res.body).toHaveProperty('error');
    expect(typeof res.body.error).toBe('string');
  }
}

function isDeniedStatus(status) {
  return status === 401 || status === 403 || status === 404;
}

// ---------------------------------------------------------------------------
// Setup / teardown
// ---------------------------------------------------------------------------

beforeAll(async () => {
  if (typeof db.reset === 'function') {
    await db.reset();
  }
  if (typeof db.seed === 'function') {
    await db.seed({
      patients: [{ id: EXISTING_IDS.patient, displayName: 'Test Patient' }],
      issuers: [{ id: EXISTING_IDS.issuer, name: 'Test Issuer' }],
      verifiers: [{ id: EXISTING_IDS.verifier, name: 'Test Verifier' }],
      records: [
        {
          id: EXISTING_IDS.record,
          patientId: EXISTING_IDS.patient,
          type: 'lab-result',
          value: 'ok',
        },
      ],
    });
  }
});

afterAll(async () => {
  if (typeof db.close === 'function') {
    await db.close();
  }
});

// ---------------------------------------------------------------------------
// Matrix tests
// ---------------------------------------------------------------------------

describe('Authorization matrix', () => {
  describe.each(ROUTE_CLASSES.map((r) => [r.name, r]))(
    '%s',
    (_name, route) => {
      describe.each(PRINCIPAL_NAMES)('principal: %s', (principalName) => {
        const isAllowed = route.allowed.includes(principalName);

        test(
          isAllowed
            ? 'is permitted (not denied)'
            : 'is denied with a stable error envelope',
          async () => {
            const recordId = idForRoute(route, true);
            const res = await performRequest(route, principalName, recordId);

            if (isAllowed) {
              expect(isDeniedStatus(res.status)).toBe(false);
            } else {
              expect(isDeniedStatus(res.status)).toBe(true);
              expectErrorEnvelope(res);
            }
          }
        );

        if (!isAllowed) {
          test('does not disclose existence of protected records', async () => {
            const existingRes = await performRequest(
              route,
              principalName,
              idForRoute(route, true)
            );
            const missingRes = await performRequest(
              route,
              principalName,
              idForRoute(route, false)
            );

            // Both must be denied.
            expect(isDeniedStatus(existingRes.status)).toBe(true);
            expect(isDeniedStatus(missingRes.status)).toBe(true);

            // Status codes must be indistinguishable.
            expect(existingRes.status).toBe(missingRes.status);

            // Error envelopes must have the same shape and code.
            expectErrorEnvelope(existingRes);
            expectErrorEnvelope(missingRes);

            const codeOf = (res) =>
              typeof res.body.error === 'object' && res.body.error !== null
                ? res.body.error.code
                : res.body.error;

            expect(codeOf(existingRes)).toBe(codeOf(missingRes));
          });
        }
      });
    }
  );
});

// ---------------------------------------------------------------------------
// Ownership boundary tests
// ---------------------------------------------------------------------------

describe('Resource ownership boundaries', () => {
  const ownershipRoutes = ROUTE_CLASSES.filter((r) => r.ownerPrincipal);

  describe.each(ownershipRoutes.map((r) => [r.name, r]))(
    '%s',
    (_name, route) => {
      test('a different patient cannot access another patient resource', async () => {
        if (route.ownerPrincipal !== 'patient') {
          return;
        }
        const otherPatientToken = signToken({
          sub: 'patient-2',
          role: 'patient',
          patientId: 'patient-2',
        });

        const res = await request(app)
          [route.method](route.path(EXISTING_IDS.patient))
          .set({ Authorization: `Bearer ${otherPatientToken}` })
          .send(route.body || {});

        expect(isDeniedStatus(res.status)).toBe(true);
        expectErrorEnvelope(res);
      });

      test('a different issuer cannot access another issuer resource', async () => {
        if (route.ownerPrincipal !== 'issuer') {
          return;
        }
        const otherIssuerToken = signToken({
          sub: 'issuer-2',
          role: 'issuer',
          issuerId: 'issuer-2',
        });

        const res = await request(app)
          [route.method](route.path(EXISTING_IDS.issuer))
          .set({ Authorization: `Bearer ${otherIssuerToken}` })
          .send(route.body || {});

        expect(isDeniedStatus(res.status)).toBe(true);
        expectErrorEnvelope(res);
      });

      test('a different verifier cannot access another verifier resource', async () => {
        if (route.ownerPrincipal !== 'verifier') {
          return;
        }
        const otherVerifierToken = signToken({
          sub: 'verifier-2',
          role: 'verifier',
          verifierId: 'verifier-2',
        });

        const res = await request(app)
          [route.method](route.path(EXISTING_IDS.verifier))
          .set({ Authorization: `Bearer ${otherVerifierToken}` })
          .send(route.body || {});

        expect(isDeniedStatus(res.status)).toBe(true);
        expectErrorEnvelope(res);
      });
    }
  );
});

// ---------------------------------------------------------------------------
// Anonymous principal: no existence disclosure across all routes
// ---------------------------------------------------------------------------

describe('Anonymous principal existence disclosure', () => {
  test.each(ROUTE_CLASSES.map((r) => [r.name, r]))(
    '%s returns indistinguishable responses for existing and missing records',
    async (_name, route) => {
      const existingRes = await performRequest(
        route,
        'anonymous',
        idForRoute(route, true)
      );
      const missingRes = await performRequest(
        route,
        'anonymous',
        idForRoute(route, false)
      );

      expect(isDeniedStatus(existingRes.status)).toBe(true);
      expect(isDeniedStatus(missingRes.status)).toBe(true);
      expect(existingRes.status).toBe(missingRes.status);
      expectErrorEnvelope(existingRes);
      expectErrorEnvelope(missingRes);
    }
  );
});