const request = require('supertest');
const app = require('../src/app');

describe('Body size limit', () => {
  it('returns 413 when JSON body exceeds limit', async () => {
    const large = { data: 'x'.repeat(11 * 1024) }; // > 10 kb
    const res = await request(app).post('/v1/auth/sep10').send(large);
    expect(res.status).toBe(413);
  });

  it('returns a stable 413 error shape with error and requestId', async () => {
    const large = { data: 'x'.repeat(11 * 1024) }; // > 10 kb
    const res = await request(app).post('/auth/sep10').send(large);
    expect(res.status).toBe(413);
    expect(res.body).toBeDefined();
    expect(res.body.error).toBeDefined();
    expect(typeof res.body.error).toBe('string');
    expect(res.body.requestId).toBeDefined();
    expect(typeof res.body.requestId).toBe('string');
  });

  it('accepts requests within the limit', async () => {
    const small = { public_key: 'GABC' };
    const res = await request(app).post('/v1/auth/sep10').send(small);
    expect(res.status).not.toBe(413);
  });

  it('rejects oversized query parameters with a 400', async () => {
    const oversized = 'x'.repeat(2048);
    const res = await request(app)
      .get('/auth/sep10')
      .query({ q: oversized });
    expect(res.status).toBe(400);
    expect(res.body).toBeDefined();
    expect(res.body.error).toBeDefined();
    expect(typeof res.body.error).toBe('string');
  });

  it('rejects oversized query parameter arrays with a 400', async () => {
    const many = Array.from({ length: 200 }, (_, i) => `v${i}`);
    const res = await request(app)
      .get('/auth/sep10')
      .query({ tag: many });
    expect(res.status).toBe(400);
    expect(res.body).toBeDefined();
    expect(res.body.error).toBeDefined();
  });

  it('rejects oversized nested-object payloads with a 400', async () => {
    const nested = { public_key: 'GABC', meta: {} };
    let cursor = nested.meta;
    for (let i = 0; i < 50; i += 1) {
      cursor.next = {};
      cursor = cursor.next;
    }
    const res = await request(app).post('/auth/sep10').send(nested);
    expect(res.status).toBe(400);
    expect(res.body).toBeDefined();
    expect(res.body.error).toBeDefined();
    expect(typeof res.body.error).toBe('string');
  });

  it('rejects oversized arrays in payloads with a 400', async () => {
    const payload = {
      public_key: 'GABC',
      items: Array.from({ length: 5000 }, (_, i) => i),
    };
    const res = await request(app).post('/auth/sep10').send(payload);
    expect(res.status).toBe(400);
    expect(res.body).toBeDefined();
    expect(res.body.error).toBeDefined();
  });

  it('rejects oversized strings in payloads with a 400', async () => {
    const payload = {
      public_key: 'GABC',
      note: 'y'.repeat(5000),
    };
    const res = await request(app).post('/auth/sep10').send(payload);
    expect(res.status).toBe(400);
    expect(res.body).toBeDefined();
    expect(res.body.error).toBeDefined();
  });

  it('returns 413 for oversized analytics payloads with a safe error shape', async () => {
    const large = { events: 'x'.repeat(11 * 1024) }; // > 10 kb
    const res = await request(app).post('/v1/analytics/events').send(large);
    expect(res.status).toBe(413);
    expect(res.body).toBeDefined();
    expect(typeof res.body.error).toBe('string');
    expect(typeof res.body.requestId).toBe('string');
  });

  it('returns 413 for oversized RPC-facing payloads with a safe error shape', async () => {
    const large = { method: 'getLedgerEntries', params: 'x'.repeat(11 * 1024) };
    const res = await request(app).post('/v1/rpc').send(large);
    expect(res.status).toBe(413);
    expect(res.body).toBeDefined();
    expect(typeof res.body.error).toBe('string');
    expect(typeof res.body.requestId).toBe('string');
  });

  it('rejects oversized batch inputs on analytics and RPC paths with a 400', async () => {
    const batch = Array.from({ length: 5000 }, (_, i) => ({ id: i }));
    const analyticsRes = await request(app)
      .post('/v1/analytics/events')
      .send({ events: batch });
    expect(analyticsRes.status).toBe(400);
    expect(analyticsRes.body).toBeDefined();
    expect(typeof analyticsRes.body.error).toBe('string');

    const rpcRes = await request(app)
      .post('/v1/rpc')
      .send({ method: 'getLedgerEntries', params: batch });
    expect(rpcRes.status).toBe(400);
    expect(rpcRes.body).toBeDefined();
    expect(typeof rpcRes.body.error).toBe('string');
  });

  it('does not starve authenticated requests after oversized payloads are rejected', async () => {
    const large = { data: 'x'.repeat(11 * 1024) }; // > 10 kb
    const rejected = await request(app).post('/v1/auth/sep10').send(large);
    expect(rejected.status).toBe(413);

    const small = { public_key: 'GABC' };
    const accepted = await request(app).post('/v1/auth/sep10').send(small);
    expect(accepted.status).not.toBe(413);
    expect(accepted.status).toBeLessThan(500);
  });
});