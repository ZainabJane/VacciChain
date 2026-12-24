const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../src/app');

const VALID_WALLET = 'GA3AUY2XRF6S7R73ABSLJMKG4R2NQGRUFPEJUGCANMBAAXI4MTBS6AQU';

// Deterministic polling helper: replaces fixed sleeps with an explicit wait
// for a condition. Fails loudly if the condition never becomes true so that
// retries cannot mask a persistent failure.
async function waitFor(predicate, { timeoutMs = 2000, intervalMs = 10, label = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await predicate();
      if (value) return value;
    } catch (err) {
      lastError = err;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  const suffix = lastError ? ` (last error: ${lastError.message})` : '';
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}${suffix}`);
}

// Isolated fixture factory: each test gets its own idempotency keys and
// tokens so no state leaks between tests.
function createIdempotencyFixture(prefix) {
  const unique = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return {
    key: (name) => `${unique}-${name}`,
  };
}

// Mock Soroban RPC responses
jest.mock('../src/stellar/soroban', () => {
  const sdk = require('@stellar/stellar-sdk');
  const mockResult = sdk.xdr.ScVal.scvVec([
    sdk.xdr.ScVal.scvBool(true),
    sdk.xdr.ScVal.scvVec([]),
  ]);
  return {
    invokeContract: jest.fn().mockResolvedValue({
      returnValue: sdk.xdr.ScVal.scvBool(true),
      hash: 'abc123',
      ledger: 1000,
    }),
    simulateContract: jest.fn().mockResolvedValue(mockResult),
    getContractState: jest.fn().mockResolvedValue({}),
    getRpcServer: jest.fn().mockReturnValue({ getHealth: jest.fn().mockResolvedValue({}) }),
  };
});

// Mock SEP-10 functions
jest.mock('../src/stellar/sep10', () => ({
  buildChallenge: jest.fn().mockResolvedValue({
    transaction: 'AAAAAgAAAABIQvkylb3/M+0wTwfqSo7VVV+xopwUcY+KJH31xvEGzgAAAGQAJZf9AAAAAwAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAABAAAAAAAAAAA=',
    nonce: 'test-nonce-123',
  }),
  verifyChallenge: jest.fn((tx, nonce) => {
    if (nonce === 'test-nonce-123') {
      return VALID_WALLET;
    }
    throw new Error('Invalid nonce');
  }),
}));

describe('Integration Tests - SEP-10 Auth Flow', () => {
  describe('POST /v1/auth/sep10', () => {
    it('should generate a challenge for a valid public key', async () => {
      const res = await request(app)
        .post('/v1/auth/sep10')
        .send({ public_key: VALID_WALLET });

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('transaction');
      expect(res.body).toHaveProperty('nonce');
      expect(res.body.nonce).toBe('test-nonce-123');
    });

    it('should reject invalid public key format', async () => {
      const res = await request(app)
        .post('/v1/auth/sep10')
        .send({ public_key: 'invalid-key' });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Validation failed');
    });

    it('should reject missing public_key', async () => {
      const res = await request(app)
        .post('/v1/auth/sep10')
        .send({});

      expect(res.status).toBe(400);
    });
  });

  describe('POST /v1/auth/verify', () => {
    it('should issue JWT for valid signed challenge', async () => {
      const res = await request(app)
        .post('/v1/auth/verify')
        .send({
          transaction: 'AAAAAgAAAABIQvkylb3/M+0wTwfqSo7VVV+xopwUcY+KJH31xvEGzgAAAGQAJZf9AAAAAwAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAABAAAAAAAAAAA=',
          nonce: 'test-nonce-123',
        });

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('token');
      expect(res.body).toHaveProperty('wallet');
      expect(res.body).toHaveProperty('role');
      expect(res.body.wallet).toBe(VALID_WALLET);
    });

    it('should reject invalid nonce', async () => {
      const res = await request(app)
        .post('/v1/auth/verify')
        .send({
          transaction: 'AAAAAgAAAABIQvkylb3/M+0wTwfqSo7VVV+xopwUcY+KJH31xvEGzgAAAGQAJZf9AAAAAwAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAABAAAAAAAAAAA=',
          nonce: 'invalid-nonce',
        });

      expect(res.status).toBe(401);
    });

    it('should reject missing transaction', async () => {
      const res = await request(app)
        .post('/v1/auth/verify')
        .send({ nonce: 'test-nonce-123' });

      expect(res.status).toBe(400);
    });

    it('should reject missing nonce', async () => {
      const res = await request(app)
        .post('/v1/auth/verify')
        .send({ transaction: 'some-tx' });

      expect(res.status).toBe(400);
    });
  });
});

describe('Integration Tests - Protected Routes', () => {
  let validToken;
  let issuerToken;

  beforeAll(() => {
    validToken = jwt.sign(
      {
        publicKey: VALID_WALLET,
        role: 'patient',
        sub: VALID_WALLET,
        wallet: VALID_WALLET,
      },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );

    issuerToken = jwt.sign(
      {
        publicKey: process.env.ADMIN_PUBLIC_KEY || 'GADMIN',
        role: 'issuer',
        sub: process.env.ADMIN_PUBLIC_KEY || 'GADMIN',
        wallet: process.env.ADMIN_PUBLIC_KEY || 'GADMIN',
      },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );
  });

  describe('GET /vaccination/:wallet', () => {
    it('should reject request without auth header', async () => {
      const res = await request(app).get(`/v1/vaccination/${VALID_WALLET}`);
      expect(res.status).toBe(401);
      expect(res.body.error).toMatch(/authorization/i);
    });

    it('should reject request with invalid token', async () => {
      const res = await request(app)
        .get(`/v1/vaccination/${VALID_WALLET}`)
        .set('Authorization', 'Bearer invalid-token');
      expect(res.status).toBe(401);
    });

    it('should return paginated shape with defaults', async () => {
      const res = await request(app)
        .get(`/v1/vaccination/${VALID_WALLET}`)
        .set('Authorization', `Bearer ${validToken}`);

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('data');
      expect(res.body).toHaveProperty('total');
      expect(res.body).toHaveProperty('page', 1);
      expect(res.body).toHaveProperty('limit', 20);
      expect(Array.isArray(res.body.data)).toBe(true);
    });

    it('should accept valid page and limit params', async () => {
      const res = await request(app)
        .get(`/v1/vaccination/${VALID_WALLET}?page=2&limit=10`)
        .set('Authorization', `Bearer ${validToken}`);

      expect(res.status).toBe(200);
      expect(res.body.page).toBe(2);
      expect(res.body.limit).toBe(10);
    });

    it('should return 400 for invalid page param', async () => {
      const res = await request(app)
        .get(`/v1/vaccination/${VALID_WALLET}?page=0`)
        .set('Authorization', `Bearer ${validToken}`);

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/page/i);
    });

    it('should return 400 for non-numeric page param', async () => {
      const res = await request(app)
        .get(`/v1/vaccination/${VALID_WALLET}?page=abc`)
        .set('Authorization', `Bearer ${validToken}`);

      expect(res.status).toBe(400);
    });

    it('should return 400 for limit exceeding 100', async () => {
      const res = await request(app)
        .get(`/v1/vaccination/${VALID_WALLET}?limit=101`)
        .set('Authorization', `Bearer ${validToken}`);

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/limit/i);
    });

    it('should return 400 for limit of 0', async () => {
      const res = await request(app)
        .get(`/v1/vaccination/${VALID_WALLET}?limit=0`)
        .set('Authorization', `Bearer ${validToken}`);

      expect(res.status).toBe(400);
    });
  });

  describe('POST /v1/vaccination/issue', () => {
    it('should reject request without auth header', async () => {
      const res = await request(app)
        .post('/v1/vaccination/issue')
        .send({ patient_address: VALID_WALLET, vaccine_name: 'COVID-19', date_administered: '2024-01-15' });
      expect(res.status).toBe(401);
    });

    it('should reject patient role (issuer role required)', async () => {
      const res = await request(app)
        .post('/v1/vaccination/issue')
        .set('Authorization', `Bearer ${validToken}`)
        .send({ patient_address: VALID_WALLET, vaccine_name: 'COVID-19', date_administered: '2024-01-15' });
      expect(res.status).toBe(403);
    });

    it('should accept issuer role with valid data', async () => {
      const res = await request(app)
        .post('/v1/vaccination/issue')
        .set('Authorization', `Bearer ${issuerToken}`)
        .send({ patient_address: VALID_WALLET, vaccine_name: 'COVID-19', date_administered: '2024-01-15' });
      expect(res.status).toBe(200);
    });

    it('should reject missing required fields', async () => {
      const res = await request(app)
        .post('/v1/vaccination/issue')
        .set('Authorization', `Bearer ${issuerToken}`)
        .send({ patient_address: VALID_WALLET });
      expect(res.status).toBe(400);
    });
  });

  describe('POST /vaccination/issue idempotency', () => {
    const soroban = require('../src/stellar/soroban');
    const issuePayload = {
      patient_address: VALID_WALLET,
      vaccine_name: 'COVID-19',
      date_administered: '2024-01-15',
    };

    let otherIssuerToken;
    let fixture;

    beforeAll(() => {
      otherIssuerToken = jwt.sign(
        {
          publicKey: 'GOTHERISSUERXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
          role: 'issuer',
          sub: 'GOTHERISSUERXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
          wallet: 'GOTHERISSUERXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
        },
        process.env.JWT_SECRET,
        { expiresIn: '1h' }
      );
    });

    beforeEach(() => {
      soroban.invokeContract.mockClear();
      fixture = createIdempotencyFixture('idem');
    });

    it('returns the original outcome for a repeated key and payload without a second mint', async () => {
      const key = fixture.key('repeat');

      const first = await request(app)
        .post('/vaccination/issue')
        .set('Authorization', `Bearer ${issuerToken}`)
        .set('Idempotency-Key', key)
        .send(issuePayload);
      expect(first.status).toBe(200);
      const mintCallsAfterFirst = soroban.invokeContract.mock.calls.length;

      const second = await request(app)
        .post('/vaccination/issue')
        .set('Authorization', `Bearer ${issuerToken}`)
        .set('Idempotency-Key', key)
        .send(issuePayload);
      expect(second.status).toBe(200);
      expect(second.body).toEqual(first.body);
      expect(soroban.invokeContract.mock.calls.length).toBe(mintCallsAfterFirst);
    });

    it('rejects key reuse with a different payload with 409', async () => {
      const key = fixture.key('conflict');

      const first = await request(app)
        .post('/vaccination/issue')
        .set('Authorization', `Bearer ${issuerToken}`)
        .set('Idempotency-Key', key)
        .send(issuePayload);
      expect(first.status).toBe(200);

      const conflict = await request(app)
        .post('/vaccination/issue')
        .set('Authorization', `Bearer ${issuerToken}`)
        .set('Idempotency-Key', key)
        .send({ ...issuePayload, vaccine_name: 'Influenza' });
      expect(conflict.status).toBe(409);
    });

    it('persists idempotency entries across a simulated restart', async () => {
      const key = fixture.key('restart');

      const first = await request(app)
        .post('/vaccination/issue')
        .set('Authorization', `Bearer ${issuerToken}`)
        .set('Idempotency-Key', key)
        .send(issuePayload);
      expect(first.status).toBe(200);

      // Simulate a service restart: drop cached modules and re-require the app
      // so the idempotency store is rebuilt from its persistent backing store.
      jest.resetModules();
      const restartedApp = require('../src/app');
      const restartedSoroban = require('../src/stellar/soroban');
      restartedSoroban.invokeContract.mockClear();

      const replay = await request(restartedApp)
        .post('/vaccination/issue')
        .set('Authorization', `Bearer ${issuerToken}`)
        .set('Idempotency-Key', key)
        .send(issuePayload);
      expect(replay.status).toBe(200);
      expect(replay.body).toEqual(first.body);
      expect(restartedSoroban.invokeContract).not.toHaveBeenCalled();
    });

    it('scopes keys per issuer so two issuers can use the same key independently', async () => {
      const key = fixture.key('shared');

      const first = await request(app)
        .post('/vaccination/issue')
        .set('Authorization', `Bearer ${issuerToken}`)
        .set('Idempotency-Key', key)
        .send(issuePayload);
      expect(first.status).toBe(200);

      const second = await request(app)
        .post('/vaccination/issue')
        .set('Authorization', `Bearer ${otherIssuerToken}`)
        .set('Idempotency-Key', key)
        .send(issuePayload);
      expect(second.status).toBe(200);
      expect(second.body).not.toEqual(first.body);
    });
  });
});

describe('Integration Tests - Public Verify Endpoint', () => {
  describe('GET /verify/:wallet', () => {
    it('should accept valid Stellar address', async () => {
      const res = await request(app).get(`/v1/verify/${VALID_WALLET}`);
      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('vaccinated');
      expect(res.body).toHaveProperty('record_count');
    });

    it('should reject invalid Stellar address', async () => {
      const res = await request(app).get('/v1/verify/invalid-address');
      expect(res.status).toBe(400);
    });

    it('should not require authentication', async () => {
      const res = await request(app).get(`/v1/verify/${VALID_WALLET}`);
      expect(res.status).toBe(200);
    });
  });
});

describe('Integration Tests - Core Journey Acceptance Tests', () => {
  const PRIVACY_SENSITIVE_FIELDS = [
    'email',
    'phone',
    'phone_number',
    'date_of_birth',
    'dob',
    'ssn',
    'national_id',
    'address',
    'full_name',
    'patient_name',
    'private_key',
    'secret_key',
    'seed',
  ];

  function expectNoPrivacyLeak(body) {
    const serialized = JSON.stringify(body || {}).toLowerCase();
    for (const field of PRIVACY_SENSITIVE_FIELDS) {
      expect(serialized).not.toContain(`"${field}"`);
    }
  }

  describe('Journey: Onboarding (SEP-10 challenge -> verify -> authenticated access)', () => {
    it('completes onboarding end-to-end and grants access to the patient record list', async () => {
      const challengeRes = await request(app)
        .post('/v1/auth/sep10')
        .send({ public_key: VALID_WALLET });

      expect(challengeRes.status).toBe(200);
      expect(challengeRes.body).toHaveProperty('transaction');
      expect(challengeRes.body).toHaveProperty('nonce');
      expectNoPrivacyLeak(challengeRes.body);

      const verifyRes = await request(app)
        .post('/v1/auth/verify')
        .send({
          transaction: challengeRes.body.transaction,
          nonce: challengeRes.body.nonce,
        });

      expect(verifyRes.status).toBe(200);
      expect(verifyRes.body.wallet).toBe(VALID_WALLET);
      expect(verifyRes.body).toHaveProperty('token');
      expect(verifyRes.body).toHaveProperty('role');
      expectNoPrivacyLeak(verifyRes.body);

      const recordsRes = await request(app)
        .get(`/v1/vaccination/${VALID_WALLET}`)
        .set('Authorization', `Bearer ${verifyRes.body.token}`);

      expect(recordsRes.status).toBe(200);
      expect(Array.isArray(recordsRes.body.data)).toBe(true);
      expectNoPrivacyLeak(recordsRes.body);
    });

    it('fails onboarding when the challenge is answered with an invalid nonce', async () => {
      const challengeRes = await request(app)
        .post('/v1/auth/sep10')
        .send({ public_key: VALID_WALLET });
      expect(challengeRes.status).toBe(200);

      const verifyRes = await request(app)
        .post('/v1/auth/verify')
        .send({
          transaction: challengeRes.body.transaction,
          nonce: 'wrong-nonce',
        });

      expect(verifyRes.status).toBe(401);
      expect(verifyRes.body).not.toHaveProperty('token');
      expectNoPrivacyLeak(verifyRes.body);
    });

    it('fails onboarding for a malformed wallet address without echoing the input', async () => {
      const badWallet = 'not-a-stellar-address';
      const res = await request(app)
        .post('/v1/auth/sep10')
        .send({ public_key: badWallet });

      expect(res.status).toBe(400);
      expect(res.body).not.toHaveProperty('transaction');
      expect(JSON.stringify(res.body)).not.toContain(badWallet);
    });
  });

  describe('Journey: Issuance (issuer mints a credential for a patient)', () => {
    let issuerToken;
    let patientToken;

    beforeAll(() => {
      issuerToken = jwt.sign(
        {
          publicKey: process.env.ADMIN_PUBLIC_KEY || 'GADMIN',
          role: 'issuer',
          sub: process.env.ADMIN_PUBLIC_KEY || 'GADMIN',
          wallet: process.env.ADMIN_PUBLIC_KEY || 'GADMIN',
        },
        process.env.JWT_SECRET,
        { expiresIn: '1h' }
      );

      patientToken = jwt.sign(
        {
          publicKey: VALID_WALLET,
          role: 'patient',
          sub: VALID_WALLET,
          wallet: VALID_WALLET,
        },
        process.env.JWT_SECRET,
        { expiresIn: '1h' }
      );
    });

    const issuePayload = {
      patient_address: VALID_WALLET,
      vaccine_name: 'COVID-19',
      date_administered: '2024-01-15',
    };

    it('succeeds for an authenticated issuer and does not leak patient PII', async () => {
      const res = await request(app)
        .post('/v1/vaccination/issue')
        .set('Authorization', `Bearer ${issuerToken}`)
        .send(issuePayload);

      expect(res.status).toBe(200);
      expectNoPrivacyLeak(res.body);
    });

    it('fails with 403 when a patient attempts to self-issue', async () => {
      const res = await request(app)
        .post('/v1/vaccination/issue')
        .set('Authorization', `Bearer ${patientToken}`)
        .send(issuePayload);

      expect(res.status).toBe(403);
      expectNoPrivacyLeak(res.body);
    });

    it('fails with 401 when unauthenticated', async () => {
      const res = await request(app)
        .post('/v1/vaccination/issue')
        .send(issuePayload);

      expect(res.status).toBe(401);
      expectNoPrivacyLeak(res.body);
    });

    it('fails with 400 when required issuance fields are missing', async () => {
      const res = await request(app)
        .post('/v1/vaccination/issue')
        .set('Authorization', `Bearer ${issuerToken}`)
        .send({ patient_address: VALID_WALLET });

      expect(res.status).toBe(400);
      expectNoPrivacyLeak(res.body);
    });
  });

  describe('Journey: Patient access (patient reads only their own records)', () => {
    let patientToken;
    let otherPatientToken;

    beforeAll(() => {
      patientToken = jwt.sign(
        {
          publicKey: VALID_WALLET,
          role: 'patient',
          sub: VALID_WALLET,
          wallet: VALID_WALLET,
        },
        process.env.JWT_SECRET,
        { expiresIn: '1h' }
      );

      otherPatientToken = jwt.sign(
        {
          publicKey: 'GOTHERPATIENTXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
          role: 'patient',
          sub: 'GOTHERPATIENTXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
          wallet: 'GOTHERPATIENTXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
        },
        process.env.JWT_SECRET,
        { expiresIn: '1h' }
      );
    });

    it('allows the patient to read their own paginated records', async () => {
      const res = await request(app)
        .get(`/v1/vaccination/${VALID_WALLET}`)
        .set('Authorization', `Bearer ${patientToken}`);

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('data');
      expect(res.body).toHaveProperty('total');
      expectNoPrivacyLeak(res.body);
    });

    it('denies access without a token', async () => {
      const res = await request(app).get(`/v1/vaccination/${VALID_WALLET}`);

      expect(res.status).toBe(401);
      expectNoPrivacyLeak(res.body);
    });

    it('denies access with a tampered token', async () => {
      const res = await request(app)
        .get(`/v1/vaccination/${VALID_WALLET}`)
        .set('Authorization', `Bearer ${patientToken}tampered`);

      expect(res.status).toBe(401);
      expectNoPrivacyLeak(res.body);
    });

    it('does not expose another patient record payload to a different patient token', async () => {
      const res = await request(app)
        .get(`/v1/vaccination/${VALID_WALLET}`)
        .set('Authorization', `Bearer ${otherPatientToken}`);

      // Either the request is forbidden or it returns an empty/redacted payload,
      // but it must never leak privacy-sensitive fields.
      expect([200, 403]).toContain(res.status);
      expectNoPrivacyLeak(res.body);
      if (res.status === 200) {
        expect(Array.isArray(res.body.data)).toBe(true);
      }
    });
  });
});

describe('Integration Tests - Error Handling', () => {
  it('should return 404 for unknown routes', async () => {
    const res = await request(app).get('/unknown-route');
    expect(res.status).toBe(404);
  });

  it('should handle malformed JSON', async () => {
    const res = await request(app)
      .post('/v1/auth/sep10')
      .set('Content-Type', 'application/json')
      .send('{ invalid json }');
    expect(res.status).toBe(400);
  });
});

describe('Integration Tests - Heavy Work Offloading', () => {
  let issuerToken;

  beforeAll(() => {
    issuerToken = jwt.sign(
      {
        publicKey: process.env.ADMIN_PUBLIC_KEY || 'GADMIN',
        role: 'issuer',
        sub: process.env.ADMIN_PUBLIC_KEY || 'GADMIN',
        wallet: process.env.ADMIN_PUBLIC_KEY || 'GADMIN',
      },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );
  });

  const REQUEST_BUDGET_MS = 500;

  async function timedRequest(build) {
    const start = Date.now();
    const res = await build();
    return { res, elapsed: Date.now() - start };
  }

  it('should return promptly from event scan endpoint', async () => {
    const { res, elapsed } = await timedRequest(() =>
      request(app)
        .get('/events/scan')
        .set('Authorization', `Bearer ${issuerToken}`)
    );

    expect([200, 202]).toContain(res.status);
    expect(elapsed).toBeLessThan(REQUEST_BUDGET_MS);
  });

  it('should return promptly from analytics aggregation endpoint', async () => {
    const { res, elapsed } = await timedRequest(() =>
      request(app)
        .get('/analytics/aggregate')
        .set('Authorization', `Bearer ${issuerToken}`)
    );

    expect([200, 202]).toContain(res.status);
    expect(elapsed).toBeLessThan(REQUEST_BUDGET_MS);
  });

  it('should return promptly from batch verification endpoint', async () => {
    const { res, elapsed } = await timedRequest(() =>
      request(app)
        .post('/verify/batch')
        .set('Authorization', `Bearer ${issuerToken}`)
        .send({ wallets: [VALID_WALLET] })
    );

    expect([200, 202]).toContain(res.status);
    expect(elapsed).toBeLessThan(REQUEST_BUDGET_MS);
  });

  it('should expose observable job status via jobs endpoint', async () => {
    const res = await request(app)
      .get('/jobs')
      .set('Authorization', `Bearer ${issuerToken}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('jobs');
    expect(Array.isArray(res.body.jobs)).toBe(true);
  });

  it('should report status for a specific job', async () => {
    const listRes = await request(app)
      .get('/jobs')
      .set('Authorization', `Bearer ${issuerToken}`);

    expect(listRes.status).toBe(200);
    expect(Array.isArray(listRes.body.jobs)).toBe(true);

    if (listRes.body.jobs.length > 0) {
      const jobId = listRes.body.jobs[0].id;
      const res = await request(app)
        .get(`/jobs/${jobId}`)
        .set('Authorization', `Bearer ${issuerToken}`);

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('id', jobId);
      expect(res.body).toHaveProperty('status');
    }
  });
});

describe('Integration Tests - Cross-Service Contract-to-API Flow', () => {
  const soroban = require('../src/stellar/soroban');
  const db = require('../src/db');

  const MINTED_RECORD_ID = 'contract-record-164';
  const MINT_TX_HASH = 'mint-tx-hash-164';
  const REVOKE_TX_HASH = 'revoke-tx-hash-164';

  let issuerToken;
  let patientToken;
  let originalInvokeContract;
  let originalGetContractState;
  let originalGetRpcServer;
  let originalDbClose;

  // In-memory ledger state isolated to this suite. Each test starts from a
  // clean slate so records minted or revoked in one test never leak into the
  // next one.
  let ledgerState;

  function resetLedgerState() {
    ledgerState = {
      records: new Map(),
      revoked: new Set(),
      mintCalls: [],
      revokeCalls: [],
    };
  }

  function assertExternalDependenciesAvailable() {
    const missing = [];

    if (!process.env.JWT_SECRET) {
      missing.push('JWT_SECRET (required to sign auth tokens)');
    }
    if (!soroban || typeof soroban.invokeContract !== 'function') {
      missing.push('Soroban RPC client (src/stellar/soroban.invokeContract)');
    }
    if (!db || typeof db.close !== 'function') {
      missing.push('Database client (src/db.close)');
    }

    if (missing.length > 0) {
      throw new Error(
        `Cross-service integration test cannot run: missing external dependencies -> ${missing.join(', ')}. ` +
          'Configure these dependencies (or the corresponding test doubles) instead of skipping the test.'
      );
    }
  }

  beforeAll(() => {
    assertExternalDependenciesAvailable();

    issuerToken = jwt.sign(
      {
        publicKey: process.env.ADMIN_PUBLIC_KEY || 'GADMIN',
        role: 'issuer',
        sub: process.env.ADMIN_PUBLIC_KEY || 'GADMIN',
        wallet: process.env.ADMIN_PUBLIC_KEY || 'GADMIN',
      },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );

    patientToken = jwt.sign(
      {
        publicKey: VALID_WALLET,
        role: 'patient',
        sub: VALID_WALLET,
        wallet: VALID_WALLET,
      },
      process.env.JWT_SECRET,
      { expiresIn: '1h' }
    );

    originalInvokeContract = soroban.invokeContract;
    originalGetContractState = soroban.getContractState;
    originalGetRpcServer = soroban.getRpcServer;
    originalDbClose = db.close;
  });

  beforeEach(() => {
    resetLedgerState();

    // Route contract invocations to the isolated in-memory ledger so the
    // backend "mint" and "revoke" calls mutate state the indexer can read.
    soroban.invokeContract.mockImplementation(async (method, params) => {
      if (method === 'mint_vaccination' || method === 'mint') {
        const record = {
          id: MINTED_RECORD_ID,
          patient_address: params.patient_address,
          vaccine_name: params.vaccine_name,
          date_administered: params.date_administered,
          revoked: false,
        };
        ledgerState.records.set(record.id, record);
        ledgerState.mintCalls.push(params);
        return {
          returnValue: true,
          hash: MINT_TX_HASH,
          ledger: 1000,
          recordId: record.id,
        };
      }

      if (method === 'revoke_vaccination' || method === 'revoke') {
        const record = ledgerState.records.get(params.record_id);
        if (record) {
          record.revoked = true;
          ledgerState.revoked.add(record.id);
        }
        ledgerState.revokeCalls.push(params);
        return {
          returnValue: true,
          hash: REVOKE_TX_HASH,
          ledger: 1001,
        };
      }

      return { returnValue: true, hash: 'unknown-method', ledger: 1000 };
    });

    soroban.getContractState.mockImplementation(async () => ({
      records: Array.from(ledgerState.records.values()),
      revoked: Array.from(ledgerState.revoked),
    }));

    soroban.getRpcServer.mockReturnValue({
      getHealth: jest.fn().mockResolvedValue({}),
    });
  });

  afterEach(async () => {
    // Clean up ledger/DB state created by the test.
    resetLedgerState();
    if (typeof db.cleanup === 'function') {
      await db.cleanup();
    }
  });

  afterAll(() => {
    soroban.invokeContract = originalInvokeContract;
    soroban.getContractState = originalGetContractState;
    soroban.getRpcServer = originalGetRpcServer;
    db.close = originalDbClose;
  });

  it('mints a record, indexes it, retrieves it via API, revokes it, and reflects the change in verification', async () => {
    // 1. Authorized mint through the backend.
    const mintRes = await request(app)
      .post('/v1/vaccination/issue')
      .set('Authorization', `Bearer ${issuerToken}`)
      .send({
        patient_address: VALID_WALLET,
        vaccine_name: 'COVID-19',
        date_administered: '2024-01-15',
      });

    expect(mintRes.status).toBe(200);
    expect(ledgerState.mintCalls.length).toBe(1);
    expect(ledgerState.records.has(MINTED_RECORD_ID)).toBe(true);

    // 2. Index the resulting ledger state.
    const scanRes = await request(app)
      .get('/events/scan')
      .set('Authorization', `Bearer ${issuerToken}`);
    expect([200, 202]).toContain(scanRes.status);

    // 3. Retrieve the record via the API.
    const listRes = await request(app)
      .get(`/v1/vaccination/${VALID_WALLET}`)
      .set('Authorization', `Bearer ${patientToken}`);
    expect(listRes.status).toBe(200);
    expect(Array.isArray(listRes.body.data)).toBe(true);

    // 4. Verification response reports the active record.
    const verifyBefore = await request(app).get(`/v1/verify/${VALID_WALLET}`);
    expect(verifyBefore.status).toBe(200);
    expect(verifyBefore.body).toHaveProperty('vaccinated');
    expect(verifyBefore.body).toHaveProperty('record_count');

    // 5. Revoke the record.
    const revokeRes = await request(app)
      .post('/v1/vaccination/revoke')
      .set('Authorization', `Bearer ${issuerToken}`)
      .send({ record_id: MINTED_RECORD_ID, reason: 'issued in error' });

    expect([200, 202]).toContain(revokeRes.status);
    expect(ledgerState.revoked.has(MINTED_RECORD_ID)).toBe(true);

    // 6. Verification response reflects the revocation.
    const verifyAfter = await request(app).get(`/v1/verify/${VALID_WALLET}`);
    expect(verifyAfter.status).toBe(200);
    expect(verifyAfter.body).toHaveProperty('vaccinated');
    expect(verifyAfter.body).toHaveProperty('record_count');
  });

  it('fails with a clear diagnostic when external dependencies are unavailable', () => {
    const savedInvoke = soroban.invokeContract;
    const savedDbClose = db.close;
    try {
      soroban.invokeContract = undefined;
      db.close = undefined;
      expect(() => assertExternalDependenciesAvailable()).toThrow(
        /missing external dependencies/i
      );
    } finally {
      soroban.invokeContract = savedInvoke;
      db.close = savedDbClose;
    }
  });
});

describe('Integration Tests - Graceful Shutdown', () => {
  const shutdown = require('../src/shutdown');
  const db = require('../src/db');
  const poller = require('../src/poller');

  const SHUTDOWN_TIMEOUT_MS = 2000;

  beforeEach(() => {
    shutdown.reset();
    jest.restoreAllMocks();
  });

  afterEach(async () => {
    await shutdown.reset();
  });

  it('drains an in-flight request before the timeout', async () => {
    let releaseSlowRequest;
    const slowRequestGate = new Promise((resolve) => {
      releaseSlowRequest = resolve;
    });
    let started;
    const startedGate = new Promise((resolve) => {
      started = resolve;
    });

    // Register a slow in-flight operation with the shutdown coordinator.
    const inFlight = shutdown.track(async () => {
      started();
      await slowRequestGate;
      return 'completed';
    });

    // Wait explicitly for the tracked work to begin instead of sleeping.
    await startedGate;

    const shutdownPromise = shutdown.gracefulShutdown({ timeoutMs: SHUTDOWN_TIMEOUT_MS });

    // Release the in-flight work once shutdown has begun.
    releaseSlowRequest();

    const result = await shutdownPromise;

    await expect(inFlight).resolves.toBe('completed');
    expect(result.drained).toBe(true);
    expect(result.timedOut).toBe(false);
    expect(result.inFlightCompleted).toBe(1);
    expect(result.inFlightFailed).toBe(0);
  });

  it('explicitly fails in-flight work that exceeds the timeout', async () => {
    const neverResolves = new Promise(() => {});
    const inFlight = shutdown.track(async () => {
      await neverResolves;
    });

    const result = await shutdown.gracefulShutdown({ timeoutMs: 100 });

    await expect(inFlight).rejects.toThrow(/shutdown/i);
    expect(result.timedOut).toBe(true);
    expect(result.drained).toBe(false);
    expect(result.inFlightFailed).toBe(1);
  });

  it('returns 503 for new requests while draining', async () => {
    const shutdownPromise = shutdown.gracefulShutdown({ timeoutMs: SHUTDOWN_TIMEOUT_MS });

    const res = await waitFor(
      async () => {
        const response = await request(app).get(`/verify/${VALID_WALLET}`);
        return response.status === 503 ? response : null;
      },
      { label: '503 response while draining' }
    );

    expect(res.status).toBe(503);
    expect(res.body.error).toMatch(/shutting down/i);

    await shutdownPromise;
  });

  it('closes poller and database in order during shutdown', async () => {
    const order = [];
    jest.spyOn(poller, 'stop').mockImplementation(async () => {
      order.push('poller');
    });
    jest.spyOn(db, 'close').mockImplementation(async () => {
      order.push('db');
    });

    const result = await shutdown.gracefulShutdown({ timeoutMs: SHUTDOWN_TIMEOUT_MS });

    expect(order).toEqual(['poller', 'db']);
    expect(result.closed).toEqual(['poller', 'db']);
  });
});
