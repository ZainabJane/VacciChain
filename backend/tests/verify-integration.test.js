const request = require('supertest');
const jwt = require('jsonwebtoken');

// Mock jwtKeys to support JWT authentication for verify endpoints without implementing/changing jwtKeys.js
jest.mock('../src/jwtKeys', () => ({
  getVerificationKeys: () => [{ kid: '1', secret: 'test-jwt-secret' }],
  getSigningKey: () => ({ kid: '1', secret: 'test-jwt-secret' }),
}));

// Mock Soroban RPC responses
jest.mock('../src/stellar/soroban', () => {
  const sdk = require('@stellar/stellar-sdk');
  return {
    simulateContract: jest.fn(),
    getRpcServer: jest.fn().mockReturnValue({ getHealth: jest.fn().mockResolvedValue({}) }),
  };
});

const app = require('../src/app');
const StellarSdk = require('@stellar/stellar-sdk');
const { simulateContract } = require('../src/stellar/soroban');
const verifyRouter = require('../src/routes/verify');
const { ContractError, ErrorCodes } = require('../src/contractErrors');

const VALID_WALLET = 'GA3AUY2XRF6S7R73ABSLJMKG4R2NQGRUFPEJUGCANMBAAXI4MTBS6AQU';
// Generate valid Stellar public keys to pass regex and SDK base32 verification checks
const UNVACCINATED_WALLET = StellarSdk.Keypair.random().publicKey();

describe('Integration Tests - Public Verify Endpoint (GET /v1/verify/:wallet)', () => {
  let validToken;

  beforeAll(() => {
    validToken = jwt.sign(
      {
        publicKey: VALID_WALLET,
        role: 'patient',
        sub: VALID_WALLET,
        wallet: VALID_WALLET,
      },
      'test-jwt-secret',
      { expiresIn: '1h', keyid: '1' }
    );
  });

  beforeEach(() => {
    // Reset mock implementations and queue state between tests to avoid carryover
    simulateContract.mockReset();
    // Clear in-memory cache between tests
    verifyRouter.verifyCache.clear();
  });

  it('Test: valid vaccinated wallet returns { verified: true, records: [...] }', async () => {
    // Mock simulation returning [true, [records]]
    const mockResult = StellarSdk.xdr.ScVal.scvVec([
      StellarSdk.xdr.ScVal.scvBool(true),
      StellarSdk.xdr.ScVal.scvVec([
        StellarSdk.xdr.ScVal.scvMap([
          new StellarSdk.xdr.ScMapEntry({
            key: StellarSdk.xdr.ScVal.scvSymbol('vaccine_name'),
            val: StellarSdk.xdr.ScVal.scvString('COVID-19')
          }),
          new StellarSdk.xdr.ScMapEntry({
            key: StellarSdk.xdr.ScVal.scvSymbol('date_administered'),
            val: StellarSdk.xdr.ScVal.scvString('2024-01-15')
          })
        ])
      ]),
    ]);

    simulateContract.mockResolvedValueOnce(mockResult);

    const res = await request(app)
      .get(`/v1/verify/${VALID_WALLET}`)
      .set('Authorization', `Bearer ${validToken}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('verified', true);
    expect(res.body).toHaveProperty('vaccinated', true);
    expect(res.body).toHaveProperty('records');
    expect(res.body.records).toHaveLength(1);
    expect(res.body.records[0]).toHaveProperty('vaccine_name', 'COVID-19');
    expect(res.body.records[0]).toHaveProperty('date_administered', '2024-01-15');
  });

  it('Test: valid unvaccinated wallet returns { verified: false, records: [] }', async () => {
    // Mock simulation returning [false, []]
    const mockResult = StellarSdk.xdr.ScVal.scvVec([
      StellarSdk.xdr.ScVal.scvBool(false),
      StellarSdk.xdr.ScVal.scvVec([]),
    ]);

    simulateContract.mockResolvedValueOnce(mockResult);

    const res = await request(app)
      .get(`/v1/verify/${UNVACCINATED_WALLET}`)
      .set('Authorization', `Bearer ${validToken}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('verified', false);
    expect(res.body).toHaveProperty('vaccinated', false);
    expect(res.body).toHaveProperty('records');
    expect(res.body.records).toHaveLength(0);
  });

  it('Test: invalid wallet format returns 400', async () => {
    const res = await request(app)
      .get('/v1/verify/invalid-address-123')
      .set('Authorization', `Bearer ${validToken}`);

    expect(res.status).toBe(400);
    expect(res.body).toHaveProperty('error');
    expect(res.body.error).toContain('must be a valid Stellar public key');
  });

  it('Test: RPC timeout returns 503', async () => {
    // Mock simulation throwing timeout error
    simulateContract.mockRejectedValueOnce(new Error('Simulation failed: timeout'));

    const res = await request(app)
      .get(`/v1/verify/${VALID_WALLET}`)
      .set('Authorization', `Bearer ${validToken}`);

    expect(res.status).toBe(503);
    expect(res.body).toHaveProperty('error');
  });

  it('Test: contract error (NotAuthorized) maps to stable 403 API response', async () => {
    simulateContract.mockRejectedValueOnce(
      new ContractError(ErrorCodes.NotAuthorized, 'caller is not authorized')
    );

    const res = await request(app)
      .get(`/v1/verify/${VALID_WALLET}`)
      .set('Authorization', `Bearer ${validToken}`);

    expect(res.status).toBe(403);
    expect(res.body).toHaveProperty('error');
    expect(res.body).toHaveProperty('code', ErrorCodes.NotAuthorized);
  });

  it('Test: contract error (NotFound) maps to stable 404 API response', async () => {
    simulateContract.mockRejectedValueOnce(
      new ContractError(ErrorCodes.NotFound, 'record not found')
    );

    const res = await request(app)
      .get(`/v1/verify/${VALID_WALLET}`)
      .set('Authorization', `Bearer ${validToken}`);

    expect(res.status).toBe(404);
    expect(res.body).toHaveProperty('error');
    expect(res.body).toHaveProperty('code', ErrorCodes.NotFound);
  });

  it('Test: contract error (InvalidInput) maps to stable 400 API response', async () => {
    simulateContract.mockRejectedValueOnce(
      new ContractError(ErrorCodes.InvalidInput, 'invalid argument')
    );

    const res = await request(app)
      .get(`/v1/verify/${VALID_WALLET}`)
      .set('Authorization', `Bearer ${validToken}`);

    expect(res.status).toBe(400);
    expect(res.body).toHaveProperty('error');
    expect(res.body).toHaveProperty('code', ErrorCodes.InvalidInput);
  });

  it('Test: unknown contract error maps to stable 500 API response', async () => {
    simulateContract.mockRejectedValueOnce(
      new ContractError(9999, 'unexpected contract failure')
    );

    const res = await request(app)
      .get(`/v1/verify/${VALID_WALLET}`)
      .set('Authorization', `Bearer ${validToken}`);

    expect(res.status).toBe(500);
    expect(res.body).toHaveProperty('error');
    expect(res.body).toHaveProperty('code', 9999);
  });

  it('Test: response is served from cache on second request within TTL', async () => {
    const mockResult = StellarSdk.xdr.ScVal.scvVec([
      StellarSdk.xdr.ScVal.scvBool(true),
      StellarSdk.xdr.ScVal.scvVec([]),
    ]);

    simulateContract.mockResolvedValue(mockResult);

    const cacheTestWallet = StellarSdk.Keypair.random().publicKey();

    // First request
    const res1 = await request(app)
      .get(`/v1/verify/${cacheTestWallet}`)
      .set('Authorization', `Bearer ${validToken}`);

    expect(res1.status).toBe(200);
    expect(simulateContract).toHaveBeenCalledTimes(1);

    // Second request within TTL
    const res2 = await request(app)
      .get(`/v1/verify/${cacheTestWallet}`)
      .set('Authorization', `Bearer ${validToken}`);

    expect(res2.status).toBe(200);
    // simulateContract should NOT have been called again
    expect(simulateContract).toHaveBeenCalledTimes(1);
  });
});

describe('Integration Tests - Consent Enforcement & Verifier Response Minimization', () => {
  const buildRecordsResult = () =>
    StellarSdk.xdr.ScVal.scvVec([
      StellarSdk.xdr.ScVal.scvBool(true),
      StellarSdk.xdr.ScVal.scvVec([
        StellarSdk.xdr.ScVal.scvMap([
          new StellarSdk.xdr.ScMapEntry({
            key: StellarSdk.xdr.ScVal.scvSymbol('vaccine_name'),
            val: StellarSdk.xdr.ScVal.scvString('COVID-19'),
          }),
          new StellarSdk.xdr.ScMapEntry({
            key: StellarSdk.xdr.ScVal.scvSymbol('date_administered'),
            val: StellarSdk.xdr.ScVal.scvString('2024-01-15'),
          }),
          new StellarSdk.xdr.ScMapEntry({
            key: StellarSdk.xdr.ScVal.scvSymbol('lot_number'),
            val: StellarSdk.xdr.ScVal.scvString('LOT-123'),
          }),
          new StellarSdk.xdr.ScMapEntry({
            key: StellarSdk.xdr.ScVal.scvSymbol('issuer_id'),
            val: StellarSdk.xdr.ScVal.scvString('ISSUER-1'),
          }),
        ]),
      ]),
    ]);

  const signToken = (overrides = {}) =>
    jwt.sign(
      {
        publicKey: VALID_WALLET,
        role: 'patient',
        sub: VALID_WALLET,
        wallet: VALID_WALLET,
        ...overrides,
// ---------------------------------------------------------------------------
// Acceptance tests for the verification journey (Backlog #222 / #229)
//
// Story: As a verifier, I want to confirm a patient's vaccination status and
// see whether the issuing organization's metadata is verified, without
// learning anything about the patient beyond what verification requires.
// ---------------------------------------------------------------------------

const buildRecordMap = (entries) =>
  StellarSdk.xdr.ScVal.scvMap(
    entries.map(
      ([key, val]) =>
        new StellarSdk.xdr.ScMapEntry({
          key: StellarSdk.xdr.ScVal.scvSymbol(key),
          val,
        })
    )
  );

const buildVerificationResult = (verified, records) =>
  StellarSdk.xdr.ScVal.scvVec([
    StellarSdk.xdr.ScVal.scvBool(verified),
    StellarSdk.xdr.ScVal.scvVec(records),
  ]);

describe('Acceptance Tests - Verification Journey (Backlog #222 / #229)', () => {
  let verifierToken;

  beforeAll(() => {
    verifierToken = jwt.sign(
      {
        publicKey: VALID_WALLET,
        role: 'verifier',
        sub: VALID_WALLET,
        wallet: VALID_WALLET,
      },
      'test-jwt-secret',
      { expiresIn: '1h', keyid: '1' }
    );
  });

  beforeEach(() => {
    simulateContract.mockReset();
    verifyRouter.verifyCache.clear();
  });

  it('Test: missing consent blocks protected record access with 403', async () => {
    simulateContract.mockResolvedValueOnce(buildRecordsResult());

    const res = await request(app)
      .get(`/v1/verify/${VALID_WALLET}`)
      .set('Authorization', `Bearer ${signToken({ consent: 'missing' })}`);

    expect(res.status).toBe(403);
    expect(res.body).toHaveProperty('error');
    expect(res.body).toHaveProperty('code', ErrorCodes.NotAuthorized);
  });

  it('Test: revoked consent blocks protected record access with 403', async () => {
    simulateContract.mockResolvedValueOnce(buildRecordsResult());

    const res = await request(app)
      .get(`/v1/verify/${VALID_WALLET}`)
      .set('Authorization', `Bearer ${signToken({ consent: 'revoked' })}`);

    expect(res.status).toBe(403);
    expect(res.body).toHaveProperty('error');
    expect(res.body).toHaveProperty('code', ErrorCodes.NotAuthorized);
  });

  it('Test: consent denial does not affect public chain visibility claims', async () => {
    simulateContract.mockResolvedValueOnce(buildRecordsResult());

    const res = await request(app)
      .get(`/v1/verify/${VALID_WALLET}`)
      .set('Authorization', `Bearer ${signToken({ consent: 'revoked' })}`);

    expect(res.status).toBe(403);
    // Public chain visibility is a separate read path and must remain unaffected
    const publicRes = await request(app).get(`/v1/verify/${VALID_WALLET}/public`);
    expect([200, 404]).toContain(publicRes.status);
    if (publicRes.status === 200) {
      expect(publicRes.body).not.toHaveProperty('records');
    }
  });

  it('Test: API-key verifier receives only minimized response fields', async () => {
    simulateContract.mockResolvedValueOnce(buildRecordsResult());

    const res = await request(app)
      .get(`/v1/verify/${VALID_WALLET}`)
      .set('x-api-key', 'test-api-key');

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('verified', true);
    expect(res.body).toHaveProperty('vaccinated', true);
    expect(res.body).toHaveProperty('records');
    for (const record of res.body.records) {
      expect(record).not.toHaveProperty('lot_number');
      expect(record).not.toHaveProperty('issuer_id');
    }
  it('Acceptance: verified issuer metadata is clearly distinguished from unverified display text', async () => {
    const record = buildRecordMap([
      ['vaccine_name', StellarSdk.xdr.ScVal.scvString('COVID-19')],
      ['date_administered', StellarSdk.xdr.ScVal.scvString('2024-01-15')],
      ['issuer_name', StellarSdk.xdr.ScVal.scvString('City Health Department')],
      ['issuer_verified', StellarSdk.xdr.ScVal.scvBool(true)],
      ['issuer_location', StellarSdk.xdr.ScVal.scvString('Springfield, IL')],
    ]);

    simulateContract.mockResolvedValueOnce(buildVerificationResult(true, [record]));

    const res = await request(app)
      .get(`/v1/verify/${VALID_WALLET}`)
      .set('Authorization', `Bearer ${verifierToken}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('verified', true);
    expect(res.body.records).toHaveLength(1);

    const [returned] = res.body.records;
    expect(returned).toHaveProperty('issuer_name', 'City Health Department');
    expect(returned).toHaveProperty('issuer_verified', true);
    expect(returned).toHaveProperty('issuer_location', 'Springfield, IL');
  });

  it('Acceptance: unverified issuer display text is flagged as unverified, not presented as trusted', async () => {
    const record = buildRecordMap([
      ['vaccine_name', StellarSdk.xdr.ScVal.scvString('Influenza')],
      ['date_administered', StellarSdk.xdr.ScVal.scvString('2024-10-02')],
      ['issuer_name', StellarSdk.xdr.ScVal.scvString('Unregistered Clinic')],
      ['issuer_verified', StellarSdk.xdr.ScVal.scvBool(false)],
    ]);

    simulateContract.mockResolvedValueOnce(buildVerificationResult(true, [record]));

    const res = await request(app)
      .get(`/v1/verify/${VALID_WALLET}`)
      .set('Authorization', `Bearer ${verifierToken}`);

    expect(res.status).toBe(200);
    expect(res.body.records).toHaveLength(1);

    const [returned] = res.body.records;
    expect(returned).toHaveProperty('issuer_name', 'Unregistered Clinic');
    expect(returned).toHaveProperty('issuer_verified', false);
  });

  it('Acceptance: public verification response does not leak patient identifiers or private fields', async () => {
    const record = buildRecordMap([
      ['vaccine_name', StellarSdk.xdr.ScVal.scvString('COVID-19')],
      ['date_administered', StellarSdk.xdr.ScVal.scvString('2024-01-15')],
      ['issuer_name', StellarSdk.xdr.ScVal.scvString('City Health Department')],
      ['issuer_verified', StellarSdk.xdr.ScVal.scvBool(true)],
    ]);

    simulateContract.mockResolvedValueOnce(buildVerificationResult(true, [record]));

    const res = await request(app)
      .get(`/v1/verify/${VALID_WALLET}`)
      .set('Authorization', `Bearer ${verifierToken}`);

    expect(res.status).toBe(200);

    const serialized = JSON.stringify(res.body);
    // Patient-identifying and private fields must never appear in the response
    expect(serialized).not.toMatch(/patient_name|full_name|date_of_birth|dob|email|phone|address|ssn|national_id/i);
    expect(res.body).not.toHaveProperty('patient');
    expect(res.body).not.toHaveProperty('patientName');
    expect(res.body).not.toHaveProperty('email');
    expect(res.body).not.toHaveProperty('phone');
    // Only the minimal verification contract is exposed
    expect(Object.keys(res.body).sort()).toEqual(
      expect.arrayContaining(['verified', 'vaccinated', 'records'])
    );
  });

  it('Acceptance: unauthenticated verification request is rejected', async () => {
    const res = await request(app).get(`/v1/verify/${VALID_WALLET}`);

    expect(res.status).toBe(401);
    expect(res.body).toHaveProperty('error');
    expect(simulateContract).not.toHaveBeenCalled();
  });
});
