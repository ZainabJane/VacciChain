/**
 * Centralized frontend configuration.
 *
 * All API callers must import their base URLs from this module so that
 * endpoint configuration lives in exactly one place.
 *
 * Environment variables (Vite):
 *   - VITE_API_BASE_URL             Base URL for the Node API
 *   - VITE_ANALYTICS_BASE_URL       Base URL for the analytics endpoints
 *   - VITE_SANDBOX_BASE_URL         Base URL for the sandbox API (optional)
 *   - VITE_SANDBOX_MODE             "true" to target the sandbox by default
 *   - VITE_ANALYTICS_STALE_AFTER_MS Age (ms) after which metrics are stale
 *   - VITE_ANALYTICS_PARTIAL_AFTER_MS Age (ms) after which metrics are partial
 *
 * Defaults are provided for development and test. In production, both
 * variables are required and must not point at localhost; otherwise the
 * module throws at load time so the build/startup fails loudly instead of
 * silently targeting localhost.
 */

const LOCALHOST_PATTERN = /^(https?:\/\/)?(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?(\/|$)/i;

const DEV_DEFAULTS = Object.freeze({
  apiBaseUrl: 'http://localhost:3000',
  analyticsBaseUrl: 'http://localhost:3001',
  sandboxBaseUrl: 'http://localhost:3000/sandbox',
});

const TEST_DEFAULTS = Object.freeze({
  apiBaseUrl: 'http://localhost:3000',
  analyticsBaseUrl: 'http://localhost:3001',
  sandboxBaseUrl: 'http://localhost:3000/sandbox',
});

const PROD_DEFAULTS = Object.freeze({
  apiBaseUrl: '',
  analyticsBaseUrl: '',
  sandboxBaseUrl: '',
});

/**
 * Freshness thresholds (milliseconds) used to classify analytics metrics
 * as fresh, stale, or partial. Kept in one place so every view agrees.
 */
const DEFAULT_FRESHNESS_THRESHOLDS = Object.freeze({
  staleAfterMs: 15 * 60 * 1000,
  partialAfterMs: 60 * 60 * 1000,
});

/**
 * Resolve the environment mode from Vite's import.meta.env.
 * Falls back to "development" when the mode is unavailable.
 */
function resolveMode() {
  const env = import.meta.env || {};
  if (env.PROD) return 'production';
  if (env.MODE === 'test') return 'test';
  if (env.MODE === 'production') return 'production';
  return 'development';
}

function getDefaults(mode) {
  switch (mode) {
    case 'production':
      return PROD_DEFAULTS;
    case 'test':
      return TEST_DEFAULTS;
    default:
      return DEV_DEFAULTS;
  }
}

function readEnv(name) {
  const env = import.meta.env || {};
  const value = env[name];
  return typeof value === 'string' ? value.trim() : '';
}

function readPositiveIntEnv(name, fallback) {
  const raw = readEnv(name);
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(
      `[config] Invalid value for ${name}: "${raw}". Expected a positive number of milliseconds.`,
    );
  }
  return Math.floor(parsed);
}

function readBooleanEnv(name, fallback = false) {
  const raw = readEnv(name).toLowerCase();
  if (!raw) return fallback;
  if (raw === 'true' || raw === '1' || raw === 'yes') return true;
  if (raw === 'false' || raw === '0' || raw === 'no') return false;
  return fallback;
}

/**
 * Normalize a base URL: strip trailing slashes so callers can safely
 * concatenate paths.
 */
function normalizeBaseUrl(value) {
  return value.replace(/\/+$/, '');
}

function isLocalhostUrl(value) {
  return LOCALHOST_PATTERN.test(value);
}

function isValidUrl(value) {
  try {
    // eslint-disable-next-line no-new
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Validate a resolved base URL. Throws in production when the URL is
 * missing, malformed, or points at localhost.
 */
function validateBaseUrl(name, value, mode) {
  const isProduction = mode === 'production';

  if (!value) {
    if (isProduction) {
      throw new Error(
        `[config] Missing required environment variable ${name} in production. ` +
          `Set ${name} to a non-localhost URL before building.`,
      );
    }
    return;
  }

  if (!isValidUrl(value)) {
    throw new Error(
      `[config] Invalid URL for ${name}: "${value}". Expected an absolute URL such as https://api.example.com.`,
    );
  }

  if (isProduction && isLocalhostUrl(value)) {
    throw new Error(
      `[config] ${name} points to localhost ("${value}") in production. ` +
        `Set ${name} to a reachable non-localhost URL before building.`,
    );
  }
}

const MODE = resolveMode();
const DEFAULTS = getDefaults(MODE);

const resolvedApiBaseUrl = normalizeBaseUrl(
  readEnv('VITE_API_BASE_URL') || DEFAULTS.apiBaseUrl,
);
const resolvedAnalyticsBaseUrl = normalizeBaseUrl(
  readEnv('VITE_ANALYTICS_BASE_URL') || DEFAULTS.analyticsBaseUrl,
);
const resolvedSandboxBaseUrl = normalizeBaseUrl(
  readEnv('VITE_SANDBOX_BASE_URL') || DEFAULTS.sandboxBaseUrl,
);

validateBaseUrl('VITE_API_BASE_URL', resolvedApiBaseUrl, MODE);
validateBaseUrl('VITE_ANALYTICS_BASE_URL', resolvedAnalyticsBaseUrl, MODE);
validateBaseUrl('VITE_SANDBOX_BASE_URL', resolvedSandboxBaseUrl, MODE);

const resolvedSandboxMode = readBooleanEnv('VITE_SANDBOX_MODE', false);

const resolvedFreshnessThresholds = Object.freeze({
  staleAfterMs: readPositiveIntEnv(
    'VITE_ANALYTICS_STALE_AFTER_MS',
    DEFAULT_FRESHNESS_THRESHOLDS.staleAfterMs,
  ),
  partialAfterMs: readPositiveIntEnv(
    'VITE_ANALYTICS_PARTIAL_AFTER_MS',
    DEFAULT_FRESHNESS_THRESHOLDS.partialAfterMs,
  ),
});

/**
 * Base URL for the Node API. All Node API callers must use this constant
 * (or the apiUrl helper) instead of hardcoding URLs.
 */
export const API_BASE_URL = resolvedApiBaseUrl;

/**
 * Base URL for the analytics endpoints. All analytics callers must use
 * this constant instead of hardcoding URLs.
 */
export const ANALYTICS_BASE_URL = resolvedAnalyticsBaseUrl;

/**
 * Base URL for the sandbox API. Used by the verifier onboarding and
 * sandbox experience so integrators can exercise synthetic records
 * without production credentials.
 */
export const SANDBOX_BASE_URL = resolvedSandboxBaseUrl;

/**
 * Whether the UI should target the sandbox by default.
 */
export const SANDBOX_MODE = resolvedSandboxMode;

/**
 * Freshness thresholds for analytics provenance indicators.
 * Metrics older than staleAfterMs are marked stale; older than
 * partialAfterMs are marked partial.
 */
export const ANALYTICS_FRESHNESS_THRESHOLDS = resolvedFreshnessThresholds;

/**
 * Build a full URL for the Node API from a relative path.
 *
 * @param {string} path Relative path, e.g. "/users/1" or "users/1".
 * @returns {string} Absolute URL.
 */
export function apiUrl(path = '') {
  const normalizedPath = String(path).replace(/^\/+/, '');
  if (!normalizedPath) return API_BASE_URL;
  return `${API_BASE_URL}/${normalizedPath}`;
}

/**
 * Build a full URL for the analytics endpoints from a relative path.
 *
 * @param {string} path Relative path, e.g. "/events" or "events".
 * @returns {string} Absolute URL.
 */
export function analyticsUrl(path = '') {
  const normalizedPath = String(path).replace(/^\/+/, '');
  if (!normalizedPath) return ANALYTICS_BASE_URL;
  return `${ANALYTICS_BASE_URL}/${normalizedPath}`;
}

/**
 * Build a full URL for the sandbox API from a relative path.
 *
 * @param {string} path Relative path, e.g. "/records" or "records".
 * @returns {string} Absolute URL.
 */
export function sandboxUrl(path = '') {
  const normalizedPath = String(path).replace(/^\/+/, '');
  if (!normalizedPath) return SANDBOX_BASE_URL;
  return `${SANDBOX_BASE_URL}/${normalizedPath}`;
}

/**
 * Classify an analytics metric's freshness from its last-updated time.
 *
 * @param {string|number|Date|null|undefined} lastUpdated
 * @param {{ now?: number, sourceStatus?: string }} [options]
 * @returns {'fresh'|'stale'|'partial'|'unavailable'}
 */
export function classifyAnalyticsFreshness(lastUpdated, options = {}) {
  const { now = Date.now(), sourceStatus } = options;

  if (sourceStatus === 'unavailable' || sourceStatus === 'error') {
    return 'unavailable';
  }

  const timestamp =
    lastUpdated instanceof Date ? lastUpdated.getTime() : new Date(lastUpdated).getTime();

  if (!Number.isFinite(timestamp)) {
    return 'unavailable';
  }

  const ageMs = now - timestamp;
  if (ageMs >= ANALYTICS_FRESHNESS_THRESHOLDS.partialAfterMs) {
    return 'partial';
  }
  if (ageMs >= ANALYTICS_FRESHNESS_THRESHOLDS.staleAfterMs) {
    return 'stale';
  }
  return 'fresh';
}

export default {
  API_BASE_URL,
  ANALYTICS_BASE_URL,
  SANDBOX_BASE_URL,
  SANDBOX_MODE,
  ANALYTICS_FRESHNESS_THRESHOLDS,
  apiUrl,
  analyticsUrl,
  sandboxUrl,
  classifyAnalyticsFreshness,
};