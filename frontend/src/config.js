/**
 * Centralized frontend configuration.
 *
 * All API callers must import their base URLs from this module so that
 * endpoint configuration lives in exactly one place.
 *
 * Environment variables (Vite):
 *   - VITE_API_BASE_URL        Base URL for the Node API
 *   - VITE_ANALYTICS_BASE_URL  Base URL for the analytics endpoints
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
  verificationBaseUrl: 'http://localhost:3000',
});

const TEST_DEFAULTS = Object.freeze({
  apiBaseUrl: 'http://localhost:3000',
  analyticsBaseUrl: 'http://localhost:3001',
  verificationBaseUrl: 'http://localhost:3000',
});

const PROD_DEFAULTS = Object.freeze({
  apiBaseUrl: '',
  analyticsBaseUrl: '',
  verificationBaseUrl: '',
});

/**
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

const resolvedApiBaseUrl = normalizeBaseUrl(
  readEnv('VITE_API_BASE_URL') || DEFAULTS.apiBaseUrl,
);
const resolvedAnalyticsBaseUrl = normalizeBaseUrl(
  readEnv('VITE_ANALYTICS_BASE_URL') || DEFAULTS.analyticsBaseUrl,
);
const resolvedVerificationBaseUrl = normalizeBaseUrl(
  readEnv('VITE_VERIFICATION_BASE_URL') || DEFAULTS.verificationBaseUrl,
);

validateBaseUrl('VITE_API_BASE_URL', resolvedApiBaseUrl, MODE);
validateBaseUrl('VITE_ANALYTICS_BASE_URL', resolvedAnalyticsBaseUrl, MODE);
validateVerificationBaseUrl('VITE_VERIFICATION_BASE_URL', resolvedVerificationBaseUrl, MODE);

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
 * Base URL for certificate verification pages. PDF and QR exports must use
 * this constant (or the verificationUrl helper) so exported certificates
 * only ever point at allowlisted origins.
 */
export const VERIFICATION_BASE_URL = resolvedVerificationBaseUrl;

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
}

export default {
  API_BASE_URL,
  ANALYTICS_BASE_URL,
  VERIFICATION_BASE_URL,
  apiUrl,
  analyticsUrl,
  verificationUrl,
};