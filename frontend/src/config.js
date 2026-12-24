/**
 * Centralized frontend configuration.
 *
 * All API callers must import their base URLs from this module so that
 * endpoint configuration lives in exactly one place.
 *
 * Environment variables (Vite):
 *   - VITE_API_BASE_URL        Base URL for the Node API
 *   - VITE_ANALYTICS_BASE_URL  Base URL for the analytics endpoints
 *   - VITE_DEMO_MODE           "true" to enable demo (testnet) mode
 *   - VITE_DEMO_API_BASE_URL   Isolated demo API base URL (testnet only)
 *   - VITE_DEMO_API_KEY        Isolated demo credential (never a prod key)
 *
 * Defaults are provided for development and test. In production, both
 * variables are required and must not point at localhost; otherwise the
 * module throws at load time so the build/startup fails loudly instead of
 * silently targeting localhost.
 *
 * Demo mode is a safety feature: demo records are resettable testnet data
 * and must never be confused with production healthcare records. Demo mode
 * therefore refuses to start if it would target mainnet, and requires
 * isolated demo credentials and endpoints.
 */

const LOCALHOST_PATTERN = /^(https?:\/\/)?(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?(\/|$)/i;

/**
 * Hosts that are known to be production/mainnet endpoints. Demo mode must
 * never point at any of these.
 */
const MAINNET_HOST_PATTERN =
  /(^|\.)(mainnet|prod|production|api\.stripe\.com|api\.coinbase\.com|api\.binance\.com)(\.|$)/i;

const DEV_DEFAULTS = Object.freeze({
  apiBaseUrl: 'http://localhost:3000',
  analyticsBaseUrl: 'http://localhost:3001',
});

const TEST_DEFAULTS = Object.freeze({
  apiBaseUrl: 'http://localhost:3000',
  analyticsBaseUrl: 'http://localhost:3001',
});

const PROD_DEFAULTS = Object.freeze({
  apiBaseUrl: '',
  analyticsBaseUrl: '',
});

/**
 * Demo mode defaults. Demo mode is always isolated from production: it
 * defaults to localhost testnet endpoints and never falls back to the
 * production API base URL.
 */
const DEMO_DEFAULTS = Object.freeze({
  apiBaseUrl: 'http://localhost:3000/demo',
  analyticsBaseUrl: 'http://localhost:3001/demo',
});
=======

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

/**
 * Demo mode is enabled explicitly via VITE_DEMO_MODE. It is never enabled
 * implicitly in production builds.
 */
function resolveDemoMode(mode) {
  const flag = readEnv('VITE_DEMO_MODE').toLowerCase();
  const enabled = flag === 'true' || flag === '1';
  if (!enabled) return false;
  if (mode === 'production') {
    throw new Error(
      '[config] VITE_DEMO_MODE is enabled in a production build. ' +
        'Demo mode must use isolated testnet credentials and cannot be enabled in production.',
    );
  }
  return true;
}

function readEnv(name) {
  const env = import.meta.env || {};
  const value = env[name];
  return typeof value === 'string' ? value.trim() : '';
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

function isMainnetUrl(value) {
  try {
    const { hostname } = new URL(value);
    return MAINNET_HOST_PATTERN.test(hostname);
  } catch {
    return false;
  }
}

/**
 * Validate demo-mode configuration. Demo mode must use isolated endpoints
 * and credentials and must never point at mainnet.
 */
function validateDemoConfig({ apiBaseUrl, analyticsBaseUrl, apiKey }) {
  if (!apiBaseUrl) {
    throw new Error(
      '[config] Demo mode requires an isolated demo API endpoint. ' +
        'Set VITE_DEMO_API_BASE_URL (or VITE_API_BASE_URL) to a testnet URL.',
    );
  }

  if (isMainnetUrl(apiBaseUrl)) {
    throw new Error(
      `[config] Demo mode cannot target mainnet ("${apiBaseUrl}"). ` +
        'Point demo mode at an isolated testnet endpoint.',
    );
  }

  if (analyticsBaseUrl && isMainnetUrl(analyticsBaseUrl)) {
    throw new Error(
      `[config] Demo analytics endpoint cannot target mainnet ("${analyticsBaseUrl}"). ` +
        'Point demo mode at an isolated testnet endpoint.',
    );
  }

  if (!apiKey) {
    throw new Error(
      '[config] Demo mode requires an isolated demo credential. ' +
        'Set VITE_DEMO_API_KEY to a testnet-only key; never reuse production credentials.',
    );
  }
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
const DEMO_MODE = resolveDemoMode(MODE);

const resolvedApiBaseUrl = normalizeBaseUrl(
  (DEMO_MODE ? readEnv('VITE_DEMO_API_BASE_URL') : '') ||
    readEnv('VITE_API_BASE_URL') ||
    (DEMO_MODE ? DEMO_DEFAULTS.apiBaseUrl : DEFAULTS.apiBaseUrl),
);
const resolvedAnalyticsBaseUrl = normalizeBaseUrl(
  readEnv('VITE_ANALYTICS_BASE_URL') ||
    (DEMO_MODE ? DEMO_DEFAULTS.analyticsBaseUrl : DEFAULTS.analyticsBaseUrl),
);

validateBaseUrl('VITE_API_BASE_URL', resolvedApiBaseUrl, MODE);
validateBaseUrl('VITE_ANALYTICS_BASE_URL', resolvedAnalyticsBaseUrl, MODE);

if (DEMO_MODE) {
  validateDemoConfig({
    apiBaseUrl: resolvedApiBaseUrl,
    analyticsBaseUrl: resolvedAnalyticsBaseUrl,
    apiKey: readEnv('VITE_DEMO_API_KEY'),
  });
}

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
 * Whether the frontend is running in demo (testnet) mode. UI surfaces must
 * show a demo banner and reset-behavior confirmation when this is true.
 */
export const IS_DEMO_MODE = DEMO_MODE;

/**
 * Human-readable demo banner text. Empty string when not in demo mode.
 */
export const DEMO_BANNER_TEXT = DEMO_MODE
  ? 'DEMO ENVIRONMENT — Test network only. All records are resettable test data and are not production healthcare records.'
  : '';

/**
 * Confirmation text shown before destructive/reset actions in demo mode.
 */
export const DEMO_RESET_CONFIRMATION_TEXT = DEMO_MODE
  ? 'This is a test network demo. Resetting will permanently erase all demo records. Continue?'
  : '';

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

export default {
  API_BASE_URL,
  ANALYTICS_BASE_URL,
  IS_DEMO_MODE,
  DEMO_BANNER_TEXT,
  DEMO_RESET_CONFIRMATION_TEXT,
  apiUrl,
  analyticsUrl,
};