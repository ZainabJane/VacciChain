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
 *     UnprocessableEntity:
 *       description: Request was well-formed but semantically invalid (UNPROCESSABLE_ENTITY)
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/Error' }
 *     NotFound:
 *       description: Resource not found (NOT_FOUND)
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/Error' }
 *     Conflict:
 *       description: Resource already exists or is in a conflicting state (CONFLICT)
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/Error' }
 *     RateLimited:
 *       description: Too many requests (RATE_LIMITED); retry after the Retry-After header
 *       headers:
 *         Retry-After:
 *           schema: { type: integer }
 *           description: Seconds to wait before retrying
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
 *   parameters:
 *     Offset:
 *       in: query
 *       name: offset
 *       required: false
 *       schema: { type: integer, minimum: 0, default: 0 }
 *       description: Number of records to skip
 *     Limit:
 *       in: query
 *       name: limit
 *       required: false
 *       schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
 *       description: Maximum number of records to return
 *
 * /auth/sep10/challenge:
 *   post:
 *     summary: Request a SEP-10 challenge transaction
 *     description: >
 *       Returns a signed challenge transaction the caller must sign with their
 *       Stellar keypair and submit to /auth/sep10/verify. The challenge is
 *       single-use and expires after SEP10_CHALLENGE_TTL_SECONDS.
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [account]
 *             additionalProperties: false
 *             properties:
 *               account: { type: string, description: Stellar public key (G...) }
 *     responses:
 *       200:
 *         description: Challenge transaction
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 transaction: { type: string, description: Base64 XDR challenge transaction }
 *                 network_passphrase: { type: string }
 *                 expires_at: { type: string, format: date-time }
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *       429: { $ref: '#/components/responses/RateLimited' }
 *       502: { $ref: '#/components/responses/RpcError' }
 *
 * /auth/sep10/verify:
 *   post:
 *     summary: Verify a signed SEP-10 challenge and issue a JWT
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [transaction]
 *             additionalProperties: false
 *             properties:
 *               transaction: { type: string, description: Base64 XDR signed challenge transaction }
 *     responses:
 *       200:
 *         description: Authenticated
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 token: { type: string, description: Bearer JWT }
 *                 wallet: { type: string }
 *                 role: { type: string, enum: [patient, issuer, admin, verifier] }
 *                 expires_at: { type: string, format: date-time }
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       429: { $ref: '#/components/responses/RateLimited' }
 *       502: { $ref: '#/components/responses/RpcError' }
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
 *       409: { $ref: '#/components/responses/Conflict' }
 *       429: { $ref: '#/components/responses/RateLimited' }
 *       500: { $ref: '#/components/responses/InternalError' }
 *       502: { $ref: '#/components/responses/RpcError' }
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
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 wallet: { type: string }
 *                 consented_at: { type: string, format: date-time }
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       429: { $ref: '#/components/responses/RateLimited' }
 *       500: { $ref: '#/components/responses/InternalError' }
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
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       429: { $ref: '#/components/responses/RateLimited' }
 *       502: { $ref: '#/components/responses/RpcError' }
 *
 * /vaccinations/issue:
 *   post:
 *     summary: Issue a vaccination record on-chain (issuer)
 *     description: >
 *       Requires an authorized issuer JWT. The patient must have recorded
 *       consent via POST /patient/consent.
 *     tags: [Vaccinations]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [patient_wallet, vaccine_name, dose_number, administered_at]
 *             additionalProperties: false
 *             properties:
 *               patient_wallet: { type: string, description: Stellar public key of the patient }
 *               vaccine_name: { type: string }
 *               dose_number: { type: integer, minimum: 1 }
 *               administered_at: { type: string, format: date-time }
 *               lot_number: { type: string }
 *               notes: { type: string }
 *     responses:
 *       201:
 *         description: Record issued
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 id: { type: string }
 *                 patient_wallet: { type: string }
 *                 vaccine_name: { type: string }
 *                 dose_number: { type: integer }
 *                 administered_at: { type: string, format: date-time }
 *                 hash: { type: string, description: Stellar transaction hash }
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/UnprocessableEntity' }
 *       429: { $ref: '#/components/responses/RateLimited' }
 *       500: { $ref: '#/components/responses/InternalError' }
 *       502: { $ref: '#/components/responses/RpcError' }
 *
 * /vaccinations/{id}/revoke:
 *   post:
 *     summary: Revoke a vaccination record (issuer or admin)
 *     tags: [Vaccinations]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [reason]
 *             additionalProperties: false
 *             properties:
 *               reason: { type: string, minLength: 1 }
 *     responses:
 *       200:
 *         description: Revoked
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 id: { type: string }
 *                 revoked: { type: boolean }
 *                 reason: { type: string }
 *                 hash: { type: string }
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       429: { $ref: '#/components/responses/RateLimited' }
 *       500: { $ref: '#/components/responses/InternalError' }
 *       502: { $ref: '#/components/responses/RpcError' }
 *
 * /vaccinations/verify/batch:
 *   post:
 *     summary: Verify up to 100 vaccination records in one request
 *     description: >
 *       Accepts a list of record IDs or payloads and returns a per-item result.
 *       Partial failures are reported per item; the request itself returns 200.
 *     tags: [Vaccinations]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [items]
 *             additionalProperties: false
 *             properties:
 *               items:
 *                 type: array
 *                 minItems: 1
 *                 maxItems: 100
 *                 items:
 *                   type: object
 *                   required: [id]
 *                   properties:
 *                     id: { type: string }
 *     responses:
 *       200:
 *         description: Per-item verification results
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 results:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       id: { type: string }
 *                       valid: { type: boolean }
 *                       error: { type: string, nullable: true }
 *                 count: { type: integer }
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       429: { $ref: '#/components/responses/RateLimited' }
 *       500: { $ref: '#/components/responses/InternalError' }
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
 *     parameters:
 *       - { $ref: '#/components/parameters/Offset' }
 *       - { $ref: '#/components/parameters/Limit' }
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
 *                 offset: { type: integer }
 *                 limit: { type: integer }
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *       429: { $ref: '#/components/responses/RateLimited' }
 *       500: { $ref: '#/components/responses/InternalError' }
 *
 * /analytics/overview:
 *   get:
 *     summary: Aggregate vaccination analytics (proxy to the analytics service)
 *     tags: [Analytics]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: from, schema: { type: string, format: date-time } }
 *       - { in: query, name: to, schema: { type: string, format: date-time } }
 *     responses:
 *       200:
 *         description: Overview metrics
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 total_records: { type: integer }
 *                 total_patients: { type: integer }
 *                 total_issuers: { type: integer }
 *                 revoked_records: { type: integer }
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       429: { $ref: '#/components/responses/RateLimited' }
 *       500: { $ref: '#/components/responses/InternalError' }
 *       502: { $ref: '#/components/responses/RpcError' }
 *
 * /analytics/issuers/{wallet}:
 *   get:
 *     summary: Per-issuer analytics (proxy to the analytics service)
 *     tags: [Analytics]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: wallet, required: true, schema: { type: string } }
 *       - { in: query, name: from, schema: { type: string, format: date-time } }
 *       - { in: query, name: to, schema: { type: string, format: date-time } }
 *     responses:
 *       200:
 *         description: Issuer metrics
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 wallet: { type: string }
 *                 issued: { type: integer }
 *                 revoked: { type: integer }
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       429: { $ref: '#/components/responses/RateLimited' }
 *       500: { $ref: '#/components/responses/InternalError' }
 *       502: { $ref: '#/components/responses/RpcError' }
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
 *             additionalProperties: false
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
 *       409: { $ref: '#/components/responses/Conflict' }
 *       429: { $ref: '#/components/responses/RateLimited' }
 *       500: { $ref: '#/components/responses/InternalError' }
 *
 * /onboarding/applications:
 *   get:
 *     summary: List issuer applications (admin)
 *     tags: [Onboarding]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: status, schema: { type: string, enum: [pending, approved, rejected] } }
 *       - { $ref: '#/components/parameters/Offset' }
 *       - { $ref: '#/components/parameters/Limit' }
 *     responses:
 *       200:
 *         description: Applications
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 total: { type: integer }
 *                 offset: { type: integer }
 *                 limit: { type: integer }
 *                 applications: { type: array, items: { type: object } }
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       429: { $ref: '#/components/responses/RateLimited' }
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
 *             additionalProperties: false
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
 *                 status: { type: string, enum: [approved, rejected] }
 *                 wallet: { type: string }
 *       202:
 *         description: Multi-sig approval pending
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 proposal_id: { type: string }
 *                 status: { type: string, enum: [pending] }
 *                 approvals: { type: integer }
 *                 required: { type: integer }
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       429: { $ref: '#/components/responses/RateLimited' }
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
 *     parameters:
 *       - { $ref: '#/components/parameters/Offset' }
 *       - { $ref: '#/components/parameters/Limit' }
 *     responses:
 *       200:
 *         description: Issuers
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 total: { type: integer }
 *                 offset: { type: integer }
 *                 limit: { type: integer }
 *                 issuers: { type: array, items: { type: object } }
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *                 issuers:
 *                   type: array
 *                   items: { $ref: '#/components/schemas/IssuerMetadata' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       429: { $ref: '#/components/responses/RateLimited' }
 *       500: { $ref: '#/components/responses/InternalError' }
 *   post:
 *     summary: Authorize an issuer on-chain (admin)
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [address]
 *             additionalProperties: false
 *             properties:
 *               address: { type: string }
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
 *       409: { $ref: '#/components/responses/Conflict' }
 *       429: { $ref: '#/components/responses/RateLimited' }
 *       500: { $ref: '#/components/responses/InternalError' }
 *       502: { $ref: '#/components/responses/RpcError' }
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
 *       429: { $ref: '#/components/responses/RateLimited' }
 *       500: { $ref: '#/components/responses/InternalError' }
 *       502: { $ref: '#/components/responses/RpcError' }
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
 *       - { $ref: '#/components/parameters/Offset' }
 *       - { $ref: '#/components/parameters/Limit' }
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
 *       429: { $ref: '#/components/responses/RateLimited' }
 *
 * /admin/api-keys:
 *   get:
 *     summary: List verifier API keys (admin; raw keys are never returned)
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { $ref: '#/components/parameters/Offset' }
 *       - { $ref: '#/components/parameters/Limit' }
 *     responses:
 *       200:
 *         description: API key metadata
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 total: { type: integer }
 *                 offset: { type: integer }
 *                 limit: { type: integer }
 *                 keys:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       id: { type: string }
 *                       prefix: { type: string }
 *                       label: { type: string }
 *                       scopes: { type: array, items: { type: string } }
 *                       created_at: { type: string, format: date-time }
 *                       revoked_at: { type: string, nullable: true }
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       429: { $ref: '#/components/responses/RateLimited' }
 *   post:
 *     summary: Create a verifier API key (admin; raw key shown once)
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [label]
 *             additionalProperties: false
 *             properties:
 *               label: { type: string, minLength: 1 }
 *               scopes:
 *                 type: array
 *                 items: { type: string }
 *                 description: Optional scopes; defaults to ["verify"]
 *     responses:
 *       201:
 *         description: Created; the raw key is returned exactly once
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 id: { type: string }
 *                 prefix: { type: string }
 *                 api_key: { type: string, description: Raw key; not retrievable later }
 *                 scopes: { type: array, items: { type: string } }
 *                 created_at: { type: string, format: date-time }
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       429: { $ref: '#/components/responses/RateLimited' }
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
 *       404: { $ref: '#/components/responses/NotFound' }
 *       429: { $ref: '#/components/responses/RateLimited' }
 *
 * /admin/api-keys/{id}/rotate:
 *   post:
 *     summary: Rotate a verifier API key (admin; new raw key shown once)
 *     description: >
 *       Issues a replacement key with the same scopes. The previous key keeps
 *       working for API_KEY_ROTATION_OVERLAP_SECONDS, then is revoked.
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200:
 *         description: Rotated
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 id: { type: string }
 *                 prefix: { type: string }
 *                 api_key: { type: string, description: New raw key; not retrievable later }
 *                 scopes: { type: array, items: { type: string } }
 *                 created_at: { type: string, format: date-time }
 *                 previous_expires_at: { type: string, format: date-time }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       429: { $ref: '#/components/responses/RateLimited' }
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
 *             additionalProperties: false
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
 *       429: { $ref: '#/components/responses/RateLimited' }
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
 *           schema:
 *             type: object
 *             required: [proposal_id]
 *             additionalProperties: false
 *             properties:
 *               proposal_id: { type: string }
 *     responses:
 *       200:
 *         description: Approval recorded
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 proposal_id: { type: string }
 *                 approvals: { type: integer }
 *                 required: { type: integer }
 *                 status: { type: string, enum: [pending, executed, rejected] }
 *       400: { $ref: '#/components/responses/ValidationFailed' }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       429: { $ref: '#/components/responses/RateLimited' }
 *
 * /admin/multisig/proposals/{id}:
 *   get:
 *     summary: Multi-sig proposal status (admin)
 *     tags: [Admin]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: string } }
 *     responses:
 *       200:
 *         description: Proposal
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *
 *       200: { description: Proposal }
 *       401: { $ref: '#/components/responses/Unauthenticated' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */
module.exports = {};
