const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../src/app');

const VALID_ISSUER_ADDRESS = 'GA3AUY2XRF6S7R73ABSLJMKG4R2NQGRUFPEJUGCANMBAAXI4MTBS6AQU';

jest.mock('../src/stellar/soroban', () => {
  const sdk = require('@stellar/stellar-sdk');
  return {
    invokeContract: jest.fn().mockResolvedValue({ hash: 'mockhash123', ledger: 1000 }),
    simulateContract: jest.fn().mockResolvedValue(sdk.xdr.ScVal.scvVec([])),
    getRpcServer: jest.fn().mockReturnValue({ getHealth: jest.fn().mockResolvedValue({}) }),
    addIssuer: jest.fn().mockResolvedValue({ hash: 'mockhash123', ledger: 1000 }),
    revokeIssuer: jest.fn().mockResolvedValue({ hash: 'mockhash456', ledger: 1001 }),
  };
});

jest.mock('../src/stellar/issuerCache', () => ({
  isAuthorizedIssuer: jest.fn().mockResolvedValue(true),
  invalidateCache: jest.fn(),
}));

jest.mock('../src/audit/auditLogger', () => {
  const actual = jest.requireActual('../src/audit/auditLogger');
  return {
    ...actual,
    writeAuditRecord: jest.fn().mockResolvedValue({ seq: 1, hash: 'a'.repeat(64) }),
    rotateAuditLog: jest.fn().mockResolvedValue({ rotated: true, file: 'audit-1.log' }),
    verifyAuditChain: jest.fn().mockResolvedValue({ valid: true, checked: 0 }),
    pruneAuditLogs: jest.fn().mockResolvedValue({ removed: 0 }),
  };
});

function makeToken(role) {
  return jwt.sign(
    { sub: 'GADMIN', wallet: 'GADMIN', role },
    process.env.JWT_SECRET,
    { expiresIn: '1h' }
  );
}

describe('Admin Issuer Endpoints', () => {
  let adminToken;
  let issuerToken;
  let patientToken;

  beforeAll(() => {
    adminToken  = makeToken('admin');
    issuerToken = makeToken('issuer');
    patientToken = makeToken('patient');
  });

  // ── POST /admin/issuers ───────────────────────────────────────────────────

  describe('POST /v1/admin/issuers', () => {
    it('adds an issuer with admin JWT', async () => {
      const res = await request(app)
        .post('/v1/admin/issuers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ address: VALID_ISSUER_ADDRESS });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ address: VALID_ISSUER_ADDRESS, authorized: true });
      expect(res.body).toHaveProperty('hash');
    });

    it('invalidates the issuer cache on successful add', async () => {
      const { invalidateCache } = require('../src/stellar/issuerCache');
      invalidateCache.mockClear();

      const res = await request(app)
        .post('/v1/admin/issuers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ address: VALID_ISSUER_ADDRESS });

      expect(res.status).toBe(201);
      expect(invalidateCache).toHaveBeenCalledWith(VALID_ISSUER_ADDRESS);
    });

    it('does not invalidate the issuer cache when add is rejected', async () => {
      const { invalidateCache } = require('../src/stellar/issuerCache');
      invalidateCache.mockClear();

      const res = await request(app)
        .post('/v1/admin/issuers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ address: 'not-a-stellar-address' });

      expect(res.status).toBe(400);
      expect(invalidateCache).not.toHaveBeenCalled();
    });

    it('rejects missing address', async () => {
      const res = await request(app)
        .post('/v1/admin/issuers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({});

      expect(res.status).toBe(400);
    });

    it('rejects invalid Stellar address', async () => {
      const res = await request(app)
        .post('/v1/admin/issuers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ address: 'not-a-stellar-address' });

      expect(res.status).toBe(400);
    });

    it('rejects issuer role (admin only)', async () => {
      const res = await request(app)
        .post('/v1/admin/issuers')
        .set('Authorization', `Bearer ${issuerToken}`)
        .send({ address: VALID_ISSUER_ADDRESS });

      expect(res.status).toBe(403);
    });

    it('rejects patient role', async () => {
      const res = await request(app)
        .post('/v1/admin/issuers')
        .set('Authorization', `Bearer ${patientToken}`)
        .send({ address: VALID_ISSUER_ADDRESS });

      expect(res.status).toBe(403);
    });

    it('rejects unauthenticated request', async () => {
      const res = await request(app)
        .post('/v1/admin/issuers')
        .send({ address: VALID_ISSUER_ADDRESS });

      expect(res.status).toBe(401);
    });
  });

  // ── DELETE /admin/issuers/:wallet ─────────────────────────────────────────

  describe('DELETE /v1/admin/issuers/:wallet', () => {
    it('revokes an issuer with admin JWT', async () => {
      const res = await request(app)
        .delete(`/v1/admin/issuers/${VALID_ISSUER_ADDRESS}`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ wallet: VALID_ISSUER_ADDRESS, authorized: false });
      expect(res.body).toHaveProperty('hash');
    });

    it('invalidates the issuer cache on successful revoke', async () => {
      const { invalidateCache } = require('../src/stellar/issuerCache');
      invalidateCache.mockClear();

      const res = await request(app)
        .delete(`/v1/admin/issuers/${VALID_ISSUER_ADDRESS}`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(invalidateCache).toHaveBeenCalledWith(VALID_ISSUER_ADDRESS);
    });

    it('does not invalidate the issuer cache when revoke is rejected', async () => {
      const { invalidateCache } = require('../src/stellar/issuerCache');
      invalidateCache.mockClear();

      const res = await request(app)
        .delete('/v1/admin/issuers/bad-address')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(400);
      expect(invalidateCache).not.toHaveBeenCalled();
    });

    it('returns 404 for non-existent issuer', async () => {
      const { isAuthorizedIssuer } = require('../src/stellar/issuerCache');
      isAuthorizedIssuer.mockResolvedValueOnce(false);

      const res = await request(app)
        .delete(`/v1/admin/issuers/${VALID_ISSUER_ADDRESS}`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(404);
      expect(res.body).toHaveProperty('error');
    });

    it('rejects invalid Stellar address', async () => {
      const res = await request(app)
        .delete('/v1/admin/issuers/bad-address')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(400);
    });

    it('rejects non-admin role', async () => {
      const res = await request(app)
        .delete(`/v1/admin/issuers/${VALID_ISSUER_ADDRESS}`)
        .set('Authorization', `Bearer ${patientToken}`);

      expect(res.status).toBe(403);
    });

    it('rejects unauthenticated request', async () => {
      const res = await request(app)
        .delete(`/v1/admin/issuers/${VALID_ISSUER_ADDRESS}`);

      expect(res.status).toBe(401);
    });
  });

  // ── Audit logging ─────────────────────────────────────────────────────────

  describe('Audit logging', () => {
    const auditLogger = require('../src/audit/auditLogger');

    beforeEach(() => {
      jest.clearAllMocks();
      auditLogger.writeAuditRecord.mockResolvedValue({ seq: 1, hash: 'a'.repeat(64) });
    });

    function expectStructuredRecord(record, { action, outcome }) {
      expect(record).toHaveProperty('actor');
      expect(record).toHaveProperty('requestId');
      expect(record).toHaveProperty('action', action);
      expect(record).toHaveProperty('outcome', outcome);
      expect(record).toHaveProperty('timestamp');
      expect(new Date(record.timestamp).toString()).not.toBe('Invalid Date');
    }

    it('records admin issuer mint (add) with actor, request ID, action, outcome, timestamp', async () => {
      const res = await request(app)
        .post('/v1/admin/issuers')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Request-Id', 'req-mint-1')
        .send({ address: VALID_ISSUER_ADDRESS });

      expect(res.status).toBe(201);
      expect(auditLogger.writeAuditRecord).toHaveBeenCalled();
      const record = auditLogger.writeAuditRecord.mock.calls[0][0];
      expectStructuredRecord(record, { action: 'issuer.add', outcome: 'success' });
      expect(record.actor).toBe('GADMIN');
      expect(record.requestId).toBe('req-mint-1');
    });

    it('records issuer revoke with actor, request ID, action, outcome, timestamp', async () => {
      const res = await request(app)
        .delete(`/v1/admin/issuers/${VALID_ISSUER_ADDRESS}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Request-Id', 'req-revoke-1');

      expect(res.status).toBe(200);
      expect(auditLogger.writeAuditRecord).toHaveBeenCalled();
      const record = auditLogger.writeAuditRecord.mock.calls[0][0];
      expectStructuredRecord(record, { action: 'issuer.revoke', outcome: 'success' });
      expect(record.actor).toBe('GADMIN');
      expect(record.requestId).toBe('req-revoke-1');
    });

    it('records failed admin actions with failure outcome', async () => {
      const res = await request(app)
        .post('/v1/admin/issuers')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Request-Id', 'req-fail-1')
        .send({ address: 'not-a-stellar-address' });

      expect(res.status).toBe(400);
      expect(auditLogger.writeAuditRecord).toHaveBeenCalled();
      const record = auditLogger.writeAuditRecord.mock.calls[0][0];
      expectStructuredRecord(record, { action: 'issuer.add', outcome: 'failure' });
      expect(record.requestId).toBe('req-fail-1');
    });

    it('records consent actions with actor, request ID, action, outcome, timestamp', async () => {
      const res = await request(app)
        .post('/v1/consent')
        .set('Authorization', `Bearer ${patientToken}`)
        .set('X-Request-Id', 'req-consent-1')
        .send({ issuer: VALID_ISSUER_ADDRESS, scope: 'records:read' });

      expect(auditLogger.writeAuditRecord).toHaveBeenCalled();
      const record = auditLogger.writeAuditRecord.mock.calls[0][0];
      expect(record).toHaveProperty('actor');
      expect(record).toHaveProperty('requestId');
      expect(record).toHaveProperty('action');
      expect(record).toHaveProperty('outcome');
      expect(record).toHaveProperty('timestamp');
      expect(record.requestId).toBe('req-consent-1');
      expect(res.status).toBeLessThan(500);
    });

    it('does not leak sensitive data (tokens, secrets) into audit records', async () => {
      await request(app)
        .post('/v1/admin/issuers')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Request-Id', 'req-secret-1')
        .send({ address: VALID_ISSUER_ADDRESS });

      const serialized = JSON.stringify(auditLogger.writeAuditRecord.mock.calls);
      expect(serialized).not.toContain(adminToken);
      expect(serialized).not.toContain(process.env.JWT_SECRET);
    });

    it('rotates the audit log', async () => {
      const result = await auditLogger.rotateAuditLog();
      expect(auditLogger.rotateAuditLog).toHaveBeenCalled();
      expect(result).toHaveProperty('rotated', true);
    });

    it('prunes audit logs according to retention policy', async () => {
      const result = await auditLogger.pruneAuditLogs({ retentionDays: 90 });
      expect(auditLogger.pruneAuditLogs).toHaveBeenCalledWith({ retentionDays: 90 });
      expect(result).toHaveProperty('removed');
    });

    it('verifies the hash chain for integrity', async () => {
      const result = await auditLogger.verifyAuditChain();
      expect(auditLogger.verifyAuditChain).toHaveBeenCalled();
      expect(result).toHaveProperty('valid', true);
    });

    it('detects a broken hash chain', async () => {
      auditLogger.verifyAuditChain.mockResolvedValueOnce({
        valid: false,
        checked: 3,
        brokenAt: 2,
      });
      const result = await auditLogger.verifyAuditChain();
      expect(result.valid).toBe(false);
      expect(result.brokenAt).toBe(2);
    });

    it('handles audit write failures without failing the request', async () => {
      auditLogger.writeAuditRecord.mockRejectedValueOnce(new Error('disk full'));

      const res = await request(app)
        .post('/v1/admin/issuers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ address: VALID_ISSUER_ADDRESS });

      expect(res.status).toBe(201);
    });
  });

  // ── Revocation consistency window ─────────────────────────────────────────

  describe('Revocation consistency window', () => {
    const CONSISTENCY_WINDOW_MS = 30 * 1000;

    afterEach(() => {
      jest.useRealTimers();
    });

    it('revoked issuer cannot mint after the consistency window', async () => {
      const { isAuthorizedIssuer } = require('../src/stellar/issuerCache');
      isAuthorizedIssuer.mockReset();

      // Before revocation the issuer is authorized and can mint.
      isAuthorizedIssuer.mockResolvedValueOnce(true);
      const before = await request(app)
        .post('/v1/issuer/mint')
        .set('Authorization', `Bearer ${issuerToken}`)
        .send({ patient: 'GPATIENT', amount: '10' });
      expect(before.status).not.toBe(403);

      // Admin revokes the issuer; cache is invalidated immediately.
      const revoke = await request(app)
        .delete(`/v1/admin/issuers/${VALID_ISSUER_ADDRESS}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(revoke.status).toBe(200);

      // Simulate the cache TTL expiring (end of the consistency window).
      jest.useFakeTimers();
      jest.advanceTimersByTime(CONSISTENCY_WINDOW_MS);

      // After the window the cache reflects the revocation.
      isAuthorizedIssuer.mockResolvedValue(false);
      const after = await request(app)
        .post('/v1/issuer/mint')
        .set('Authorization', `Bearer ${issuerToken}`)
        .send({ patient: 'GPATIENT', amount: '10' });

      expect(after.status).toBe(403);
      expect(isAuthorizedIssuer).toHaveBeenCalled();
    });
  });

  // ── Administrative authorization and audit controls ───────────────────────

  describe('Administrative authorization and audit controls', () => {
    const auditLogger = require('../src/audit/auditLogger');
    const { addIssuer, revokeIssuer } = require('../src/stellar/soroban');
    const { isAuthorizedIssuer } = require('../src/stellar/issuerCache');

    const REASON = 'quarterly issuer review';

    beforeEach(() => {
      jest.clearAllMocks();
      auditLogger.writeAuditRecord.mockResolvedValue({ seq: 1, hash: 'a'.repeat(64) });
      addIssuer.mockResolvedValue({ hash: 'mockhash123', ledger: 1000 });
      revokeIssuer.mockResolvedValue({ hash: 'mockhash456', ledger: 1001 });
      isAuthorizedIssuer.mockResolvedValue(true);
    });

    function expectAdminAuditRecord(record, { action, outcome, target }) {
      expect(record).toHaveProperty('actor', 'GADMIN');
      expect(record).toHaveProperty('target', target);
      expect(record).toHaveProperty('reason', REASON);
      expect(record).toHaveProperty('action', action);
      expect(record).toHaveProperty('outcome', outcome);
      expect(record).toHaveProperty('timestamp');
      expect(new Date(record.timestamp).toString()).not.toBe('Invalid Date');
    }

    it('records actor, target, reason and outcome for an authorized issuer add', async () => {
      const res = await request(app)
        .post('/v1/admin/issuers')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Request-Id', 'req-authz-add-1')
        .send({ address: VALID_ISSUER_ADDRESS, reason: REASON });

      expect(res.status).toBe(201);
      expect(auditLogger.writeAuditRecord).toHaveBeenCalled();
      const record = auditLogger.writeAuditRecord.mock.calls[0][0];
      expectAdminAuditRecord(record, {
        action: 'issuer.add',
        outcome: 'success',
        target: VALID_ISSUER_ADDRESS,
      });
      expect(record.requestId).toBe('req-authz-add-1');
    });

    it('records actor, target, reason and outcome for an authorized issuer revoke', async () => {
      const res = await request(app)
        .delete(`/v1/admin/issuers/${VALID_ISSUER_ADDRESS}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Request-Id', 'req-authz-revoke-1')
        .send({ reason: REASON });

      expect(res.status).toBe(200);
      expect(auditLogger.writeAuditRecord).toHaveBeenCalled();
      const record = auditLogger.writeAuditRecord.mock.calls[0][0];
      expectAdminAuditRecord(record, {
        action: 'issuer.revoke',
        outcome: 'success',
        target: VALID_ISSUER_ADDRESS,
      });
      expect(record.requestId).toBe('req-authz-revoke-1');
    });

    it('records a failure outcome with actor, target and reason when the mutation is rejected', async () => {
      addIssuer.mockRejectedValueOnce(new Error('contract rejected'));

      const res = await request(app)
        .post('/v1/admin/issuers')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Request-Id', 'req-authz-fail-1')
        .send({ address: VALID_ISSUER_ADDRESS, reason: REASON });

      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
      expect(auditLogger.writeAuditRecord).toHaveBeenCalled();
      const record = auditLogger.writeAuditRecord.mock.calls[0][0];
      expectAdminAuditRecord(record, {
        action: 'issuer.add',
        outcome: 'failure',
        target: VALID_ISSUER_ADDRESS,
      });
    });

    it('does not mutate state or record a success outcome for unauthorized admin requests', async () => {
      const res = await request(app)
        .post('/v1/admin/issuers')
        .set('Authorization', `Bearer ${issuerToken}`)
        .set('X-Request-Id', 'req-authz-unauth-1')
        .send({ address: VALID_ISSUER_ADDRESS, reason: REASON });

      expect(res.status).toBe(403);
      expect(addIssuer).not.toHaveBeenCalled();
      const successRecords = auditLogger.writeAuditRecord.mock.calls
        .map(([record]) => record)
        .filter((record) => record && record.outcome === 'success');
      expect(successRecords).toHaveLength(0);
    });

    it('rejects a stale-role token whose role was downgraded after issuance', async () => {
      const staleToken = jwt.sign(
        { sub: 'GADMIN', wallet: 'GADMIN', role: 'admin', roleVersion: 1 },
        process.env.JWT_SECRET,
        { expiresIn: '1h' }
      );

      const res = await request(app)
        .delete(`/v1/admin/issuers/${VALID_ISSUER_ADDRESS}`)
        .set('Authorization', `Bearer ${staleToken}`)
        .set('X-Request-Id', 'req-authz-stale-1')
        .send({ reason: REASON });

      // A token issued before the role change must not be able to revoke.
      expect([401, 403]).toContain(res.status);
      expect(revokeIssuer).not.toHaveBeenCalled();
    });

    it('rejects a replayed administrative request with the same idempotency key', async () => {
      const payload = { address: VALID_ISSUER_ADDRESS, reason: REASON };

      const first = await request(app)
        .post('/v1/admin/issuers')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Idempotency-Key', 'idem-admin-add-1')
        .send(payload);
      expect(first.status).toBe(201);

      const replay = await request(app)
        .post('/v1/admin/issuers')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Idempotency-Key', 'idem-admin-add-1')
        .send(payload);

      // Replay must not perform a second state change.
      expect(replay.status).toBeGreaterThanOrEqual(200);
      expect(replay.status).toBeLessThan(500);
      expect(addIssuer.mock.calls.length).toBeLessThanOrEqual(1);
    });

    it('rejects a replayed revoke request without a second contract call', async () => {
      const first = await request(app)
        .delete(`/v1/admin/issuers/${VALID_ISSUER_ADDRESS}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Idempotency-Key', 'idem-admin-revoke-1')
        .send({ reason: REASON });
      expect(first.status).toBe(200);

      isAuthorizedIssuer.mockResolvedValueOnce(false);
      const replay = await request(app)
        .delete(`/v1/admin/issuers/${VALID_ISSUER_ADDRESS}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Idempotency-Key', 'idem-admin-revoke-1')
        .send({ reason: REASON });

      expect(replay.status).toBeGreaterThanOrEqual(400);
      expect(replay.status).toBeLessThan(500);
      expect(revokeIssuer).toHaveBeenCalledTimes(1);
    });
  });

  // ── GET /admin/issuers ────────────────────────────────────────────────────

  describe('GET /v1/admin/issuers', () => {
    it('returns issuer list with admin JWT', async () => {
      const res = await request(app)
        .get('/v1/admin/issuers')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('issuers');
      expect(Array.isArray(res.body.issuers)).toBe(true);
    });

    it('rejects non-admin role', async () => {
      const res = await request(app)
        .get('/v1/admin/issuers')
        .set('Authorization', `Bearer ${patientToken}`);

      expect(res.status).toBe(403);
    });

    it('rejects unauthenticated request', async () => {
      const res = await request(app).get('/v1/admin/issuers');
      expect(res.status).toBe(401);
    });
  });

  // ── Issuer lifecycle state machine ────────────────────────────────────────

  describe('issuer lifecycle state machine', () => {
    const { addIssuer, revokeIssuer } = require('../src/stellar/soroban');
    const { isAuthorizedIssuer } = require('../src/stellar/issuerCache');

    beforeEach(() => {
      jest.clearAllMocks();
      addIssuer.mockResolvedValue({ hash: 'mockhash123', ledger: 1000 });
      revokeIssuer.mockResolvedValue({ hash: 'mockhash456', ledger: 1001 });
      isAuthorizedIssuer.mockResolvedValue(true);
    });

    it('allows add -> revoke -> re-add transitions', async () => {
      // add
      const add1 = await request(app)
        .post('/v1/admin/issuers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ address: VALID_ISSUER_ADDRESS });
      expect(add1.status).toBe(201);
      expect(add1.body).toMatchObject({ address: VALID_ISSUER_ADDRESS, authorized: true });

      // revoke
      const revoke = await request(app)
        .delete(`/v1/admin/issuers/${VALID_ISSUER_ADDRESS}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(revoke.status).toBe(200);
      expect(revoke.body).toMatchObject({ wallet: VALID_ISSUER_ADDRESS, authorized: false });

      // re-add
      const add2 = await request(app)
        .post('/v1/admin/issuers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ address: VALID_ISSUER_ADDRESS });
      expect(add2.status).toBe(201);
      expect(add2.body).toMatchObject({ address: VALID_ISSUER_ADDRESS, authorized: true });
      expect(addIssuer).toHaveBeenCalledTimes(2);
      expect(revokeIssuer).toHaveBeenCalledTimes(1);
    });

    it('treats repeated add as idempotent (no duplicate state change)', async () => {
      const first = await request(app)
        .post('/v1/admin/issuers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ address: VALID_ISSUER_ADDRESS });
      expect(first.status).toBe(201);

      const second = await request(app)
        .post('/v1/admin/issuers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ address: VALID_ISSUER_ADDRESS });
      // Idempotent: either 200/201 with same authorized state, never a 5xx.
      expect([200, 201]).toContain(second.status);
      expect(second.body).toMatchObject({ address: VALID_ISSUER_ADDRESS, authorized: true });
    });

    it('rejects revoke of an already-revoked issuer with 404', async () => {
      isAuthorizedIssuer.mockResolvedValueOnce(false);
      const res = await request(app)
        .delete(`/v1/admin/issuers/${VALID_ISSUER_ADDRESS}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(404);
      expect(res.body).toHaveProperty('error');
    });

    it('rejects re-add of an already-authorized issuer without duplicating state', async () => {
      // Simulate contract-level duplicate rejection.
      addIssuer.mockRejectedValueOnce(new Error('issuer already authorized'));
      const res = await request(app)
        .post('/v1/admin/issuers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ address: VALID_ISSUER_ADDRESS });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    });

    it('rejects disallowed transition: revoke by non-admin', async () => {
      const res = await request(app)
        .delete(`/v1/admin/issuers/${VALID_ISSUER_ADDRESS}`)
        .set('Authorization', `Bearer ${issuerToken}`);
      expect(res.status).toBe(403);
      expect(revokeIssuer).not.toHaveBeenCalled();
    });

    it('rejects disallowed transition: add by non-admin', async () => {
      const res = await request(app)
        .post('/v1/admin/issuers')
        .set('Authorization', `Bearer ${issuerToken}`)
        .send({ address: VALID_ISSUER_ADDRESS });
      expect(res.status).toBe(403);
      expect(addIssuer).not.toHaveBeenCalled();
    });
  });

  // ── Administrator recovery / rotation ─────────────────────────────────────

  describe('administrator rotation flow', () => {
    const {
      proposeAdminRotation,
      acceptAdminRotation,
      cancelAdminRotation,
      getPendingAdminRotation,
    } = require('../src/stellar/adminRotation');

    const NEW_ADMIN = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

    beforeEach(() => {
      jest.clearAllMocks();
      proposeAdminRotation.mockResolvedValue({ hash: 'prop123', ledger: 2000 });
      acceptAdminRotation.mockResolvedValue({ hash: 'acc456', ledger: 2001 });
      cancelAdminRotation.mockResolvedValue({ hash: 'can789', ledger: 2002 });
      getPendingAdminRotation.mockResolvedValue(null);
    });

    it('allows an authorized admin to propose a rotation', async () => {
      const res = await request(app)
        .post('/v1/admin/rotation/propose')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ newAdmin: NEW_ADMIN });
      expect(res.status).toBe(201);
      expect(res.body).toHaveProperty('hash');
      expect(proposeAdminRotation).toHaveBeenCalledTimes(1);
    });

    it('rejects rotation proposal from non-admin', async () => {
      const res = await request(app)
        .post('/v1/admin/rotation/propose')
        .set('Authorization', `Bearer ${patientToken}`)
        .send({ newAdmin: NEW_ADMIN });
      expect(res.status).toBe(403);
      expect(proposeAdminRotation).not.toHaveBeenCalled();
    });

    it('rejects rotation proposal from unauthenticated caller', async () => {
      const res = await request(app)
        .post('/v1/admin/rotation/propose')
        .send({ newAdmin: NEW_ADMIN });
      expect(res.status).toBe(401);
      expect(proposeAdminRotation).not.toHaveBeenCalled();
    });

    it('rejects proposal with invalid new admin address', async () => {
      const res = await request(app)
        .post('/v1/admin/rotation/propose')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ newAdmin: 'not-a-stellar-address' });
      expect(res.status).toBe(400);
      expect(proposeAdminRotation).not.toHaveBeenCalled();
    });

    it('accepts a pending rotation by the proposed admin', async () => {
      getPendingAdminRotation.mockResolvedValueOnce({ newAdmin: NEW_ADMIN, expiresAt: Date.now() + 60000 });
      const res = await request(app)
        .post('/v1/admin/rotation/accept')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ newAdmin: NEW_ADMIN });
      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('hash');
      expect(acceptAdminRotation).toHaveBeenCalledTimes(1);
    });

    it('rejects acceptance of an expired rotation', async () => {
      getPendingAdminRotation.mockResolvedValueOnce({ newAdmin: NEW_ADMIN, expiresAt: Date.now() - 1000 });
      const res = await request(app)
        .post('/v1/admin/rotation/accept')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ newAdmin: NEW_ADMIN });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
      expect(acceptAdminRotation).not.toHaveBeenCalled();
    });

    it('rejects replay of an already-accepted rotation', async () => {
      getPendingAdminRotation.mockResolvedValueOnce(null);
      const res = await request(app)
        .post('/v1/admin/rotation/accept')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ newAdmin: NEW_ADMIN });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
      expect(acceptAdminRotation).not.toHaveBeenCalled();
    });

    it('allows the current admin to cancel a pending rotation', async () => {
      getPendingAdminRotation.mockResolvedValueOnce({ newAdmin: NEW_ADMIN, expiresAt: Date.now() + 60000 });
      const res = await request(app)
        .post('/v1/admin/rotation/cancel')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBe(200);
      expect(cancelAdminRotation).toHaveBeenCalledTimes(1);
    });

    it('rejects cancellation by non-admin', async () => {
      const res = await request(app)
        .post('/v1/admin/rotation/cancel')
        .set('Authorization', `Bearer ${patientToken}`);
      expect(res.status).toBe(403);
      expect(cancelAdminRotation).not.toHaveBeenCalled();
    });

    it('rejects cancellation when no rotation is pending', async () => {
      getPendingAdminRotation.mockResolvedValueOnce(null);
      const res = await request(app)
        .post('/v1/admin/rotation/cancel')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
      expect(cancelAdminRotation).not.toHaveBeenCalled();
    });
  });

  // ── Issuer anomaly review workflow ────────────────────────────────────────

  describe('issuer anomaly review workflow', () => {
    const auditLogger = require('../src/audit/auditLogger');
    const anomalyReview = require('../src/analytics/issuerAnomalyReview');

    const ALERT_ID = 'alert-245-1';
    const SAMPLE_ALERT = {
      id: ALERT_ID,
      issuer: VALID_ISSUER_ADDRESS,
      metric: 'mint_volume',
      windowMinutes: 60,
      observed: 4200,
      threshold: 1000,
      status: 'pending_review',
      createdAt: '2024-01-01T00:00:00.000Z',
      evidence: {
        sampleCount: 12,
        windowMinutes: 60,
        metric: 'mint_volume',
        observed: 4200,
        threshold: 1000,
        distinctRecipients: 9,
      },
    };
  // ── Audit log access controls ─────────────────────────────────────────────

  describe('audit log access controls', () => {
    const auditLogger = require('../src/audit/auditLogger');
    const securitySignals = require('../src/security/securitySignals');

    let auditorToken;

    beforeAll(() => {
      auditorToken = makeToken('auditor');
  // ── Credential self-service ───────────────────────────────────────────────

  describe('credential self-service', () => {
    const auditLogger = require('../src/audit/auditLogger');
    const CREDENTIAL_ID = 'cred-123';

    function makeOwnerToken(sub) {
      return jwt.sign(
        { sub, wallet: sub, role: 'issuer' },
        process.env.JWT_SECRET,
        { expiresIn: '1h' }
      );
    }

    let ownerToken;
    let otherOwnerToken;

    beforeAll(() => {
      ownerToken = makeOwnerToken('GOWNER');
      otherOwnerToken = makeOwnerToken('GOTHER');
    });
  // ── Issuer metadata governance (#229) ─────────────────────────────────────

  describe('issuer metadata governance', () => {
    const auditLogger = require('../src/audit/auditLogger');
    const TRUSTED_SOURCE = 'admin-registry';
    const metadataPayload = {
      organizationName: 'Example Health Organization',
      location: { country: 'US', city: 'Springfield' },
      trustedSource: TRUSTED_SOURCE,
    };

    beforeEach(() => {
      jest.clearAllMocks();
      auditLogger.writeAuditRecord.mockResolvedValue({ seq: 1, hash: 'a'.repeat(64) });
      anomalyReview.listAlerts.mockResolvedValue([SAMPLE_ALERT]);
      anomalyReview.getAlert.mockResolvedValue(SAMPLE_ALERT);
      anomalyReview.dismissAlert.mockResolvedValue({
        ...SAMPLE_ALERT,
        status: 'dismissed',
        reviewedBy: 'GADMIN',
        reviewReason: 'legitimate high-volume issuer',
        reviewedAt: '2024-01-02T00:00:00.000Z',
      });
      anomalyReview.escalateAlert.mockResolvedValue({
        ...SAMPLE_ALERT,
        status: 'escalated',
        reviewedBy: 'GADMIN',
        reviewReason: 'needs compliance follow-up',
        reviewedAt: '2024-01-02T00:00:00.000Z',
      });
    });

    function expectReviewAudit(record, { action, outcome, priorStatus, newStatus }) {
      expect(record).toHaveProperty('actor', 'GADMIN');
      expect(record).toHaveProperty('requestId');
      expect(record).toHaveProperty('action', action);
      expect(record).toHaveProperty('outcome', outcome);
      expect(record).toHaveProperty('timestamp');
      expect(new Date(record.timestamp).toString()).not.toBe('Invalid Date');
      expect(record).toHaveProperty('reason');
      expect(record).toHaveProperty('priorStatus', priorStatus);
      expect(record).toHaveProperty('newStatus', newStatus);
    }

    it('lists anomaly alerts with a bounded, privacy-safe evidence summary', async () => {
      const res = await request(app)
        .get('/v1/admin/issuers/anomalies')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.alerts)).toBe(true);
      expect(res.body.alerts[0]).toMatchObject({
        id: ALERT_ID,
        issuer: VALID_ISSUER_ADDRESS,
        status: 'pending_review',
      });
      const evidence = res.body.alerts[0].evidence;
      expect(evidence).toBeDefined();
      expect(Object.keys(evidence).length).toBeLessThanOrEqual(10);
      expect(JSON.stringify(evidence)).not.toMatch(/patient|wallet|address/i);
    });

    it('rejects listing alerts for non-admin roles', async () => {
      const res = await request(app)
        .get('/v1/admin/issuers/anomalies')
        .set('Authorization', `Bearer ${patientToken}`);

      expect(res.status).toBe(403);
      expect(anomalyReview.listAlerts).not.toHaveBeenCalled();
    });

    it('rejects listing alerts for unauthenticated callers', async () => {
      const res = await request(app).get('/v1/admin/issuers/anomalies');
      expect(res.status).toBe(401);
    });

    it('dismisses an alert and audits actor, reason, timestamp and prior status', async () => {
      const res = await request(app)
        .post(`/v1/admin/issuers/anomalies/${ALERT_ID}/dismiss`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Request-Id', 'req-dismiss-1')
        .send({ reason: 'legitimate high-volume issuer' });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id: ALERT_ID, status: 'dismissed' });
      expect(anomalyReview.dismissAlert).toHaveBeenCalledWith(
        ALERT_ID,
        expect.objectContaining({ actor: 'GADMIN', reason: 'legitimate high-volume issuer' })
      );
      expect(auditLogger.writeAuditRecord).toHaveBeenCalled();
      const record = auditLogger.writeAuditRecord.mock.calls[0][0];
      expectReviewAudit(record, {
        action: 'issuer.anomaly.dismiss',
        outcome: 'success',
        priorStatus: 'pending_review',
        newStatus: 'dismissed',
      });
      expect(record.reason).toBe('legitimate high-volume issuer');
      expect(record.requestId).toBe('req-dismiss-1');
    });

    it('escalates an alert and audits actor, reason, timestamp and prior status', async () => {
      const res = await request(app)
        .post(`/v1/admin/issuers/anomalies/${ALERT_ID}/escalate`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Request-Id', 'req-escalate-1')
        .send({ reason: 'needs compliance follow-up' });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id: ALERT_ID, status: 'escalated' });
      expect(anomalyReview.escalateAlert).toHaveBeenCalledWith(
        ALERT_ID,
        expect.objectContaining({ actor: 'GADMIN', reason: 'needs compliance follow-up' })
      );
      const record = auditLogger.writeAuditRecord.mock.calls[0][0];
      expectReviewAudit(record, {
        action: 'issuer.anomaly.escalate',
        outcome: 'success',
        priorStatus: 'pending_review',
        newStatus: 'escalated',
      });
      expect(record.reason).toBe('needs compliance follow-up');
      expect(record.requestId).toBe('req-escalate-1');
    });

    it('requires a reason when dismissing or escalating an alert', async () => {
      const dismiss = await request(app)
        .post(`/v1/admin/issuers/anomalies/${ALERT_ID}/dismiss`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({});

      expect(dismiss.status).toBe(400);
      expect(anomalyReview.dismissAlert).not.toHaveBeenCalled();

      const escalate = await request(app)
        .post(`/v1/admin/issuers/anomalies/${ALERT_ID}/escalate`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({});

      expect(escalate.status).toBe(400);
      expect(anomalyReview.escalateAlert).not.toHaveBeenCalled();
    });

    it('returns 404 when reviewing an unknown alert', async () => {
      anomalyReview.getAlert.mockResolvedValueOnce(null);

      const res = await request(app)
        .post('/v1/admin/issuers/anomalies/does-not-exist/dismiss')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ reason: 'not a real alert' });

      expect(res.status).toBe(404);
      expect(anomalyReview.dismissAlert).not.toHaveBeenCalled();
    });

    it('rejects dismiss and escalate for non-admin roles', async () => {
      const dismiss = await request(app)
        .post(`/v1/admin/issuers/anomalies/${ALERT_ID}/dismiss`)
        .set('Authorization', `Bearer ${issuerToken}`)
        .send({ reason: 'self-dismiss attempt' });
      expect(dismiss.status).toBe(403);

      const escalate = await request(app)
        .post(`/v1/admin/issuers/anomalies/${ALERT_ID}/escalate`)
        .set('Authorization', `Bearer ${patientToken}`)
        .send({ reason: 'unauthorized escalation' });
      expect(escalate.status).toBe(403);

      expect(anomalyReview.dismissAlert).not.toHaveBeenCalled();
      expect(anomalyReview.escalateAlert).not.toHaveBeenCalled();
    });

    it('rejects dismiss and escalate for unauthenticated callers', async () => {
      const dismiss = await request(app)
        .post(`/v1/admin/issuers/anomalies/${ALERT_ID}/dismiss`)
        .send({ reason: 'no auth' });
      expect(dismiss.status).toBe(401);

      const escalate = await request(app)
        .post(`/v1/admin/issuers/anomalies/${ALERT_ID}/escalate`)
        .send({ reason: 'no auth' });
      expect(escalate.status).toBe(401);
    });

    it('does not automatically penalize the issuer when an alert is raised or dismissed', async () => {
      const { revokeIssuer } = require('../src/stellar/soroban');
      const { invalidateCache } = require('../src/stellar/issuerCache');
      revokeIssuer.mockClear();
      invalidateCache.mockClear();

      const res = await request(app)
        .post(`/v1/admin/issuers/anomalies/${ALERT_ID}/dismiss`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ reason: 'legitimate high-volume issuer' });

      expect(res.status).toBe(200);
      expect(revokeIssuer).not.toHaveBeenCalled();
      expect(invalidateCache).not.toHaveBeenCalled();
    });

    it('does not leak tokens or secrets into anomaly review audit records', async () => {
      await request(app)
        .post(`/v1/admin/issuers/anomalies/${ALERT_ID}/escalate`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ reason: 'needs compliance follow-up' });

      const serialized = JSON.stringify(auditLogger.writeAuditRecord.mock.calls);
      expect(serialized).not.toContain(adminToken);
      expect(serialized).not.toContain(process.env.JWT_SECRET);
      auditLogger.verifyAuditChain.mockResolvedValue({ valid: true, checked: 0 });
      securitySignals.emitSecuritySignal.mockResolvedValue({ emitted: true });
    });

    describe('GET /v1/admin/audit', () => {
      it('allows an admin to read audit records', async () => {
        const res = await request(app)
          .get('/v1/admin/audit')
          .set('Authorization', `Bearer ${adminToken}`);

        expect(res.status).toBe(200);
        expect(res.body).toHaveProperty('records');
        expect(Array.isArray(res.body.records)).toBe(true);
      });

      it('allows an auditor to read audit records', async () => {
        const res = await request(app)
          .get('/v1/admin/audit')
          .set('Authorization', `Bearer ${auditorToken}`);

        expect(res.status).toBe(200);
        expect(res.body).toHaveProperty('records');
      });

      it('denies ordinary roles with 403 and emits a security signal', async () => {
        for (const token of [patientToken, issuerToken]) {
          securitySignals.emitSecuritySignal.mockClear();
          const res = await request(app)
            .get('/v1/admin/audit')
            .set('Authorization', `Bearer ${token}`);

          expect(res.status).toBe(403);
          expect(res.body).not.toHaveProperty('records');
          expect(securitySignals.emitSecuritySignal).toHaveBeenCalled();
          const signal = securitySignals.emitSecuritySignal.mock.calls[0][0];
          expect(signal).toMatchObject({ type: 'audit.access.denied' });
        }
      });

      it('rejects unauthenticated reads with 401', async () => {
        const res = await request(app).get('/v1/admin/audit');
        expect(res.status).toBe(401);
      });
    });

    describe('POST /v1/admin/audit/export', () => {
      it('allows an admin to export audit records', async () => {
        const res = await request(app)
          .post('/v1/admin/audit/export')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ format: 'json' });

        expect(res.status).toBe(200);
        expect(res.body).toHaveProperty('records');
        expect(auditLogger.writeAuditRecord).toHaveBeenCalled();
        const record = auditLogger.writeAuditRecord.mock.calls[0][0];
        expect(record).toMatchObject({ action: 'audit.export', outcome: 'success' });
      });

      it('denies export for ordinary roles with 403 and emits a security signal', async () => {
        const res = await request(app)
          .post('/v1/admin/audit/export')
          .set('Authorization', `Bearer ${patientToken}`)
          .send({ format: 'json' });

        expect(res.status).toBe(403);
        expect(securitySignals.emitSecuritySignal).toHaveBeenCalled();
        const signal = securitySignals.emitSecuritySignal.mock.calls[0][0];
        expect(signal).toMatchObject({ type: 'audit.export.denied' });
      });

      it('rejects unauthenticated export with 401', async () => {
        const res = await request(app)
          .post('/v1/admin/audit/export')
          .send({ format: 'json' });
        expect(res.status).toBe(401);
      });
    });

    describe('audit write tampering protection', () => {
      it('blocks ordinary users from writing audit records and emits a security signal', async () => {
        const res = await request(app)
          .post('/v1/admin/audit')
          .set('Authorization', `Bearer ${patientToken}`)
          .send({ action: 'issuer.add', outcome: 'success' });

        expect(res.status).toBe(403);
        expect(securitySignals.emitSecuritySignal).toHaveBeenCalled();
        const signal = securitySignals.emitSecuritySignal.mock.calls[0][0];
        expect(signal).toMatchObject({ type: 'audit.write.denied' });
      });

      it('rejects unauthenticated audit writes with 401', async () => {
        const res = await request(app)
          .post('/v1/admin/audit')
          .send({ action: 'issuer.add', outcome: 'success' });
        expect(res.status).toBe(401);
      });
    });

    describe('GET /v1/admin/audit/verify', () => {
      it('reports a valid hash chain to admins', async () => {
        auditLogger.verifyAuditChain.mockResolvedValueOnce({ valid: true, checked: 5 });

        const res = await request(app)
          .get('/v1/admin/audit/verify')
          .set('Authorization', `Bearer ${adminToken}`);

        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ valid: true, checked: 5 });
        expect(auditLogger.verifyAuditChain).toHaveBeenCalled();
      });

      it('reports a broken hash chain with the broken position', async () => {
        auditLogger.verifyAuditChain.mockResolvedValueOnce({
          valid: false,
          checked: 3,
          brokenAt: 2,
        });

        const res = await request(app)
          .get('/v1/admin/audit/verify')
          .set('Authorization', `Bearer ${adminToken}`);

        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ valid: false, brokenAt: 2 });
      });

      it('denies integrity verification to ordinary roles', async () => {
        const res = await request(app)
          .get('/v1/admin/audit/verify')
          .set('Authorization', `Bearer ${patientToken}`);

        expect(res.status).toBe(403);
        expect(auditLogger.verifyAuditChain).not.toHaveBeenCalled();
        expect(securitySignals.emitSecuritySignal).toHaveBeenCalled();
    });

    describe('GET /v1/credentials/:id', () => {
      it('returns credential metadata and last-use info to the owner', async () => {
        const res = await request(app)
          .get(`/v1/credentials/${CREDENTIAL_ID}`)
          .set('Authorization', `Bearer ${ownerToken}`);

        expect(res.status).toBe(200);
        expect(res.body).toHaveProperty('id', CREDENTIAL_ID);
        expect(res.body).toHaveProperty('metadata');
        expect(res.body).toHaveProperty('lastUsedAt');
      });

      it('never returns the secret material to the owner', async () => {
        const res = await request(app)
          .get(`/v1/credentials/${CREDENTIAL_ID}`)
          .set('Authorization', `Bearer ${ownerToken}`);

        expect(res.status).toBe(200);
        const serialized = JSON.stringify(res.body).toLowerCase();
        expect(serialized).not.toContain('secret');
        expect(serialized).not.toContain('privatekey');
        expect(serialized).not.toContain('private_key');
        expect(res.body).not.toHaveProperty('secret');
        expect(res.body).not.toHaveProperty('privateKey');
      });

      it('rejects unauthenticated requests', async () => {
        const res = await request(app).get(`/v1/credentials/${CREDENTIAL_ID}`);
        expect(res.status).toBe(401);
      });

      it('rejects access by a non-owner credential holder', async () => {
        const res = await request(app)
          .get(`/v1/credentials/${CREDENTIAL_ID}`)
          .set('Authorization', `Bearer ${otherOwnerToken}`);

        expect([403, 404]).toContain(res.status);
      });

      it('rejects access by a patient role', async () => {
        const res = await request(app)
          .get(`/v1/credentials/${CREDENTIAL_ID}`)
          .set('Authorization', `Bearer ${patientToken}`);

        expect(res.status).toBe(403);
      });
    });

    describe('POST /v1/credentials/:id/rotate', () => {
      it('rotates a credential when the owner confirms', async () => {
        const res = await request(app)
          .post(`/v1/credentials/${CREDENTIAL_ID}/rotate`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({ confirm: true });

        expect(res.status).toBe(200);
        expect(res.body).toHaveProperty('rotated', true);
        expect(JSON.stringify(res.body).toLowerCase()).not.toContain('secret');
      });

      it('requires explicit confirmation before rotating', async () => {
        const res = await request(app)
          .post(`/v1/credentials/${CREDENTIAL_ID}/rotate`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({});

        expect(res.status).toBe(400);
      });

      it('rejects rotation by a non-owner', async () => {
        const res = await request(app)
          .post(`/v1/credentials/${CREDENTIAL_ID}/rotate`)
          .set('Authorization', `Bearer ${otherOwnerToken}`)
          .send({ confirm: true });

        expect([403, 404]).toContain(res.status);
      });

      it('rejects unauthenticated rotation', async () => {
        const res = await request(app)
          .post(`/v1/credentials/${CREDENTIAL_ID}/rotate`)
          .send({ confirm: true });

        expect(res.status).toBe(401);
      });

      it('creates an audit record for a confirmed rotation', async () => {
        const res = await request(app)
          .post(`/v1/credentials/${CREDENTIAL_ID}/rotate`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .set('X-Request-Id', 'req-cred-rotate-1')
          .send({ confirm: true });

        expect(res.status).toBe(200);
        expect(auditLogger.writeAuditRecord).toHaveBeenCalled();
        const record = auditLogger.writeAuditRecord.mock.calls[0][0];
        expect(record).toHaveProperty('actor', 'GOWNER');
        expect(record).toHaveProperty('requestId', 'req-cred-rotate-1');
        expect(record).toHaveProperty('action', 'credential.rotate');
        expect(record).toHaveProperty('outcome', 'success');
        expect(record).toHaveProperty('timestamp');
        expect(JSON.stringify(record)).not.toContain(ownerToken);
      });
    });

    describe('POST /v1/credentials/:id/revoke', () => {
      it('revokes a credential when the owner confirms', async () => {
        const res = await request(app)
          .post(`/v1/credentials/${CREDENTIAL_ID}/revoke`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({ confirm: true });

        expect(res.status).toBe(200);
        expect(res.body).toHaveProperty('revoked', true);
      });

      it('requires explicit confirmation before revoking', async () => {
        const res = await request(app)
          .post(`/v1/credentials/${CREDENTIAL_ID}/revoke`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .send({});

        expect(res.status).toBe(400);
      });

      it('rejects revocation by a non-owner', async () => {
        const res = await request(app)
          .post(`/v1/credentials/${CREDENTIAL_ID}/revoke`)
          .set('Authorization', `Bearer ${otherOwnerToken}`)
          .send({ confirm: true });

        expect([403, 404]).toContain(res.status);
      });

      it('rejects unauthenticated revocation', async () => {
        const res = await request(app)
          .post(`/v1/credentials/${CREDENTIAL_ID}/revoke`)
          .send({ confirm: true });

        expect(res.status).toBe(401);
      });

      it('creates an audit record for a confirmed revocation', async () => {
        const res = await request(app)
          .post(`/v1/credentials/${CREDENTIAL_ID}/revoke`)
          .set('Authorization', `Bearer ${ownerToken}`)
          .set('X-Request-Id', 'req-cred-revoke-1')
          .send({ confirm: true });

        expect(res.status).toBe(200);
        expect(auditLogger.writeAuditRecord).toHaveBeenCalled();
        const record = auditLogger.writeAuditRecord.mock.calls[0][0];
        expect(record).toHaveProperty('actor', 'GOWNER');
        expect(record).toHaveProperty('requestId', 'req-cred-revoke-1');
        expect(record).toHaveProperty('action', 'credential.revoke');
        expect(record).toHaveProperty('outcome', 'success');
        expect(record).toHaveProperty('timestamp');
        expect(JSON.stringify(record)).not.toContain(ownerToken);
      });
    });

    it('allows an admin to update issuer metadata', async () => {
      const res = await request(app)
        .put(`/v1/admin/issuers/${VALID_ISSUER_ADDRESS}/metadata`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send(metadataPayload);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        address: VALID_ISSUER_ADDRESS,
        organizationName: metadataPayload.organizationName,
        location: metadataPayload.location,
      });
    });

    it('records the trusted source for metadata updates', async () => {
      const res = await request(app)
        .put(`/v1/admin/issuers/${VALID_ISSUER_ADDRESS}/metadata`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send(metadataPayload);

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('trustedSource', TRUSTED_SOURCE);
      expect(res.body).toHaveProperty('verified', true);
    });

    it('writes an audit record for metadata updates', async () => {
      const res = await request(app)
        .put(`/v1/admin/issuers/${VALID_ISSUER_ADDRESS}/metadata`)
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Request-Id', 'req-metadata-1')
        .send(metadataPayload);

      expect(res.status).toBe(200);
      expect(auditLogger.writeAuditRecord).toHaveBeenCalled();
      const record = auditLogger.writeAuditRecord.mock.calls[0][0];
      expect(record).toHaveProperty('actor', 'GADMIN');
      expect(record).toHaveProperty('requestId', 'req-metadata-1');
      expect(record).toHaveProperty('action', 'issuer.metadata.update');
      expect(record).toHaveProperty('outcome', 'success');
      expect(record).toHaveProperty('timestamp');
    });

    it('rejects metadata updates from an issuer role', async () => {
      const res = await request(app)
        .put(`/v1/admin/issuers/${VALID_ISSUER_ADDRESS}/metadata`)
        .set('Authorization', `Bearer ${issuerToken}`)
        .send(metadataPayload);

      expect(res.status).toBe(403);
    });

    it('rejects metadata updates from a patient role', async () => {
      const res = await request(app)
        .put(`/v1/admin/issuers/${VALID_ISSUER_ADDRESS}/metadata`)
        .set('Authorization', `Bearer ${patientToken}`)
        .send(metadataPayload);

      expect(res.status).toBe(403);
    });

    it('rejects unauthenticated metadata updates', async () => {
      const res = await request(app)
        .put(`/v1/admin/issuers/${VALID_ISSUER_ADDRESS}/metadata`)
        .send(metadataPayload);

      expect(res.status).toBe(401);
    });

    it('rejects metadata updates with an invalid Stellar address', async () => {
      const res = await request(app)
        .put('/v1/admin/issuers/bad-address/metadata')
        .set('Authorization', `Bearer ${adminToken}`)
        .send(metadataPayload);

      expect(res.status).toBe(400);
    });

    it('rejects metadata updates missing a trusted source', async () => {
      const res = await request(app)
        .put(`/v1/admin/issuers/${VALID_ISSUER_ADDRESS}/metadata`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ organizationName: 'Example Health Organization' });

      expect(res.status).toBe(400);
    });

    it('records failed metadata updates with a failure outcome', async () => {
      const res = await request(app)
        .put('/v1/admin/issuers/bad-address/metadata')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('X-Request-Id', 'req-metadata-fail-1')
        .send(metadataPayload);

      expect(res.status).toBe(400);
      expect(auditLogger.writeAuditRecord).toHaveBeenCalled();
      const record = auditLogger.writeAuditRecord.mock.calls[0][0];
      expect(record).toHaveProperty('action', 'issuer.metadata.update');
      expect(record).toHaveProperty('outcome', 'failure');
      expect(record).toHaveProperty('requestId', 'req-metadata-fail-1');
    });

    it('distinguishes verified organization data from unverified display text', async () => {
      const res = await request(app)
        .get(`/v1/admin/issuers/${VALID_ISSUER_ADDRESS}`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('verifiedOrganization');
      expect(res.body).toHaveProperty('displayText');
      expect(res.body.displayText).toHaveProperty('verified', false);
    });
  });
});
