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
const DOCUMENTED_PATHS = new Set(['/rates', '/issuers', '/anomalies']);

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

  const { filters, error } = validateFilters(req.query);
  if (error) {
    return res.status(400).json({ error });
  }

  const upstreamParams = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    upstreamParams.set(key, String(value));
  }

  let timeoutHandle;
  try {
    const controller = new AbortController();
    timeoutHandle = setTimeout(() => controller.abort(), PROXY_TIMEOUT_MS);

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
    if (err.name === 'AbortError') {
      return res.status(504).json({ error: 'Analytics request timed out' });
    }
    return res.status(502).json({ error: 'Analytics service unavailable' });
  }
});

module.exports = router;
