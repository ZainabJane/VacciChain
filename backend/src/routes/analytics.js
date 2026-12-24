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

// Bounded filter ranges (#235). Must stay in sync with the UI filters and the
// analytics service so both proxy paths enforce identical constraints.
const ALLOWED_REGIONS = new Set([
  'africa',
  'asia',
  'europe',
  'latin_america',
  'middle_east',
  'north_america',
  'oceania',
  'global',
]);
const MAX_WINDOW_DAYS = 365;
const DEFAULT_WINDOW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

function parseIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  // Reject dates that roll over (e.g. 2024-02-31).
  if (parsed.toISOString().slice(0, 10) !== value) {
    return null;
  }
  return parsed;
}

/**
 * Validates the region and time-window filters. Returns either
 * `{ filters }` with normalized values or `{ error }` describing the problem.
 */
function validateFilters(query) {
  const filters = {};

  if (query.region !== undefined) {
    const region = String(query.region).toLowerCase();
    if (!ALLOWED_REGIONS.has(region)) {
      return { error: 'Invalid region filter' };
    }
    filters.region = region;
  }

  const hasFrom = query.from !== undefined;
  const hasTo = query.to !== undefined;
  if (hasFrom !== hasTo) {
    return { error: 'Both from and to are required for a time window' };
  }

  if (hasFrom && hasTo) {
    const from = parseIsoDate(String(query.from));
    const to = parseIsoDate(String(query.to));
    if (!from || !to) {
      return { error: 'Invalid date format, expected YYYY-MM-DD' };
    }
    if (from > to) {
      return { error: 'from must be on or before to' };
    }
    const spanDays = (to.getTime() - from.getTime()) / DAY_MS;
    if (spanDays > MAX_WINDOW_DAYS) {
      return { error: `Time window must not exceed ${MAX_WINDOW_DAYS} days` };
    }
    filters.from = from.toISOString().slice(0, 10);
    filters.to = to.toISOString().slice(0, 10);
  } else if (query.window_days !== undefined) {
    const days = Number(query.window_days);
    if (!Number.isInteger(days) || days < 1 || days > MAX_WINDOW_DAYS) {
      return { error: `window_days must be an integer between 1 and ${MAX_WINDOW_DAYS}` };
    }
    filters.window_days = days;
  } else {
    filters.window_days = DEFAULT_WINDOW_DAYS;
  }

  return { filters };
}

router.get('/:path*', async (req, res) => {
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
  const { filters, error } = validateFilters(req.query);
  if (error) {
    return res.status(400).json({ error });
  }

  const upstreamParams = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    upstreamParams.set(key, String(value));
  }

  let timeoutHandle;
=======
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
    const queryString = req.originalUrl.includes('?')
      ? '?' + req.originalUrl.split('?')[1]
      : '';
    const upstream = await fetch(`${ANALYTICS_BASE}/analytics${requested}${queryString}`, {
      signal: controller.signal,
    });
    const upstream = await fetch(
      `${ANALYTICS_BASE}/analytics${requested}?${upstreamParams.toString()}`,
      {
        signal: controller.signal,
      }
    );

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
  } finally {
    inFlightUpstream = Math.max(0, inFlightUpstream - 1);
  }
}

router.get('/:path*', handleProxy);
router.post('/:path*', handleProxy);

module.exports = router;
