const jwt = require('jsonwebtoken');
const authMiddleware = require('../src/middleware/auth');
const { jwtFactory } = require('./factories');

describe('JWT Claims Validation Middleware', () => {
  const JWT_SECRET = 'test-jwt-secret';
  let req, res, next;

  beforeEach(() => {
    process.env.JWT_SECRET = JWT_SECRET;
    req = {
      headers: {},
    };
    res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    };
    next = jest.fn();
  });

  const setAuthHeader = (token) => {
    req.headers.authorization = `Bearer ${token}`;
  };


  it('passes when all required claims are present and valid', () => {
    const payload = {
      sub: 'user123',
      role: 'patient',
      wallet: 'GB...',
      exp: Math.floor(Date.now() / 1000) + 3600,
    };
    setAuthHeader(jwtFactory(payload));

    authMiddleware(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(req.user).toMatchObject(payload);
  });

  it('returns 401 when sub claim is missing', () => {
    const payload = {
      role: 'patient',
      wallet: 'GB...',
      exp: Math.floor(Date.now() / 1000) + 3600,
    };
    setAuthHeader(jwtFactory(payload));

    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Missing or empty claim: sub' });
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 401 when role claim is missing', () => {
    const payload = {
      sub: 'user123',
      wallet: 'GB...',
      exp: Math.floor(Date.now() / 1000) + 3600,
    };
    setAuthHeader(jwtFactory(payload));

    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Missing or empty claim: role' });
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 401 when wallet claim is missing', () => {
    const payload = {
      sub: 'user123',
      role: 'patient',
      exp: Math.floor(Date.now() / 1000) + 3600,
    };
    setAuthHeader(jwtFactory(payload));

    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Missing or empty claim: wallet' });
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 401 when role claim is invalid', () => {
    const payload = {
      sub: 'user123',
      role: 'admin', // invalid role
      wallet: 'GB...',
      exp: Math.floor(Date.now() / 1000) + 3600,
    };
    setAuthHeader(jwtFactory(payload));

    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid role claim' });
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 401 when authorization header is missing', () => {
    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Missing authorization header' });
    expect(next).not.toHaveBeenCalled();
  });

  it('returns 401 when token is invalid', () => {
    req.headers.authorization = 'Bearer invalid-token';

    authMiddleware(req, res, next);

    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid or expired token' });
    expect(next).not.toHaveBeenCalled();
  });

  describe('JWT key rotation and revocation policy', () => {
    const CURRENT_KEY = 'test-current-rotation-key';
    const PREVIOUS_KEY = 'test-previous-rotation-key';
    const RETIRED_KEY = 'test-retired-rotation-key';
    const AUDIENCE = 'test-audience';
    const ISSUER = 'test-issuer';

    const signWith = (key, payload, options = {}) =>
      jwt.sign(payload, key, {
        algorithm: 'HS256',
        audience: AUDIENCE,
        issuer: ISSUER,
        expiresIn: '1h',
        ...options,
      });

    const baseClaims = () => ({
      sub: 'user123',
      role: 'patient',
      wallet: 'GB...',
    });

    beforeEach(() => {
      process.env.JWT_SECRET = CURRENT_KEY;
      process.env.JWT_PREVIOUS_SECRET = PREVIOUS_KEY;
      process.env.JWT_PREVIOUS_SECRET_EXPIRES_AT = String(
        Math.floor(Date.now() / 1000) + 3600
      );
      process.env.JWT_AUDIENCE = AUDIENCE;
      process.env.JWT_ISSUER = ISSUER;
    });

    afterEach(() => {
      delete process.env.JWT_PREVIOUS_SECRET;
      delete process.env.JWT_PREVIOUS_SECRET_EXPIRES_AT;
      delete process.env.JWT_AUDIENCE;
      delete process.env.JWT_ISSUER;
    });

    it('accepts a token signed with the current key', () => {
      setAuthHeader(signWith(CURRENT_KEY, baseClaims()));

      authMiddleware(req, res, next);

      expect(next).toHaveBeenCalled();
      expect(req.user).toMatchObject(baseClaims());
    });

    it('accepts a token signed with the previous key during the overlap window', () => {
      setAuthHeader(signWith(PREVIOUS_KEY, baseClaims()));

      authMiddleware(req, res, next);

      expect(next).toHaveBeenCalled();
      expect(req.user).toMatchObject(baseClaims());
    });

    it('rejects an expired token', () => {
      const expired = signWith(CURRENT_KEY, baseClaims(), { expiresIn: -10 });
      setAuthHeader(expired);

      authMiddleware(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith({ error: 'Invalid or expired token' });
      expect(next).not.toHaveBeenCalled();
    });

    it('rejects a token issued for the wrong audience', () => {
      setAuthHeader(
        signWith(CURRENT_KEY, baseClaims(), { audience: 'some-other-audience' })
      );

      authMiddleware(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith({ error: 'Invalid or expired token' });
      expect(next).not.toHaveBeenCalled();
    });

    it('rejects a token signed with a retired key past its overlap cutoff', () => {
      process.env.JWT_PREVIOUS_SECRET = RETIRED_KEY;
      process.env.JWT_PREVIOUS_SECRET_EXPIRES_AT = String(
        Math.floor(Date.now() / 1000) - 60
      );
      setAuthHeader(signWith(RETIRED_KEY, baseClaims()));

      authMiddleware(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith({ error: 'Invalid or expired token' });
      expect(next).not.toHaveBeenCalled();
    });

    it('ignores client-supplied role and wallet in headers, query, and body', () => {
      setAuthHeader(signWith(CURRENT_KEY, baseClaims()));
      req.headers['x-role'] = 'admin';
      req.headers['x-wallet'] = 'GCLIENTCONTROLLED';
      req.query = { role: 'admin', wallet: 'GCLIENTCONTROLLED' };
      req.body = { role: 'admin', wallet: 'GCLIENTCONTROLLED' };

      authMiddleware(req, res, next);

      expect(next).toHaveBeenCalled();
      expect(req.user.role).toBe('patient');
      expect(req.user.wallet).toBe('GB...');
    });
  });
});
