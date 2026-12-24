'use strict';

/**
 * Centralized consent policy.
 *
 * Defines, per operation, which actor roles are allowed and whether an active
 * patient consent grant is required. This is the server-side security boundary
 * for consent: frontend state is never trusted.
 *
 * Roles: patient | issuer | verifier | admin
 */

const ROLES = Object.freeze({
  PATIENT: 'patient',
  ISSUER: 'issuer',
  VERIFIER: 'verifier',
  ADMIN: 'admin',
});

const ALL_ROLES = Object.freeze([
  ROLES.PATIENT,
  ROLES.ISSUER,
  ROLES.VERIFIER,
  ROLES.ADMIN,
]);

/**
 * Stable error codes returned by the consent middleware.
 */
const CONSENT_ERROR_CODES = Object.freeze({
  OPERATION_NOT_ALLOWED: 'CONSENT_OPERATION_NOT_ALLOWED',
  CONSENT_REQUIRED: 'CONSENT_REQUIRED',
  CONSENT_REVOKED: 'CONSENT_REVOKED',
  CONSENT_CHECK_FAILED: 'CONSENT_CHECK_FAILED',
});

/**
 * Policy table.
 *
 * Each entry:
 *   roles:            roles permitted to invoke the operation
 *   consentRequired:  whether an active patient consent grant is required
 *   publicChain:      true when the operation only exposes public chain data
 *                     and must remain readable without consent
 */
const OPERATION_POLICY = Object.freeze({
  // Patient-scoped reads of private health data.
  'patient.read': Object.freeze({
    roles: Object.freeze([ROLES.PATIENT, ROLES.ISSUER, ROLES.VERIFIER, ROLES.ADMIN]),
    consentRequired: true,
    publicChain: false,
  }),

  // Issuance of a vaccination credential for a patient.
  'vaccination.issue': Object.freeze({
    roles: Object.freeze([ROLES.ISSUER, ROLES.ADMIN]),
    consentRequired: true,
    publicChain: false,
  }),

  // Verifier reads of a patient's credential / verification result.
  'verify.read': Object.freeze({
    roles: Object.freeze([ROLES.VERIFIER, ROLES.ADMIN]),
    consentRequired: true,
    publicChain: false,
  }),

  // Public chain visibility: anyone may read on-chain claims without consent.
  'verify.public': Object.freeze({
    roles: Object.freeze(ALL_ROLES),
    consentRequired: false,
    publicChain: true,
  }),

  // Patient manages their own consent grants.
  'consent.manage': Object.freeze({
    roles: Object.freeze([ROLES.PATIENT, ROLES.ADMIN]),
    consentRequired: false,
    publicChain: false,
  }),
});

/**
 * Normalize an actor into a role string.
 * Accepts either a role string or an object with a `role` property.
 */
function resolveRole(actor) {
  if (!actor) return null;
  if (typeof actor === 'string') return actor;
  if (typeof actor === 'object' && typeof actor.role === 'string') {
    return actor.role;
  }
  return null;
}

/**
 * Look up the policy entry for an operation.
 */
function getOperationPolicy(operation) {
  if (typeof operation !== 'string') return null;
  return OPERATION_POLICY[operation] || null;
}

/**
 * Returns true when the operation is known and the actor's role is permitted.
 */
function isOperationAllowed(operation, actor) {
  const policy = getOperationPolicy(operation);
  if (!policy) return false;
  const role = resolveRole(actor);
  if (!role) return false;
  return policy.roles.includes(role);
}

/**
 * Returns true when the operation requires an active patient consent grant.
 * Unknown operations are treated as consent-requiring (fail closed).
 */
function requiresConsent(operation) {
  const policy = getOperationPolicy(operation);
  if (!policy) return true;
  return policy.consentRequired === true;
}

/**
 * Returns true when the operation only exposes public chain data.
 */
function isPublicChainOperation(operation) {
  const policy = getOperationPolicy(operation);
  return !!(policy && policy.publicChain === true);
}

/**
 * Extract the patient identifier targeted by the request.
 * Checks params, query, body, and the authenticated actor.
 */
function resolvePatientId(req) {
  const candidates = [
    req.params && (req.params.patientId || req.params.patient_id),
    req.query && (req.query.patientId || req.query.patient_id),
    req.body && (req.body.patientId || req.body.patient_id),
    req.user && (req.user.patientId || req.user.patient_id),
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim() !== '') {
      return candidate.trim();
    }
  }
  return null;
}

/**
 * Resolve the consent store from the request (injected by the app) or from
 * the indexer DB module.
 */
function resolveConsentStore(req) {
  if (req && req.consentStore) return req.consentStore;
  if (req && req.app && req.app.locals && req.app.locals.consentStore) {
    return req.app.locals.consentStore;
  }
  // Lazy require so the middleware can be unit-tested with an injected store.
  try {
    // eslint-disable-next-line global-require
    return require('../db/indexerDb');
  } catch (err) {
    return null;
  }
}

/**
 * Query the consent store for the patient's consent state.
 * Supports both hasConsented(patientId) and getConsent(patientId).
 */
async function checkConsent(store, patientId) {
  if (!store) {
    throw new Error('Consent store unavailable');
  }
  if (typeof store.hasConsented === 'function') {
    const result = await store.hasConsented(patientId);
    if (typeof result === 'boolean') return result;
    if (result && typeof result === 'object') {
      return result.consented === true || result.active === true;
    }
    return false;
  }
  if (typeof store.getConsent === 'function') {
    const record = await store.getConsent(patientId);
    if (!record) return false;
    if (record.revoked === true || record.status === 'revoked') return false;
    if (record.active === false) return false;
    return record.consented === true || record.granted === true || record.status === 'active';
  }
  throw new Error('Consent store does not expose hasConsented or getConsent');
}

/**
 * Consent middleware factory.
 *
 * @param {string} operation - One of the keys in OPERATION_POLICY.
 * @param {object} [options]
 * @param {function} [options.getActor] - Custom actor extractor (defaults to req.user).
 * @param {function} [options.getPatientId] - Custom patient id extractor.
 * @param {function} [options.getStore] - Custom consent store extractor.
 * @returns {function} Express middleware
 */
function consentMiddleware(operation, options = {}) {
  const policy = getOperationPolicy(operation);

  const getActor = options.getActor || ((req) => req.user || req.actor || null);
  const getPatientId = options.getPatientId || resolvePatientId;
  const getStore = options.getStore || resolveConsentStore;

  return async function enforceConsent(req, res, next) {
    try {
      if (!policy) {
        return res.status(403).json({
          error: CONSENT_ERROR_CODES.OPERATION_NOT_ALLOWED,
          message: `Unknown operation: ${operation}`,
        });
      }

      const actor = getActor(req);
      const role = resolveRole(actor);

      if (!role || !policy.roles.includes(role)) {
        return res.status(403).json({
          error: CONSENT_ERROR_CODES.OPERATION_NOT_ALLOWED,
          message: `Role is not permitted to perform ${operation}`,
        });
      }

      // Public chain visibility operations never require consent.
      if (!policy.consentRequired) {
        return next();
      }

      const patientId = getPatientId(req);
      if (!patientId) {
        return res.status(403).json({
          error: CONSENT_ERROR_CODES.CONSENT_REQUIRED,
          message: 'Patient identifier is required to verify consent',
        });
      }

      const store = getStore(req);
      let consented;
      try {
        consented = await checkConsent(store, patientId);
      } catch (err) {
        return res.status(403).json({
          error: CONSENT_ERROR_CODES.CONSENT_CHECK_FAILED,
          message: 'Unable to verify patient consent',
        });
      }

      if (!consented) {
        return res.status(403).json({
          error: CONSENT_ERROR_CODES.CONSENT_REQUIRED,
          message: 'Active patient consent is required for this operation',
        });
      }

      return next();
    } catch (err) {
      return next(err);
    }
  };
}

module.exports = {
  ROLES,
  ALL_ROLES,
  CONSENT_ERROR_CODES,
  OPERATION_POLICY,
  getOperationPolicy,
  isOperationAllowed,
  requiresConsent,
  isPublicChainOperation,
  resolveRole,
  resolvePatientId,
  checkConsent,
  consentMiddleware,
};