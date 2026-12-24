/**
 * CORS security configuration tests
 */
const request = require('supertest');

describe('CORS', () => {
  const ALLOWED = 'http://localhost:3000';
  const BLOCKED = 'https://evil.example.com';

  let app;

  beforeEach(() => {
    jest.resetModules();
    process.env.ALLOWED_ORIGINS = ALLOWED;
    app = require('../src/app');
  });

  it('allows requests from an allowed origin', async () => {
    const res = await request(app).get('/health').set('Origin', ALLOWED);
    expect(res.headers['access-control-allow-origin']).toBe(ALLOWED);
  });

  it('blocks requests from a disallowed origin', async () => {
    const res = await request(app).get('/health').set('Origin', BLOCKED);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('handles preflight for allowed origin with 204', async () => {
    const res = await request(app)
      .options('/health')
      .set('Origin', ALLOWED)
      .set('Access-Control-Request-Method', 'POST');
    
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(ALLOWED);
  });

  it('allows explicit methods in preflight response', async () => {
    const res = await request(app)
      .options('/health')
      .set('Origin', ALLOWED)
      .set('Access-Control-Request-Method', 'POST');

    expect(res.headers['access-control-allow-methods']).toContain('GET');
    expect(res.headers['access-control-allow-methods']).toContain('POST');
    expect(res.headers['access-control-allow-methods']).toContain('OPTIONS');
  });

  it('allows explicit headers in preflight response', async () => {
    const res = await request(app)
      .options('/health')
      .set('Origin', ALLOWED)
      .set('Access-Control-Request-Headers', 'Authorization,Content-Type');

    expect(res.headers['access-control-allow-headers']).toContain('Authorization');
    expect(res.headers['access-control-allow-headers']).toContain('Content-Type');
  });

  it('sets credentials header for allowed origin', async () => {
    const res = await request(app).get('/health').set('Origin', ALLOWED);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('supports multiple allowed origins', async () => {
    jest.resetModules();
    process.env.ALLOWED_ORIGINS = `${ALLOWED},https://admin.example.com`;
    const multiApp = require('../src/app');

    const res = await request(multiApp)
      .get('/health')
      .set('Origin', 'https://admin.example.com');
    expect(res.headers['access-control-allow-origin']).toBe('https://admin.example.com');
  });

  it('does not use wildcard origin in any response', async () => {
    const origins = [ALLOWED, BLOCKED, 'http://random.org'];
    
    for (const origin of origins) {
      const res = await request(app).get('/health').set('Origin', origin);
      const allowedOriginHeader = res.headers['access-control-allow-origin'];
      
      if (allowedOriginHeader) {
        expect(allowedOriginHeader).not.toBe('*');
        expect(allowedOriginHeader).not.toContain('*');
      }
    }
  });

  it('allows GET requests with explicit method', async () => {
    const res = await request(app)
      .get('/health')
      .set('Origin', ALLOWED);

    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe(ALLOWED);
  });

  it('allows POST requests with explicit method', async () => {
    const res = await request(app)
      .post('/v1/auth/sep10')
      .set('Origin', ALLOWED)
      .send({ public_key: 'invalid' });

    // POST is allowed; response may be 400 for validation but CORS should pass
    expect(res.headers['access-control-allow-origin']).toBe(ALLOWED);
  });

  it('does not set credentials header for disallowed origin', async () => {
    const res = await request(app).get('/health').set('Origin', BLOCKED);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('handles requests with no Origin header', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('does not reflect malformed Origin values', async () => {
    const malformed = [
      '',
      'not-a-url',
      'http://',
      '://missing-scheme',
      'javascript:alert(1)',
      `${ALLOWED}.evil.example.com`,
      `${ALLOWED}/path`,
      `${ALLOWED}@evil.example.com`,
      'null',
    ];

    for (const origin of malformed) {
      const res = await request(app).get('/health').set('Origin', origin);
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
      expect(res.headers['access-control-allow-credentials']).toBeUndefined();
    }
  });

  it('rejects preflight from disallowed origin', async () => {
    const res = await request(app)
      .options('/health')
      .set('Origin', BLOCKED)
      .set('Access-Control-Request-Method', 'POST');

    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('never returns wildcard origin with credentials enabled', async () => {
    const origins = [ALLOWED, BLOCKED, 'null', 'not-a-url', ''];

    for (const origin of origins) {
      const res = await request(app).get('/health').set('Origin', origin);
      const allowedOrigin = res.headers['access-control-allow-origin'];
      const credentials = res.headers['access-control-allow-credentials'];

      if (allowedOrigin !== undefined) {
        expect(allowedOrigin).not.toBe('*');
        expect(allowedOrigin).not.toContain('*');
      }
      if (credentials === 'true') {
        expect(allowedOrigin).toBeDefined();
        expect(allowedOrigin).not.toBe('*');
      }
    }
  });

  it('rejects wildcard entries in ALLOWED_ORIGINS configuration', () => {
    jest.resetModules();
    process.env.ALLOWED_ORIGINS = '*';
    expect(() => require('../src/app')).toThrow();
  });
});
