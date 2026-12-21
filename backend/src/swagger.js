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
        url: 'http://localhost:4000',
        description: 'Development server',
      },
      {
        url: 'http://backend:4000',
        description: 'Docker server',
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
      },
    },
  },
  apis: [path.join(__dirname, 'routes', '*.js'), path.join(__dirname, 'routes', 'docs', '*.js')],
};

const specs = swaggerJsdoc(options);

module.exports = specs;
