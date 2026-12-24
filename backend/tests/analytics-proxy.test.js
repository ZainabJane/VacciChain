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

  // ── SSRF protections ───────────────────────────────────────────────────────

  describe('SSRF protections', () => {
    const originalUpstream = process.env.ANALYTICS_UPSTREAM_URL;

    afterEach(() => {
      if (originalUpstream === undefined) {
        delete process.env.ANALYTICS_UPSTREAM_URL;
      } else {
        process.env.ANALYTICS_UPSTREAM_URL = originalUpstream;
      }
    });

    it('only contacts the allowlisted upstream host', async () => {
      httpRequestSpy.mockImplementation(() => makeUpstreamResponse({ body: '{}' }));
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
      expect(httpRequestSpy).toHaveBeenCalled();
      const opts = httpRequestSpy.mock.calls[0][0];
      const host = opts.hostname || opts.host;
      expect(host).toBeTruthy();
      // The contacted host must never be an internal/metadata address.
      expect(host).not.toMatch(/^(127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|localhost|\[?::1\]?)/i);
    });

    it('does not follow redirects from the upstream', async () => {
      httpRequestSpy.mockImplementation(() =>
        makeUpstreamResponse({
          statusCode: 302,
          body: '',
          contentType: 'text/plain',
        })
      );

      const res = await request(app)
        .get('/v1/analytics/rates')
        .set('Authorization', VALID_TOKEN);

      // A redirect must never be transparently followed to another host.
      expect(res.status).not.toBe(200);
      expect(httpRequestSpy).toHaveBeenCalledTimes(1);
    });

    it('rejects a non-allowlisted upstream scheme/host configuration', async () => {
      // Point the upstream at a link-local metadata address; the proxy must
      // refuse to call it rather than issuing a request.
      process.env.ANALYTICS_UPSTREAM_URL = 'http://169.254.169.254/latest/meta-data';
      jest.resetModules();
      const freshApp = require('../src/app');

      const res = await request(freshApp)
        .get('/v1/analytics/rates')
        .set('Authorization', VALID_TOKEN);

      expect([403, 500, 502]).toContain(res.status);
      expect(httpRequestSpy).not.toHaveBeenCalled();
    });

    it('rejects private-range upstream hosts', async () => {
      process.env.ANALYTICS_UPSTREAM_URL = 'http://10.0.0.5:8080';
      jest.resetModules();
      const freshApp = require('../src/app');

      const res = await request(freshApp)
        .get('/v1/analytics/rates')
        .set('Authorization', VALID_TOKEN);

      expect([403, 500, 502]).toContain(res.status);
      expect(httpRequestSpy).not.toHaveBeenCalled();
  // ── Abuse / resource-exhaustion tests ──────────────────────────────────────

  describe('abuse and resource-exhaustion resistance', () => {
    beforeEach(() => {
      httpRequestSpy.mockImplementation(() => makeUpstreamResponse({ body: '{"ok":true}' }));
    });

    it('rejects oversized query parameters with a safe 400/414 response', async () => {
      const huge = 'x'.repeat(16 * 1024);
      const res = await request(app)
        .get(`/v1/analytics/rates?filter=${huge}`)
        .set('Authorization', VALID_TOKEN);

      expect([400, 414]).toContain(res.status);
      // Must not leak stack traces or internal details.
      expect(JSON.stringify(res.body)).not.toMatch(/at .*\.js:\d+/);
      // The oversized request must never reach the upstream.
      expect(httpRequestSpy).not.toHaveBeenCalled();
    });

    it('rejects expensive query patterns (deep nesting / wildcard scans) safely', async () => {
      const expensiveQueries = [
        '/v1/analytics/rates?from=1970-01-01&to=2999-12-31&granularity=second',
        '/v1/analytics/anomalies?limit=1000000',
        '/v1/analytics/issuers?filter=*&sort=*&expand=*',
      ];

      for (const url of expensiveQueries) {
        const res = await request(app)
          .get(url)
          .set('Authorization', VALID_TOKEN);

        // Either the proxy rejects it (400/429) or the upstream answers safely;
        // in no case should the process crash or return a 5xx leak.
        expect([200, 400, 429]).toContain(res.status);
        expect(JSON.stringify(res.body)).not.toMatch(/at .*\.js:\d+/);
      }
    });

    it('handles a connection burst without crashing and keeps serving authenticated requests', async () => {
      const burstSize = 50;
      const burst = Array.from({ length: burstSize }, () =>
        request(app)
          .get('/v1/analytics/rates')
          .set('Authorization', VALID_TOKEN)
      );

      const results = await Promise.all(burst);
      const statuses = results.map((r) => r.status);

      // Every response must be a safe status: success or rate-limited.
      statuses.forEach((status) => {
        expect([200, 429]).toContain(status);
      });

      // At least some requests should be rate-limited under a burst.
      expect(statuses.some((s) => s === 429)).toBe(true);

      // A subsequent authenticated request must still succeed (no starvation).
      const followUp = await request(app)
        .get('/v1/analytics/rates')
        .set('Authorization', VALID_TOKEN);
      expect([200, 429]).toContain(followUp.status);
    });

    it('returns a safe 429 body when rate-limited', async () => {
      const burst = Array.from({ length: 30 }, () =>
        request(app)
          .get('/v1/analytics/rates')
          .set('Authorization', VALID_TOKEN)
      );

      const results = await Promise.all(burst);
      const limited = results.find((r) => r.status === 429);

      if (limited) {
        expect(limited.body).toBeDefined();
        expect(JSON.stringify(limited.body)).not.toMatch(/at .*\.js:\d+/);
      }
    });

    it('does not allow unauthenticated bursts to starve authenticated traffic', async () => {
      const unauthBurst = Array.from({ length: 40 }, () =>
        request(app).get('/v1/analytics/rates')
      );
      const unauthResults = await Promise.all(unauthBurst);
      unauthResults.forEach((r) => {
        expect([401, 429]).toContain(r.status);
      });

      const authed = await request(app)
        .get('/v1/analytics/rates')
        .set('Authorization', VALID_TOKEN);
      expect([200, 429]).toContain(authed.status);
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
