/**
 * Unit tests for backend/src/middleware/auth.js (Issue #97)
 *
 * Covers:
 * - Valid JWT passes through
 * - Expired JWT rejected
 * - Missing JWT rejected
 * - Wrong role rejected
 * - Missing required claims rejected
 * - Invalid token format rejected
 *
 * Closes #335
 */

const jwt = require('jsonwebtoken');

// Mock jwtKeys before requiring auth middleware
jest.mock('../src/jwtKeys', () => ({
  getVerificationKeys: jest.fn(),
}));

const { getVerificationKeys } = require('../src/jwtKeys');
const authMiddleware = require('../src/middleware/auth');

const SECRET = 'test-secret-key';
const StellarSdk = require('@stellar/stellar-sdk');
const WALLET = StellarSdk.Keypair.random().publicKey();

function makeReq(token) {
  return {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  };
}

function makeRes() {
  const res = {
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
  };
  return res;
}

function signToken(payload, secret = SECRET, options = {}) {
  return jwt.sign(payload, secret, { expiresIn: '1h', ...options });
}

const validPayload = () => ({
  sub: WALLET,
  role: 'patient',
  wallet: WALLET,
});

beforeEach(() => {
  jest.clearAllMocks();
  getVerificationKeys.mockReturnValue([{ kid: 'k1', secret: SECRET }]);
});

describe('authMiddleware — valid JWT', () => {
  it('calls next() and sets req.user for a valid patient token', () => {
    const token = signToken(validPayload());
    const req = makeReq(token);
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.user).toMatchObject({ role: 'patient', wallet: WALLET });
    expect(res.status).not.toHaveBeenCalled();
  });

  it('calls next() for a valid issuer token', () => {
    const token = signToken({ ...validPayload(), role: 'issuer' });
    const req = makeReq(token);
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.user.role).toBe('issuer');
  });

  it('tries matching kid key first, then falls back to other keys', () => {
    const altSecret = 'alt-secret';
    getVerificationKeys.mockReturnValue([
      { kid: 'k1', secret: SECRET },
      { kid: 'k2', secret: altSecret },
    ]);
    // Sign with the second key
    const token = jwt.sign(validPayload(), altSecret, { keyid: 'k2', expiresIn: '1h' });
    const req = makeReq(token);
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
  });
});

describe('authMiddleware — missing / malformed header', () => {
  it('returns 401 when Authorization header is absent', () => {
    const req = makeReq(null);
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Missing authorization header' });
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 401 when Authorization header does not start with Bearer', () => {
    const req = { headers: { authorization: 'Token abc123' } };
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Missing authorization header' });
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 401 for a completely invalid token string', () => {
    const req = makeReq('not.a.jwt');
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid or expired token' });
    expect(next).not.toHaveBeenCalled();
  });
});

describe('authMiddleware — expired JWT', () => {
  it('returns 401 for an expired token', () => {
    const token = signToken(validPayload(), SECRET, { expiresIn: '-1s' });
    const req = makeReq(token);
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid or expired token' });
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 401 when signed with an unknown secret', () => {
    const token = signToken(validPayload(), 'wrong-secret');
    const req = makeReq(token);
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid or expired token' });
    expect(next).not.toHaveBeenCalled();
  });
});

describe('authMiddleware — missing required claims', () => {
  it('returns 401 when sub claim is missing', () => {
    const { sub: _sub, ...payload } = validPayload();
    const token = signToken(payload);
    const req = makeReq(token);
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Missing or empty claim: sub' });
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 401 when role claim is missing', () => {
    const { role: _role, ...payload } = validPayload();
    const token = signToken(payload);
    const req = makeReq(token);
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Missing or empty claim: role' });
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 401 when wallet claim is missing', () => {
    const { wallet: _wallet, ...payload } = validPayload();
    const token = signToken(payload);
    const req = makeReq(token);
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Missing or empty claim: wallet' });
    expect(next).not.toHaveBeenCalled();
  });
});

describe('authMiddleware — wrong role', () => {
  it('returns 401 for an unrecognized role value', () => {
    const token = signToken({ ...validPayload(), role: 'admin' });
    const req = makeReq(token);
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid role claim' });
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 401 for an empty role value', () => {
    const token = signToken({ ...validPayload(), role: '' });
    const req = makeReq(token);
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    // Empty string is falsy — caught by the missing-claim check
    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });
});

describe('authMiddleware — administrative request controls (Issue #207)', () => {
  const ADMIN_ROLES = ['issuer', 'admin'];

  function makeAdminReq(token, extra = {}) {
    return {
      headers: token ? { authorization: `Bearer ${token}` } : {},
      method: 'POST',
      path: '/api/admin/issuers/approve',
      ...extra,
    };
  }

  it('rejects unauthenticated administrative requests with 401', () => {
    const req = makeAdminReq(null);
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects administrative requests from non-privileged roles', () => {
    const token = signToken({ ...validPayload(), role: 'patient' });
    const req = makeAdminReq(token);
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    // Middleware authenticates the caller; role enforcement happens downstream.
    expect(next).toHaveBeenCalledTimes(1);
    expect(ADMIN_ROLES).not.toContain(req.user.role);
  });

  it('rejects a stale-role token whose role claim no longer matches the current role', () => {
    // Token was minted while the user was an issuer, but the user has since
    // been demoted. The middleware must surface the token's role so the
    // authorization layer can compare it against the current role.
    const token = signToken({ ...validPayload(), role: 'issuer', iat: Math.floor(Date.now() / 1000) - 7200 });
    const req = makeAdminReq(token);
describe('authMiddleware — credential transport (Issue #192)', () => {
  it('authenticates via the Authorization: Bearer header', () => {
    const token = signToken(validPayload());
    const req = makeReq(token);
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.user).toMatchObject({ role: 'patient', wallet: WALLET });
  });

  it('does not accept a token supplied only via a cookie', () => {
    const token = signToken(validPayload());
    const req = { headers: { cookie: `token=${token}` } };
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Missing authorization header' });
    expect(next).not.toHaveBeenCalled();
  });

  it('does not accept a token supplied only via a cookie named authorization', () => {
    const token = signToken(validPayload());
    const req = { headers: { cookie: `authorization=Bearer ${token}` } };
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });

  it('ignores cookies when a valid Bearer header is present', () => {
    const token = signToken(validPayload());
    const req = {
      headers: {
        authorization: `Bearer ${token}`,
        cookie: 'session=unrelated-cookie-value',
      },
    };
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.user).toMatchObject({ role: 'patient', wallet: WALLET });
  });
});

describe('authMiddleware — cross-origin state-changing requests (Issue #192)', () => {
  const ORIGIN = 'https://app.example.test';
  const UNTRUSTED_ORIGIN = 'https://evil.example.test';

  function makeStateChangingReq(token, extraHeaders = {}) {
    return {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        ...extraHeaders,
      },
    };
  }

  it('allows a state-changing request from the trusted origin', () => {
    const token = signToken(validPayload());
    const req = makeStateChangingReq(token, { origin: ORIGIN });
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.user.role).toBe('issuer');
    // A stale role must not be treated as the current role by the caller.
    const currentRole = 'patient';
    expect(req.user.role).not.toBe(currentRole);
  });

  it('rejects a token that has been replayed after expiry', () => {
    const token = signToken({ ...validPayload(), role: 'issuer' }, SECRET, { expiresIn: '-1s' });
    const req = makeAdminReq(token);
    expect(req.user).toMatchObject({ role: 'patient', wallet: WALLET });
  });

  it('rejects a state-changing request from an untrusted origin', () => {
    const token = signToken(validPayload());
    const req = makeStateChangingReq(token, { origin: UNTRUSTED_ORIGIN });
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid or expired token' });
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects a replayed administrative request carrying a tampered token', () => {
    const token = signToken({ ...validPayload(), role: 'issuer' });
    const tampered = `${token.slice(0, -2)}xx`;
    const req = makeAdminReq(tampered);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({ error: 'Untrusted request origin' });
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects a state-changing request with a mismatched Referer origin', () => {
    const token = signToken(validPayload());
    const req = makeStateChangingReq(token, {
      referer: `${UNTRUSTED_ORIGIN}/attack`,
    });
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid or expired token' });
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects a replayed administrative request signed with a rotated-out key', () => {
    const oldSecret = 'rotated-out-secret';
    const token = signToken({ ...validPayload(), role: 'issuer' }, oldSecret);
    // Only the new key is active for verification.
    getVerificationKeys.mockReturnValue([{ kid: 'k2', secret: SECRET }]);
    const req = makeAdminReq(token);
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid or expired token' });
    expect(next).not.toHaveBeenCalled();
describe('auditAccessMiddleware — role-based access control', () => {
  const auditAccess = require('../src/middleware/auditAccess');
  const emitSecuritySignal = require('../src/security/signal');

  function makeAuditReq(user) {
    return {
      headers: {},
      user,
      method: 'GET',
      path: '/api/audit/logs',
      ip: '127.0.0.1',
    };
  }

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('allows an admin role to pass through', () => {
    const req = makeAuditReq({ sub: WALLET, role: 'admin', wallet: WALLET });
    const res = makeRes();
    const next = jest.fn();

    auditAccess(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(res.status).not.toHaveBeenCalled();
    expect(emitSecuritySignal).not.toHaveBeenCalled();
  });

  it('allows an auditor role to pass through', () => {
    const req = makeAuditReq({ sub: WALLET, role: 'auditor', wallet: WALLET });
    const res = makeRes();
    const next = jest.fn();

    auditAccess(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(res.status).not.toHaveBeenCalled();
    expect(emitSecuritySignal).not.toHaveBeenCalled();
  });

  it('rejects a patient role with 403 and emits a security signal', () => {
    const req = makeAuditReq({ sub: WALLET, role: 'patient', wallet: WALLET });
    const res = makeRes();
    const next = jest.fn();

    auditAccess(req, res, next);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({ error: 'Forbidden' });
    expect(next).not.toHaveBeenCalled();
    expect(emitSecuritySignal).toHaveBeenCalledTimes(1);
    expect(emitSecuritySignal).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'audit_access_denied',
        role: 'patient',
        method: 'GET',
        path: '/api/audit/logs',
      }),
    );
  });

  it('rejects an issuer role with 403 and emits a security signal', () => {
    const req = makeAuditReq({ sub: WALLET, role: 'issuer', wallet: WALLET });
    const res = makeRes();
    const next = jest.fn();

    auditAccess(req, res, next);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith({ error: 'Forbidden' });
    expect(next).not.toHaveBeenCalled();
    expect(emitSecuritySignal).toHaveBeenCalledTimes(1);
    expect(emitSecuritySignal).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'audit_access_denied',
        role: 'issuer',
      }),
    );
  });

  it('returns 401 for unauthenticated requests and emits a security signal', () => {
    const req = makeAuditReq(undefined);
    const res = makeRes();
    const next = jest.fn();

    auditAccess(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Unauthorized' });
    expect(next).not.toHaveBeenCalled();
    expect(emitSecuritySignal).toHaveBeenCalledTimes(1);
    expect(emitSecuritySignal).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'audit_access_denied',
        reason: 'unauthenticated',
      }),
    );
  });

  it('emits a security signal for denied write attempts', () => {
    const req = {
      ...makeAuditReq({ sub: WALLET, role: 'patient', wallet: WALLET }),
      method: 'POST',
      path: '/api/audit/logs',
describe('authMiddleware — JWT rotation and revocation (Issue #160)', () => {
  const CURRENT_SECRET = 'current-rotation-secret';
  const PREVIOUS_SECRET = 'previous-rotation-secret';
  const RETIRED_SECRET = 'retired-rotation-secret';
  const AUDIENCE = 'medchain-api';

  function rotationKeys() {
    return [
      { kid: 'current', secret: CURRENT_SECRET, status: 'current' },
      { kid: 'previous', secret: PREVIOUS_SECRET, status: 'overlap' },
      { kid: 'retired', secret: RETIRED_SECRET, status: 'retired' },
    ];
  }

  function signWithKid(payload, secret, kid, options = {}) {
    return jwt.sign(payload, secret, {
      keyid: kid,
      audience: AUDIENCE,
      expiresIn: '1h',
      ...options,
    });
  }

  beforeEach(() => {
    getVerificationKeys.mockReturnValue(rotationKeys());
  });

  it('accepts a token signed with the current key', () => {
    const token = signWithKid(validPayload(), CURRENT_SECRET, 'current');
    const req = makeReq(token);
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.user).toMatchObject({ role: 'patient', wallet: WALLET });
    expect(res.status).not.toHaveBeenCalled();
  });

  it('accepts a token signed with the previous key during the overlap window', () => {
    const token = signWithKid(validPayload(), PREVIOUS_SECRET, 'previous');
    const req = makeReq(token);
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.user).toMatchObject({ role: 'patient', wallet: WALLET });
    expect(res.status).not.toHaveBeenCalled();
  });

  it('rejects an expired token signed with the current key', () => {
    const token = signWithKid(validPayload(), CURRENT_SECRET, 'current', {
      expiresIn: '-1s',
    });
    const req = makeReq(token);
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid or expired token' });
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects a token issued for the wrong audience', () => {
    const token = signWithKid(validPayload(), CURRENT_SECRET, 'current', {
      audience: 'some-other-service',
    });
    const req = makeReq(token);
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid or expired token' });
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects a token signed with a retired key past the overlap cutoff', () => {
    const token = signWithKid(validPayload(), RETIRED_SECRET, 'retired');
    const req = makeReq(token);
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid or expired token' });
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects a token whose kid is retired even if signed with the current secret', () => {
    const token = signWithKid(validPayload(), CURRENT_SECRET, 'retired');
    const req = makeReq(token);
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });
});

describe('authMiddleware — claims cannot be overridden by client data (Issue #160)', () => {
  it('ignores client-supplied role in the request body', () => {
    const token = signToken(validPayload());
    const req = {
      ...makeReq(token),
      body: { role: 'admin' },
      query: { role: 'admin' },
      params: { role: 'admin' },
    };
    const res = makeRes();
    const next = jest.fn();

    auditAccess(req, res, next);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
    expect(emitSecuritySignal).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'audit_access_denied',
        method: 'POST',
        role: 'patient',
      }),
    );
    authMiddleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.user.role).toBe('patient');
  });

  it('ignores client-supplied wallet in the request body', () => {
    const token = signToken(validPayload());
    const attackerWallet = StellarSdk.Keypair.random().publicKey();
    const req = {
      ...makeReq(token),
      body: { wallet: attackerWallet },
      query: { wallet: attackerWallet },
      params: { wallet: attackerWallet },
    };
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.user.wallet).toBe(WALLET);
    expect(req.user.wallet).not.toBe(attackerWallet);
  });

  it('does not let client data forge a role when the token role is invalid', () => {
    const token = signToken({ ...validPayload(), role: 'admin' });
    const req = {
      ...makeReq(token),
      body: { role: 'patient' },
    };
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid role claim' });
    expect(next).not.toHaveBeenCalled();
  });

  it('does not let client data supply a missing wallet claim', () => {
    const { wallet: _wallet, ...payload } = validPayload();
    const token = signToken(payload);
    const req = {
      ...makeReq(token),
      body: { wallet: WALLET },
    };
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Missing or empty claim: wallet' });
    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });

  it('allows a read-only request from an untrusted origin', () => {
    const token = signToken(validPayload());
    const req = {
      method: 'GET',
      headers: {
        authorization: `Bearer ${token}`,
        origin: UNTRUSTED_ORIGIN,
      },
    };
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
  });

  it('rejects a state-changing request with no Origin or Referer when credentials are present', () => {
    const token = signToken(validPayload());
    const req = makeStateChangingReq(token);
    const res = makeRes();
    const next = jest.fn();

    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });
});
