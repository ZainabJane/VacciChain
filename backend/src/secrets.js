import { SecretsManagerClient, GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';

/**
 * Load secrets from AWS Secrets Manager
 * @param {string} secretName - Secret name/ARN in Secrets Manager
 * @returns {Promise<Object>} Parsed secret object
 */
export async function loadSecretsFromAWS(secretName) {
  const client = new SecretsManagerClient({ region: process.env.AWS_REGION || 'us-east-1' });
  
  try {
    const command = new GetSecretValueCommand({ SecretId: secretName });
    const response = await client.send(command);
    
    if (response.SecretString) {
      return JSON.parse(response.SecretString);
    }
    
    throw new Error('Secret does not contain SecretString');
  } catch (error) {
    // Avoid leaking secret values: only surface the error name and a sanitized message.
    const safeMessage = sanitizeErrorMessage(error);
    console.error(`Failed to load secrets from AWS: ${safeMessage}`);
    const wrapped = new Error(`Failed to load secrets from AWS: ${safeMessage}`);
    wrapped.name = 'SecretsLoadError';
    wrapped.code = error?.name || 'SECRETS_LOAD_FAILED';
    throw wrapped;
  }
}

/**
 * Produce a safe, non-sensitive error message.
 * Strips anything that could resemble a secret value from the message.
 * @param {unknown} error
 * @returns {string}
 */
function sanitizeErrorMessage(error) {
  const raw = error && typeof error === 'object' && 'message' in error
    ? String(error.message)
    : String(error);
  // Redact common secret-bearing patterns (key=value, JSON-ish, long tokens).
  return raw
    .replace(/(["']?[A-Za-z0-9_]*(?:secret|token|password|key)[A-Za-z0-9_]*["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,}]+)/gi, '$1[REDACTED]')
    .replace(/\b[A-Za-z0-9/+=]{32,}\b/g, '[REDACTED]');
}

/**
 * Determine whether the current process is running in a demo/reset/teardown context.
 * Demo and disposal flows must never load or reuse production secrets.
 * @returns {boolean}
 */
export function isDemoOrResetContext() {
  const flag = String(process.env.DEMO_MODE || '').toLowerCase();
  const resetFlag = String(process.env.RESET_MODE || '').toLowerCase();
  const teardownFlag = String(process.env.TEARDOWN_MODE || '').toLowerCase();
  return (
    flag === 'true' ||
    flag === '1' ||
    resetFlag === 'true' ||
    resetFlag === '1' ||
    teardownFlag === 'true' ||
    teardownFlag === '1'
  );
}

/**
 * Resolve the environment-scoped secret name so production keys cannot be
 * accidentally loaded by non-production environments (including demo/reset).
 * @param {string} secretName - Base secret name/ARN from configuration
 * @returns {string}
 */
export function resolveScopedSecretName(secretName) {
  const env = String(process.env.NODE_ENV || 'development').toLowerCase();
  const prefix = process.env.SECRETS_ENV_PREFIX || env;
  if (!secretName) return secretName;
  // ARNs are used verbatim; plain names are prefixed with the environment scope.
  if (secretName.startsWith('arn:')) return secretName;
  if (secretName.startsWith(`${prefix}/`)) return secretName;
  return `${prefix}/${secretName}`;
}

/**
 * Guard that blocks production secret usage from demo/reset/teardown flows.
 * @param {string} secretName - Resolved secret name
 * @throws {Error} when a production secret would be loaded in a demo/reset context
 */
export function assertNoProductionSecretInDemo(secretName) {
  if (!isDemoOrResetContext()) return;
  const env = String(process.env.NODE_ENV || 'development').toLowerCase();
  const name = String(secretName || '').toLowerCase();
  const looksProduction =
    env === 'production' ||
    name.includes('prod') ||
    name.startsWith('production/');
  if (looksProduction) {
    const err = new Error(
      'Refusing to load production secrets during demo/reset/teardown flow'
    );
    err.name = 'ProductionSecretGuardError';
    err.code = 'PRODUCTION_SECRET_BLOCKED';
    throw err;
  }
}

/**
 * Load secrets from environment or AWS Secrets Manager
 * Falls back to .env file if AWS is not configured.
 *
 * In production, a failure to load required secrets is fatal (fail-fast) so the
 * service never starts with partial configuration. In other environments the
 * failure is reported via a structured diagnostic and initialization continues.
 *
 * @returns {Promise<{ok: boolean, source: string, error?: {name: string, code: string, message: string}}>}
 */
export async function initializeSecrets() {
  const useAWS = process.env.USE_AWS_SECRETS === 'true';
  const baseSecretName = process.env.AWS_SECRET_NAME;
  const isProduction = process.env.NODE_ENV === 'production';

  if (!useAWS || !baseSecretName) {
    return { ok: true, source: 'environment' };
  }

  const secretName = resolveScopedSecretName(baseSecretName);
  assertNoProductionSecretInDemo(secretName);

  try {
    const secrets = await loadSecretsFromAWS(secretName);
    applySecrets(secrets, { overwrite: false });
    // Never log secret values or names that could reveal secret material.
    console.log('Secrets loaded from AWS Secrets Manager');
    return { ok: true, source: 'aws-secrets-manager' };
  } catch (error) {
    const diagnostic = {
      ok: false,
      source: 'aws-secrets-manager',
      error: {
        name: error?.name || 'SecretsLoadError',
        code: error?.code || 'SECRETS_LOAD_FAILED',
        message: sanitizeErrorMessage(error),
      },
    };

    if (isProduction) {
      // Fail-fast: do not start with partial configuration.
      console.error('Fatal: failed to load required secrets from AWS Secrets Manager', diagnostic.error);
      const fatal = new Error(`Secrets initialization failed: ${diagnostic.error.message}`);
      fatal.name = 'SecretsInitializationError';
      fatal.code = diagnostic.error.code;
      fatal.diagnostic = diagnostic;
      throw fatal;
    }

    console.error('Failed to load secrets from AWS, falling back to environment variables', diagnostic.error);
    return diagnostic;
  }
}

/**
 * Apply a parsed secret object to process.env.
 * @param {Object} secrets
 * @param {{overwrite?: boolean}} [options] - When overwrite is true, rotated values replace existing ones.
 */
function applySecrets(secrets, { overwrite = false } = {}) {
  if (!secrets || typeof secrets !== 'object') return;
  Object.entries(secrets).forEach(([key, value]) => {
    if (value === undefined || value === null) return;
    if (overwrite || !process.env[key]) {
      process.env[key] = String(value);
    }
  });
}

/**
 * Reload secrets from AWS Secrets Manager, overwriting existing values so that
 * rotated credentials take effect without a restart. Never logs secret values.
 * @returns {Promise<{ok: boolean, source: string, reloaded: string[], error?: {name: string, code: string, message: string}}>}
 */
export async function reloadSecrets() {
  const useAWS = process.env.USE_AWS_SECRETS === 'true';
  const secretName = process.env.AWS_SECRET_NAME;
  const isProduction = process.env.NODE_ENV === 'production';

  if (!useAWS || !secretName) {
    return { ok: true, source: 'environment', reloaded: [] };
  }

  try {
    const secrets = await loadSecretsFromAWS(secretName);
    applySecrets(secrets, { overwrite: true });
    const reloaded = Object.keys(secrets || {});
    console.log(`Secrets reloaded from AWS Secrets Manager (${reloaded.length} keys)`);
    return { ok: true, source: 'aws-secrets-manager', reloaded };
  } catch (error) {
    const diagnostic = {
      ok: false,
      source: 'aws-secrets-manager',
      reloaded: [],
      error: {
        name: error?.name || 'SecretsLoadError',
        code: error?.code || 'SECRETS_LOAD_FAILED',
        message: sanitizeErrorMessage(error),
      },
    };

    if (isProduction) {
      console.error('Fatal: failed to reload secrets from AWS Secrets Manager', diagnostic.error);
      const fatal = new Error(`Secrets reload failed: ${diagnostic.error.message}`);
      fatal.name = 'SecretsReloadError';
      fatal.code = diagnostic.error.code;
      fatal.diagnostic = diagnostic;
      throw fatal;
    }

    console.error('Failed to reload secrets from AWS, keeping existing values', diagnostic.error);
    return diagnostic;
  }
}

/**
 * Assert that all required secret keys are present (non-empty) in process.env.
 * Throws a SecretsMissingError listing only key names, never values.
 * @param {string[]} requiredKeys
 */
export function assertRequiredSecrets(requiredKeys = []) {
  const missing = requiredKeys.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    const error = new Error(`Missing required secrets: ${missing.join(', ')}`);
    error.name = 'SecretsMissingError';
    error.code = 'SECRETS_MISSING';
    error.missing = missing;
    throw error;
  }
}

/**
 * Verify that a previously issued secret value is no longer accepted.
 * Used by the rotation drill to confirm old-key invalidation.
 * @param {string} key - Environment variable name
 * @param {string} oldValue - The retired secret value
 * @returns {boolean} true when the old value is no longer active
 */
export function isOldSecretInvalidated(key, oldValue) {
  if (!key || oldValue === undefined || oldValue === null) return true;
  const current = process.env[key];
  return !current || current !== String(oldValue);
}

/**
 * Redact a set of secret values from an arbitrary string (e.g. log lines or artifacts).
 * @param {string} text
 * @param {string[]} secretValues
 * @returns {string}
 */
export function redactSecrets(text, secretValues = []) {
  let out = String(text ?? '');
  for (const value of secretValues) {
    if (typeof value === 'string' && value.length >= 4) {
      out = out.split(value).join('[REDACTED]');
    }
  }
  return sanitizeErrorMessage(out);
}
