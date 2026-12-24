# API Reference — VacciChain

Base URL: `http://localhost:4000/v1`

This document lists the versioned API endpoints, request/response schemas,
authentication requirements, and executable examples. Every example below is
exercised against a local test stack by
`backend/test/api-reference.examples.test.ts`; if you change an endpoint,
update that test and this document together.

Field-level definitions — units, accepted values, optionality, and source of truth for
vaccination, issuer, and verification records — are maintained in the
[Data Dictionary](./data-dictionary.md). Where this reference and the dictionary
describe the same field, the dictionary is authoritative; this document links to it
rather than duplicating the field tables.

## Authentication
## Conventions

### Authentication

- SEP-10 flow issues a JWT on successful verification.
- Include the JWT as `Authorization: Bearer <token>` for protected endpoints.
- Third-party verifiers may authenticate with an API key via `X-API-Key`
  instead of a JWT (see [Verifier API Keys](#verifier-api-keys)).

### Error shape

All error responses use the same envelope:

```json
{
  "error": "Human-readable summary",
  "code": "VALIDATION_FAILED",
  "requestId": "req_01HZX8Y7V6QK3M2N4P5R6S7T8U",
  "details": { "field": "limit" }
}
```

- `error`: human-readable message; do not branch on this string.
- `code`: stable machine-readable error code (table below).
- `requestId`: correlation id, also returned in the `X-Request-Id` response header.
- `details`: optional object with field-level context; may be omitted.

| `code` | HTTP status | Meaning |
|--------|-------------|---------|
| `VALIDATION_FAILED` | 400 | Request body or query failed schema validation |
| `UNAUTHENTICATED` | 401 | Missing or malformed credentials |
| `TOKEN_INVALID` | 401 | JWT signature invalid, expired, or challenge verification failed |
| `FORBIDDEN` | 403 | Authenticated but not permitted (role, scope, or issuer state) |
| `NOT_FOUND` | 404 | Resource does not exist |
| `RATE_LIMITED` | 429 | Rate limit exceeded |
| `RPC_ERROR` | 502 | Stellar RPC or contract call failed |
| `INTERNAL_ERROR` | 500 | Unexpected server error |

Domain-specific codes (`DUPLICATE_RECORD`, `CONSENT_ABSENT`, `CONSENT_REVOKED`,
`CONSENT_CHANGED`, `ISSUER_UNAUTHORIZED`) are documented with the endpoints
that emit them.

### Rate limiting

Sensitive endpoints are rate limited per trusted client identity. The client
identity is derived from the connection's remote address; forwarding headers
(`X-Forwarded-For`, `X-Real-IP`, `Forwarded`) are only honored when the request
arrives from a configured trusted proxy. Spoofed forwarding headers from
untrusted peers are ignored.

Rate-limited endpoints:

- `POST /v1/auth/sep10`
- `POST /v1/auth/verify`
- `GET /v1/verify/:wallet` (public verification)
- Onboarding endpoints
- `POST /batch/verify` (analytics service)

Every rate-limited response includes:

- `RateLimit-Limit`: maximum requests permitted in the current window
- `RateLimit-Remaining`: requests remaining in the current window
- `RateLimit-Reset`: seconds until the window resets
- `Retry-After`: seconds to wait before retrying (present on 429 responses)

When a limit is exceeded the endpoint returns 429 with the standard error
envelope:

```json
{
  "error": "Too many requests",
  "code": "RATE_LIMITED",
  "requestId": "req_01HZX8Y7V6QK3M2N4P5R6S7T8U",
  "details": { "retryAfter": 30 }
}
```

`details.retryAfter` is the number of seconds until the client may retry,
matching the `Retry-After` header.

---

## POST /v1/auth/sep10

Generates a SEP-10 challenge transaction for the provided public key.

Request:
```json
{ "public_key": "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7" }
```

Response (200):
```json
{
  "transaction": "AAAAAgAAAAB...",
  "network_passphrase": "Test SDF Network ; September 2015",
  "nonce": "b7f3c2e1-9a4d-4c8e-8f1a-2d6e7c9b0a11"
}
```

Errors:
- 400 `VALIDATION_FAILED`: missing or invalid `public_key`
- 429 `RATE_LIMITED`: see Rate limiting

---

## POST /v1/auth/verify

Verify a signed SEP-10 challenge and return a JWT.

Request:
```json
{ "transaction": "AAAAAgAAAAB..." }
```

Response (200):
```json
{
  "token": "<jwt>",
  "wallet": "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
  "role": "patient",
  "expires_in": 3600
}
```

`role` is one of `patient`, `issuer`, `admin`.

Errors:
- 400 `VALIDATION_FAILED`: missing `transaction`
- 401 `TOKEN_INVALID`: invalid signature, unknown nonce, or expired challenge
- 429 `RATE_LIMITED`: see Rate limiting

---

## Revocation semantics

Revocation is **record-level and irreversible**. Revoking a vaccination record affects only that individual record; it does not revoke the patient's wallet, does not revoke the issuer's permission, and does not affect any other record held by the same wallet or issued by the same issuer.

- **Scope:** a single `token_id`. Other records for the same wallet remain valid and verifiable.
- **Irreversibility:** a revoked record cannot be un-revoked or re-issued with the same `token_id`. Re-vaccination must mint a new record.
- **Event representation:** each revocation emits a `revoke` contract event containing `{ token_id, issuer, revoked_at }`. Verifiers must treat any record with a `revoke` event as invalid regardless of other fields.
- **Verifier interpretation:** `GET /verify/:wallet` excludes revoked records from `records` and reports `verified: true` only if at least one non-revoked record remains (per policy). Revoked records are never counted as valid.

Field definitions for `token_id`, `issuer`, `revoked_at`, and the revocation status
values are specified in the [Data Dictionary](./data-dictionary.md#revocation).

---

## Correction and revocation workflow

Mistaken or incomplete records are corrected through an accountable, auditable
request → approve → execute workflow. Records are immutable: an executed
correction never edits a record in place. Instead, the original record is
revoked and a new record is minted with a new `token_id`; the audit trail links
the two.

### Roles

| Role | May request | May approve | May execute |
|------|-------------|-------------|-------------|
| Patient (wallet holder) | Yes | No | No |
| Issuer that minted the record | Yes | Yes (own requests only) | Yes (own requests only) |
| Second issuer (independent reviewer) | No | Yes (requests from another issuer) | No |
| Administrator | Yes | Yes | Yes |

- A request must be approved by a party other than the requester (separation of
  duties). Self-approval is rejected with `403`.
- Execution is performed by the issuer that minted the original record, or by an
  administrator acting on its behalf.
- Patients may request a correction or revocation of their own records but
  cannot approve or execute it.

### Audit fields

Every request, approval, rejection, cancellation, and execution emits an audit
event with the following fields:

```json
{
  "event": "correction.executed",
  "request_id": "corr_01H...",
  "token_id": "abc123",
  "action": "correct",
  "actor": "G...",
  "actor_role": "issuer",
  "reason": "incorrect batch number",
  "timestamp": "2026-05-01T12:34:56Z",
  "replacement_token_id": "def456"
}
```

- `event`: one of `correction.requested`, `correction.approved`,
  `correction.rejected`, `correction.cancelled`, `correction.executed`.
- `actor` and `actor_role`: the authenticated party performing the action.
- `reason`: free-text justification supplied by the requester (required).
- `replacement_token_id`: present only on `correction.executed` for `correct`
  actions; `null` for `revoke` actions.
- Audit events are append-only and retained for the lifetime of the record.

### Limits of editing immutable records

- The original record's on-chain data is never modified. A correction revokes
  the original `token_id` and mints a replacement; both remain visible in the
  audit trail.
- A revoked `token_id` cannot be un-revoked or reused (see Revocation semantics).
- Requests expire after a configured window (default 7 days) and cannot be
  executed after expiry.
- Executed or cancelled requests cannot be replayed; repeating an execution
  returns `409`.

### Endpoints

#### POST /vaccination/corrections

Create a correction or revocation request. Patient or issuer action.

Headers:
- `Authorization: Bearer <jwt>`

Request:
```json
{
  "token_id": "abc123",
  "action": "correct",
  "reason": "incorrect batch number",
  "replacement": {
    "vaccine": "COVID-19",
    "date": "2026-05-01",
    "batch": "BATCH-124"
  }
}
```

- `action`: `correct` or `revoke`. `replacement` is required for `correct` and
  must be omitted for `revoke`.
- `reason` is required and must be non-empty.

Response (201):
```json
{
  "request_id": "corr_01H...",
  "status": "pending",
  "token_id": "abc123",
  "action": "correct",
  "requested_by": "G...",
  "created_at": "2026-05-01T12:34:56Z",
  "expires_at": "2026-05-08T12:34:56Z"
}
```

Errors:
- 400: validation error (missing `reason`, invalid `action`, missing or unexpected `replacement`)
- 403: caller is not the record's patient or issuer
- 404: `token_id` not found
- 409: a pending request already exists for this `token_id`

#### POST /vaccination/corrections/:request_id/approve

Approve a pending request. Issuer (other than the requester) or administrator.

Headers:
- `Authorization: Bearer <jwt>`

Response (200):
```json
{
  "request_id": "corr_01H...",
  "status": "approved",
  "approved_by": "G...",
  "approved_at": "2026-05-01T13:00:00Z"
}
```

Errors:
- 403: caller is not permitted to approve, or is the requester
- 404: request not found
- 409: request is not `pending` or has expired

#### POST /vaccination/corrections/:request_id/reject

Reject a pending request. Same authorization as approve.

Response (200):
```json
{
  "request_id": "corr_01H...",
  "status": "rejected",
  "rejected_by": "G...",
  "rejected_at": "2026-05-01T13:00:00Z"
}
```

Errors:
- 403: caller is not permitted to reject, or is the requester
- 404: request not found
- 409: request is not `pending` or has expired

#### POST /vaccination/corrections/:request_id/cancel

Cancel a pending request. The requester or an administrator.

Response (200):
```json
{
  "request_id": "corr_01H...",
  "status": "cancelled",
  "cancelled_by": "G...",
  "cancelled_at": "2026-05-01T13:00:00Z"
}
```

Errors:
- 403: caller is neither the requester nor an administrator
- 404: request not found
- 409: request is not `pending`

#### POST /vaccination/corrections/:request_id/execute

Execute an approved request. Issuer that minted the original record, or
administrator.

Headers:
- `Authorization: Bearer <jwt>`
- `Idempotency-Key: <opaque-client-key>` (optional but strongly recommended)

Response (200) — `correct`:
```json
{
  "request_id": "corr_01H...",
  "status": "executed",
  "token_id": "abc123",
  "revoked": true,
  "replacement_token_id": "def456",
  "executed_by": "G...",
  "executed_at": "2026-05-01T13:30:00Z"
}
```

Response (200) — `revoke`:
```json
{
  "request_id": "corr_01H...",
  "status": "executed",
  "token_id": "abc123",
  "revoked": true,
  "replacement_token_id": null,
  "executed_by": "G...",
  "executed_at": "2026-05-01T13:30:00Z"
}
```

Errors:
- 403: caller is not permitted to execute
- 404: request not found
- 409: request is not `approved`, has expired, or was already executed
- 422: replacement record fails validation or is a duplicate (see Duplicate-record detection)

---

## Duplicate-record detection

The duplicate key is defined as the normalized tuple `(patient_wallet, vaccine, date, batch)`:

- `patient_wallet` is normalized to its canonical Stellar public key form.
- `vaccine` and `batch` are trimmed, case-folded, and internal whitespace collapsed.
- `date` is normalized to ISO-8601 `YYYY-MM-DD`.

Formatting variants that normalize to the same tuple are treated as duplicates. Uniqueness is enforced atomically in the contract, so concurrent submissions cannot both succeed. Legitimate repeat doses are distinguished by a different `date` or `batch` and are therefore not duplicates.

Errors:
- 409: duplicate record detected (normalized key already exists)

---

## Issuer lifecycle

Issuers move through the following states: `Active`, `Revoked`, `Removed`.

Allowed transitions:
- `Active -> Revoked` (revoke issuer permission)
- `Active -> Removed` (administrator removal)
- `Removed -> Active` (re-add)
- `Revoked -> Active` (re-add)

Disallowed transitions (return an error, no state change):
- `Revoked -> Removed`, `Removed -> Revoked`
- Any transition from a non-existent issuer

Repeated operations are idempotent where the target state already holds (e.g. revoking an already-`Revoked` issuer is a no-op success); conflicting transitions return an explicit error. Every transition emits an auditable event `{ issuer, from_state, to_state, actor, timestamp }`.

---

## Administrator rotation and recovery

Administrator key rotation and recovery use a threshold proposal/acceptance flow:

- **Threshold:** a configurable number of current administrators must approve a rotation proposal.
- **Delay:** an approved proposal takes effect only after a configurable delay, during which it can be cancelled.
- **Cancellation:** any current administrator may cancel a pending proposal before it executes.
- **Emergency:** an emergency path may bypass the delay only when the threshold is met and is recorded as an auditable emergency event.
- **Expiry and replay:** proposals expire after a configured window; expired or already-executed proposals are rejected to prevent replay.

Endpoints:
- `POST /admin/rotation/propose` — create a rotation proposal (admin-only)
- `POST /admin/rotation/approve` — approve a pending proposal (admin-only)
- `POST /admin/rotation/cancel` — cancel a pending proposal (admin-only)
- `POST /admin/rotation/execute` — execute an approved, matured proposal
- `POST /admin/recovery/emergency` — initiate emergency recovery (threshold required)

Errors:
- 401/403: unauthorized or insufficient approvals
- 409: proposal expired, already executed, or replayed

---

## POST /v1/vaccination/issue

Mint a vaccination NFT for a patient. Issuer-only action.

Headers:
- `Authorization: Bearer <issuer_jwt>`
- `Idempotency-Key: <opaque-client-key>` (optional but strongly recommended)

Request body:
```json
{
  "patient_wallet": "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
  "vaccine": "COVID-19",
  "date": "2026-05-01",
  "batch": "BATCH-123",
  "metadata": { "lot": "L-123" }
}
```

Date and time semantics (authoritative field definitions in the
[Data Dictionary](./data-dictionary.md#dates)):

- `date` is a **date-only** field in ISO 8601 calendar form `YYYY-MM-DD`. It
  represents the calendar date of vaccination and carries no time zone; it is
  never converted or shifted between time zones.
- Timestamp fields (e.g. `issued_at`) are **UTC timestamps** in RFC 3339 form
  with an explicit `Z` or numeric offset (e.g. `2026-05-01T12:34:56Z`). They are
  normalized to UTC for storage and indexing.
- Ambiguous values are rejected with 400: date-times supplied for `date`,
  date-only values supplied for timestamp fields, missing offsets on timestamp
  fields, and invalid calendar dates (e.g. `2026-02-30`).
- Leap days (`2024-02-29`) are valid date-only values; non-leap `02-29` is
  rejected.

Dose series and issuer identity semantics (which fields identify a dose within a
series, and how `issuer` is resolved to a canonical issuer identity) are defined in
the [Data Dictionary](./data-dictionary.md#dose-series).

Response (201):
```json
{
  "token_id": "abc123",
  "contract_tx": "5f2b1c0d9e8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c",
  "issued_at": "2026-05-01T12:34:56Z"
}
```

Errors:
- 400 `VALIDATION_FAILED`: missing fields, ambiguous or invalid date/timestamp
- 401 `UNAUTHENTICATED` / `TOKEN_INVALID`: missing or invalid issuer JWT
- 403 `ISSUER_UNAUTHORIZED`: issuer not authorized (issuer not `Active`)
- 409 `DUPLICATE_RECORD`: duplicate record detected (see Duplicate-record detection)
- 422 `CONSENT_ABSENT` / `CONSENT_REVOKED` / `CONSENT_CHANGED`: see Consent & Allowlist Semantics
- 429 `RATE_LIMITED`: see Rate limiting
- 502 `RPC_ERROR`: contract call failed

### Idempotency contract

Mint requests are idempotent end to end when an `Idempotency-Key` header is supplied.

- **Scope:** a key is scoped to the authenticated issuer *and* a hash of the normalized request payload. The same key used by a different issuer, or with a different payload, is a distinct request.
- **Persistence:** key → outcome mappings are stored durably and survive service restarts.
- **Replay:** repeating the same request (same issuer, same key, same payload) returns the original outcome — the original status code and response body — without minting a second record.
- **Conflict:** reusing a key with a different payload for the same issuer returns `409` with an idempotency conflict error.
- **TTL:** idempotency records are retained for 24 hours after the original request; keys may be reused after expiry.
- Requests without an `Idempotency-Key` are processed normally and are not deduplicated.

---

## GET /v1/vaccination/:wallet

Fetch vaccination records for a wallet, paginated.

Headers:
- `Authorization: Bearer <jwt>` (or `X-API-Key` with the `records:read` scope)

Query parameters:
- `offset` (integer, default `0`, minimum `0`): number of records to skip.
- `limit` (integer, default `20`, minimum `1`, maximum `100`): page size. Requests above the maximum are rejected.

Ordering is stable: records are sorted by `created_at` descending, then by `token_id` descending as a tiebreaker. This ordering is deterministic across pages, so records added during pagination appear at the front and do not cause existing records to be skipped or duplicated within a page boundary.

Response (200):
```json
{
  "wallet": "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
  "data": [
    {
      "token_id": "abc123",
      "vaccine": "COVID-19",
      "date": "2026-05-01",
      "issuer": "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H"
    }
  ],
  "pagination": {
    "offset": 0,
    "limit": 20,
    "total": 42,
    "has_more": true,
    "next_offset": 20
  }
}
```

Metadata fields:
- `data`: records for the current page.
- `pagination.offset`: offset used for this page.
- `pagination.limit`: effective page size.
- `pagination.total`: total number of records for the wallet.
- `pagination.has_more`: `true` when further pages exist.
- `pagination.next_offset`: offset to request the next page, or `null` on the last page.

An empty dataset returns `200` with `data: []`, `pagination.total: 0`, `pagination.has_more: false`, and `pagination.next_offset: null`. An offset beyond the last record returns `200` with an empty `data` array.

Errors:
- 400 `VALIDATION_FAILED`: invalid `offset` or `limit` (non-integer, below minimum, or above the maximum page size)
- 401 `UNAUTHENTICATED` / `TOKEN_INVALID`: missing or invalid credentials
- 403 `FORBIDDEN`: API key lacks the `records:read` scope
- 404 `NOT_FOUND`: wallet not found (no records)

Revoked records are excluded from `records`; see Revocation semantics. Field
definitions for the record objects returned in `data` are in the
[Data Dictionary](./data-dictionary.md#vaccination-record).
Revoked records are excluded from `data`; see Revocation semantics.

---

## GET /v1/verify/:wallet

Public endpoint returning aggregated verification result. Authenticate with a
JWT or with `X-API-Key` carrying the `verify:read` scope.

The response always includes a `status` field that distinguishes the four possible data states. Clients MUST branch on `status` and MUST NOT treat `verified` alone as a medical determination.

| `status` | Meaning | `verified` | Interpretation |
|----------|---------|------------|----------------|
| `valid` | All expected records are present and none are revoked. | `true` | Records exist and are currently valid. |
| `revoked` | One or more records exist but have been revoked on-chain. | `false` | Do not treat as verified; revoked records are not valid. |
| `absent` | The wallet has no vaccination records. | `false` | No determination can be made. |
| `unavailable` | Records could not be retrieved (RPC/contract failure, timeout, or indexer error). | `false` | Unknown state — MUST NOT be interpreted as valid verification. |

Response (200) — valid:
```json
{
  "wallet": "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
  "status": "valid",
  "verified": true,
  "records": [
    {
      "vaccine": "COVID-19",
      "date": "2026-05-01",
      "issuer": "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H"
    }
  ]
}
```

Response (200) — revoked:
```json
{
  "wallet": "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
  "status": "revoked",
  "verified": false,
  "records": [
    {
      "vaccine": "COVID-19",
      "date": "2026-05-01",
      "issuer": "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H",
      "revoked": true
    }
  ]
}
```

Response (200) — absent:
```json
{
  "wallet": "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
  "status": "absent",
  "verified": false,
  "records": []
}
```

Response (200) — unavailable:
```json
{
  "wallet": "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
  "status": "unavailable",
  "verified": false,
  "records": []
}
```

Errors:
- 400 `VALIDATION_FAILED`: malformed wallet address
- 401 `UNAUTHENTICATED` / `TOKEN_INVALID`: missing or invalid credentials
- 403 `FORBIDDEN`: API key lacks the `verify:read` scope
- 429 `RATE_LIMITED`: see Rate limiting

Revoked records are excluded and never counted as valid; see Revocation semantics.

> **Rule:** An RPC or contract failure MUST NOT be collapsed into a positive verification result. When data cannot be retrieved, the endpoint returns `status: "unavailable"` with `verified: false`; it never returns `verified: true` for missing, revoked, or unavailable data. This endpoint reports record state only and is not a medical determination.

Public verification never returns prohibited fields. The following are omitted from
`/verify/:wallet` responses regardless of consent state:
- `metadata` (free-form issuer metadata, e.g. lot numbers)
- `batch`
- `patient_wallet` linkage beyond the queried wallet itself
- any internal `contract_tx` or storage keys

Only `vaccine`, `date`, and `issuer` are exposed per record. Public-chain data is
not private; this endpoint only limits what the API surfaces.

The `status` enum values (`valid`, `revoked`, `absent`, `unavailable`), the
`verified` boolean, and the per-record `revoked` flag are defined in the
[Data Dictionary](./data-dictionary.md#verification-status).

---

## GET /patient/export

Download a portable copy of the authenticated patient's own records. Patient-only action.

Headers:
- `Authorization: Bearer <patient_jwt>`

The export is scoped to the wallet bound to the presented JWT. The wallet is
derived from the token and cannot be overridden by any query parameter or
request body; requests that attempt to supply a different wallet are rejected
with `400`. Only records belonging to the connected patient are included, and
only records for which the patient's consent is currently granted are
exported. Records belonging to other wallets, revoked records, and records
hidden by consent state are never included.

Query parameters:
- `format` (string, optional, default `json`): only `json` is supported in
  schema version `1`. Any other value is rejected with `400`.

Response (200):
```json
{
  "schema_version": "1",
  "exported_at": "2026-05-01T12:34:56Z",
  "wallet": "G...",
  "status": "complete",
  "records": [
    {
      "token_id": "abc123",
      "vaccine": "COVID-19",
      "date": "2026-05-01",
      "batch": "BATCH-123",
      "issuer": "G...",
      "issued_at": "2026-05-01T12:34:56Z",
      "metadata": { "lot": "L-123" }
    }
  ],
  "count": 1
}
```

Schema fields:

| Field | Type | Description |
|-------|------|-------------|
| `schema_version` | string | Version of this export schema. Currently `"1"`. Clients MUST check this value before parsing. |
| `exported_at` | string | UTC RFC 3339 timestamp of when the export was generated. |
| `wallet` | string | Canonical Stellar public key of the authenticated patient. |
| `status` | string | One of `complete`, `empty`, `partial`, `unavailable` (see below). |
| `records` | array | Exported records, ordered by `date` descending then `token_id` descending. |
| `count` | integer | Number of entries in `records`. |

Per-record fields:

| Field | Type | Description |
|-------|------|-------------|
| `token_id` | string | Unique record identifier. |
| `vaccine` | string | Vaccine name. |
| `date` | string | Date-only vaccination date in ISO 8601 `YYYY-MM-DD` form. |
| `batch` | string | Batch/lot identifier as recorded at issuance. |
| `issuer` | string | Issuer public key. |
| `issued_at` | string | UTC RFC 3339 timestamp of issuance. |
| `metadata` | object | Free-form issuer metadata captured at issuance; may be `{}`. |

Status semantics:

| `status` | Meaning | `records` |
|----------|---------|-----------|
| `complete` | All of the patient's authorized records were retrieved. | Populated (non-empty). |
| `empty` | The patient has no authorized records to export. | `[]`, `count: 0`. |
| `partial` | Some records could not be retrieved (e.g. an indexer or contract read failed for part of the dataset). | Contains only the records that were successfully retrieved; `count` reflects the partial set. |
| `unavailable` | Records could not be retrieved at all (RPC/contract failure, timeout, or indexer error). | `[]`, `count: 0`. |

Clients MUST branch on `status` and MUST NOT treat an `unavailable` or
`partial` export as a complete copy of the patient's records. An `unavailable`
export is never reported as `complete`, and a `partial` export never silently
drops the fact that data is missing.

Errors:
- 400: unsupported `format`, or a request attempting to specify a wallet other than the authenticated patient's
- 401: missing or invalid patient JWT
- 429: rate limited (see Rate limiting)

---

## Consent & Allowlist Semantics

Issuance requires the patient wallet to be allowlisted and consent to be granted.
Consent state transitions and API behavior:

| Consent state | Issuance (`POST /v1/vaccination/issue`) | Verification (`GET /v1/verify/:wallet`) |
|---------------|-----------------------------------------|-----------------------------------------|
| Absent        | 422 `CONSENT_ABSENT`                    | Records hidden; `verified: false`       |
| Granted       | 201 (allowed)                           | Records returned (public fields only)   |
| Revoked       | 422 `CONSENT_REVOKED`                   | Records hidden; `verified: false`       |
| Changed       | 422 `CONSENT_CHANGED` (re-consent required) | Reflects latest granted scope       |

An unauthorized issuance (issuer not allowlisted or consent not granted) is
rejected before any contract call is made.

### POST /v1/consent/grant

Record patient consent for an issuer. Patient-only action.

Headers:
- `Authorization: Bearer <patient_jwt>`

Request:
```json
{
  "issuer": "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H",
  "scope": ["issue", "verify"]
}
```

Response (200):
```json
{
  "wallet": "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
  "issuer": "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H",
  "state": "granted",
  "scope": ["issue", "verify"],
  "updated_at": "2026-05-01T12:34:56Z"
}
```

### POST /v1/consent/revoke

Revoke previously granted consent. Patient-only action.

Headers:
- `Authorization: Bearer <patient_jwt>`

Request:
```json
{ "issuer": "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H" }
```

Response (200):
```json
{
  "wallet": "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
  "issuer": "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H",
  "state": "revoked",
  "updated_at": "2026-05-01T12:34:56Z"
}
```

### GET /v1/consent/:wallet

Return the consent state for a wallet. Authenticated patient or admin.

Response (200):
```json
{
  "wallet": "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
  "consents": [
    {
      "issuer": "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H",
      "state": "granted",
      "scope": ["issue", "verify"],
      "updated_at": "2026-05-01T12:34:56Z"
    }
  ]
}
```

Errors (all consent endpoints):
- 400 `VALIDATION_FAILED`: malformed wallet or issuer address
- 401 `UNAUTHENTICATED` / `TOKEN_INVALID`: missing or invalid JWT
- 403 `FORBIDDEN`: caller is not the wallet owner or an admin

---

## POST /v1/vaccination/:tokenId/revoke

Revoke a single vaccination record. Issuer-only action; see Revocation semantics.

Headers:
- `Authorization: Bearer <issuer_jwt>`

Request:
```json
{ "reason": "issued in error" }
```

Response (200):
```json
{
  "token_id": "abc123",
  "revoked": true,
  "revoked_at": "2026-05-02T09:00:00Z",
  "contract_tx": "9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b3c2d1e0f9a8b"
}
```

Errors:
- 400 `VALIDATION_FAILED`: missing `tokenId`
- 401 `UNAUTHENTICATED` / `TOKEN_INVALID`: missing or invalid issuer JWT
- 403 `ISSUER_UNAUTHORIZED`: caller did not issue the record or is not `Active`
- 404 `NOT_FOUND`: unknown `tokenId`
- 409 `DUPLICATE_RECORD`: record was already revoked (idempotent replay returns 200)
- 502 `RPC_ERROR`: contract call failed

---

## Onboarding

### POST /v1/onboarding/issuer

Register an issuer for allowlisting. Admin-only.

Headers:
- `Authorization: Bearer <admin_jwt>`

Request:
```json
{
  "issuer": "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H",
  "name": "Clinic A"
}
```

Response (201):
```json
{
  "issuer": "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H",
  "name": "Clinic A",
  "state": "Active",
  "created_at": "2026-05-01T12:34:56Z"
}
```

### POST /v1/onboarding/patient

Register a patient wallet for allowlisting. Admin-only.

Headers:
- `Authorization: Bearer <admin_jwt>`

Request:
```json
{ "wallet": "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7" }
```

Response (201):
```json
{
  "wallet": "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
  "allowlisted": true,
  "created_at": "2026-05-01T12:34:56Z"
}
```

Errors (both onboarding endpoints):
- 400 `VALIDATION_FAILED`: malformed address or missing fields
- 401 `UNAUTHENTICATED` / `TOKEN_INVALID`: missing or invalid admin JWT
- 403 `FORBIDDEN`: caller is not an admin
- 409 `DUPLICATE_RECORD`: address already registered
- 429 `RATE_LIMITED`: see Rate limiting

---

## Contract Function & Error-Code Compatibility

Contract function arguments and error codes are versioned for stable caller semantics.

- Public contract methods: `issue`, `revoke`, `verify`, `get_record`.
- Authorization: only allowlisted issuers may call `issue`/`revoke`; `verify`/`get_record` are read-only.
- Error codes are stable; new codes may be added but existing codes never change meaning.

Backend maps contract errors to stable API responses:

| Contract error | HTTP status | API error code        |
|----------------|-------------|-----------------------|
| `Unauthorized` | 403         | `ISSUER_UNAUTHORIZED` |
| `Duplicate`    | 409         | `DUPLICATE_RECORD`    |
| `ConsentAbsent`| 422         | `CONSENT_ABSENT`      |
| `ConsentRevoked`| 422        | `CONSENT_REVOKED`     |
| `ConsentChanged`| 422        | `CONSENT_CHANGED`     |
| `InvalidArgs`  | 400         | `VALIDATION_ERROR`    |
| `NotFound`     | 404         | `NOT_FOUND`           |

Version-specific behavior is documented alongside each contract release; callers
should rely on the API error codes above rather than raw contract error strings.

---

## Verifier API Keys

Third-party verifiers authenticate with an API key instead of a JWT. Keys are
provisioned by an admin, individually scoped, rotatable, and revocable.

### Key format and storage

- Keys are returned **once** at creation time in the form `vck_<prefix>_<secret>`.
- Only a verifiable hash of the secret is stored server-side; the plaintext key is
  never persisted or retrievable again.
- The `<prefix>` portion is stored in clear text so keys can be identified in
  audit logs without exposing the secret.

### Header contract

Send the key on every verifier request:

```
X-API-Key: vck_<prefix>_<secret>
```

Errors:
- 401: missing, malformed, unknown, revoked, or expired key
- 403: key is valid but lacks the scope required by the endpoint

### Scopes

Each key is created with an explicit list of scopes. Supported scopes:

| Scope | Grants access to |
| --- | --- |
| `verify:read` | `GET /v1/verify/:wallet` |
| `records:read` | `GET /v1/vaccination/:wallet` |
| `records:write` | `POST /v1/vaccination/issue` (issuer keys only) |

Requests to endpoints outside the key's scopes return `403` with code
`FORBIDDEN`.

### Lifecycle

1. **Provision** — an admin creates a key with a label and scopes. The plaintext
   key is returned in the response and must be stored by the verifier.
2. **Rotate** — an admin rotates a key, producing a new secret. The previous
   secret remains valid until the end of the configured grace period (default
   24 hours), after which it stops authenticating.
3. **Revoke** — an admin revokes a key immediately. Revoked keys fail with `401`
   and cannot be reactivated; provision a new key instead.

### Audit events

Every lifecycle action and authentication failure is recorded with the key
prefix, actor, timestamp, and outcome. Emitted events:

- `api_key.created`
- `api_key.rotated`
- `api_key.revoked`
- `api_key.auth_failed` (reason: `unknown`, `revoked`, `expired`, `scope_denied`)

---

## POST /v1/admin/api-keys

Provision a new verifier API key. Admin-only.

Headers:
- `Authorization: Bearer <admin_jwt>`

Request:
```json
{
  "label": "Clinic A verifier",
  "scopes": ["verify:read", "records:read"]
}
```

Response (201):
```json
{
  "id": "key_01HZX8Y7V6QK3M2N4P5R6S7T8U",
  "prefix": "vck_ab12cd",
  "api_key": "vck_ab12cd_<secret>",
  "scopes": ["verify:read", "records:read"],
  "created_at": "2026-05-01T12:34:56Z"
}
```

Errors:
- 400 `VALIDATION_FAILED`: missing label or unknown scope
- 401 `UNAUTHENTICATED` / `TOKEN_INVALID`: missing or invalid admin JWT
- 403 `FORBIDDEN`: caller is not an admin

---

## POST /v1/admin/api-keys/:id/rotate

Rotate the secret for an existing key. Admin-only.

Headers:
- `Authorization: Bearer <admin_jwt>`

Request:
```json
{ "grace_period_seconds": 86400 }
```

Response (200):
```json
{
  "id": "key_01HZX8Y7V6QK3M2N4P5R6S7T8U",
  "prefix": "vck_ab12cd",
  "api_key": "vck_ab12cd_<new_secret>",
  "previous_valid_until": "2026-05-02T12:34:56Z"
}
```

Errors:
- 401 `UNAUTHENTICATED` / `TOKEN_INVALID`: missing or invalid admin JWT
- 403 `FORBIDDEN`: caller is not an admin
- 404 `NOT_FOUND`: key not found
- 409 `DUPLICATE_RECORD`: key is revoked

---

## DELETE /v1/admin/api-keys/:id

Revoke a key immediately. Admin-only.

Headers:
- `Authorization: Bearer <admin_jwt>`

Response (204): no body.

Errors:
- 401 `UNAUTHENTICATED` / `TOKEN_INVALID`: missing or invalid admin JWT
- 403 `FORBIDDEN`: caller is not an admin
- 404 `NOT_FOUND`: key not found

---

## Credential self-service

Credential owners (the organization that owns a verifier API key) can review the
status of their own credentials and request rotations or revocations without
admin involvement. Self-service is **metadata-only**: a secret is never returned
again after the initial provisioning response.

### Authorization

- Callers authenticate with a JWT whose subject is the credential owner
  organization (`Authorization: Bearer <owner_jwt>`).
- A caller may only act on credentials owned by their own organization. Acting on
  a credential owned by another organization returns `403` (and is recorded as an
  audit event with outcome `denied`).
- Admin JWTs may also call these endpoints; the actor recorded in the audit
  record is the admin identity.

### Secret non-retrieval guarantee

- No self-service endpoint returns `api_key`, the secret, or any value from
  which the secret can be derived.
- Responses expose only metadata: `id`, `prefix`, `label`, `scopes`, `status`,
  `created_at`, `rotated_at`, `revoked_at`, `previous_valid_until`,
  `last_used_at`, and `last_used_ip`.
- Attempts to request a secret (e.g. `?include_secret=true`) are ignored; the
  secret field is never present in the response body.

### Confirmation requirement

Rotation and revocation are destructive and require explicit confirmation:

- The request body MUST include `"confirm": true` together with the credential
  `id` being acted on (`"credential_id": "<id>"`).
- A missing or mismatched confirmation returns `400` with error code
  `CONFIRMATION_REQUIRED` and performs no state change.
- Confirmation is required for both rotation and revocation; there is no
  implicit or default confirmation.

### Audit records

Every self-service action — including denied attempts and confirmation failures
— creates an audit record containing:

- `event`: `credential.viewed`, `credential.rotation_requested`,
  `credential.rotated`, `credential.revoked`, or `credential.action_denied`
- `credential_id` and `prefix` (never the secret)
- `actor` (organization or admin identity)
- `timestamp` (UTC, RFC 3339)
- `outcome` (`success`, `denied`, `confirmation_required`)
- `reason` (present on failures)

Audit records are append-only and retained for the configured audit retention
period.

---

## GET /credentials

List credentials owned by the caller's organization with status and last-use
metadata. Never returns secrets.

Headers:
- `Authorization: Bearer <owner_jwt>`

Response (200):
```json
{
  "credentials": [
    {
      "id": "key_01H...",
      "prefix": "vck_ab12cd",
      "label": "Clinic A verifier",
      "scopes": ["verify:read", "records:read"],
      "status": "active",
      "created_at": "2026-05-01T12:34:56Z",
      "rotated_at": null,
      "revoked_at": null,
      "previous_valid_until": null,
      "last_used_at": "2026-05-03T09:12:00Z",
      "last_used_ip": "203.0.113.10"
    }
  ]
}
```

`status` is one of `active`, `rotating` (previous secret still within its grace
period), or `revoked`. `last_used_at` and `last_used_ip` are `null` if the
credential has never authenticated successfully.

Errors:
- 401: missing or invalid JWT

---

## GET /credentials/:id

View metadata and last-use information for a single credential. Never returns
the secret.

Headers:
- `Authorization: Bearer <owner_jwt>`

Response (200): a single credential object with the same fields as the list
response above.

Errors:
- 401: missing or invalid JWT
- 403: credential is not owned by the caller's organization
- 404: credential not found

---

## POST /credentials/:id/rotate

Request rotation of a credential secret. Requires explicit confirmation.

Headers:
- `Authorization: Bearer <owner_jwt>`

Request:
```json
{
  "credential_id": "key_01H...",
  "confirm": true,
  "grace_period_seconds": 86400
}
```

Response (202):
```json
{
  "id": "key_01H...",
  "prefix": "vck_ab12cd",
  "status": "rotating",
  "previous_valid_until": "2026-05-02T12:34:56Z",
  "audit_id": "aud_01H..."
}
```

The new secret is **not** returned by this endpoint. It is delivered once
through the organization's configured secure channel (or by an admin via
`POST /admin/api-keys/:id/rotate`). The previous secret remains valid until
`previous_valid_until`.

Errors:
- 400: `CONFIRMATION_REQUIRED` (missing `confirm: true` or mismatched `credential_id`)
- 401: missing or invalid JWT
- 403: credential is not owned by the caller's organization
- 404: credential not found
- 409: credential is already revoked

---

## POST /credentials/:id/revoke

Revoke a credential immediately. Requires explicit confirmation.

Headers:
- `Authorization: Bearer <owner_jwt>`

Request:
```json
{
  "credential_id": "key_01H...",
  "confirm": true
}
```

Response (200):
```json
{
  "id": "key_01H...",
  "prefix": "vck_ab12cd",
  "status": "revoked",
  "revoked_at": "2026-05-03T10:00:00Z",
  "audit_id": "aud_01H..."
}
```

Revocation is immediate and irreversible; the credential cannot be reactivated.
Provision a new credential instead.

Errors:
- 400: `CONFIRMATION_REQUIRED` (missing `confirm: true` or mismatched `credential_id`)
- 401: missing or invalid JWT
- 403: credential is not owned by the caller's organization
- 404: credential not found

---

## Analytics (Python service)

Base URL: `http://localhost:8001`

### GET /analytics/rates
Response:
```json
{ "by_vaccine": { "COVID-19": 1234 } }
```

### POST /batch/verify
Request:
```json
{
  "wallets": [
    "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
    "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H"
  ]
}
```

Response:
```json
{
  "results": [
    {
      "wallet": "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
      "status": "valid",
      "verified": true
    },
    {
      "wallet": "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H",
      "status": "absent",
      "verified": false
    }
  ]
}
```

Each result carries the same `status` enum as `GET /v1/verify/:wallet` (`valid`, `revoked`, `absent`, `unavailable`). Entries with `status: "unavailable"` indicate a retrieval failure and MUST NOT be interpreted as valid verification.

Errors:
- 400 `VALIDATION_FAILED`: `wallets` missing or not an array of valid addresses
- 429 `RATE_LIMITED`: see Rate limiting

---

## Interoperability export and mapping

Interoperability support is **under evaluation**. No target health credential
format is currently claimed as supported, and no endpoint in this document
should be read as a standards-conformance claim. This section records the
requirements any future export or mapping implementation must satisfy.

### Target standards and required fields

Stakeholders must select target standards and document, for each one:

- the required and optional fields, and how each maps to VacciChain record fields;
- the trust model (who signs, who verifies, and how issuer trust is established);
- conformance tests that demonstrate the mapping before any support claim is made.

Until a standard has been selected and its conformance tests pass, responses
must not advertise support for it.

### Data minimization defaults

Any export or mapping implementation must preserve data minimization:

- Private identifiers (e.g. `patient_wallet`, `batch`, `metadata`, internal
  `contract_tx` hashes, and storage keys) are **not** exposed by default.
- Exports include only the fields required by the selected standard; anything
  beyond that requires explicit, per-export opt-in by the patient.
- Exports are scoped to a single wallet and a single request; there is no bulk
  export of other patients' data.
- Every export is audited with the requesting party, scope, and timestamp.

### Status

- **Current status:** research — no export endpoint is generally available.
- Any future endpoint will be documented here with its selected standard,
  required fields, trust model, and conformance test results before being
  marked stable.

---

## Issuer authorization cache

Issuer authorization decisions are cached to reduce contract lookups. The cache is revocation-aware:

- **TTL:** cached issuer permissions expire after 60 seconds (the documented revocation window). A revoked issuer can therefore mint for at most 60 seconds after revocation.
- **Invalidation on add:** when an issuer is added, the cache entry for that issuer is invalidated immediately so the new permission takes effect without waiting for TTL expiry.
- **Invalidation on revoke:** when an issuer is revoked, the cache entry for that issuer is invalidated immediately, so subsequent mint requests are rejected as soon as the revocation is observed.
- **Consistency guarantee:** revoked issuers cannot mint after the 60-second revocation window has elapsed, even if invalidation events are missed.

---

## API Schema Compatibility

Request and response shapes are guarded against accidental breaking changes by a
committed OpenAPI baseline.

- **Baseline:** `backend/tests/fixtures/openapi-baseline.json` is the committed
  contract baseline. It is the source of truth for the shapes frontend and
  third-party consumers depend on.
- **CI check:** CI runs `npm run check:openapi-compat`, which compares the
  current OpenAPI schema against the baseline and fails the build on any
  breaking difference. Run it locally before opening a pull request.

### Breaking vs. non-breaking changes

Non-breaking (allowed without a version bump):

- Adding a new optional request field.
- Adding a new response field.
- Adding a new endpoint.
- Adding a new error code or a new enum value where clients are documented to
  tolerate unknown values.

Breaking (requires the procedure below):

- Removing or renaming a request or response field.
- Changing a field's type, format, or nullability.
- Making an optional request field required, or removing a documented default.
- Removing an endpoint, HTTP method, or status code.
- Changing the meaning of an existing error code or `status` enum value.

### Procedure for intentional breaking changes

1. Bump the API version in `src/middleware/apiVersion.js`.
2. Add a migration section to this document describing the change and the
   actions clients must take.
3. Regenerate the baseline with `npm run docs:update-baseline` and commit the
   updated `backend/tests/fixtures/openapi-baseline.json` alongside the change.

### Example migration note

> **v2 migration — `GET /verify/:wallet`**
>
> `verified` is now accompanied by a required `status` field
> (`valid`, `revoked`, `absent`, `unavailable`). Clients that branched on
> `verified` alone must branch on `status` instead; `verified: false` no longer
> distinguishes a revoked record from an unavailable lookup. No request changes
> are required. Clients pinned to v1 continue to receive the previous shape
> until the v1 sunset date.
## Indexer finality, replay, and reorg behavior

The indexer ingests contract events from the Stellar ledger and projects them into
the read models served by `GET /vaccination/:wallet` and `GET /verify/:wallet`.
Because ledger responses can be duplicated, delayed, out of order, or temporarily
unavailable, the indexer follows the rules below. These rules are asserted by the
indexer replay and reorg/finality test suites.

### Finality assumptions

- **Ledger finality:** a ledger is treated as final once it is at least
  `INDEXER_FINALITY_LAG` ledgers behind the latest ledger observed from the RPC
  (default `2`). Events from ledgers within the lag window are applied
  provisionally and may be corrected.
- **Checkpoint persistence:** the indexer durably stores the last fully processed
  ledger sequence and the cursor within that ledger. On restart it resumes from
  the checkpoint; it never re-processes a ledger from the beginning unless the
  checkpoint is missing or corrupt, in which case it restarts from the configured
  start ledger.
- **Monotonic progress:** the checkpoint only advances after all events in a
  ledger have been applied. A crash mid-ledger leaves the checkpoint at the
  previous ledger, so the partial ledger is replayed in full.
- **Finality is per ledger, not per event:** an event is considered final when
  its ledger is final. Provisional events are visible in read models but are
  flagged internally so they can be rolled back.

### Idempotent event processing

- **Event identity:** each event is identified by `(ledger_sequence, tx_hash,
  event_index)`. Processing the same event identity more than once is a no-op.
- **Deduplication:** the indexer records processed event identities durably. A
  duplicated event (same identity) never mints a second record, never emits a
  second `revoke`, and never changes the projected state.
- **Out-of-order delivery:** events may arrive in any order. Projections are
  keyed by event identity and applied by ledger order; an event for an earlier
  ledger that arrives after a later one is still applied, and the checkpoint is
  not advanced past a gap. Gaps are filled by re-fetching the missing ledger
  range.
- **Delayed delivery:** a delayed event is applied when it arrives if its ledger
  is not yet final; if its ledger is already final and the event was previously
  applied, it is ignored as a duplicate.
- **Idempotency across restarts:** replaying a ledger range after a restart
  produces the same projected state as processing it once, because event
  identities are deduplicated.

### Reorg and correction behavior

- **Reorg detection:** if the RPC reports a different ledger hash for a ledger
  sequence than the one previously observed, the indexer treats the range from
  the first differing ledger onward as reorged.
- **Rollback:** provisional events from reorged ledgers are rolled back by
  removing their projections (records, revocations) and restoring the previous
  state. Final ledgers are never rolled back; a reorg that would require
  rolling back a final ledger is treated as an error and surfaced as
  `status: "unavailable"` until resolved.
- **Re-application:** after rollback, the indexer re-fetches the canonical
  ledger range and re-applies events idempotently. The resulting state reflects
  the canonical chain.
- **Correction visibility:** while a reorg is being reconciled, affected
  wallets may temporarily report `status: "unavailable"` with `verified: false`.
  They never report `verified: true` for state that is being corrected.
- **Revocation corrections:** a `revoke` event that is rolled back restores the
  record to its pre-revocation state; a `revoke` event that appears in the
  canonical chain is applied exactly once.

### Temporary unavailability

- **RPC failures:** when the RPC or contract is unreachable, times out, or
  returns an error, the indexer does not advance the checkpoint and retries with
  backoff. Read endpoints return `status: "unavailable"` with `verified: false`
  for wallets whose state cannot be confirmed.
- **Partial responses:** a ledger response that is missing events or fails
  validation is discarded and re-fetched; it is never partially applied.
- **No false positives:** unavailability, reorg reconciliation, and replay are
  never collapsed into a positive verification result.

---

For full endpoint listings, examples, and error codes, see the `backend/src/routes` implementations and expand this document as needed.

For field-level definitions (units, accepted values, optionality, and source of
truth) across API, database, contract, event, and UI names, see the
[Data Dictionary](./data-dictionary.md).
