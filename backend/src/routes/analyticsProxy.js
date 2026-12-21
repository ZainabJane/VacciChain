/**
 * Analytics proxy route — /v1/analytics/*
 *
 * Forwards requests to the internal Python analytics service for a fixed
 * allow-list of paths.  The analytics service is never reachable directly
 * from outside the Compose network; this Express route is the only
 * production-facing entry point.
 *
 * Allowed paths: /rates  /issuers  /anomalies
 *
 * Design decisions:
 * - Allow-list (not block-list) so new analytics endpoints are opt-in.
 * - Short, explicit timeouts to avoid hanging requests.
 * - Errors from the upstream are translated to predictable shapes before
 *   they reach the caller, so internal service details are not leaked.
 */

const express = require('express');
const http = require('http');
const authMiddleware = require('../middleware/auth');

const router = express.Router();

const ANALYTICS_HOST = process.env.ANALYTICS_HOST || 'python-service';
const ANALYTICS_PORT = parseInt(process.env.ANALYTICS_PORT || '8001', 10);

/** Paths the proxy is permitted to forward (without the /analytics prefix). */
const ALLOWED_PATHS = new Set(['/rates', '/issuers', '/anomalies']);

/** Timeout (ms) for the upstream request. */
const UPSTREAM_TIMEOUT_MS = parseInt(
  process.env.ANALYTICS_PROXY_TIMEOUT_MS || '8000',
  10,
);

/** Maximum number of query parameters accepted on a proxied request. */
const MAX_QUERY_PARAMS = parseInt(
  process.env.ANALYTICS_PROXY_MAX_QUERY_PARAMS || '10',
  10,
);

/** Maximum length of a single query parameter value. */
const MAX_QUERY_VALUE_LENGTH = parseInt(
  process.env.ANALYTICS_PROXY_MAX_QUERY_VALUE_LENGTH || '128',
  10,
);

/** Maximum number of concurrent in-flight upstream requests. */
const MAX_CONCURRENT_UPSTREAM = parseInt(
  process.env.ANALYTICS_PROXY_MAX_CONCURRENT || '20',
  10,
);

/** Per-client request budget for the analytics proxy. */
const RATE_LIMIT_WINDOW_MS = parseInt(
  process.env.ANALYTICS_PROXY_RATE_WINDOW_MS || '60000',
  10,
);
const RATE_LIMIT_MAX = parseInt(
  process.env.ANALYTICS_PROXY_RATE_MAX || '60',
  10,
);

/** Query parameters that are safe to forward upstream. */
const ALLOWED_QUERY_PARAMS = new Set(['limit', 'offset', 'window', 'since', 'until']);

/** Simple in-process fixed-window rate limiter keyed by client identity. */
const rateBuckets = new Map();
let inFlightUpstream = 0;

function getClientKey(req) {
  if (req.user && (req.user.id || req.user.sub)) {
    return `user:${req.user.id || req.user.sub}`;
  }
  return `ip:${req.ip || (req.socket && req.socket.remoteAddress) || 'unknown'}`;
}

function rateLimit(req, res, next) {
  const now = Date.now();
  const key = getClientKey(req);
  let bucket = rateBuckets.get(key);

  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };
    rateBuckets.set(key, bucket);
  }

  bucket.count += 1;

  if (bucket.count > RATE_LIMIT_MAX) {
    const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    res.setHeader('Retry-After', String(retryAfter));
    return res.status(429).json({
      error: 'Too many analytics requests. Please retry later.',
    });
  }

  // Opportunistically prune expired buckets to bound memory usage.
  if (rateBuckets.size > 1000) {
    for (const [k, b] of rateBuckets) {
      if (now >= b.resetAt) rateBuckets.delete(k);
    }
  }

  return next();
}

/**
 * Validate and normalise query parameters before forwarding upstream.
 * Returns { ok: true, query } or { ok: false, error }.
 */
function validateQuery(query) {
  const entries = Object.entries(query || {});
  if (entries.length > MAX_QUERY_PARAMS) {
    return { ok: false, error: 'Too many query parameters.' };
  }

  const safe = {};
  for (const [key, value] of entries) {
    if (!ALLOWED_QUERY_PARAMS.has(key)) {
      return { ok: false, error: `Query parameter '${key}' is not supported.` };
    }
    if (Array.isArray(value)) {
      return { ok: false, error: `Query parameter '${key}' must be a single value.` };
    }
    const str = String(value);
    if (str.length > MAX_QUERY_VALUE_LENGTH) {
      return { ok: false, error: `Query parameter '${key}' is too long.` };
    }
    safe[key] = str;
  }

  return { ok: true, query: safe };
}

/**
 * Forward an allow-listed GET request to the internal analytics service and
 * pipe the response back, translating upstream errors into predictable shapes.
 *
 * @param {string} path - Upstream path, e.g. "/rates"
 * @param {import('express').Response} res - Express response object
 */
function proxyToAnalytics(path, query, res) {
  if (inFlightUpstream >= MAX_CONCURRENT_UPSTREAM) {
    res.setHeader('Retry-After', '1');
    return res.status(429).json({
      error: 'Analytics service is busy. Please retry later.',
    });
  }

  const queryString = new URLSearchParams(query || {}).toString();
  const upstreamPath = `/analytics${path}${queryString ? `?${queryString}` : ''}`;

  const options = {
    hostname: ANALYTICS_HOST,
    port: ANALYTICS_PORT,
    path: upstreamPath,
    method: 'GET',
    headers: {
      Accept: 'application/json',
    },
  };

  inFlightUpstream += 1;
  let released = false;
  const release = () => {
    if (!released) {
      released = true;
      inFlightUpstream = Math.max(0, inFlightUpstream - 1);
    }
  };

  const upstream = http.request(options, (upstreamRes) => {
    // Pass through the status code and content-type only — strip any
    // internal headers the analytics service might send.
    res.status(upstreamRes.statusCode || 502);
    res.setHeader(
      'Content-Type',
      upstreamRes.headers['content-type'] || 'application/json',
    );
    upstreamRes.on('end', release);
    upstreamRes.on('error', release);
    upstreamRes.pipe(res, { end: true });
  });

  upstream.setTimeout(UPSTREAM_TIMEOUT_MS, () => {
    upstream.destroy();
    release();
    if (!res.headersSent) {
      res.status(504).json({ error: 'Analytics service timed out.' });
    }
  });

  upstream.on('error', (err) => {
    release();
    if (!res.headersSent) {
      // Do not expose internal hostnames or OS error codes.
      res.status(502).json({ error: 'Analytics service unavailable.' });
    }
  });

  res.on('close', release);

  upstream.end();
  return undefined;
}

/**
 * GET /v1/analytics/:resource
 *
 * Requires a valid JWT (admin or issuer role).  Forwards the request to the
 * internal analytics service for allow-listed resources.
 *
 * @route GET /v1/analytics/:resource
 * @security BearerAuth
 * @param {string} resource.path.required - One of: rates, issuers, anomalies
 * @returns {object} 200 - Analytics data from the upstream service
 * @returns {object} 403 - Resource is not on the allow-list
 * @returns {object} 502 - Upstream analytics service is unreachable
 * @returns {object} 504 - Upstream request timed out
 */
router.get('/:resource', authMiddleware, rateLimit, (req, res) => {
  const { resource } = req.params;
  const path = `/${resource}`;

  if (!ALLOWED_PATHS.has(path)) {
    return res.status(403).json({
      error: `Analytics path '${resource}' is not supported.`,
      allowed: Array.from(ALLOWED_PATHS).map((p) => p.slice(1)),
    });
  }

  const validation = validateQuery(req.query);
  if (!validation.ok) {
    return res.status(400).json({ error: validation.error });
  }

  return proxyToAnalytics(path, validation.query, res);
});

module.exports = router;
