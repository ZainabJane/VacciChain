/**
 * OpenAPI documentation for routes whose handlers don't carry their own
 * swagger-jsdoc block (#43). Picked up by `apis` in src/swagger.js and enforced by
 * `npm run docs:check`. All paths are served under /v1; the unversioned forms
 * 308-redirect there and are deprecated (`Deprecation: true`).
 *
 * Every error response uses the standard shape — see docs/api-errors.md.
 */

/**
 * @swagger
 * components:
 *   schemas:
 *     IssuerMetadataSource:
 *       type: object
 *       description: >
 *         Provenance for a single issuer metadata field (#229). Every field carries the
 *         trusted source it was derived from, who may change it, and the audit policy
 *         applied to changes.
 *       required: [field, value, source, verified, update_permission, audit_policy]
 *       properties:
 *         field:
 *           type: string
 *           enum: [name, location, license_number, country, contact]
 *           description: Metadata field this provenance record describes
 *         value:
 *           type: string
 *           description: The field value as stored
 *         source:
 *           type: string
 *           enum: [onboarding_application, admin_attestation, on_chain_registry, issuer_self_declared]
 *           description: Trusted source the value was derived from
 *         source_reference:
 *           type: string
 *           nullable: true
 *           description: Identifier of the source record (application id, tx hash, attestation id)
 *         verified:
 *           type: boolean
 *           description: True only when the value was confirmed against a trusted source
 *         verified_at:
 *           type: string
 *           format: date-time
 *           nullable: true
 *         verified_by:
 *           type: string
 *           nullable: true
 *           description: Admin or system actor that confirmed the value
 *         update_permission:
 *           type: string
 *           enum: [admin_only, issuer_with_review, issuer_self_service]
 *           description: Who is allowed to change this field
 *         audit_policy:
 *           type: string
 *           enum: [audit_required, audit_recommended, no_audit]
 *           description: Audit logging policy applied to changes of this field
 *         updated_at:
 *           type: string
 *           format: date-time
 *           nullable: true
 *     IssuerMetadata:
 *       type: object
 *       description: >
 *         Issuer organization and location metadata (#229). User-facing records must
 *         distinguish verified organization data from unverified display text: only
 *         fields with `verified: true` may be presented as verified.
 *       properties:
 *         wallet:
 *           type: string
 *           description: Stellar public key of the issuer
 *         organization_name:
 *           type: string
 *           description: Display name of the issuer organization
 *         location:
 *           type: string
 *           nullable: true
 *           description: Human-readable location (city, region, country)
 *         country:
 *           type: string
 *           nullable: true
 *           description: ISO 3166-1 alpha-2 country code
 *         license_number:
 *           type: string
 *           nullable: true
 *         verification_status:
 *           type: string
 *           enum: [verified, pending, unverified, rejected]
 *           description: >
 *             Aggregate verification state of the issuer's organization metadata.
 *             Only `verified` may be shown to patients and verifiers as verified data.
 *         display_text_verified:
 *           type: boolean
 *           description: >
 *             False when the displayed name/location is unverified display text and
 *             must be labelled as such in user-facing records.
 *         fields:
 *           type: array
 *           items: { $ref: '#/components/schemas/IssuerMetadataSource' }
 *           description: Per-field provenance, update permission, and audit policy
 *         updated_at:
 *           type: string
 *           format: date-time
 *           nullable: true
 *     RecordHistoryEvent:
 *       type: object
 *       description: >
 *         A single entry in a patient's record history timeline (#230). Events are
 *         returned in stable chronological order (occurred_at ascending, then id
 *         ascending) and never present missing, corrected, or revoked records as active.
 *       required: [id, type, occurred_at, status, issuer]
 *       properties:
 *         id:
 *           type: string
 *           description: Stable event identifier used as the ordering tie-breaker
 *         type:
 *           type: string
 *           enum: [vaccination, correction, revocation, metadata_update]
 *         occurred_at:
 *           type: string
 *           format: date-time
 *           description: When the event happened (primary sort key)
 *         recorded_at:
 *           type: string
 *           format: date-time
 *           description: When the event was indexed by the backend
 *         status:
 *           type: string
 *           enum: [active, corrected, revoked, missing]
 *           description: >
 *             Current status of the record as of this event. Only `active` may be
 *             presented as an active record.
 *         issuer:
 *           type: object
 *           description: Issuer that produced the event, with verification state
 *           properties:
 *             wallet: { type: string }
 *             organization_name: { type: string }
 *             verification_status:
 *               type: string
 *               enum: [verified, pending, unverified, rejected]
 *             display_text_verified: { type: boolean }
 *         record_id:
 *           type: string
 *           nullable: true
 *           description: Identifier of the vaccination record this event applies to
 *         provenance:
 *           type: object
 *           description: Where the event came from
 *           properties:
 *             source:
 *               type: string
 *               enum: [on_chain_event, admin_action, issuer_action, system_reconciliation]
 *             transaction_hash: { type: string, nullable: true }
 *             ledger: { type: integer, nullable: true }
 *         summary:
 *           type: string
 *           description: Patient-friendly, accessible label for the event
 *         details:
 *           type: object
 *           additionalProperties: true
 *           description: Event-specific payload (e.g. correction reason, revocation note)
 *   responses:
 *     Unauthenticated:
 *       description: Missing, invalid, expired, or wrong-issuer/audience JWT (UNAUTHENTICATED / TOKEN_INVALID)
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/Error' }
 *     Forbidden:
 *       description: Authenticated but not allowed (FORBIDDEN)
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/Error' }
 *     ValidationFailed:
 *       description: Invalid request body, params, or query (VALIDATION_FAILED)
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/Error' }
 *     NotFound:
 *       description: Resource not found (NOT_FOUND)
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/Error' }
 *     InternalError:
 *       description: Unexpected failure; the message is always generic (INTERNAL_ERROR)
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/Error' }
 *     RpcError:
 *       description: Stellar/Soroban dependency failed (RPC_ERROR)
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/Error' }
 *
 * /patient/register:
 *   post:
 *     summary: Register the caller's wallet in the on-chain patient allowlist
 *     tags: [Patient]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema: { type: object, additionalProperties: false, description: Empty body; the wallet comes from the JWT }
 *     responses:
 *       200:
 *         description: Registered
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 wallet: { type: string }
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       500: { $ref: '#/components/responses/InternalError' }
 *
 * /patient/consent:
 *   post:
 *     summary: Record the caller's explicit consent to receive records
 *     tags: [Patient]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema: { type: object, additionalProperties: false }
 *     responses:
 *       200:
 *         description: Consent already on file
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 wallet: { type: string }
 *                 already_consented: { type: boolean }
 *       201:
 *         description: Consent recorded
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *
 * /patient/consent/{wallet}:
 *   get:
 *     summary: Consent status for a wallet
 *     description: >
 *       Patients may read only their own wallet. Issuers (re-verified against the
 *       on-chain allowlist on every call) and admins may read any wallet (#45).
 *       Previously unauthenticated.
 *     tags: [Patient]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: wallet, required: true, schema: { type: string }, description: Stellar public key }
 *     responses:
 *       200:
 *         description: Consent status
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 wallet: { type: string }
 *                 consented: { type: boolean }
 *                 consented_at: { type: string, nullable: true }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       502: { $ref: '#/components/responses/RpcError' }
 *
 * /patient/history:
 *   get:
 *     summary: Patient-friendly record history timeline (#230)
 *     description: >
 *       Returns vaccination, correction, and revocation events in stable chronological
 *       order (occurred_at ascending, then id ascending). Each entry labels the issuer,
 *       date, and current record status. Missing, corrected, or revoked records are
 *       never presented as active. Issuer organization data is included with its
 *       verification status so unverified display text is distinguishable (#229).
 *     tags: [Patient]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: wallet, schema: { type: string }, description: Wallet to read; defaults to the caller's wallet }
 *       - { in: query, name: limit, schema: { type: integer, minimum: 1, maximum: 200, default: 50 } }
 *       - { in: query, name: before, schema: { type: string, format: date-time }, description: Return events strictly before this timestamp }
 *     responses:
 *       200:
 *         description: Chronological record history
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 wallet: { type: string }
 *                 ordering:
 *                   type: string
 *                   enum: [occurred_at_asc_id_asc]
 *                   description: Stable ordering guarantee applied to `events`
 *                 events:
 *                   type: array
 *                   items: { $ref: '#/components/schemas/RecordHistoryEvent' }
 *                 count: { type: integer }
 *                 next_before:
 *                   type: string
 *                   format: date-time
 *                   nullable: true
 *                   description: Cursor for the next page, or null when exhausted
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       502: { $ref: '#/components/responses/RpcError' }
 *
 * /events:
 *   get:
 *     summary: Recent indexed contract events
 *     tags: [Events]
 *     responses:
 *       200:
 *         description: Events
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 events: { type: array, items: { type: object } }
 *                 count: { type: integer }
 *
 * /onboarding/apply:
 *   post:
 *     summary: Apply to become an authorized issuer
 *     tags: [Onboarding]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name, license_number, country, wallet]
 *             properties:
 *               name: { type: string }
 *               license_number: { type: string }
 *               country: { type: string }
 *               wallet: { type: string }
 *     responses:
 *       201:
 *         description: Application submitted
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 id: { type: string }
 *                 status: { type: string, enum: [pending] }
 *                 message: { type: string }
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       409: { description: A pending application already exists for this wallet }
 *
 * /onboarding/applications:
 *   get:
 *     summary: List issuer applications (admin)
 *     tags: [Onboarding]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: status, schema: { type: string, enum: [pending, approved, rejected] } }
 *     responses:
 *       200: { description: Applications }
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *
 * /onboarding/applications/{id}/review:
 *   post:
 *     summary: Approve or reject an issuer application (admin, multi-sig)
 *     tags: [Onboarding]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [decision]
 *             properties:
 *               decision: { type: string, enum: [approved, rejected] }
 *               reviewer_note: { type: string }
 *     responses:
 *       200:
 *         description: Reviewed
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 id: { type: string }
 *                 status: { type: string }
 *                 wallet: { type: string }
 *       202: { description: Multi-sig approval pending }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409: { description: Application already reviewed }
 *       502: { $ref: '#/components/responses/RpcError' }
 *
 * /admin/issuers:
 *   get:
 *     summary: List authorized issuers (admin)
 *     description: >
 *       Each issuer includes organization and location metadata with per-field
 *       provenance, update permission, and audit policy (#229).
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200:
 *         description: Issuers
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 issuers:
 *                   type: array
 *                   items: { $ref: '#/components/schemas/IssuerMetadata' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       500: { $ref: '#/components/responses/InternalError' }
 *   post:
 *     summary: Authorize an issuer on-chain (admin)
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, required: [address], properties: { address: { type: string } } }
 *     responses:
 *       201:
 *         description: Authorized
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 address: { type: string }
 *                 authorized: { type: boolean }
 *                 hash: { type: string }
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       500: { $ref: '#/components/responses/InternalError' }
 *
 * /admin/issuers/{wallet}:
 *   delete:
 *     summary: Revoke an issuer on-chain (admin)
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: wallet, required: true, schema: { type: string } }
 *     responses:
 *       200:
 *         description: Revoked
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 wallet: { type: string }
 *                 authorized: { type: boolean }
 *                 hash: { type: string }
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       500: { $ref: '#/components/responses/InternalError' }
 *
 * /admin/issuers/{wallet}/metadata:
 *   get:
 *     summary: Issuer organization and location metadata with governance details (admin)
 *     description: >
 *       Returns the issuer's metadata together with per-field provenance, update
 *       permission, and audit policy (#229).
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: wallet, required: true, schema: { type: string } }
 *     responses:
 *       200:
 *         description: Issuer metadata
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/IssuerMetadata' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       500: { $ref: '#/components/responses/InternalError' }
 *   patch:
 *     summary: Update issuer organization and location metadata (admin)
 *     description: >
 *       Updates are validated against the field's update permission and recorded
 *       according to its audit policy (#229). Fields marked `admin_only` can only be
 *       changed here; `issuer_with_review` changes require admin confirmation.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: wallet, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             additionalProperties: false
 *             properties:
 *               organization_name: { type: string }
 *               location: { type: string, nullable: true }
 *               country: { type: string, nullable: true }
 *               license_number: { type: string, nullable: true }
 *               verification_status:
 *                 type: string
 *                 enum: [verified, pending, unverified, rejected]
 *               source:
 *                 type: string
 *                 enum: [onboarding_application, admin_attestation, on_chain_registry, issuer_self_declared]
 *               source_reference: { type: string }
 *               reason: { type: string, description: Recorded in the audit log }
 *     responses:
 *       200:
 *         description: Updated metadata
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/IssuerMetadata' }
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       500: { $ref: '#/components/responses/InternalError' }
 *
 * /admin/audit:
 *   get:
 *     summary: Paginated audit log (admin)
 *     description: >
 *       Includes issuer metadata changes recorded under each field's audit policy (#229).
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: from, schema: { type: string, format: date-time } }
 *       - { in: query, name: to, schema: { type: string, format: date-time } }
 *       - { in: query, name: offset, schema: { type: integer, minimum: 0 } }
 *       - { in: query, name: limit, schema: { type: integer, minimum: 1 } }
 *     responses:
 *       200:
 *         description: Audit entries
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 total: { type: integer }
 *                 offset: { type: integer }
 *                 limit: { type: integer }
 *                 entries: { type: array, items: { type: object } }
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *
 * /admin/api-keys:
 *   get:
 *     summary: List verifier API keys (admin; raw keys are never returned)
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: API key metadata }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *   post:
 *     summary: Create a verifier API key (admin; raw key shown once)
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, required: [label], properties: { label: { type: string } } }
 *     responses:
 *       201:
 *         description: Created
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 id: { type: string }
 *                 label: { type: string }
 *                 key: { type: string }
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *
 * /admin/api-keys/{id}:
 *   delete:
 *     summary: Revoke a verifier API key (admin)
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200:
 *         description: Revoked
 *         content:
 *           application/json:
 *             schema: { type: object, properties: { revoked: { type: boolean } } }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *
 * /admin/jwt/rotate:
 *   post:
 *     summary: Rotate the JWT signing key at runtime (admin)
 *     description: See docs/jwt-key-rotation.md. The previous key keeps verifying for JWT_ROTATION_OVERLAP_SECONDS.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               new_secret: { type: string, minLength: 32 }
 *               new_kid: { type: string }
 *               reload_from_env: { type: boolean }
 *     responses:
 *       200:
 *         description: Rotated
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 rotated: { type: boolean }
 *                 method: { type: string, enum: [inline, env_reload] }
 *                 kid: { type: string }
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       500: { $ref: '#/components/responses/InternalError' }
 *
 * /admin/multisig/approve:
 *   post:
 *     summary: Approve a pending multi-sig proposal (admin key holder)
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { type: object, required: [proposal_id], properties: { proposal_id: { type: string } } }
 *     responses:
 *       200: { description: Approval recorded; includes approval count and status }
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *
 * /admin/multisig/proposals/{id}:
 *   get:
 *     summary: Multi-sig proposal status (admin)
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200: { description: Proposal }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */
module.exports = {};