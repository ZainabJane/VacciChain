const { isAuthorizedIssuer, getIssuerState } = require('../stellar/issuerCache');
const logger = require('../logger');

/**
 * Issuer metadata verification statuses.
 *
 * - VERIFIED: organization name/location came from a trusted, governed source.
 * - UNVERIFIED: display text was supplied by the issuer and has not been verified.
 * - MISSING: no organization metadata is available for the issuer.
 */
const METADATA_STATUS = Object.freeze({
  VERIFIED: 'verified',
  UNVERIFIED: 'unverified',
  MISSING: 'missing',
});

/**
 * Normalize issuer metadata into a shape that always distinguishes verified
 * organization data from unverified display text.
 *
 * @param {Object|null|undefined} metadata - Raw issuer metadata record
 * @returns {Object} Normalized metadata with explicit verification status
 */
function normalizeIssuerMetadata(metadata) {
  if (!metadata || typeof metadata !== 'object') {
    return {
      status: METADATA_STATUS.MISSING,
      verified: false,
      organization: null,
      location: null,
      displayText: null,
      displayTextVerified: false,
    };
  }

  const isVerified = metadata.verified === true || metadata.status === METADATA_STATUS.VERIFIED;
  const organization = metadata.organization || metadata.name || null;
  const location = metadata.location || null;
  const displayText = metadata.displayText || metadata.displayName || organization || null;

  return {
    status: isVerified ? METADATA_STATUS.VERIFIED : METADATA_STATUS.UNVERIFIED,
    verified: isVerified,
    organization: isVerified ? organization : null,
    location: isVerified ? location : null,
    displayText,
    displayTextVerified: isVerified,
    source: metadata.source || null,
    updatedAt: metadata.updatedAt || null,
  };
}

/**
 * Load issuer metadata for a wallet, tolerating missing providers.
 *
 * @param {string} wallet - Stellar public key of the issuer
 * @returns {Promise<Object>} Normalized issuer metadata
 */
async function resolveIssuerMetadata(wallet) {
  try {
    const issuerCache = require('../stellar/issuerCache');
    if (typeof issuerCache.getIssuerMetadata === 'function') {
      const metadata = await issuerCache.getIssuerMetadata(wallet);
      return normalizeIssuerMetadata(metadata);
    }
  } catch (error) {
    logger.warn('Failed to load issuer metadata', { wallet, error: error.message });
  }
  return normalizeIssuerMetadata(null);
}

/**
 * Issuer lifecycle states.
 *
 * - ACTIVE: issuer is authorized on-chain and may issue credentials.
 * - REVOKED: issuer was authorized but has since been revoked on-chain.
 * - PENDING_READD: issuer was revoked and a re-add is in flight; not yet usable.
 * - UNKNOWN: no record of the issuer on-chain.
 */
const ISSUER_STATE = Object.freeze({
  ACTIVE: 'active',
  REVOKED: 'revoked',
  PENDING_READD: 'pending_re_add',
  UNKNOWN: 'unknown',
});

/**
 * Resolve the lifecycle state for a wallet.
 *
 * Prefers the richer `getIssuerState` lookup when available (it exposes the
 * revoked / pending re-add distinction) and falls back to the boolean
 * `isAuthorizedIssuer` check for backwards compatibility.
 *
 * @param {string} wallet - Stellar public key of the issuer
 * @returns {Promise<string>} One of ISSUER_STATE values
 */
async function resolveIssuerState(wallet) {
  if (typeof getIssuerState === 'function') {
    const state = await getIssuerState(wallet);
    if (state && Object.values(ISSUER_STATE).includes(state)) {
      return state;
    }
  }

  const isAuthorized = await isAuthorizedIssuer(wallet);
  return isAuthorized ? ISSUER_STATE.ACTIVE : ISSUER_STATE.UNKNOWN;
}

/**
 * Require the authenticated user to have the 'issuer' role AND 
 * verify their wallet is currently authorized on-chain.
 * Must be used after authMiddleware.
 * Issuer role authorization middleware.
 *
 * Verifies that the authenticated user has the 'issuer' role.
 * Must be used after authMiddleware to ensure req.user is populated.
 *
 * @param {Object} req - Express request object
 * @param {Object} req.user - Decoded JWT payload (set by authMiddleware)
 * @param {string} req.user.role - User role ('patient' or 'issuer')
 * @param {Object} res - Express response object
 * @param {Function} next - Express next middleware function
 *
 * @returns {void} Calls next() if user has 'issuer' role, sends 403 response otherwise
 *
 * @throws {Error} 403 - User does not have 'issuer' role
 *
 * @side-effects None
 */
async function issuerMiddleware(req, res, next) {
  if (req.user?.role !== 'issuer') {
    return res.status(403).json({
      error: 'Issuer role required',
      code: 'ISSUER_ROLE_REQUIRED',
    });
  }

  const wallet = req.user.wallet || req.user.publicKey;
  if (!wallet) {
    return res.status(401).json({
      error: 'Wallet address missing in token',
      code: 'ISSUER_WALLET_MISSING',
    });
  }

  try {
    const isAuthorized = await isAuthorizedIssuer(wallet);
    if (!isAuthorized) {
      logger.warn('Unauthorized issuer attempt', { wallet });
      return res.status(403).json({
        error: 'Issuer authorization revoked or not found on-chain',
        code: 'ISSUER_NOT_AUTHORIZED',
      });
    }
  } catch (error) {
    logger.error('Error verifying issuer allowlist', { wallet, error: error.message });
    return res.status(500).json({
      error: 'Failed to verify issuer authorization',
      code: 'ISSUER_AUTHORIZATION_CHECK_FAILED',
    });
  }

  const metadata = await resolveIssuerMetadata(wallet);
  req.issuerMetadata = metadata;
  req.issuerMetadataStatus = metadata.status;
  req.issuerMetadataVerified = metadata.verified;

  if (!metadata.verified && metadata.displayText) {
    logger.info('Issuer metadata is unverified display text', {
      wallet,
      status: metadata.status,
    });
  }

  return next();
}

module.exports = issuerMiddleware;
module.exports.ISSUER_STATE = ISSUER_STATE;
module.exports.METADATA_STATUS = METADATA_STATUS;
module.exports.resolveIssuerState = resolveIssuerState;
module.exports.resolveIssuerMetadata = resolveIssuerMetadata;
module.exports.normalizeIssuerMetadata = normalizeIssuerMetadata;
