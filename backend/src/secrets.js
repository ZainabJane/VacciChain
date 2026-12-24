import { SecretsManagerClient, GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';
import {
  KMSClient,
  DescribeKeyCommand,
  GetPublicKeyCommand,
  SignCommand,
} from '@aws-sdk/client-kms';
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
    const loaded = await loadSecretsFromAWS(secretName);
    const secrets = isManagedSigningEnabled() ? stripSigningSecrets(loaded) : loaded;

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

    if (!secrets || typeof secrets !== 'object' || Array.isArray(secrets)) {
      const invalid = new Error('Secret payload is not a JSON object');
      invalid.name = 'SecretsLoadError';
      invalid.code = 'SECRETS_INVALID_PAYLOAD';
      throw invalid;
    }
    Object.entries(secrets).forEach(([key, value]) => {
      if (value === undefined || value === null) {
        return;
      }
      if (!process.env[key]) {
        process.env[key] = String(value);
      }
    });
    // Never log secret names or values; only the source and count.
    console.log(`Secrets loaded from AWS Secrets Manager (${Object.keys(secrets).length} entries)`);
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

    // Non-production: fall back to environment variables, but only if the
    // required auth configuration is already present. Otherwise fail loudly
    // rather than starting with an unusable auth setup.
    const requiredKeys = ['JWT_SECRET', 'SEP10_SERVER_SIGNING_KEY'];
    const missing = requiredKeys.filter((key) => !process.env[key]);
    if (missing.length > 0) {
      const fatal = new Error(
        `Secrets initialization failed and required environment variables are missing: ${missing.join(', ')}`
      );
      fatal.name = 'SecretsInitializationError';
      fatal.code = diagnostic.error.code;
      fatal.diagnostic = diagnostic;
      console.error('Fatal: secrets unavailable and required environment variables missing', {
        code: diagnostic.error.code,
        missing,
      });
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
 * Names of environment variables that hold long-lived signing material.
 * These must never be populated from Secrets Manager into the task
 * environment when managed (KMS) signing is enabled.
 */
export const SIGNING_SECRET_ENV_VARS = Object.freeze([
  'SIGNING_PRIVATE_KEY',
  'SIGNER_PRIVATE_KEY',
  'WALLET_PRIVATE_KEY',
  'DEPLOYER_PRIVATE_KEY',
]);

/**
 * Load signing key metadata from AWS KMS.
 *
 * The private key never leaves KMS: only non-sensitive metadata (key id, ARN,
 * algorithm, key spec, enabled state) is returned. This replaces exporting a
 * raw signing key into task environment variables.
 *
 * @param {string} [keyId] - KMS key id/ARN (defaults to process.env.KMS_SIGNING_KEY_ID)
 * @returns {Promise<{keyId: string, keyArn: string, keySpec: string, signingAlgorithms: string[], enabled: boolean}>}
 */
export async function loadSigningKeyConfig(keyId = process.env.KMS_SIGNING_KEY_ID) {
  if (!keyId) {
    const err = new Error('KMS signing key id is not configured (KMS_SIGNING_KEY_ID)');
    err.name = 'SigningKeyConfigError';
    err.code = 'KMS_SIGNING_KEY_NOT_CONFIGURED';
    throw err;
  }

  const client = new KMSClient({ region: process.env.AWS_REGION || 'us-east-1' });

  try {
    const response = await client.send(new DescribeKeyCommand({ KeyId: keyId }));
    const metadata = response?.KeyMetadata;
    if (!metadata) {
      throw new Error('KMS DescribeKey returned no key metadata');
    }

    return {
      keyId: metadata.KeyId,
      keyArn: metadata.Arn,
      keySpec: metadata.KeySpec,
      signingAlgorithms: Array.isArray(metadata.SigningAlgorithms)
        ? [...metadata.SigningAlgorithms]
        : [],
      enabled: metadata.Enabled !== false,
    };
  } catch (error) {
    const safeMessage = sanitizeErrorMessage(error);
    console.error(`Failed to load signing key config from AWS KMS: ${safeMessage}`);
    const wrapped = new Error(`Failed to load signing key config from AWS KMS: ${safeMessage}`);
    wrapped.name = 'SigningKeyConfigError';
    wrapped.code = error?.name || 'KMS_SIGNING_KEY_LOAD_FAILED';
    throw wrapped;
  }
}

/**
 * Retrieve the public key for a KMS signing key (safe to expose; used for
 * verification and address derivation). The private key is never exported.
 *
 * @param {string} [keyId]
 * @returns {Promise<{keyId: string, publicKey: Uint8Array, keySpec: string, signingAlgorithms: string[]}>}
 */
export async function getSigningPublicKey(keyId = process.env.KMS_SIGNING_KEY_ID) {
  if (!keyId) {
    const err = new Error('KMS signing key id is not configured (KMS_SIGNING_KEY_ID)');
    err.name = 'SigningKeyConfigError';
    err.code = 'KMS_SIGNING_KEY_NOT_CONFIGURED';
    throw err;
  }

  const client = new KMSClient({ region: process.env.AWS_REGION || 'us-east-1' });

  try {
    const response = await client.send(new GetPublicKeyCommand({ KeyId: keyId }));
    if (!response?.PublicKey) {
      throw new Error('KMS GetPublicKey returned no public key');
    }
    return {
      keyId: response.KeyId || keyId,
      publicKey: response.PublicKey,
      keySpec: response.KeySpec,
      signingAlgorithms: Array.isArray(response.SigningAlgorithms)
        ? [...response.SigningAlgorithms]
        : [],
    };
  } catch (error) {
    const safeMessage = sanitizeErrorMessage(error);
    console.error(`Failed to fetch signing public key from AWS KMS: ${safeMessage}`);
    const wrapped = new Error(`Failed to fetch signing public key from AWS KMS: ${safeMessage}`);
    wrapped.name = 'SigningKeyConfigError';
    wrapped.code = error?.name || 'KMS_SIGNING_PUBLIC_KEY_LOAD_FAILED';
    throw wrapped;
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
 * Build a KMS-backed signer. Signing happens inside KMS; the private key is
 * never exported into the task environment. Each call records an auditable
 * authorization entry (key id, algorithm, digest length, timestamp) without
 * any secret material.
 *
 * @param {Object} [options]
 * @param {string} [options.keyId] - KMS key id/ARN
 * @param {string} [options.signingAlgorithm] - e.g. 'ECDSA_SHA_256'
 * @param {(entry: Object) => void} [options.onAudit] - optional audit sink
 * @returns {Promise<{keyId: string, keyArn: string, signingAlgorithm: string, sign: (digest: Uint8Array) => Promise<Uint8Array>}>}
 */
export async function getSigner(options = {}) {
  const keyId = options.keyId || process.env.KMS_SIGNING_KEY_ID;
  const config = await loadSigningKeyConfig(keyId);

  if (!config.enabled) {
    const err = new Error('KMS signing key is disabled');
    err.name = 'SigningKeyConfigError';
    err.code = 'KMS_SIGNING_KEY_DISABLED';
    throw err;
  }

  const signingAlgorithm =
    options.signingAlgorithm ||
    process.env.KMS_SIGNING_ALGORITHM ||
    config.signingAlgorithms[0];

  if (!signingAlgorithm) {
    const err = new Error('No signing algorithm available for KMS key');
    err.name = 'SigningKeyConfigError';
    err.code = 'KMS_SIGNING_ALGORITHM_NOT_CONFIGURED';
    throw err;
  }

  const client = new KMSClient({ region: process.env.AWS_REGION || 'us-east-1' });
  const auditSink = typeof options.onAudit === 'function' ? options.onAudit : null;

  return {
    keyId: config.keyId,
    keyArn: config.keyArn,
    signingAlgorithm,
    async sign(digest) {
      if (!(digest instanceof Uint8Array) || digest.length === 0) {
        const err = new Error('Signing digest must be a non-empty Uint8Array');
        err.name = 'SigningError';
        err.code = 'INVALID_SIGNING_DIGEST';
        throw err;
      }

      const auditEntry = {
        event: 'kms.sign.authorized',
        keyId: config.keyId,
        keyArn: config.keyArn,
        signingAlgorithm,
        digestLength: digest.length,
        timestamp: new Date().toISOString(),
      };
      if (auditSink) {
        auditSink(auditEntry);
      } else {
        console.log(JSON.stringify(auditEntry));
      }

      try {
        const response = await client.send(
          new SignCommand({
            KeyId: config.keyId,
            Message: digest,
            MessageType: 'DIGEST',
            SigningAlgorithm: signingAlgorithm,
          })
        );
        if (!response?.Signature) {
          throw new Error('KMS Sign returned no signature');
        }
        return response.Signature;
      } catch (error) {
        const safeMessage = sanitizeErrorMessage(error);
        console.error(`Failed to sign with AWS KMS: ${safeMessage}`);
        const wrapped = new Error(`Failed to sign with AWS KMS: ${safeMessage}`);
        wrapped.name = 'SigningError';
        wrapped.code = error?.name || 'KMS_SIGN_FAILED';
        throw wrapped;
      }
    },
  };
}

/**
 * Whether managed (KMS) signing is enabled for this task.
 * @returns {boolean}
 */
export function isManagedSigningEnabled() {
  return process.env.USE_KMS_SIGNING === 'true' && Boolean(process.env.KMS_SIGNING_KEY_ID);
}

/**
 * Strip long-lived signing secrets from a loaded secret map when managed
 * signing is enabled, so raw signing keys are never placed in the task
 * environment.
 *
 * @param {Object} secrets
 * @returns {Object}
 */
export function stripSigningSecrets(secrets) {
  if (!secrets || typeof secrets !== 'object') {
    return secrets;
  }
  const filtered = {};
  for (const [key, value] of Object.entries(secrets)) {
    if (SIGNING_SECRET_ENV_VARS.includes(key)) {
      continue;
    }
    filtered[key] = value;
  }
  return filtered;
}
