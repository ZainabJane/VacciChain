const express = require('express');

/**
 * Analytics proxy (#37).
 *
 * Provides a controlled production path from the browser to the internal
 * analytics service. Only documented analytics paths are forwarded; anything
 * else is rejected with a predictable 400. Upstream failures/timeouts are
 * mapped to predictable 502/504 responses so callers never see raw upstream
 * errors and the analytics service is never opened directly to the public.
 */

const router = express.Router();

const ANALYTICS_BASE = process.env.ANALYTICS_BASE_URL || 'http://localhost:8001';
const PROXY_TIMEOUT_MS = Number(process.env.ANALYTICS_PROXY_TIMEOUT_MS || 8000);

// The only analytics paths the proxy is allowed to forward.
const DOCUMENTED_PATHS = new Set([
  '/rates',
  '/issuers',
  '/anomalies',
  '/anomalies/reviews',
  '/anomalies/reviews/dismiss',
  '/anomalies/reviews/escalate',
]);

// Review actions are the only paths that accept a request body / non-GET method.
const REVIEW_ACTION_PATHS = new Set([
  '/anomalies/reviews/dismiss',
  '/anomalies/reviews/escalate',
]);

const MAX_REVIEW_BODY_BYTES = 16 * 1024;

function readBoundedJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_REVIEW_BODY_BYTES) {
        fail(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (chunks.length === 0) return resolve(undefined);
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve(undefined);
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(Object.assign(new Error('Invalid JSON body'), { statusCode: 400 }));
      }
    });
    req.on('error', fail);
  });
}

async function handleProxy(req, res) {
  const requested = '/' + (req.params.path || '');
  if (!DOCUMENTED_PATHS.has(requested)) {
    return res.status(400).json({ error: 'Undocumented analytics path' });
  }

  const isReviewAction = REVIEW_ACTION_PATHS.has(requested);
  if (isReviewAction && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!isReviewAction && req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  let timeoutHandle;
  try {
    const init = { method: req.method, signal: undefined };

    if (isReviewAction) {
      const body = await readBoundedJsonBody(req);
      init.headers = { 'content-type': 'application/json' };
      init.body = JSON.stringify(body === undefined ? {} : body);
    }

    const controller = new AbortController();
    timeoutHandle = setTimeout(() => controller.abort(), PROXY_TIMEOUT_MS);
    init.signal = controller.signal;

    const upstream = await fetch(`${ANALYTICS_BASE}/analytics${requested}`, init);

    clearTimeout(timeoutHandle);

    if (!upstream.ok) {
      return res.status(upstream.status).json({ error: 'Analytics service error' });
    }

    const data = await upstream.json();
    res.json(data);
  } catch (err) {
    clearTimeout(timeoutHandle);
    if (err && err.statusCode) {
      return res.status(err.statusCode).json({ error: err.message });
    }
    if (err.name === 'AbortError') {
      return res.status(504).json({ error: 'Analytics request timed out' });
    }
    return res.status(502).json({ error: 'Analytics service unavailable' });
  }
}

router.get('/:path*', handleProxy);
router.post('/:path*', handleProxy);

module.exports = router;
