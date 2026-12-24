const path = require('path');
const swaggerJsdoc = require('swagger-jsdoc');

const options = {
  definition: {
    openapi: '3.0.0',
    info: {
      title: 'VacciChain Backend API',
      version: '1.0.0',
      description: 'Blockchain-based vaccination records on Stellar — soulbound, verifiable, tamper-proof.',
    },
    servers: [
      {
        url: 'http://localhost:4000/v1',
        description: 'Development server (versioned API base path)',
      },
      {
        url: 'http://backend:4000/v1',
        description: 'Docker server (versioned API base path)',
      },
      {
        url: 'http://localhost:4000',
        description: 'Development server (root, legacy unversioned paths)',
      },
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
        },
        apiKeyAuth: {
          type: 'apiKey',
          in: 'header',
          name: 'X-API-Key',
        },
      },
      schemas: {
        // Standard error shape (#42) — see docs/api-errors.md.
        Error: {
          type: 'object',
          required: ['error', 'code'],
          properties: {
            error: {
              type: 'string',
              description: 'Safe, human-readable message. Always generic for 5xx.',
            },
            code: {
              type: 'string',
              description: 'Stable machine-readable code clients should branch on.',
              enum: [
                'VALIDATION_FAILED',
                'UNAUTHENTICATED',
                'TOKEN_INVALID',
                'FORBIDDEN',
                'NOT_FOUND',
                'RATE_LIMITED',
                'RPC_ERROR',
                'INTERNAL_ERROR',
              ],
            },
            requestId: {
              type: 'string',
              description: 'Correlates the response with server logs (also sent as X-Request-ID).',
            },
            details: {
              description: 'Optional field-level validation details (4xx only).',
            },
          },
        },
        VaccinationRecord: {
          type: 'object',
          properties: {
            vaccine_name: {
              type: 'string',
            },
            date_administered: {
              type: 'string',
              format: 'date',
              description:
                'Date-only field in ISO 8601 calendar format (YYYY-MM-DD), e.g. "2023-02-28". ' +
                'Represents the local calendar date of administration and is never shifted by time zone. ' +
                'Ambiguous values (timestamps, partial dates, non-ISO formats, or invalid calendar dates such as "2023-02-30") are rejected.',
              example: '2023-02-28',
            },
            issuer: {
              type: 'string',
            },
            timestamp: {
              type: 'string',
              format: 'date-time',
              description:
                'Timestamp field in ISO 8601 format (YYYY-MM-DDTHH:mm:ss[.sss]Z or with an explicit numeric offset). ' +
                'Values are normalized to UTC for storage and indexing; offsets are converted, not truncated. ' +
                'Ambiguous values (date-only strings, missing time zone designators, or non-ISO formats) are rejected.',
              example: '2023-02-28T23:30:00.000Z',
            },
            revoked: {
              type: 'boolean',
              description:
                'Whether this individual record has been revoked. Revocation is record-level and irreversible.',
            },
            revoked_at: {
              type: 'string',
              format: 'date-time',
              nullable: true,
              description: 'Timestamp of revocation, if revoked.',
            },
            revocation_reason: {
              type: 'string',
              nullable: true,
              description: 'Reason recorded for the revocation, if revoked.',
            },
          },
        },
        RevocationEvent: {
          type: 'object',
          description:
            'Emitted when a single vaccination record is revoked. Revocation affects only the targeted record; it does not revoke the wallet or the issuer. Revocation is irreversible.',
          properties: {
            record_id: {
              type: 'string',
              description: 'Identifier of the revoked record.',
            },
            issuer: {
              type: 'string',
              description: 'Issuer that originally issued the record.',
            },
            revoked_at: {
              type: 'string',
              format: 'date-time',
            },
            reason: {
              type: 'string',
            },
          },
        },
        DuplicateKey: {
          type: 'object',
          description:
            'Normalized uniqueness key for a vaccination record. Values are normalized (trimmed, lowercased, whitespace-collapsed) before comparison so formatting variants cannot bypass duplicate detection. Legitimate repeat doses are distinguished by dose number and date_administered.',
          properties: {
            patient_id: {
              type: 'string',
            },
            vaccine_name: {
              type: 'string',
              description: 'Normalized vaccine name.',
            },
            dose_number: {
              type: 'integer',
            },
            date_administered: {
              type: 'string',
              format: 'date',
            },
          },
        },
        IssuerState: {
          type: 'string',
          enum: ['pending', 'active', 'revoked'],
          description:
            'Issuer lifecycle state. Allowed transitions: pending -> active, active -> revoked, revoked -> active (re-add). Repeated identical operations are idempotent; disallowed transitions return an error.',
        },
        IssuerMetadataSource: {
          type: 'string',
          enum: ['registry', 'admin_verified', 'self_reported'],
          description:
            'Trusted source of an issuer metadata field. "registry" values come from an authoritative registry import, "admin_verified" values were reviewed and approved by an administrator, and "self_reported" values are unverified display text supplied by the issuer.',
        },
        IssuerMetadataField: {
          type: 'object',
          description:
            'A single governed issuer metadata field (name, location, etc.). Carries its trusted source, the permission required to update it, and whether it is verified for display to patients and verifiers.',
          required: ['value', 'source', 'verified'],
          properties: {
            value: {
              type: 'string',
              nullable: true,
              description: 'Current value of the field. Null when the field has not been provided.',
            },
            source: {
              $ref: '#/components/schemas/IssuerMetadataSource',
            },
            verified: {
              type: 'boolean',
              description:
                'True only when the value comes from a trusted source (registry or admin_verified). Unverified (self_reported) values must be clearly distinguished from verified organization data in user-facing records.',
            },
            update_permission: {
              type: 'string',
              description:
                'Permission required to update this field (e.g. "issuer:update_metadata" for self-reported fields, "admin:verify_issuer_metadata" for verified fields).',
            },
            updated_by: {
              type: 'string',
              nullable: true,
              description: 'Actor that last updated the field (issuer address or admin identifier).',
            },
            updated_at: {
              type: 'string',
              format: 'date-time',
              nullable: true,
              description: 'Timestamp of the last update to this field.',
            },
            verified_at: {
              type: 'string',
              format: 'date-time',
              nullable: true,
              description: 'Timestamp at which the value was last verified, if verified.',
            },
            verified_by: {
              type: 'string',
              nullable: true,
              description: 'Actor that verified the value, if verified.',
            },
          },
        },
        IssuerLocation: {
          type: 'object',
          description:
            'Governed location metadata for an issuer. Each sub-field is tracked independently so verified and unverified data can be distinguished.',
          properties: {
            country: {
              $ref: '#/components/schemas/IssuerMetadataField',
            },
            region: {
              $ref: '#/components/schemas/IssuerMetadataField',
            },
            city: {
              $ref: '#/components/schemas/IssuerMetadataField',
            },
            address_line: {
              $ref: '#/components/schemas/IssuerMetadataField',
            },
            postal_code: {
              $ref: '#/components/schemas/IssuerMetadataField',
            },
          },
        },
        IssuerMetadataAuditEntry: {
          type: 'object',
          description:
            'Immutable audit record for a change to issuer metadata. Every update to a governed field must produce one entry.',
          required: ['field', 'changed_at'],
          properties: {
            field: {
              type: 'string',
              description: 'Metadata field that changed (e.g. "name", "location.city").',
            },
            previous_value: {
              type: 'string',
              nullable: true,
            },
            new_value: {
              type: 'string',
              nullable: true,
            },
            source: {
              $ref: '#/components/schemas/IssuerMetadataSource',
            },
            changed_by: {
              type: 'string',
              description: 'Actor that performed the change.',
            },
            changed_at: {
              type: 'string',
              format: 'date-time',
            },
            reason: {
              type: 'string',
              nullable: true,
            },
          },
        },
        Issuer: {
          type: 'object',
          properties: {
            address: {
              type: 'string',
            },
            name: {
              type: 'string',
              description:
                'Display name of the issuer. Prefer the governed "metadata.name" field when present; this top-level value is retained for backwards compatibility.',
            },
            state: {
              $ref: '#/components/schemas/IssuerState',
            },
            metadata: {
              type: 'object',
              description:
                'Governed issuer metadata. Each field records its trusted source, update permission, and verification status so verified organization data can be distinguished from unverified display text.',
              properties: {
                name: {
                  $ref: '#/components/schemas/IssuerMetadataField',
                },
                location: {
                  $ref: '#/components/schemas/IssuerLocation',
                },
              },
            },
            updated_at: {
              type: 'string',
              format: 'date-time',
            },
          },
        },
        RecordHistoryEventType: {
          type: 'string',
          enum: ['issued', 'corrected', 'revoked', 'missing'],
          description:
            'Kind of event in a patient record history timeline. "missing" marks a record that is expected but not present; "corrected" marks a superseding correction of a prior record.',
        },
        RecordHistoryEvent: {
          type: 'object',
          description:
            'A single entry in a patient-friendly record history timeline. Events are ordered chronologically with a stable tie-breaker so the timeline is deterministic.',
          required: ['event_type', 'occurred_at', 'status'],
          properties: {
            event_id: {
              type: 'string',
              description: 'Stable identifier for the event, used as a tie-breaker when timestamps are equal.',
            },
            event_type: {
              $ref: '#/components/schemas/RecordHistoryEventType',
            },
            record_id: {
              type: 'string',
              nullable: true,
              description: 'Identifier of the vaccination record this event refers to.',
            },
            vaccine_name: {
              type: 'string',
              nullable: true,
            },
            dose_number: {
              type: 'integer',
              nullable: true,
            },
            date_administered: {
              type: 'string',
              format: 'date',
              nullable: true,
              description: 'Date the dose was administered (date-only, YYYY-MM-DD).',
            },
            occurred_at: {
              type: 'string',
              format: 'date-time',
              description: 'When the event occurred, normalized to UTC.',
            },
            issuer: {
              type: 'string',
              description: 'Issuer that issued or revoked the record.',
            },
            issuer_name: {
              type: 'string',
              nullable: true,
              description: 'Display name of the issuer, with verification status available via issuer_verified.',
            },
            issuer_verified: {
              type: 'boolean',
              description:
                'Whether the issuer name shown for this event comes from verified organization data. False indicates unverified display text.',
            },
            status: {
              type: 'string',
              enum: ['active', 'corrected', 'revoked', 'missing'],
              description:
                'Current status of the record as of this event. Missing, corrected, or revoked records must never be presented as active.',
            },
            provenance: {
              type: 'string',
              description: 'Where the event data came from (e.g. "on_chain", "issuer_api", "admin_correction").',
            },
            reason: {
              type: 'string',
              nullable: true,
              description: 'Reason for a revocation or correction, when applicable.',
            },
            supersedes_event_id: {
              type: 'string',
              nullable: true,
              description: 'For corrections, the event_id of the event being superseded.',
            },
          },
        },
        RecordHistoryTimeline: {
          type: 'object',
          description:
            'Chronological history of a patient\'s vaccination and revocation events. Ordered by occurred_at ascending, then event_id ascending for stable ordering.',
          required: ['patient_id', 'events'],
          properties: {
            patient_id: {
              type: 'string',
            },
            events: {
              type: 'array',
              items: {
                $ref: '#/components/schemas/RecordHistoryEvent',
              },
            },
            generated_at: {
              type: 'string',
              format: 'date-time',
            },
          },
        },
        AdminRotationProposal: {
          type: 'object',
          description:
            'Proposal to rotate the administrator key. Requires threshold approval and a delay before acceptance; can be cancelled before acceptance.',
          properties: {
            proposal_id: {
              type: 'string',
            },
            proposed_admin: {
              type: 'string',
            },
            proposed_by: {
              type: 'string',
            },
            approvals: {
              type: 'integer',
            },
            threshold: {
              type: 'integer',
            },
            created_at: {
              type: 'string',
              format: 'date-time',
            },
            expires_at: {
              type: 'string',
              format: 'date-time',
            },
            status: {
              type: 'string',
              enum: ['pending', 'accepted', 'cancelled', 'expired'],
            },
          },
        },
        AdminRotationRequest: {
          type: 'object',
          required: ['proposed_admin'],
          properties: {
            proposed_admin: {
              type: 'string',
            },
            reason: {
              type: 'string',
            },
          },
        },
        // --- SEP-10 authentication contracts ---------------------------------
        Sep10ChallengeRequest: {
          type: 'object',
          required: ['account'],
          properties: {
            account: {
              type: 'string',
              description: 'Stellar public key (G...) of the account requesting a challenge.',
              example: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
            },
          },
        },
        Sep10ChallengeResponse: {
          type: 'object',
          required: ['transaction', 'network_passphrase'],
          properties: {
            transaction: {
              type: 'string',
              description: 'Base64-encoded SEP-10 challenge transaction to be signed by the client.',
            },
            network_passphrase: {
              type: 'string',
              description: 'Stellar network passphrase the challenge is bound to.',
              example: 'Test SDF Network ; September 2015',
            },
          },
        },
        Sep10VerifyRequest: {
          type: 'object',
          required: ['transaction'],
          properties: {
            transaction: {
              type: 'string',
              description: 'Base64-encoded, client-signed SEP-10 challenge transaction.',
            },
          },
        },
        Sep10VerifyResponse: {
          type: 'object',
          required: ['token', 'expires_at'],
          properties: {
            token: {
              type: 'string',
              description: 'Signed JWT to send as `Authorization: Bearer <token>`.',
            },
            expires_at: {
              type: 'string',
              format: 'date-time',
              description: 'UTC instant at which the token expires.',
            },
          },
        },
        // --- Vaccination issue / revoke contracts ----------------------------
        IssueVaccinationRequest: {
          type: 'object',
          required: ['patient_id', 'vaccine_name', 'dose_number', 'date_administered', 'issuer'],
          properties: {
            patient_id: {
              type: 'string',
              description: 'Opaque patient identifier.',
            },
            vaccine_name: {
              type: 'string',
              description: 'Vaccine name; normalized before duplicate detection.',
            },
            dose_number: {
              type: 'integer',
              minimum: 1,
              description: 'Dose number within the series; distinguishes legitimate repeat doses.',
            },
            date_administered: {
              type: 'string',
              format: 'date',
              description: 'Date-only field in ISO 8601 calendar format (YYYY-MM-DD).',
              example: '2023-02-28',
            },
            issuer: {
              type: 'string',
              description: 'Stellar public key of the issuing authority.',
            },
          },
        },
        IssueVaccinationResponse: {
          type: 'object',
          required: ['record_id', 'record'],
          properties: {
            record_id: {
              type: 'string',
            },
            record: {
              $ref: '#/components/schemas/VaccinationRecord',
            },
          },
        },
        RevokeVaccinationRequest: {
          type: 'object',
          required: ['reason'],
          properties: {
            reason: {
              type: 'string',
              description: 'Reason recorded for the revocation. Revocation is record-level and irreversible.',
            },
          },
        },
        RevokeVaccinationResponse: {
          type: 'object',
          required: ['record_id', 'revoked', 'revoked_at'],
          properties: {
            record_id: {
              type: 'string',
            },
            revoked: {
              type: 'boolean',
            },
            revoked_at: {
              type: 'string',
              format: 'date-time',
            },
            revocation_reason: {
              type: 'string',
              nullable: true,
            },
            event: {
              $ref: '#/components/schemas/RevocationEvent',
            },
          },
        },
        // --- Verification contracts ------------------------------------------
        VerifyStatus: {
          type: 'string',
          enum: ['valid', 'revoked', 'absent', 'unavailable'],
          description:
            'Verification outcome. `valid`: record exists and is not revoked. `revoked`: record exists but was revoked. `absent`: no record matches. `unavailable`: the chain could not be queried; retry later.',
        },
        VerifyResponse: {
          type: 'object',
          required: ['status'],
          properties: {
            status: {
              $ref: '#/components/schemas/VerifyStatus',
            },
            record: {
              allOf: [{ $ref: '#/components/schemas/VaccinationRecord' }],
              nullable: true,
              description: 'Present for `valid` and `revoked`; null for `absent` and `unavailable`.',
            },
            checked_at: {
              type: 'string',
              format: 'date-time',
            },
          },
        },
        // --- Pagination envelopes --------------------------------------------
        PaginationMeta: {
          type: 'object',
          required: ['limit', 'offset', 'total'],
          properties: {
            limit: {
              type: 'integer',
              minimum: 1,
              maximum: 100,
              description: 'Maximum number of items returned in this page.',
            },
            offset: {
              type: 'integer',
              minimum: 0,
              description: 'Number of items skipped before this page.',
            },
            total: {
              type: 'integer',
              minimum: 0,
              description: 'Total number of items matching the query.',
            },
            next_offset: {
              type: 'integer',
              nullable: true,
              description: 'Offset to request the next page, or null when this is the last page.',
            },
          },
        },
        PaginatedVaccinationRecords: {
          type: 'object',
          required: ['data', 'pagination'],
          properties: {
            data: {
              type: 'array',
              items: {
                $ref: '#/components/schemas/VaccinationRecord',
              },
            },
            pagination: {
              $ref: '#/components/schemas/PaginationMeta',
            },
          },
        },
      },
      parameters: {
        Limit: {
          name: 'limit',
          in: 'query',
          required: false,
          description: 'Maximum number of items to return (default 20, max 100).',
          schema: {
            type: 'integer',
            minimum: 1,
            maximum: 100,
            default: 20,
          },
        },
        Offset: {
          name: 'offset',
          in: 'query',
          required: false,
          description: 'Number of items to skip before starting the page (default 0).',
          schema: {
            type: 'integer',
            minimum: 0,
            default: 0,
          },
        },
      },
      headers: {
        RateLimitLimit: {
          description: 'Request quota for the current window.',
          schema: { type: 'integer' },
        },
        RateLimitRemaining: {
          description: 'Requests remaining in the current window.',
          schema: { type: 'integer' },
        },
        RateLimitReset: {
          description: 'Seconds until the current rate-limit window resets.',
          schema: { type: 'integer' },
        },
        RetryAfter: {
          description: 'Seconds to wait before retrying (sent with 429 responses).',
          schema: { type: 'integer' },
        },
        RequestId: {
          description: 'Correlates the response with server logs.',
          schema: { type: 'string' },
        },
      },
      responses: {
        BadRequest: {
          description: 'Validation failed.',
          headers: {
            'X-Request-ID': { $ref: '#/components/headers/RequestId' },
          },
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/Error' },
              example: {
                error: 'Request validation failed.',
                code: 'VALIDATION_FAILED',
                requestId: 'req_example_0001',
              },
            },
          },
        },
        Unauthorized: {
          description: 'Missing or invalid credentials.',
          headers: {
            'X-Request-ID': { $ref: '#/components/headers/RequestId' },
          },
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/Error' },
              example: {
                error: 'Authentication required.',
                code: 'UNAUTHENTICATED',
                requestId: 'req_example_0002',
              },
            },
          },
        },
        Forbidden: {
          description: 'Authenticated but not permitted.',
          headers: {
            'X-Request-ID': { $ref: '#/components/headers/RequestId' },
          },
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/Error' },
              example: {
                error: 'You are not allowed to perform this action.',
                code: 'FORBIDDEN',
                requestId: 'req_example_0003',
              },
            },
          },
        },
        NotFound: {
          description: 'Resource not found.',
          headers: {
            'X-Request-ID': { $ref: '#/components/headers/RequestId' },
          },
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/Error' },
              example: {
                error: 'Resource not found.',
                code: 'NOT_FOUND',
                requestId: 'req_example_0004',
              },
            },
          },
        },
        RateLimited: {
          description: 'Too many requests.',
          headers: {
            'X-Request-ID': { $ref: '#/components/headers/RequestId' },
            'RateLimit-Limit': { $ref: '#/components/headers/RateLimitLimit' },
            'RateLimit-Remaining': { $ref: '#/components/headers/RateLimitRemaining' },
            'RateLimit-Reset': { $ref: '#/components/headers/RateLimitReset' },
            'Retry-After': { $ref: '#/components/headers/RetryAfter' },
          },
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/Error' },
              example: {
                error: 'Too many requests. Please retry later.',
                code: 'RATE_LIMITED',
                requestId: 'req_example_0005',
              },
            },
          },
        },
        InternalError: {
          description: 'Unexpected server error. Message is always generic.',
          headers: {
            'X-Request-ID': { $ref: '#/components/headers/RequestId' },
          },
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/Error' },
              example: {
                error: 'An unexpected error occurred.',
                code: 'INTERNAL_ERROR',
                requestId: 'req_example_0006',
              },
            },
          },
        },
      },
    },
    paths: {
      '/auth/sep10/challenge': {
        post: {
          tags: ['Auth'],
          summary: 'Request a SEP-10 challenge transaction',
          description:
            'Returns a challenge transaction the client must sign with the account key. ' +
            'Legacy unversioned path `/auth/sep10/challenge` is still served but is deprecated and ' +
            'returns a `Deprecation` header; use `/v1/auth/sep10/challenge`.',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/Sep10ChallengeRequest' },
                example: {
                  account: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
                },
              },
            },
          },
          responses: {
            '200': {
              description: 'Challenge transaction issued.',
              headers: {
                'X-Request-ID': { $ref: '#/components/headers/RequestId' },
                'RateLimit-Limit': { $ref: '#/components/headers/RateLimitLimit' },
                'RateLimit-Remaining': { $ref: '#/components/headers/RateLimitRemaining' },
                'RateLimit-Reset': { $ref: '#/components/headers/RateLimitReset' },
              },
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/Sep10ChallengeResponse' },
                  example: {
                    transaction: 'AAAAAgAAAAB...example-challenge-transaction...',
                    network_passphrase: 'Test SDF Network ; September 2015',
                  },
                },
              },
            },
            '400': { $ref: '#/components/responses/BadRequest' },
            '429': { $ref: '#/components/responses/RateLimited' },
            '500': { $ref: '#/components/responses/InternalError' },
          },
        },
      },
      '/auth/sep10/verify': {
        post: {
          tags: ['Auth'],
          summary: 'Verify a signed SEP-10 challenge and issue a JWT',
          description:
            'Legacy unversioned path `/auth/sep10/verify` is still served but is deprecated and ' +
            'returns a `Deprecation` header; use `/v1/auth/sep10/verify`.',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/Sep10VerifyRequest' },
                example: {
                  transaction: 'AAAAAgAAAAB...example-signed-transaction...',
                },
              },
            },
          },
          responses: {
            '200': {
              description: 'Signed challenge accepted; bearer token issued.',
              headers: {
                'X-Request-ID': { $ref: '#/components/headers/RequestId' },
                'RateLimit-Limit': { $ref: '#/components/headers/RateLimitLimit' },
                'RateLimit-Remaining': { $ref: '#/components/headers/RateLimitRemaining' },
                'RateLimit-Reset': { $ref: '#/components/headers/RateLimitReset' },
              },
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/Sep10VerifyResponse' },
                  example: {
                    token: 'example.jwt.token',
                    expires_at: '2023-02-28T23:30:00.000Z',
                  },
                },
              },
            },
            '400': { $ref: '#/components/responses/BadRequest' },
            '401': { $ref: '#/components/responses/Unauthorized' },
            '429': { $ref: '#/components/responses/RateLimited' },
            '500': { $ref: '#/components/responses/InternalError' },
          },
        },
      },
      '/vaccinations': {
        post: {
          tags: ['Vaccinations'],
          summary: 'Issue a vaccination record',
          description:
            'Requires bearer authentication. Legacy unversioned path `/vaccinations` is still served ' +
            'but is deprecated and returns a `Deprecation` header; use `/v1/vaccinations`.',
          security: [{ bearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/IssueVaccinationRequest' },
                example: {
                  patient_id: 'patient_example_001',
                  vaccine_name: 'COVID-19',
                  dose_number: 1,
                  date_administered: '2023-02-28',
                  issuer: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
                },
              },
            },
          },
          responses: {
            '201': {
              description: 'Record issued.',
              headers: {
                'X-Request-ID': { $ref: '#/components/headers/RequestId' },
                'RateLimit-Limit': { $ref: '#/components/headers/RateLimitLimit' },
                'RateLimit-Remaining': { $ref: '#/components/headers/RateLimitRemaining' },
                'RateLimit-Reset': { $ref: '#/components/headers/RateLimitReset' },
              },
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/IssueVaccinationResponse' },
                  example: {
                    record_id: 'record_example_001',
                    record: {
                      vaccine_name: 'COVID-19',
                      date_administered: '2023-02-28',
                      issuer: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
                      timestamp: '2023-02-28T23:30:00.000Z',
                      revoked: false,
                      revoked_at: null,
                      revocation_reason: null,
                    },
                  },
                },
              },
            },
            '400': { $ref: '#/components/responses/BadRequest' },
            '401': { $ref: '#/components/responses/Unauthorized' },
            '403': { $ref: '#/components/responses/Forbidden' },
            '429': { $ref: '#/components/responses/RateLimited' },
            '500': { $ref: '#/components/responses/InternalError' },
          },
        },
        get: {
          tags: ['Vaccinations'],
          summary: 'List vaccination records',
          description:
            'Paginated listing. Legacy unversioned path `/vaccinations` is still served but is ' +
            'deprecated and returns a `Deprecation` header; use `/v1/vaccinations`.',
          security: [{ bearerAuth: [] }],
          parameters: [
            { $ref: '#/components/parameters/Limit' },
            { $ref: '#/components/parameters/Offset' },
          ],
          responses: {
            '200': {
              description: 'A page of vaccination records.',
              headers: {
                'X-Request-ID': { $ref: '#/components/headers/RequestId' },
                'RateLimit-Limit': { $ref: '#/components/headers/RateLimitLimit' },
                'RateLimit-Remaining': { $ref: '#/components/headers/RateLimitRemaining' },
                'RateLimit-Reset': { $ref: '#/components/headers/RateLimitReset' },
              },
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/PaginatedVaccinationRecords' },
                  example: {
                    data: [
                      {
                        vaccine_name: 'COVID-19',
                        date_administered: '2023-02-28',
                        issuer: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
                        timestamp: '2023-02-28T23:30:00.000Z',
                        revoked: false,
                        revoked_at: null,
                        revocation_reason: null,
                      },
                    ],
                    pagination: {
                      limit: 20,
                      offset: 0,
                      total: 1,
                      next_offset: null,
                    },
                  },
                },
              },
            },
            '400': { $ref: '#/components/responses/BadRequest' },
            '401': { $ref: '#/components/responses/Unauthorized' },
            '429': { $ref: '#/components/responses/RateLimited' },
            '500': { $ref: '#/components/responses/InternalError' },
          },
        },
      },
      '/vaccinations/{recordId}/revoke': {
        post: {
          tags: ['Vaccinations'],
          summary: 'Revoke a single vaccination record',
          description:
            'Revocation is record-level and irreversible. Legacy unversioned path ' +
            '`/vaccinations/{recordId}/revoke` is still served but is deprecated and returns a ' +
            '`Deprecation` header; use `/v1/vaccinations/{recordId}/revoke`.',
          security: [{ bearerAuth: [] }],
          parameters: [
            {
              name: 'recordId',
              in: 'path',
              required: true,
              schema: { type: 'string' },
              example: 'record_example_001',
            },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/RevokeVaccinationRequest' },
                example: {
                  reason: 'Issued in error',
                },
              },
            },
          },
          responses: {
            '200': {
              description: 'Record revoked.',
              headers: {
                'X-Request-ID': { $ref: '#/components/headers/RequestId' },
                'RateLimit-Limit': { $ref: '#/components/headers/RateLimitLimit' },
                'RateLimit-Remaining': { $ref: '#/components/headers/RateLimitRemaining' },
                'RateLimit-Reset': { $ref: '#/components/headers/RateLimitReset' },
              },
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/RevokeVaccinationResponse' },
                  example: {
                    record_id: 'record_example_001',
                    revoked: true,
                    revoked_at: '2023-02-28T23:30:00.000Z',
                    revocation_reason: 'Issued in error',
                    event: {
                      record_id: 'record_example_001',
                      issuer: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
                      revoked_at: '2023-02-28T23:30:00.000Z',
                      reason: 'Issued in error',
                    },
                  },
                },
              },
            },
            '400': { $ref: '#/components/responses/BadRequest' },
            '401': { $ref: '#/components/responses/Unauthorized' },
            '403': { $ref: '#/components/responses/Forbidden' },
            '404': { $ref: '#/components/responses/NotFound' },
            '429': { $ref: '#/components/responses/RateLimited' },
            '500': { $ref: '#/components/responses/InternalError' },
          },
        },
      },
      '/verify/{recordId}': {
        get: {
          tags: ['Verification'],
          summary: 'Verify a vaccination record',
          description:
            'Returns the verification status of a record. Legacy unversioned path `/verify/{recordId}` ' +
            'is still served but is deprecated and returns a `Deprecation` header; use ' +
            '`/v1/verify/{recordId}`.',
          parameters: [
            {
              name: 'recordId',
              in: 'path',
              required: true,
              schema: { type: 'string' },
              example: 'record_example_001',
            },
          ],
          responses: {
            '200': {
              description: 'Verification result.',
              headers: {
                'X-Request-ID': { $ref: '#/components/headers/RequestId' },
                'RateLimit-Limit': { $ref: '#/components/headers/RateLimitLimit' },
                'RateLimit-Remaining': { $ref: '#/components/headers/RateLimitRemaining' },
                'RateLimit-Reset': { $ref: '#/components/headers/RateLimitReset' },
              },
              content: {
                'application/json': {
                  schema: { $ref: '#/components/schemas/VerifyResponse' },
                  examples: {
                    valid: {
                      summary: 'Record is valid',
                      value: {
                        status: 'valid',
                        record: {
                          vaccine_name: 'COVID-19',
                          date_administered: '2023-02-28',
                          issuer: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
                          timestamp: '2023-02-28T23:30:00.000Z',
                          revoked: false,
                          revoked_at: null,
                          revocation_reason: null,
                        },
                        checked_at: '2023-02-28T23:30:00.000Z',
                      },
                    },
                    revoked: {
                      summary: 'Record was revoked',
                      value: {
                        status: 'revoked',
                        record: {
                          vaccine_name: 'COVID-19',
                          date_administered: '2023-02-28',
                          issuer: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
                          timestamp: '2023-02-28T23:30:00.000Z',
                          revoked: true,
                          revoked_at: '2023-02-28T23:30:00.000Z',
                          revocation_reason: 'Issued in error',
                        },
                        checked_at: '2023-02-28T23:30:00.000Z',
                      },
                    },
                    absent: {
                      summary: 'No matching record',
                      value: {
                        status: 'absent',
                        record: null,
                        checked_at: '2023-02-28T23:30:00.000Z',
                      },
                    },
                    unavailable: {
                      summary: 'Chain unavailable; retry later',
                      value: {
                        status: 'unavailable',
                        record: null,
                        checked_at: '2023-02-28T23:30:00.000Z',
                      },
                    },
                  },
                },
              },
            },
            '400': { $ref: '#/components/responses/BadRequest' },
            '429': { $ref: '#/components/responses/RateLimited' },
            '500': { $ref: '#/components/responses/InternalError' },
          },
        },
      },
    },
  },
  apis: [
    path.join(__dirname, 'routes', '*.js'),
    path.join(__dirname, 'routes', 'docs', '*.js'),
    path.join(__dirname, 'swagger.js'),
  ],
};

const specs = swaggerJsdoc(options);

module.exports = specs;
