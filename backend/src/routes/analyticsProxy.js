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

  const upstream = http.request(options, (upstreamRes) => {
    // Pass through the status code and content-type only — strip any
    // internal headers the analytics service might send.
    res.status(upstreamRes.statusCode || 502);
    res.setHeader(
      'Content-Type',
      upstreamRes.headers['content-type'] || 'application/json',
    );
    upstreamRes.pipe(res, { end: true });
  });

  upstream.setTimeout(UPSTREAM_TIMEOUT_MS, () => {
    upstream.destroy();
    if (!res.headersSent) {
      res.status(504).json({ error: 'Analytics service timed out.' });
    }
  });

  upstream.on('error', (err) => {
    if (!res.headersSent) {
      // Do not expose internal hostnames or OS error codes.
      res.status(502).json({ error: 'Analytics service unavailable.' });
    }
  });

  upstream.end();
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
router.get('/:resource', authMiddleware, (req, res) => {
  const { resource } = req.params;
  const path = `/${resource}`;

  if (!ALLOWED_PATHS.has(path)) {
    return res.status(403).json({
      error: `Analytics path '${resource}' is not supported.`,
      allowed: Array.from(ALLOWED_PATHS).map((p) => p.slice(1)),
    });
  }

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
