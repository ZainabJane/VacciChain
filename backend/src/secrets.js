import { SecretsManagerClient, GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';
import { KEY_INVENTORY, validateKeyInventory } from './keyInventory.js';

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
 * Determine the deployment environment used to validate key material.
 * @returns {'production'|'testnet'|'development'}
 */
function resolveKeyEnvironment() {
  if (process.env.NODE_ENV === 'production') {
    return 'production';
  }
  if (process.env.STELLAR_NETWORK === 'testnet' || process.env.NODE_ENV === 'test') {
    return 'testnet';
  }
  return 'development';
}

/**
 * Validate loaded secrets against the key inventory before they are applied.
 * Rejects keys tagged for the wrong environment (e.g. testnet keys in
 * production) and secret sets that reuse the same key across roles.
 * Never includes secret values in the returned violations.
 *
 * @param {Object} secrets - Parsed secret object from the secret store
 * @param {string} environment - Target environment
 * @returns {Array<{code: string, message: string}>} List of violations
 */
export function validateSecretsAgainstInventory(secrets, environment) {
  const violations = [];
  if (!secrets || typeof secrets !== 'object') {
    return [{ code: 'INVALID_SECRET_PAYLOAD', message: 'Secret payload is not an object' }];
  }

  const seenValues = new Map();

  for (const entry of KEY_INVENTORY) {
    const envVar = entry.envVar;
    const value = secrets[envVar];
    if (value === undefined || value === null || value === '') {
      continue;
    }

    if (entry.environment !== environment && entry.environment !== 'any') {
      violations.push({
        code: 'WRONG_ENVIRONMENT_KEY',
        message: `Secret ${envVar} is tagged for ${entry.environment} but loaded in ${environment}`,
      });
    }

    if (typeof value === 'string') {
      const previousRole = seenValues.get(value);
      if (previousRole && previousRole !== entry.role) {
        violations.push({
          code: 'REUSED_KEY_ACROSS_ROLES',
          message: `Secret ${envVar} (role ${entry.role}) reuses the same key as role ${previousRole}`,
        });
      } else {
        seenValues.set(value, entry.role);
      }
    }
  }

  // Also run the inventory-level checks (e.g. duplicate role assignments).
  const inventoryViolations = validateKeyInventory(environment);
  for (const v of inventoryViolations) {
    violations.push({ code: v.code, message: v.message });
  }

  return violations;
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
  const secretName = process.env.AWS_SECRET_NAME;
  const isProduction = process.env.NODE_ENV === 'production';

  if (!useAWS || !secretName) {
    return { ok: true, source: 'environment' };
  }

  try {
    const secrets = await loadSecretsFromAWS(secretName);

    const environment = resolveKeyEnvironment();
    const violations = validateSecretsAgainstInventory(secrets, environment);
    if (violations.length > 0) {
      const inventoryError = new Error(
        `Secret validation failed: ${violations.map((v) => v.code).join(', ')}`
      );
      inventoryError.name = 'SecretsValidationError';
      inventoryError.code = violations[0].code;
      inventoryError.violations = violations;
      throw inventoryError;
    }

    Object.entries(secrets).forEach(([key, value]) => {
      if (!process.env[key]) {
        process.env[key] = value;
      }
    });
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
