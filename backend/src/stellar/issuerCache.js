const StellarSdk = require('@stellar/stellar-sdk');
const { simulateContract } = require('./soroban');
const config = require('../config');

/**
 * Issuer authorization cache.
 *
 * Revocation consistency window:
 *   Cached issuer authorizations are only trusted for `ISSUER_CACHE_TTL_MS`
 *   (default 30s). After that window, the on-chain state is re-simulated, so a
 *   revoked issuer can never mint past the documented consistency window.
 *
 * Invalidation contract:
 *   - On issuer ADD: call `invalidateCache(wallet)` (or `invalidateAllIssuers()`)
 *     so the new authorization is picked up immediately.
 *   - On issuer REVOKE: call `invalidateCache(wallet)` (or
 *     `invalidateAllIssuers()`) so the revoked issuer is rejected immediately,
 *     without waiting for the TTL to elapse.
 *   - Entries are never served past their TTL, even if invalidation is missed.
 */
const TTL = Number.isFinite(config.ISSUER_CACHE_TTL_MS)
  ? config.ISSUER_CACHE_TTL_MS
  : 30 * 1000; // 30 seconds default revocation consistency window

const cache = new Map();

/**
 * Issuer lifecycle states.
 * - ACTIVE: wallet is an authorized issuer.
 * - REVOKED: wallet was an issuer but has been revoked.
 */
const IssuerState = Object.freeze({
  ACTIVE: 'active',
  REVOKED: 'revoked'
});

/**
 * Trusted sources for issuer organization/location metadata.
 * - ONCHAIN: read directly from the issuer registry contract (authoritative).
 * - ADMIN: set by a platform administrator through the governance API.
 * - SELF_REPORTED: supplied by the issuer wallet itself (unverified display text).
 */
const MetadataSource = Object.freeze({
  ONCHAIN: 'onchain',
  ADMIN: 'admin',
  SELF_REPORTED: 'self_reported'
});

/**
 * Verification status of issuer organization/location metadata.
 * - VERIFIED: backed by a trusted source (on-chain registry or admin review).
 * - UNVERIFIED: display text only; must never be presented as authoritative.
 */
const MetadataVerification = Object.freeze({
  VERIFIED: 'verified',
  UNVERIFIED: 'unverified'
});

const TRUSTED_SOURCES = new Set([MetadataSource.ONCHAIN, MetadataSource.ADMIN]);

/**
 * Normalize issuer organization/location metadata so the verified/unverified
 * distinction is always explicit and preserved in the cache.
 *
 * @param {object|null|undefined} metadata
 * @returns {{
 *   organizationName: string|null,
 *   location: string|null,
 *   source: string,
 *   verification: string,
 *   verified: boolean,
 *   updatedAt: number|null
 * }}
 */
function normalizeIssuerMetadata(metadata) {
  const raw = metadata && typeof metadata === 'object' ? metadata : {};
  const source = Object.values(MetadataSource).includes(raw.source)
    ? raw.source
    : MetadataSource.SELF_REPORTED;
  const verified = raw.verified === true && TRUSTED_SOURCES.has(source);

  return {
    organizationName: typeof raw.organizationName === 'string' && raw.organizationName.trim()
      ? raw.organizationName.trim()
      : null,
    location: typeof raw.location === 'string' && raw.location.trim()
      ? raw.location.trim()
      : null,
    source,
    verification: verified ? MetadataVerification.VERIFIED : MetadataVerification.UNVERIFIED,
    verified,
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : null
  };
}

/**
 * Check if a wallet address is an authorized issuer on-chain.
 * Results are cached for `ISSUER_CACHE_TTL_MS` (the revocation consistency window).
 *
 * Cache semantics:
 * - Cached entries store the full issuer state (active/revoked) so that
 *   re-add after revoke is reflected once the cache is invalidated or expires.
 * - On simulation failure nothing is cached, allowing retries.
 *
 * @param {string} wallet
 * @param {object} [metadata] Optional issuer organization/location metadata to
 *   cache alongside the authorization state. The verified/unverified
 *   distinction is preserved via `normalizeIssuerMetadata`.
 * @returns {Promise<boolean>}
 */
async function isAuthorizedIssuer(wallet, metadata) {
  const now = Date.now();
  const cached = cache.get(wallet);

  if (cached) {
    const age = now - cached.cachedAt;
    if (age >= 0 && age < TTL) {
      return cached.state === IssuerState.ACTIVE;
    }
    // Expired entry: never serve past the TTL.
    cache.delete(wallet);
  }

  try {
    const args = [StellarSdk.Address.fromString(wallet).toScVal()];
    const result = await simulateContract('is_issuer', args);
    const isAuthorized = !!StellarSdk.scValToNative(result);

    cache.set(wallet, {
      state: isAuthorized ? IssuerState.ACTIVE : IssuerState.REVOKED,
      value: isAuthorized,
      cachedAt: Date.now(),
      metadata: normalizeIssuerMetadata(metadata)
    });

    return isAuthorized;
  } catch (error) {
    // If simulation fails, we don't cache to allow retry
    throw error;
  }
}

/**
 * Get the cached issuer state for a wallet without hitting the chain.
 * Returns null if there is no fresh cached entry.
 * @param {string} wallet
 * @returns {{
 *   state: string,
 *   value: boolean,
 *   cachedAt: number,
 *   metadata: object
 * } | null}
 */
function getCachedIssuerState(wallet) {
  const now = Date.now();
  const cached = cache.get(wallet);

  if (cached) {
    const age = now - cached.cachedAt;
    if (age >= 0 && age < TTL) {
      return {
        ...cached,
        metadata: normalizeIssuerMetadata(cached.metadata)
      };
    }
  }

  return null;
}

/**
 * Update the cached organization/location metadata for a wallet without
 * touching its authorization state. Used when metadata changes (admin update,
 * issuer self-report) so the verified/unverified distinction stays accurate.
 *
 * @param {string} wallet
 * @param {object} metadata
 * @returns {object|null} The normalized metadata, or null if not cached.
 */
function updateCachedIssuerMetadata(wallet, metadata) {
  const cached = cache.get(wallet);
  if (!cached) {
    return null;
  }

  const normalized = normalizeIssuerMetadata(metadata);
  cache.set(wallet, {
    ...cached,
    metadata: normalized
  });
  return normalized;
}

/**
 * Invalidate the cache for a specific wallet or clear the entire cache.
 * Call this on issuer add/revoke events to apply changes immediately.
 * @param {string} [wallet] 
 */
function invalidateCache(wallet) {
  if (wallet) {
    cache.delete(wallet);
  } else {
    cache.clear();
  }
}

/**
 * Clear the entire issuer authorization cache.
 * Use on bulk issuer add/revoke events or configuration changes.
 */
function invalidateAllIssuers() {
  cache.clear();
}

/**
 * Invalidate the cache after an issuer lifecycle transition.
 * Accepts one or more affected wallets (e.g. the issuer being added/revoked
 * and, for administrator handoff, the previous and new administrators).
 * @param {string|string[]} [wallets]
 */
function invalidateOnLifecycleChange(wallets) {
  if (!wallets) {
    cache.clear();
    return;
  }

  const list = Array.isArray(wallets) ? wallets : [wallets];
  for (const wallet of list) {
    if (wallet) {
      cache.delete(wallet);
    }
  }
}

module.exports = {
  isAuthorizedIssuer,
  getCachedIssuerState,
  updateCachedIssuerMetadata,
  normalizeIssuerMetadata,
  invalidateCache,
  invalidateAllIssuers,
  invalidateOnLifecycleChange,
  IssuerState,
  MetadataSource,
  MetadataVerification,
  ISSUER_CACHE_TTL_MS: TTL
};