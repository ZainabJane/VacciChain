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

// Abuse/resource-exhaustion bounds (#201).
const RATE_LIMIT_WINDOW_MS = Number(process.env.ANALYTICS_RATE_LIMIT_WINDOW_MS || 60000);
const RATE_LIMIT_MAX = Number(process.env.ANALYTICS_RATE_LIMIT_MAX || 60);
const MAX_QUERY_PARAMS = Number(process.env.ANALYTICS_MAX_QUERY_PARAMS || 10);
const MAX_QUERY_VALUE_LENGTH = Number(process.env.ANALYTICS_MAX_QUERY_VALUE_LENGTH || 256);
const MAX_QUERY_STRING_LENGTH = Number(process.env.ANALYTICS_MAX_QUERY_STRING_LENGTH || 1024);
const MAX_CONCURRENT_UPSTREAM = Number(process.env.ANALYTICS_MAX_CONCURRENT_UPSTREAM || 20);

// The only analytics paths the proxy is allowed to forward.
const DOCUMENTED_PATHS = new Set(['/rates', '/issuers', '/anomalies']);

// Simple fixed-window rate limiter keyed by client identity. Authenticated
// callers get a separate, more generous bucket so anonymous bursts cannot
// starve critical authenticated operations.
const buckets = new Map();
let inFlightUpstream = 0;

function clientKey(req) {
  const auth = req.headers.authorization || req.headers['x-api-key'];
  if (auth) {
    return 'auth:' + String(auth).slice(0, 64);
  }
  return 'anon:' + (req.ip || req.socket?.remoteAddress || 'unknown');
}

function isRateLimited(req) {
  const key = clientKey(req);
  const limit = key.startsWith('auth:') ? RATE_LIMIT_MAX * 5 : RATE_LIMIT_MAX;
  const now = Date.now();
  let bucket = buckets.get(key);
  if (!bucket || now - bucket.start >= RATE_LIMIT_WINDOW_MS) {
    bucket = { start: now, count: 0 };
    buckets.set(key, bucket);
  }
  bucket.count += 1;
  if (buckets.size > 10000) {
    for (const [k, b] of buckets) {
      if (now - b.start >= RATE_LIMIT_WINDOW_MS) buckets.delete(k);
    }
  }
  return bucket.count > limit;
}

function validateQuery(req) {
  const raw = req.originalUrl.includes('?') ? req.originalUrl.split('?')[1] : '';
  if (raw.length > MAX_QUERY_STRING_LENGTH) {
    return 'Query string too long';
  }
  const keys = Object.keys(req.query || {});
  if (keys.length > MAX_QUERY_PARAMS) {
    return 'Too many query parameters';
  }
  for (const key of keys) {
    const value = req.query[key];
    const values = Array.isArray(value) ? value : [value];
    if (values.length > MAX_QUERY_PARAMS) {
      return 'Too many values for query parameter';
    }
    for (const v of values) {
      if (typeof v === 'string' && v.length > MAX_QUERY_VALUE_LENGTH) {
        return 'Query parameter value too long';
      }
    }
  }
  return null;
}

router.get('/:path*', async (req, res) => {
  const requested = '/' + (req.params.path || '');
  if (!DOCUMENTED_PATHS.has(requested)) {
    return res.status(400).json({ error: 'Undocumented analytics path' });
  }

  const queryError = validateQuery(req);
  if (queryError) {
    return res.status(400).json({ error: queryError });
  }

  if (isRateLimited(req)) {
    res.set('Retry-After', String(Math.ceil(RATE_LIMIT_WINDOW_MS / 1000)));
    return res.status(429).json({ error: 'Too many analytics requests' });
  }

  if (inFlightUpstream >= MAX_CONCURRENT_UPSTREAM) {
    res.set('Retry-After', '1');
    return res.status(429).json({ error: 'Analytics service busy' });
  }

  inFlightUpstream += 1;
  let timeoutHandle;
=======
  try {
    const controller = new AbortController();
    timeoutHandle = setTimeout(() => controller.abort(), PROXY_TIMEOUT_MS);

    const queryString = req.originalUrl.includes('?')
      ? '?' + req.originalUrl.split('?')[1]
      : '';
    const upstream = await fetch(`${ANALYTICS_BASE}/analytics${requested}${queryString}`, {
      signal: controller.signal,
    });

    clearTimeout(timeoutHandle);

    if (!upstream.ok) {
      return res.status(upstream.status).json({ error: 'Analytics service error' });
    }

    const data = await upstream.json();
    res.json(data);
  } catch (err) {
    clearTimeout(timeoutHandle);
    if (err.name === 'AbortError') {
      return res.status(504).json({ error: 'Analytics request timed out' });
    }
    return res.status(502).json({ error: 'Analytics service unavailable' });
  } finally {
    inFlightUpstream = Math.max(0, inFlightUpstream - 1);
  }
});

module.exports = router;
