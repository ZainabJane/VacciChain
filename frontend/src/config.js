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
  verificationBaseUrl: 'http://localhost:3000',
  sandboxBaseUrl: 'http://localhost:3000/sandbox',
});

const TEST_DEFAULTS = Object.freeze({
  apiBaseUrl: 'http://localhost:3000',
  analyticsBaseUrl: 'http://localhost:3001',
  verificationBaseUrl: 'http://localhost:3000',
  sandboxBaseUrl: 'http://localhost:3000/sandbox',
});

const PROD_DEFAULTS = Object.freeze({
  apiBaseUrl: '',
  analyticsBaseUrl: '',
  verificationBaseUrl: '',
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
 * Demo mode defaults. Demo mode is always isolated from production: it
 * defaults to localhost testnet endpoints and never falls back to the
 * production API base URL.
 */
const DEMO_DEFAULTS = Object.freeze({
  apiBaseUrl: 'http://localhost:3000/demo',
  analyticsBaseUrl: 'http://localhost:3001/demo',
});
 * Allowlisted hosts for certificate verification URLs (used by PDF and QR
 * exports). Only origins whose hostname appears in this list are accepted;
 * arbitrary user-controlled hosts are rejected.
 */
const ALLOWED_VERIFICATION_HOSTS = Object.freeze([
  'localhost',
  '127.0.0.1',
  'verify.example.com',
  'certificates.example.com',
]);

/**
 * Allowlisted path prefixes for certificate verification URLs. Exported
 * certificates must only point at these verification routes.
 */
const ALLOWED_VERIFICATION_PATH_PREFIXES = Object.freeze(['/verify/', '/certificates/']);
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

function isMainnetUrl(value) {
  try {
    const { hostname } = new URL(value);
    return MAINNET_HOST_PATTERN.test(hostname);
  } catch {
    return false;
/**
 * Parse a URL and return its origin, or null when the value is malformed.
 */
function parseOrigin(value) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    return null;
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
 * Validate the verification base URL used for certificate/QR exports.
 * Rejects malformed URLs, non-http(s) protocols, and hosts that are not in
 * the allowlist. In production, localhost is also rejected.
 */
function validateVerificationBaseUrl(name, value, mode) {
  const isProduction = mode === 'production';

  if (!value) {
    if (isProduction) {
      throw new Error(
        `[config] Missing required environment variable ${name} in production. ` +
          `Set ${name} to an allowlisted verification URL before building.`,
      );
    }
    return;
  }

  const origin = parseOrigin(value);
  if (!origin) {
    throw new Error(
      `[config] Invalid URL for ${name}: "${value}". Expected an absolute http(s) URL.`,
    );
  }

  const hostname = new URL(value).hostname.toLowerCase();
  if (!ALLOWED_VERIFICATION_HOSTS.includes(hostname)) {
    throw new Error(
      `[config] ${name} host "${hostname}" is not in the verification allowlist. ` +
        `Allowed hosts: ${ALLOWED_VERIFICATION_HOSTS.join(', ')}.`,
    );
  }

  if (isProduction && isLocalhostUrl(value)) {
    throw new Error(
      `[config] ${name} points to localhost ("${value}") in production. ` +
        `Set ${name} to an allowlisted non-localhost URL before building.`,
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
const resolvedVerificationBaseUrl = normalizeBaseUrl(
  readEnv('VITE_VERIFICATION_BASE_URL') || DEFAULTS.verificationBaseUrl,
);
const resolvedSandboxBaseUrl = normalizeBaseUrl(
  readEnv('VITE_SANDBOX_BASE_URL') || DEFAULTS.sandboxBaseUrl,
);

validateBaseUrl('VITE_API_BASE_URL', resolvedApiBaseUrl, MODE);
validateBaseUrl('VITE_ANALYTICS_BASE_URL', resolvedAnalyticsBaseUrl, MODE);
validateVerificationBaseUrl('VITE_VERIFICATION_BASE_URL', resolvedVerificationBaseUrl, MODE);

if (DEMO_MODE) {
  validateDemoConfig({
    apiBaseUrl: resolvedApiBaseUrl,
    analyticsBaseUrl: resolvedAnalyticsBaseUrl,
    apiKey: readEnv('VITE_DEMO_API_KEY'),
  });
}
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
 * Base URL for certificate verification pages. PDF and QR exports must use
 * this constant (or the verificationUrl helper) so exported certificates
 * only ever point at allowlisted origins.
 */
export const VERIFICATION_BASE_URL = resolvedVerificationBaseUrl;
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
 * Build a trusted verification URL for a certificate identifier.
 *
 * The identifier is encoded and restricted to a safe character set so that
 * exported PDFs and QR codes cannot be redirected to arbitrary hosts or
 * carry injected query parameters. The resulting URL is validated against
 * the verification origin allowlist before being returned.
 *
 * @param {string} certificateId Certificate identifier.
 * @returns {string} Absolute verification URL.
 */
export function verificationUrl(certificateId = '') {
  const rawId = String(certificateId).trim();
  if (!rawId) {
    throw new Error('[config] verificationUrl requires a non-empty certificate id.');
  }
  if (!/^[A-Za-z0-9._-]+$/.test(rawId)) {
    throw new Error(
      `[config] Invalid certificate id "${rawId}". Only letters, digits, ".", "_" and "-" are allowed.`,
    );
  }

  const base = VERIFICATION_BASE_URL;
  if (!base) {
    throw new Error('[config] VERIFICATION_BASE_URL is not configured.');
  }

  const origin = parseOrigin(base);
  if (!origin) {
    throw new Error(`[config] VERIFICATION_BASE_URL is malformed: "${base}".`);
  }
  const hostname = new URL(base).hostname.toLowerCase();
  if (!ALLOWED_VERIFICATION_HOSTS.includes(hostname)) {
    throw new Error(
      `[config] Refusing to build verification URL for untrusted host "${hostname}".`,
    );
  }

  const candidate = `${origin}/verify/${encodeURIComponent(rawId)}`;
  const parsed = new URL(candidate);
  if (parsed.origin !== origin) {
    throw new Error('[config] Refusing to build verification URL with a mismatched origin.');
  }
  return candidate;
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
  IS_DEMO_MODE,
  DEMO_BANNER_TEXT,
  DEMO_RESET_CONFIRMATION_TEXT,
  VERIFICATION_BASE_URL,
  apiUrl,
  analyticsUrl,
  verificationUrl,
  SANDBOX_BASE_URL,
  SANDBOX_MODE,
  ANALYTICS_FRESHNESS_THRESHOLDS,
  apiUrl,
  analyticsUrl,
  sandboxUrl,
  classifyAnalyticsFreshness,
};