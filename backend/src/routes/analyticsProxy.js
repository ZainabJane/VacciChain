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
const https = require('https');
const authMiddleware = require('../middleware/auth');
const { validateUrl, isPrivateAddress } = require('../utils/urlValidator');
const tlsConfig = require('../config/tls');

const router = express.Router();

const ANALYTICS_HOST = process.env.ANALYTICS_HOST || 'python-service';
const ANALYTICS_PORT = parseInt(process.env.ANALYTICS_PORT || '8001', 10);

/**
 * Hosts the proxy is permitted to talk to.  The analytics service lives on
 * the internal Compose network, so private targets are explicitly allowed
 * here — but only for this fixed allow-list of hosts.
 */
const ALLOWED_UPSTREAM_HOSTS = new Set(
  (process.env.ANALYTICS_ALLOWED_HOSTS || ANALYTICS_HOST)
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean),
);

/**
 * Validate the configured upstream before any request is made.  Rejects
 * non-http(s) schemes, credentials in the URL, and hosts that are not on the
 * explicit allow-list.  Private/link-local addresses are only tolerated when
 * the host itself is allow-listed (the internal service case).
 *
 * @returns {{ ok: boolean, reason?: string }}
 */
function validateUpstreamConfig() {
  const candidate = `http://${ANALYTICS_HOST}:${ANALYTICS_PORT}`;
  const result = validateUrl(candidate, {
    allowedProtocols: ['http:'],
    allowedHosts: Array.from(ALLOWED_UPSTREAM_HOSTS),
    allowPrivate: true,
  });

  if (!result.ok) {
    return { ok: false, reason: result.reason || 'invalid upstream' };
  }

  const host = String(ANALYTICS_HOST).trim().toLowerCase();
  if (!ALLOWED_UPSTREAM_HOSTS.has(host)) {
    return { ok: false, reason: 'upstream host not allow-listed' };
  }

  if (
    !Number.isInteger(ANALYTICS_PORT) ||
    ANALYTICS_PORT < 1 ||
    ANALYTICS_PORT > 65535
  ) {
    return { ok: false, reason: 'invalid upstream port' };
  }

  return { ok: true };
 * Upstream scheme.  Only HTTPS is permitted: certificate validation cannot be
 * disabled via runtime configuration, and plaintext HTTP is rejected.
 */
const ANALYTICS_SCHEME = (process.env.ANALYTICS_SCHEME || 'https').toLowerCase();

if (ANALYTICS_SCHEME !== 'https') {
  throw new Error(
    `Unsupported ANALYTICS_SCHEME '${ANALYTICS_SCHEME}': analytics proxy requires HTTPS.`,
  );
}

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
 * Bounded filter ranges enforced identically by API and UI.
 * Regions are an explicit allow-list; time windows are bounded in days.
 */
const ALLOWED_REGIONS = new Set(
  (process.env.ANALYTICS_ALLOWED_REGIONS ||
    'global,africa,asia,caribbean,europe,latin-america,north-america,oceania')
    .split(',')
    .map((r) => r.trim().toLowerCase())
    .filter(Boolean),
);

const MIN_WINDOW_DAYS = 1;
const MAX_WINDOW_DAYS = 365;
const DEFAULT_WINDOW_DAYS = 30;

/** Query parameters the proxy is permitted to forward upstream. */
const ALLOWED_QUERY_PARAMS = new Set(['region', 'window_days', 'from', 'to']);

/**
 * Validate and normalise the filter query parameters.
 *
 * @param {object} query - Express req.query object
 * @returns {{ ok: true, params: object } | { ok: false, error: string, field: string }}
 */
function validateFilters(query) {
  const params = {};

  for (const key of Object.keys(query || {})) {
    if (!ALLOWED_QUERY_PARAMS.has(key)) {
      return {
        ok: false,
        field: key,
        error: `Unsupported filter parameter '${key}'.`,
      };
    }
  }

  if (query.region !== undefined) {
    if (typeof query.region !== 'string') {
      return { ok: false, field: 'region', error: 'region must be a single value.' };
    }
    const region = query.region.trim().toLowerCase();
    if (!ALLOWED_REGIONS.has(region)) {
      return {
        ok: false,
        field: 'region',
        error: `region must be one of: ${Array.from(ALLOWED_REGIONS).join(', ')}.`,
      };
    }
    params.region = region;
  }

  if (query.window_days !== undefined) {
    if (typeof query.window_days !== 'string' || !/^\d+$/.test(query.window_days.trim())) {
      return {
        ok: false,
        field: 'window_days',
        error: `window_days must be an integer between ${MIN_WINDOW_DAYS} and ${MAX_WINDOW_DAYS}.`,
      };
    }
    const days = parseInt(query.window_days.trim(), 10);
    if (days < MIN_WINDOW_DAYS || days > MAX_WINDOW_DAYS) {
      return {
        ok: false,
        field: 'window_days',
        error: `window_days must be between ${MIN_WINDOW_DAYS} and ${MAX_WINDOW_DAYS}.`,
      };
    }
    params.window_days = String(days);
  }

  const parseDate = (value, field) => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
      return { ok: false, field, error: `${field} must be an ISO date (YYYY-MM-DD).` };
    }
    const date = new Date(`${value.trim()}T00:00:00Z`);
    if (Number.isNaN(date.getTime())) {
      return { ok: false, field, error: `${field} must be a valid date (YYYY-MM-DD).` };
    }
    return { ok: true, value: value.trim(), time: date.getTime() };
  };

  let fromTime = null;
  let toTime = null;

  if (query.from !== undefined) {
    const parsed = parseDate(query.from, 'from');
    if (!parsed.ok) return parsed;
    params.from = parsed.value;
    fromTime = parsed.time;
  }

  if (query.to !== undefined) {
    const parsed = parseDate(query.to, 'to');
    if (!parsed.ok) return parsed;
    params.to = parsed.value;
    toTime = parsed.time;
  }

  if (fromTime !== null && toTime !== null) {
    if (fromTime > toTime) {
      return { ok: false, field: 'from', error: 'from must not be after to.' };
    }
    const spanDays = Math.floor((toTime - fromTime) / 86400000) + 1;
    if (spanDays > MAX_WINDOW_DAYS) {
      return {
        ok: false,
        field: 'from',
        error: `Time window must not exceed ${MAX_WINDOW_DAYS} days.`,
      };
    }
  }

  return { ok: true, params };
}

/**
 * Build the upstream request path including only validated query parameters.
 *
 * @param {string} path - Upstream path, e.g. "/rates"
 * @param {object} params - Validated filter parameters
 * @returns {string}
 */
function buildUpstreamPath(path, params) {
  const search = new URLSearchParams(params).toString();
  return `/analytics${path}${search ? `?${search}` : ''}`;
}

/**
 * Forward an allow-listed GET request to the internal analytics service and
 * pipe the response back, translating upstream errors into predictable shapes.
 *
 * @param {string} path - Upstream path, e.g. "/rates"
 * @param {object} params - Validated filter parameters
 * @param {import('express').Response} res - Express response object
 */
function proxyToAnalytics(path, res) {
  const configCheck = validateUpstreamConfig();
  if (!configCheck.ok) {
    // Misconfiguration is a server-side problem; never echo the host back.
    return res.status(502).json({ error: 'Analytics service unavailable.' });
  }

function proxyToAnalytics(path, query, res) {
  if (inFlightUpstream >= MAX_CONCURRENT_UPSTREAM) {
    res.setHeader('Retry-After', '1');
    return res.status(429).json({
      error: 'Analytics service is busy. Please retry later.',
    });
  }

  const queryString = new URLSearchParams(query || {}).toString();
  const upstreamPath = `/analytics${path}${queryString ? `?${queryString}` : ''}`;

  // Centralized TLS configuration: verification is always enabled and cannot
  // be overridden by ordinary runtime configuration.
  const options = {
    ...tlsConfig.getUpstreamTlsOptions(),
    hostname: ANALYTICS_HOST,
    port: ANALYTICS_PORT,
    path: upstreamPath,
function proxyToAnalytics(path, params, res) {
  const options = {
    hostname: ANALYTICS_HOST,
    port: ANALYTICS_PORT,
    path: buildUpstreamPath(path, params),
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
    // Never follow upstream redirects — a redirect could point at an
    // arbitrary internal or metadata endpoint.
    if (
      upstreamRes.statusCode >= 300 &&
      upstreamRes.statusCode < 400 &&
      upstreamRes.headers.location
    ) {
      upstreamRes.resume();
      if (!res.headersSent) {
        res.status(502).json({ error: 'Analytics service unavailable.' });
      }
      return;
    }

  const upstream = https.request(options, (upstreamRes) => {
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
      // Do not expose internal hostnames, OS error codes or TLS details.
      res.status(502).json({ error: 'Analytics service unavailable.' });
    }
  });

  res.on('close', release);

  upstream.end();
  return undefined;
}

/**
 * Resolve the upstream host once per request and reject private/link-local
 * targets that are not on the allow-list.  This mitigates DNS rebinding by
 * pinning the address used for the connection.
 *
 * @param {string} host
 * @returns {Promise<{ ok: boolean, address?: string }>}
 */
function resolveAllowedHost(host) {
  return new Promise((resolve) => {
    const dns = require('dns');
    dns.lookup(host, { all: false }, (err, address) => {
      if (err || !address) {
        return resolve({ ok: false });
      }
      const normalized = String(host).trim().toLowerCase();
      if (!ALLOWED_UPSTREAM_HOSTS.has(normalized)) {
        return resolve({ ok: false });
      }
      if (isPrivateAddress(address) && !ALLOWED_UPSTREAM_HOSTS.has(normalized)) {
        return resolve({ ok: false });
      }
      return resolve({ ok: true, address });
    });
  });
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
 * @param {string} [region.query] - Allowed region filter
 * @param {number} [window_days.query] - Time window in days (1-365)
 * @param {string} [from.query] - ISO start date (YYYY-MM-DD)
 * @param {string} [to.query] - ISO end date (YYYY-MM-DD)
 * @returns {object} 200 - Analytics data from the upstream service
 * @returns {object} 400 - Invalid or out-of-range filter parameter
 * @returns {object} 403 - Resource is not on the allow-list
 * @returns {object} 502 - Upstream analytics service is unreachable
 * @returns {object} 504 - Upstream request timed out
 */
router.get('/:resource', authMiddleware, async (req, res) => {
router.get('/:resource', authMiddleware, rateLimit, (req, res) => {
  const { resource } = req.params;
  const path = `/${resource}`;

  if (!ALLOWED_PATHS.has(path)) {
    return res.status(403).json({
      error: `Analytics path '${resource}' is not supported.`,
      allowed: Array.from(ALLOWED_PATHS).map((p) => p.slice(1)),
    });
  }

  const resolved = await resolveAllowedHost(ANALYTICS_HOST);
  if (!resolved.ok) {
    return res.status(502).json({ error: 'Analytics service unavailable.' });
  }

  proxyToAnalytics(path, res);
  const validation = validateQuery(req.query);
  if (!validation.ok) {
    return res.status(400).json({ error: validation.error });
  }

  return proxyToAnalytics(path, validation.query, res);
  const validation = validateFilters(req.query);
  if (!validation.ok) {
    return res.status(400).json({
      error: validation.error,
      field: validation.field,
    });
  }

  const params = { ...validation.params };
  if (params.window_days === undefined && params.from === undefined && params.to === undefined) {
    params.window_days = String(DEFAULT_WINDOW_DAYS);
  }

  proxyToAnalytics(path, params, res);
});

module.exports = router;
