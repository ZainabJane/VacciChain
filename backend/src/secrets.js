import { SecretsManagerClient, GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';
import {
  KMSClient,
  DescribeKeyCommand,
  GetPublicKeyCommand,
  SignCommand,
} from '@aws-sdk/client-kms';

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
    const loaded = await loadSecretsFromAWS(secretName);
    const secrets = isManagedSigningEnabled() ? stripSigningSecrets(loaded) : loaded;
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

/**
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
