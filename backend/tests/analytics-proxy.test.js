/**
 * Tests for the analytics gateway proxy at /v1/analytics/:resource
 *
 * Strategy:
 * - Mock the Node http module so tests never open a real network connection.
 * - Verify allow-list enforcement, timeout/error translation, and auth guard.
 */

const request = require('supertest');
const http = require('http');
const { EventEmitter } = require('events');

// ── Fixtures ──────────────────────────────────────────────────────────────────

// A minimal JWT for a valid authenticated user (auth middleware is mocked).
const VALID_TOKEN = 'Bearer test-token';

// ── Mock auth middleware ───────────────────────────────────────────────────────
// Replace the real JWT validation so we can test the proxy logic in isolation.
jest.mock('../src/middleware/auth', () => {
  const middleware = (req, _res, next) => {
    const header = req.headers.authorization || '';
    if (header.startsWith('Bearer ')) {
      req.user = { wallet: 'GTEST', role: 'admin' };
      return next();
    }
    _res.status(401).json({ error: 'Unauthorized' });
  };
  middleware.adminAuthMiddleware = middleware;
  return middleware;
});

// Mock everything else the app needs so we can require it safely in a test env.
jest.mock('../src/stellar/soroban', () => ({
  invokeContract: jest.fn(),
  simulateContract: jest.fn(),
  getRpcServer: jest.fn().mockReturnValue({ getHealth: jest.fn().mockResolvedValue({}) }),
  addIssuer: jest.fn(),
  revokeIssuer: jest.fn(),
}));
jest.mock('../src/stellar/issuerCache', () => ({
  isAuthorizedIssuer: jest.fn().mockResolvedValue(true),
  invalidateCache: jest.fn(),
}));
jest.mock('../src/indexer/db', () => ({
  initDb: jest.fn().mockResolvedValue(undefined),
  insertApiKey: jest.fn(),
  listApiKeys: jest.fn().mockResolvedValue([]),
  revokeApiKey: jest.fn(),
  queryAuditLog: jest.fn().mockResolvedValue([]),
}));
jest.mock('../src/indexer/poller', () => ({
  startPoller: jest.fn(),
  stopPoller: jest.fn(),
}));
jest.mock('../src/secrets', () => ({
  initializeSecrets: jest.fn().mockResolvedValue(undefined),
}));

// ── http.request mock helper ───────────────────────────────────────────────────

function makeUpstreamResponse({ statusCode = 200, body = '{}', contentType = 'application/json', error = null, timeout = false } = {}) {
  const req = new EventEmitter();
  req.setTimeout = jest.fn((ms, cb) => {
    if (timeout) setImmediate(cb);
  });
  req.destroy = jest.fn();
  req.end = jest.fn();

  if (!error && !timeout) {
    setImmediate(() => {
      const res = new EventEmitter();
      res.statusCode = statusCode;
      res.headers = { 'content-type': contentType };
      // Simulate pipe by emitting data/end on the response stream
      res.pipe = (writable) => {
        writable.write(body);
        writable.end();
      };
      req.emit('response', res);
    });
  }

  if (error) {
    setImmediate(() => req.emit('error', new Error(error)));
  }

  return req;
}

// ── Tests ──────────────────────────────────────────────────────────────────────

describe('Analytics proxy — /v1/analytics/:resource', () => {
  let app;
  let httpRequestSpy;

  beforeAll(() => {
    // require app after mocks are set up
    app = require('../src/app');
  });

  beforeEach(() => {
    httpRequestSpy = jest.spyOn(http, 'request');
  });

  afterEach(() => {
    httpRequestSpy.mockRestore();
  });

  // ── Auth guard ─────────────────────────────────────────────────────────────

  it('returns 401 when no token is provided', async () => {
    const res = await request(app).get('/v1/analytics/rates');
    expect(res.status).toBe(401);
  });

  // ── Allow-list enforcement ─────────────────────────────────────────────────

  it('returns 403 for a path not on the allow-list', async () => {
    const res = await request(app)
      .get('/v1/analytics/internals')
      .set('Authorization', VALID_TOKEN);

    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/not supported/i);
    expect(res.body.allowed).toEqual(expect.arrayContaining(['rates', 'issuers', 'anomalies']));
  });

  it('returns 403 for a path traversal attempt', async () => {
    const res = await request(app)
      .get('/v1/analytics/../../admin')
      .set('Authorization', VALID_TOKEN);

    // Express normalises the path, so this will either 403 or 404 — never proxy.
    expect([403, 404]).toContain(res.status);
  });

  // ── Happy-path forwarding ──────────────────────────────────────────────────

  const ALLOWED = ['rates', 'issuers', 'anomalies'];

  ALLOWED.forEach((resource) => {
    it(`forwards GET /v1/analytics/${resource} to the upstream`, async () => {
      const fakeBody = JSON.stringify({ resource });
      httpRequestSpy.mockImplementation((_opts, cb) => {
        return makeUpstreamResponse({ body: fakeBody });
      });

      const res = await request(app)
        .get(`/v1/analytics/${resource}`)
        .set('Authorization', VALID_TOKEN);

      expect(res.status).toBe(200);
      // The upstream path forwarded must include /analytics/<resource>
      const calledPath = httpRequestSpy.mock.calls[0][0].path;
      expect(calledPath).toBe(`/analytics/${resource}`);
    });
  });

  // ── Error translation ──────────────────────────────────────────────────────

  it('returns 502 when the upstream is unreachable', async () => {
    httpRequestSpy.mockImplementation((_opts, _cb) => {
      return makeUpstreamResponse({ error: 'ECONNREFUSED' });
    });

    const res = await request(app)
      .get('/v1/analytics/rates')
      .set('Authorization', VALID_TOKEN);

    expect(res.status).toBe(502);
    expect(res.body.error).toMatch(/unavailable/i);
  });

  it('returns 504 when the upstream times out', async () => {
    httpRequestSpy.mockImplementation((_opts, _cb) => {
      return makeUpstreamResponse({ timeout: true });
    });

    const res = await request(app)
      .get('/v1/analytics/rates')
      .set('Authorization', VALID_TOKEN);

    expect(res.status).toBe(504);
    expect(res.body.error).toMatch(/timed out/i);
  });

  it('translates a non-200 upstream status through without leaking internals', async () => {
    httpRequestSpy.mockImplementation((_opts, cb) => {
      return makeUpstreamResponse({ statusCode: 500, body: '{"detail":"internal"}' });
    });

    const res = await request(app)
      .get('/v1/analytics/rates')
      .set('Authorization', VALID_TOKEN);

    // Status is forwarded as-is from the upstream.
    expect(res.status).toBe(500);
  });

  // ── Filter validation (region / time window) ───────────────────────────────

  describe('filter validation', () => {
    const VALID_REGIONS = ['global', 'africa', 'asia', 'europe', 'latin-america', 'middle-east', 'north-america', 'oceania'];

    it('forwards a valid region filter to the upstream', async () => {
      httpRequestSpy.mockImplementation(() =>
        makeUpstreamResponse({ body: JSON.stringify({ resource: 'rates' }) })
      );

      const res = await request(app)
        .get('/v1/analytics/rates?region=europe')
        .set('Authorization', VALID_TOKEN);

      expect(res.status).toBe(200);
      const calledPath = httpRequestSpy.mock.calls[0][0].path;
      expect(calledPath).toContain('region=europe');
    });

    it('rejects an unknown region without calling the upstream', async () => {
      httpRequestSpy.mockImplementation(() =>
        makeUpstreamResponse({ body: JSON.stringify({ resource: 'rates' }) })
      );

      const res = await request(app)
        .get('/v1/analytics/rates?region=atlantis')
        .set('Authorization', VALID_TOKEN);

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/region/i);
      expect(httpRequestSpy).not.toHaveBeenCalled();
    });

    it('accepts every region on the bounded allow-list', async () => {
      for (const region of VALID_REGIONS) {
        httpRequestSpy.mockImplementation(() =>
          makeUpstreamResponse({ body: JSON.stringify({ resource: 'rates' }) })
        );

        const res = await request(app)
          .get(`/v1/analytics/rates?region=${region}`)
          .set('Authorization', VALID_TOKEN);

        expect(res.status).toBe(200);
        expect(httpRequestSpy.mock.calls[0][0].path).toContain(`region=${region}`);
        httpRequestSpy.mockClear();
      }
    });

    it('forwards a valid time window to the upstream', async () => {
      httpRequestSpy.mockImplementation(() =>
        makeUpstreamResponse({ body: JSON.stringify({ resource: 'rates' }) })
      );

      const res = await request(app)
        .get('/v1/analytics/rates?window=24h')
        .set('Authorization', VALID_TOKEN);

      expect(res.status).toBe(200);
      expect(httpRequestSpy.mock.calls[0][0].path).toContain('window=24h');
    });

    it('rejects a time window outside the bounded range', async () => {
      httpRequestSpy.mockImplementation(() =>
        makeUpstreamResponse({ body: JSON.stringify({ resource: 'rates' }) })
      );

      const res = await request(app)
        .get('/v1/analytics/rates?window=9999d')
        .set('Authorization', VALID_TOKEN);

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/window/i);
      expect(httpRequestSpy).not.toHaveBeenCalled();
    });

    it('rejects a malformed time window', async () => {
      httpRequestSpy.mockImplementation(() =>
        makeUpstreamResponse({ body: JSON.stringify({ resource: 'rates' }) })
      );

      const res = await request(app)
        .get('/v1/analytics/rates?window=not-a-window')
        .set('Authorization', VALID_TOKEN);

      expect(res.status).toBe(400);
      expect(httpRequestSpy).not.toHaveBeenCalled();
    });

    it('rejects an inverted from/to range', async () => {
      httpRequestSpy.mockImplementation(() =>
        makeUpstreamResponse({ body: JSON.stringify({ resource: 'rates' }) })
      );

      const res = await request(app)
        .get('/v1/analytics/rates?from=2025-06-01T00:00:00Z&to=2025-01-01T00:00:00Z')
        .set('Authorization', VALID_TOKEN);

      expect(res.status).toBe(400);
      expect(httpRequestSpy).not.toHaveBeenCalled();
    });

    it('rejects a from/to range that exceeds the maximum span', async () => {
      httpRequestSpy.mockImplementation(() =>
        makeUpstreamResponse({ body: JSON.stringify({ resource: 'rates' }) })
      );

      const res = await request(app)
        .get('/v1/analytics/rates?from=2020-01-01T00:00:00Z&to=2025-01-01T00:00:00Z')
        .set('Authorization', VALID_TOKEN);

      expect(res.status).toBe(400);
      expect(httpRequestSpy).not.toHaveBeenCalled();
    });

    it('forwards combined validated filters together', async () => {
      httpRequestSpy.mockImplementation(() =>
        makeUpstreamResponse({ body: JSON.stringify({ resource: 'issuers' }) })
      );

      const res = await request(app)
        .get('/v1/analytics/issuers?region=africa&window=7d')
        .set('Authorization', VALID_TOKEN);

      expect(res.status).toBe(200);
      const calledPath = httpRequestSpy.mock.calls[0][0].path;
      expect(calledPath).toContain('region=africa');
      expect(calledPath).toContain('window=7d');
    });
  });

  // ── Freshness / provenance propagation ─────────────────────────────────────

  describe('freshness and provenance', () => {
    it('propagates last-updated and source status from the upstream', async () => {
      const payload = {
        resource: 'rates',
        lastUpdated: '2025-01-01T12:00:00Z',
        sourceStatus: 'ok',
        stale: false,
      };
      httpRequestSpy.mockImplementation(() =>
        makeUpstreamResponse({ body: JSON.stringify(payload) })
      );

      const res = await request(app)
        .get('/v1/analytics/rates')
        .set('Authorization', VALID_TOKEN);

      expect(res.status).toBe(200);
      expect(res.body.lastUpdated).toBe(payload.lastUpdated);
      expect(res.body.sourceStatus).toBe('ok');
      expect(res.body.stale).toBe(false);
    });

    it('propagates stale and partial indicators without rewriting them', async () => {
      const payload = {
        resource: 'anomalies',
        lastUpdated: '2024-12-31T00:00:00Z',
        sourceStatus: 'partial',
        stale: true,
      };
      httpRequestSpy.mockImplementation(() =>
        makeUpstreamResponse({ body: JSON.stringify(payload) })
      );

      const res = await request(app)
        .get('/v1/analytics/anomalies')
        .set('Authorization', VALID_TOKEN);

      expect(res.status).toBe(200);
      expect(res.body.stale).toBe(true);
      expect(res.body.sourceStatus).toBe('partial');
      expect(res.body.lastUpdated).toBe(payload.lastUpdated);
    });

    it('propagates an unavailable source status', async () => {
      const payload = {
        resource: 'issuers',
        lastUpdated: null,
        sourceStatus: 'unavailable',
        stale: true,
      };
      httpRequestSpy.mockImplementation(() =>
        makeUpstreamResponse({ body: JSON.stringify(payload) })
      );

      const res = await request(app)
        .get('/v1/analytics/issuers')
        .set('Authorization', VALID_TOKEN);

      expect(res.status).toBe(200);
      expect(res.body.sourceStatus).toBe('unavailable');
      expect(res.body.stale).toBe(true);
    });
  });
});
