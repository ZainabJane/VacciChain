# VacciChain Analytics API Documentation

The VacciChain Analytics Service provides endpoints for querying vaccination statistics, detecting anomalies, and performing batch verification of wallet vaccination status.

**Base URL:** `http://analytics:8000` (internal) or configured `ANALYTICS_URL` (external)

**Service:** Python FastAPI service running on port 8000

## Table of Contents

1. [Authentication](#authentication)
2. [Correlation IDs](#correlation-ids)
3. [Filters: Region and Time Window](#filters-region-and-time-window)
4. [Privacy Aggregation Thresholds](#privacy-aggregation-thresholds)
5. [Data Freshness and Provenance](#data-freshness-and-provenance)
6. [Analytics Endpoints](#analytics-endpoints)
7. [Batch Verification](#batch-verification)
8. [Rate Limiting](#rate-limiting)
9. [Error Handling](#error-handling)
10. [Examples](#examples)

---

## Authentication

### Route Access Policy

The following table is the authoritative access policy for every route exposed by the Analytics Service. It is enforced by the service and covered by the test suite (`tests/test_analytics_auth.py`).

| Route | Method | Access Policy | Credentials |
|-------|--------|---------------|-------------|
| `/analytics/rates` | GET | **Protected** — service authentication required | `X-API-Key` or issuer JWT |
| `/analytics/issuers` | GET | **Protected** — service authentication required | `X-API-Key` or issuer JWT |
| `/analytics/anomalies` | GET | **Protected** — service authentication required | `X-API-Key` or issuer JWT |
| `/batch/verify` | POST | **Intentionally public** — mirrors the public backend verification endpoint | None |
| `/health` | GET | **Intentionally public** — liveness probe, returns no analytics data | None |
| `/ready` | GET | **Intentionally public** — readiness probe, returns no analytics data | None |

**Policy notes:**
- Protected routes must reject requests with **no credentials**, **invalid credentials**, or a JWT **without the `issuer` role** before any backend call is made. No analytics data is returned in those cases.
- Public routes are limited to liveness/readiness probes and the batch verification endpoint, which only exposes the same per-wallet vaccination status that the backend's public verification endpoint already exposes.
- Any new route added to the service must be added to this table and to the auth tests.

### Analytics Endpoints (GET /analytics/*)

All analytics endpoints require authentication via one of:

#### Option 1: API Key Header
```bash
curl -H "X-API-Key: <ANALYTICS_API_KEY>" \
  http://analytics:8000/analytics/rates
```

**Header:** `X-API-Key`
**Value:** Must match `ANALYTICS_API_KEY` environment variable

#### Option 2: Bearer JWT Token
```bash
curl -H "Authorization: Bearer <jwt-token>" \
  http://analytics:8000/analytics/rates
```

**Requirements:**
- Valid JWT signed with `JWT_SECRET`
- Token must have `role: "issuer"` claim
- Token must not be expired

**Example JWT Payload:**
```json
{
  "sub": "GBRPYHIL2CI3WHZDTOOQFC6EB4KJJGUJJBBX7UYXNMWX5UXVJ5BNLHF",
  "role": "issuer",
  "iat": 1704067200,
  "exp": 1704153600
}
```

### Batch Verification (POST /batch/verify)

**No authentication required** — mirrors the public backend verification endpoint.

### Health and Readiness (GET /health, GET /ready)

**No authentication required** — these probes return only service status and never expose analytics data.

### Credential Examples

**Missing credentials (protected route) → 401:**

```bash
curl -i -X GET "http://analytics:8000/analytics/rates"
```

```
HTTP/1.1 401 Unauthorized
Content-Type: application/json

{"detail": "Authentication required"}
```

**Invalid credentials (protected route) → 401:**

```bash
curl -i -X GET "http://analytics:8000/analytics/rates" \
  -H "X-API-Key: not-the-configured-key"
```

```bash
curl -i -X GET "http://analytics:8000/analytics/rates" \
  -H "Authorization: Bearer not-a-valid-jwt"
```

```
HTTP/1.1 401 Unauthorized
Content-Type: application/json

{"detail": "Authentication required"}
```

**Valid JWT without the issuer role (protected route) → 403:**

```bash
curl -i -X GET "http://analytics:8000/analytics/rates" \
  -H "Authorization: Bearer <jwt-without-issuer-role>"
```

```
HTTP/1.1 403 Forbidden
Content-Type: application/json

{"detail": "Admin role required"}
```

**Valid credentials (protected route) → 200:**

```bash
curl -i -X GET "http://analytics:8000/analytics/rates" \
  -H "X-API-Key: <ANALYTICS_API_KEY>"
```

```bash
curl -i -X GET "http://analytics:8000/analytics/rates" \
  -H "Authorization: Bearer <jwt-with-issuer-role>"
```

```
HTTP/1.1 200 OK
Content-Type: application/json

{"rates": {"Pfizer-BioNTech": 1240}, "total_mints": 1240}
```

**Public routes (no credentials) → 200:**

```bash
curl -i -X GET "http://analytics:8000/health"
curl -i -X GET "http://analytics:8000/ready"
```

---

## Correlation IDs

Every request to the Analytics Service carries a **correlation ID** so operators can trace a single workflow across the Node backend, the analytics service, and downstream Stellar calls.

### Header

| Header | Direction | Description |
|--------|-----------|-------------|
| `X-Request-ID` | Request & Response | Correlation identifier for the request |

### Validation and Generation

- If the incoming request includes an `X-Request-ID` header, it is **validated** before use.
- A valid ID must be 1-128 characters and contain only alphanumeric characters, hyphens (`-`), and underscores (`_`). Anything else (spaces, slashes, control characters, etc.) is rejected and a new ID is generated instead.
- If the header is missing or invalid, the service **generates** a new ID (UUID v4) automatically.
- The resolved ID is propagated to all downstream calls (backend API requests and Stellar RPC calls) via the `X-Request-ID` header, and included in every structured log line for the request.

### Response

The resolved correlation ID is always returned in the `X-Request-ID` response header, whether the request succeeded or failed. This lets clients correlate their request with server-side logs.

- The response header contains only the validated/generated ID.
- Error response bodies never include internal stack traces or credentials — only the safe `detail` message.

### Logging

Structured logs include the correlation ID as a top-level field:

```json
{
  "level": "INFO",
  "request_id": "3f2b8c1e-9a4d-4e7b-8c2f-1d5e6a7b8c9d",
  "method": "GET",
  "path": "/analytics/rates",
  "status": 200,
  "duration_ms": 842
}
```

### Examples

**Client-supplied correlation ID (analytics endpoint):**

```bash
curl -i -X GET "http://analytics:8000/analytics/rates" \
  -H "X-API-Key: your-api-key" \
  -H "X-Request-ID: order-12345-abc"
```

**Response headers:**
```
HTTP/1.1 200 OK
X-Request-ID: order-12345-abc
Content-Type: application/json
```

**Generated correlation ID (batch endpoint, no header supplied):**

```bash
curl -i -X POST "http://analytics:8000/batch/verify" \
  -H "Content-Type: application/json" \
  -d '{"wallets": ["GBRPYHIL2CI3WHZDTOOQFC6EB4KJJGUJJBBX7UYXNMWX5UXVJ5BNLHF"]}'
```

**Response headers:**
```
HTTP/1.1 200 OK
X-Request-ID: 3f2b8c1e-9a4d-4e7b-8c2f-1d5e6a7b8c9d
Content-Type: application/json
```

**Invalid correlation ID (replaced with a generated one):**

```bash
curl -i -X GET "http://analytics:8000/analytics/rates" \
  -H "X-API-Key: your-api-key" \
  -H "X-Request-ID: bad id/with spaces"
```

**Response headers:**
```
HTTP/1.1 200 OK
X-Request-ID: 7c9e2a4f-1b3d-4f5a-9e8c-2d6b0a1c3e5f
Content-Type: application/json
```

---

## Filters: Region and Time Window

All aggregate analytics endpoints (`GET /analytics/rates`, `GET /analytics/issuers`, `GET /analytics/anomalies`) accept the same optional query parameters. Filters have **bounded ranges** and are validated identically by the API and the UI; out-of-range or malformed values are rejected with `400 Bad Request` rather than silently clamped.

### Query Parameters

| Parameter | Type | Default | Allowed range | Description |
|-----------|------|---------|---------------|-------------|
| `region` | string | (all regions) | One of the configured region codes | Restrict aggregation to a single region |
| `from` | ISO-8601 date/time | (no lower bound) | Must be `<= to` | Inclusive start of the time window (UTC) |
| `to` | ISO-8601 date/time | (now) | Must be `>= from` | Inclusive end of the time window (UTC) |
| `window` | string | (none) | `24h`, `7d`, `30d`, `90d` | Convenience shorthand for a rolling window ending at `to` (or now). Mutually exclusive with `from` |

### Bounded Ranges

- **Region:** `region` must match one of the region codes published by the backend (`GET /regions`). Unknown codes return `400` with `{"detail": "Unknown region"}`. Region codes are case-insensitive and normalized to upper case.
- **Time window:** The span `to - from` is capped at **366 days**. Requests spanning more than 366 days return `400` with `{"detail": "Time window exceeds maximum of 366 days"}`.
- **Future bounds:** `to` may not be more than **5 minutes** in the future (allows for minor clock skew). Later values return `400` with `{"detail": "Time window end is in the future"}`.
- **Ordering:** `from` must be earlier than or equal to `to`; otherwise `400` with `{"detail": "from must be before to"}`.
- **Shorthand:** `window` cannot be combined with `from`; supplying both returns `400` with `{"detail": "window and from are mutually exclusive"}`.

### Consistency Between API and UI

- The UI exposes the same bounded controls (region dropdown populated from `/regions`, date pickers limited to the last 366 days, and preset window buttons for `24h`/`7d`/`30d`/`90d`).
- The UI never sends values outside these ranges; if a user edits a URL directly, the API rejects the request with `400` and the UI surfaces the error message instead of retrying with adjusted values.
- Filter values are echoed back in the response `filters` object so clients can confirm what was applied.

### Example

```bash
curl -X GET "http://analytics:8000/analytics/rates?region=EU&from=2024-01-01T00:00:00Z&to=2024-03-31T23:59:59Z" \
  -H "X-API-Key: your-api-key"
```

---

## Privacy Aggregation Thresholds

To minimize re-identification risk, aggregate analytics apply a **minimum group size** before any count is disclosed.

### Thresholds

| Setting | Env var | Default | Description |
|---------|---------|---------|-------------|
| Minimum group size | `ANALYTICS_MIN_GROUP_SIZE` | `10` | Any group (vaccine, issuer, region bucket) with fewer than this many mints is suppressed |
| Minimum total | `ANALYTICS_MIN_TOTAL` | `25` | If the total number of mints in the filtered window is below this value, the entire response is suppressed |

### Suppression Behavior

- Suppressed groups are **omitted** from `rates` and `issuers` arrays rather than reported as `0` or a small number.
- When the overall total is below `ANALYTICS_MIN_TOTAL`, the endpoint returns `200 OK` with an empty result set and `"suppressed": true`:

```json
{
  "rates": {},
  "total_mints": 0,
  "suppressed": true,
  "suppression_reason": "minimum_total_not_met",
  "filters": { "region": "EU", "from": "2024-01-01T00:00:00Z", "to": "2024-01-02T00:00:00Z" }
}
```

- `total_mints` reflects only the counts of **non-suppressed** groups, so it can never be used to recover a suppressed small group by subtraction.
- The anomaly endpoint applies the same minimum group size before flagging issuers.
- Thresholds are reviewed by privacy and may only be lowered through a documented privacy review; they are never configurable per request.

---

## Data Freshness and Provenance

Analytics responses include a `meta` object describing how current the data is and where it came from, so clients can distinguish live chain-derived metrics from delayed or incomplete data.

### Response `meta` Object

Every analytics response (`rates`, `issuers`, `anomalies`) includes:

```json
{
  "meta": {
    "last_updated": "2024-03-31T23:58:12Z",
    "source_status": "ok",
    "source": "backend-events",
    "stale": false,
    "partial": false,
    "lag_seconds": 108,
    "filters": {
      "region": "EU",
      "from": "2024-01-01T00:00:00Z",
      "to": "2024-03-31T23:59:59Z"
    }
  }
}
```

| Field | Type | Description |
|-------|------|-------------|
| `last_updated` | string (ISO-8601 UTC) | Safe timestamp of the most recent successful data refresh; never includes internal host or credential details |
| `source_status` | string | One of `ok`, `stale`, `partial`, `unavailable` |
| `source` | string | Data origin, e.g. `backend-events` |
| `stale` | boolean | `true` when `last_updated` is older than `ANALYTICS_STALE_AFTER_SECONDS` |
| `partial` | boolean | `true` when the backend returned fewer events than requested or some pages failed |
| `lag_seconds` | integer | Seconds between `last_updated` and the time the response was generated |
| `filters` | object | The validated filters applied to this response |

### Source Status Values

| Status | Meaning | UI Treatment |
|--------|---------|--------------|
| `ok` | Fresh, complete data | Normal display |
| `stale` | Data older than the staleness threshold | Visible "Stale data" badge with `last_updated` timestamp |
| `partial` | Some events could not be fetched | Visible "Partial data" badge; counts marked as incomplete |
| `unavailable` | Backend unreachable; no data returned | Visible "Unavailable" state; metrics are not shown as zero |

### UI Requirements

- The UI **must** display the `last_updated` time alongside every metric.
- Stale, partial, and unavailable states are shown with distinct, non-color-only indicators (icon + text) so they are not mistaken for real-time accuracy.
- When `source_status` is `unavailable`, the UI shows an error state rather than rendering empty charts or zero counts.

---

## Analytics Endpoints

### GET /analytics/rates

**Summary:** Get vaccination counts grouped by vaccine name

**Authentication:** Required (API key or JWT)

**Description:**
Fetches all VaccinationMinted events from the backend and aggregates the count of mints per vaccine type. Useful for understanding vaccine distribution and popularity. Supports optional [region and time-window filters](#filters-region-and-time-window) and applies [privacy aggregation thresholds](#privacy-aggregation-thresholds).

**Query Parameters:** `region`, `from`, `to`, `window` (see [Filters](#filters-region-and-time-window))

**Request:**
```bash
curl -X GET "http://analytics:8000/analytics/rates" \
  -H "X-API-Key: your-api-key"
```

**Response (200 OK):**
```json
{
  "rates": {
    "Pfizer-BioNTech": 1240,
    "Moderna": 890,
    "Johnson & Johnson": 456,
    "AstraZeneca": 234
  },
  "total_mints": 2820,
  "suppressed": false,
  "meta": {
    "last_updated": "2024-03-31T23:58:12Z",
    "source_status": "ok",
    "source": "backend-events",
    "stale": false,
    "partial": false,
    "lag_seconds": 108,
    "filters": {}
  }
}
```

**Response Fields:**
| Field | Type | Description |
|-------|------|-------------|
| `rates` | object | Vaccine name → count mapping (groups below the minimum group size are omitted) |
| `total_mints` | integer | Total number of vaccination mints across all non-suppressed vaccines |
| `suppressed` | boolean | `true` when the response was suppressed by privacy thresholds |
| `suppression_reason` | string \| null | Present when `suppressed` is `true` (e.g. `minimum_total_not_met`) |
| `meta` | object | [Freshness and provenance](#data-freshness-and-provenance) metadata |

**Error Responses:**

| Status | Condition |
|--------|-----------|
| 400 | Invalid filter (unknown region, window too large, `from` after `to`, future `to`) |
| 401 | Missing or invalid authentication |
| 403 | JWT token missing required `issuer` role |
| 500 | Backend API unreachable or timeout |

**Correlation:**
- Accepts and returns `X-Request-ID` (see [Correlation IDs](#correlation-ids))
- The ID is forwarded to the backend event query and included in logs

**Performance:**
- Fetches up to 500 events from backend
- Response time: 1-3 seconds (depends on backend)
- No caching (fresh data on each request)

---

### GET /analytics/issuers

**Summary:** Get issuer activity statistics

**Authentication:** Required (API key or JWT)

**Description:**
Fetches all VaccinationMinted events and aggregates statistics per issuer, including total mints and the most recent ledger where they minted. Useful for monitoring issuer activity and identifying active participants. Supports optional [region and time-window filters](#filters-region-and-time-window) and applies [privacy aggregation thresholds](#privacy-aggregation-thresholds).

**Query Parameters:** `region`, `from`, `to`, `window` (see [Filters](#filters-region-and-time-window))

**Request:**
```bash
curl -X GET "http://analytics:8000/analytics/issuers" \
  -H "X-API-Key: your-api-key"
```

**Response (200 OK):**
```json
{
  "issuers": [
    {
      "issuer": "GBRPYHIL2CI3WHZDTOOQFC6EB4KJJGUJJBBX7UYXNMWX5UXVJ5BNLHF",
      "total_issued": 1240,
      "last_ledger": 45678901
    },
    {
      "issuer": "GDEF456HIJKLMNOPQRSTUVWXYZ123456789ABCDEFGHIJKLMNOPQRST",
      "total_issued": 890,
      "last_ledger": 45678850
    },
    {
      "issuer": "GABC789DEFGHIJKLMNOPQRSTUVWXYZ123456789ABCDEFGHIJKLMNOP",
      "total_issued": 690,
      "last_ledger": 45678799
    }
  ],
  "suppressed": false,
  "meta": {
    "last_updated": "2024-03-31T23:58:12Z",
    "source_status": "ok",
    "source": "backend-events",
    "stale": false,
    "partial": false,
    "lag_seconds": 108,
    "filters": {}
  }
}
```

**Response Fields:**
| Field | Type | Description |
|-------|------|-------------|
| `issuers` | array | List of issuer statistics (issuers below the minimum group size are omitted) |
| `issuers[].issuer` | string | Stellar public key of the issuer |
| `issuers[].total_issued` | integer | Total number of vaccination NFTs minted by this issuer |
| `issuers[].last_ledger` | integer | Most recent ledger number where this issuer minted |
| `suppressed` | boolean | `true` when the response was suppressed by privacy thresholds |
| `suppression_reason` | string \| null | Present when `suppressed` is `true` |
| `meta` | object | [Freshness and provenance](#data-freshness-and-provenance) metadata |

**Error Responses:**

| Status | Condition |
|--------|-----------|
| 400 | Invalid filter (unknown region, window too large, `from` after `to`, future `to`) |
| 401 | Missing or invalid authentication |
| 403 | JWT token missing required `issuer` role |
| 500 | Backend API unreachable or timeout |

**Performance:**
- Fetches up to 500 events from backend
- Response time: 1-3 seconds
- No caching (fresh data on each request)

---

### GET /analytics/anomalies

**Summary:** Detect anomalous issuer activity and return reviewable alerts

**Authentication:** Required (API key or JWT)

**Description:**
Flags issuers whose total mint count exceeds the configured threshold and returns one **anomaly alert** per flagged issuer. Each alert carries a bounded, privacy-safe evidence summary and a human review status. Alerts are **never** used to automatically penalize, block, or deactivate an issuer — they only feed the manual review workflow described in [Anomaly Review Workflow](#anomaly-review-workflow).
Flags issuers whose total mint count exceeds the `ANOMALY_THRESHOLD` (default: 50). This helps identify suspicious or unusual minting patterns that may warrant investigation. Supports optional [region and time-window filters](#filters-region-and-time-window) and applies [privacy aggregation thresholds](#privacy-aggregation-thresholds) before flagging.

**Query Parameters:** `region`, `from`, `to`, `window` (see [Filters](#filters-region-and-time-window))

**Request:**
```bash
curl -X GET "http://analytics:8000/analytics/anomalies" \
  -H "X-API-Key: your-api-key"
```

**Response (200 OK):**
```json
{
  "flagged_issuers": [
    {
      "issuer": "GBRPYHIL2CI3WHZDTOOQFC6EB4KJJGUJJBBX7UYXNMWX5UXVJ5BNLHF",
      "total_issued": 1240
    },
    {
      "issuer": "GDEF456HIJKLMNOPQRSTUVWXYZ123456789ABCDEFGHIJKLMNOPQRST",
      "total_issued": 890
    }
  ],
  "threshold": 50,
  "suppressed": false,
  "meta": {
    "last_updated": "2024-03-31T23:58:12Z",
    "source_status": "ok",
    "source": "backend-events",
    "stale": false,
    "partial": false,
    "lag_seconds": 108,
    "filters": {}
  }
}
```

**Response Fields:**
| Field | Type | Description |
|-------|------|-------------|
| `flagged_issuers` | array | List of issuers exceeding the threshold |
| `flagged_issuers[].issuer` | string | Stellar public key of the flagged issuer |
| `flagged_issuers[].total_issued` | integer | Total number of mints by this issuer |
| `threshold` | integer | The anomaly threshold value (from `ANOMALY_THRESHOLD` env var) |
| `suppressed` | boolean | `true` when the response was suppressed by privacy thresholds |
| `suppression_reason` | string \| null | Present when `suppressed` is `true` |
| `meta` | object | [Freshness and provenance](#data-freshness-and-provenance) metadata |

**Configuration:**
- Threshold controlled by `ANOMALY_THRESHOLD` environment variable (default: 50)
- Adjust to be more or less sensitive to unusual activity
- Thresholds are read per environment (`development`, `staging`, `production`) so staging can be tuned more aggressively than production

**Error Responses:**

| Status | Condition |
|--------|-----------|
| 400 | Invalid filter (unknown region, window too large, `from` after `to`, future `to`) |
| 401 | Missing or invalid authentication |
| 403 | JWT token missing required `issuer` role |
| 500 | Backend API unreachable or timeout |

**Performance:**
- Fetches up to 500 events from backend
- Response time: 1-3 seconds
- No caching (fresh data on each request)

**Note:** This endpoint is the detection view. For the reviewable alert objects (with evidence summary and review status), use `GET /analytics/anomalies/alerts` below.

---

## Anomaly Review Workflow

Anomaly alerts are turned into a documented, human-in-the-loop review process so that legitimate high-volume issuers (e.g. a national campaign minting thousands of records) are not penalized automatically.

### Lifecycle

```
detected ──► open ──► dismissed (audited, reason required)
                  └──► escalated (audited, reason required) ──► open (re-opened on new evidence)
```

1. **Detected** — the detector flags an issuer whose mint count exceeds the configured threshold. An alert is created with status `open` and a bounded evidence summary.
2. **Open** — the alert is visible to reviewers via `GET /analytics/anomalies/alerts`. No automatic action is taken against the issuer.
3. **Dismissed** — a reviewer determines the activity is legitimate. The dismissal, reviewer identity, timestamp, and reason are written to the audit log.
4. **Escalated** — a reviewer determines the activity needs deeper investigation. The escalation, reviewer identity, timestamp, and reason are written to the audit log.
5. **Re-opened** — if a dismissed or escalated alert's issuer later exceeds the threshold again with new evidence, a new alert is created (the previous alert's status and audit trail are preserved).

### Review Status Values

| Status | Meaning |
|--------|---------|
| `open` | Newly detected or re-opened; awaiting human review |
| `dismissed` | Reviewed and judged legitimate; no action taken |
| `escalated` | Reviewed and referred for further investigation |

Statuses are terminal for a given alert: a dismissed or escalated alert is never mutated back to `open`; a new alert is created instead.

### Evidence Summary (bounded, privacy-safe)

Every alert includes an `evidence` object. It is deliberately **bounded** (fixed maximum size, no unbounded lists) and **privacy-safe** (no wallet addresses, no holder identities, no raw event payloads):

| Field | Type | Description |
|-------|------|-------------|
| `total_issued` | integer | Mint count observed for the issuer in the detection window |
| `threshold` | integer | Threshold that was exceeded |
| `window_start_ledger` | integer | First ledger in the detection window |
| `window_end_ledger` | integer | Last ledger in the detection window |
| `distinct_vaccines` | integer | Number of distinct vaccine types minted (count only, no names) |
| `max_mints_per_ledger` | integer | Highest single-ledger mint count in the window |
| `sample_ledgers` | array of integer | Up to 5 ledger numbers with the highest activity (bounded) |

The evidence summary never contains Stellar wallet addresses, holder identifiers, or free-form event data. The issuer public key appears only on the alert's top-level `issuer` field, which is already required for review.

### GET /analytics/anomalies/alerts

**Summary:** List anomaly alerts with review status and evidence summary

**Authentication:** Required (API key or JWT)

**Query Parameters:**

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `status` | string | (all) | Filter by review status: `open`, `dismissed`, or `escalated` |
| `issuer` | string | (all) | Filter to a single issuer public key |
| `limit` | integer | `50` | Maximum alerts returned (1-200) |

**Request:**
```bash
curl -X GET "http://analytics:8000/analytics/anomalies/alerts?status=open" \
  -H "X-API-Key: your-api-key"
```

**Response (200 OK):**
```json
{
  "alerts": [
    {
      "alert_id": "anm_01HQ8Z3K4M5N6P7Q8R9S0T1U2V",
      "issuer": "GBRPYHIL2CI3WHZDTOOQFC6EB4KJJGUJJBBX7UYXNMWX5UXVJ5BNLHF",
      "status": "open",
      "detected_at": "2024-01-15T10:30:00Z",
      "evidence": {
        "total_issued": 1240,
        "threshold": 50,
        "window_start_ledger": 45678000,
        "window_end_ledger": 45678901,
        "distinct_vaccines": 3,
        "max_mints_per_ledger": 42,
        "sample_ledgers": [45678901, 45678850, 45678799]
      },
      "review": null
    }
  ],
  "total": 1
}
```

**Response Fields:**
| Field | Type | Description |
|-------|------|-------------|
| `alerts` | array | Matching anomaly alerts |
| `alerts[].alert_id` | string | Stable identifier for the alert |
| `alerts[].issuer` | string | Stellar public key of the flagged issuer |
| `alerts[].status` | string | `open`, `dismissed`, or `escalated` |
| `alerts[].detected_at` | string | ISO-8601 timestamp of detection |
| `alerts[].evidence` | object | Bounded, privacy-safe evidence summary (see above) |
| `alerts[].review` | object \| null | `null` while `open`; otherwise `{ "reviewer", "reviewed_at", "reason" }` |
| `total` | integer | Number of alerts returned |

**Error Responses:**

| Status | Condition |
|--------|-----------|
| 400 | Invalid `status` value or `limit` out of range |
| 401 | Missing or invalid authentication |
| 403 | JWT token missing required `issuer` role |
| 500 | Backend API unreachable or timeout |

---

### POST /analytics/anomalies/alerts/{alert_id}/dismiss

**Summary:** Dismiss an anomaly alert as legitimate activity

**Authentication:** Required (API key or JWT)

**Description:**
Marks an `open` alert as `dismissed`. A non-empty `reason` is required. The action is recorded in the audit log with the reviewer identity (from the API key label or JWT `sub`), timestamp, alert ID, issuer, and reason. Dismissing an alert does **not** modify the issuer's records or reputation.

**Request:**
```bash
curl -X POST "http://analytics:8000/analytics/anomalies/alerts/anm_01HQ8Z3K4M5N6P7Q8R9S0T1U2V/dismiss" \
  -H "X-API-Key: your-api-key" \
  -H "Content-Type: application/json" \
  -d '{"reason": "National immunization campaign — verified with ministry of health"}'
```

**Request Fields:**
| Field | Type | Constraints | Description |
|-------|------|-------------|-------------|
| `reason` | string | 1-500 characters | Justification recorded in the audit log |

**Response (200 OK):**
```json
{
  "alert_id": "anm_01HQ8Z3K4M5N6P7Q8R9S0T1U2V",
  "status": "dismissed",
  "review": {
    "reviewer": "api-key:ops-reviewer",
    "reviewed_at": "2024-01-15T11:02:00Z",
    "reason": "National immunization campaign — verified with ministry of health"
  }
}
```

**Error Responses:**

| Status | Condition |
|--------|-----------|
| 400 | Missing or empty `reason` |
| 401 | Missing or invalid authentication |
| 403 | JWT token missing required `issuer` role |
| 404 | Unknown `alert_id` |
| 409 | Alert is not `open` (already dismissed or escalated) |
| 500 | Backend API unreachable or timeout |

---

### POST /analytics/anomalies/alerts/{alert_id}/escalate

**Summary:** Escalate an anomaly alert for further investigation

**Authentication:** Required (API key or JWT)

**Description:**
Marks an `open` alert as `escalated`. A non-empty `reason` is required. The action is recorded in the audit log with the reviewer identity, timestamp, alert ID, issuer, and reason. Escalation is a review signal only — it does not automatically penalize the issuer.

**Request:**
```bash
curl -X POST "http://analytics:8000/analytics/anomalies/alerts/anm_01HQ8Z3K4M5N6P7Q8R9S0T1U2V/escalate" \
  -H "X-API-Key: your-api-key" \
  -H "Content-Type: application/json" \
  -d '{"reason": "Mint pattern inconsistent with reported campaign size"}'
```

**Request Fields:**
| Field | Type | Constraints | Description |
|-------|------|-------------|-------------|
| `reason` | string | 1-500 characters | Justification recorded in the audit log |

**Response (200 OK):**
```json
{
  "alert_id": "anm_01HQ8Z3K4M5N6P7Q8R9S0T1U2V",
  "status": "escalated",
  "review": {
    "reviewer": "api-key:ops-reviewer",
    "reviewed_at": "2024-01-15T11:05:00Z",
    "reason": "Mint pattern inconsistent with reported campaign size"
  }
}
```

**Error Responses:**

| Status | Condition |
|--------|-----------|
| 400 | Missing or empty `reason` |
| 401 | Missing or invalid authentication |
| 403 | JWT token missing required `issuer` role |
| 404 | Unknown `alert_id` |
| 409 | Alert is not `open` (already dismissed or escalated) |
| 500 | Backend API unreachable or timeout |

---

### Audit Behavior

Every dismissal and escalation writes a structured audit record. Audit records are append-only and are emitted to the service's structured log stream (and to the audit sink when `ANOMALY_AUDIT_LOG_ENABLED=true`):

```json
{
  "level": "INFO",
  "event": "anomaly_alert_reviewed",
  "request_id": "3f2b8c1e-9a4d-4e7b-8c2f-1d5e6a7b8c9d",
  "alert_id": "anm_01HQ8Z3K4M5N6P7Q8R9S0T1U2V",
  "issuer": "GBRPYHIL2CI3WHZDTOOQFC6EB4KJJGUJJBBX7UYXNMWX5UXVJ5BNLHF",
  "action": "dismissed",
  "reviewer": "api-key:ops-reviewer",
  "reason": "National immunization campaign — verified with ministry of health",
  "reviewed_at": "2024-01-15T11:02:00Z"
}
```

- `action` is one of `dismissed` or `escalated`.
- `reviewer` is derived from the authenticated principal (JWT `sub` or the API key label); raw credentials are never logged.
- Audit records are correlated with the request via `X-Request-ID`.
- Audit records are never deleted or rewritten; a re-opened alert produces a new `alert_id` and its own audit trail.

---

## Batch Verification

### POST /batch/verify

**Summary:** Bulk verify Stellar wallet vaccination status

**Authentication:** Not required (public endpoint)

**Description:**
Accepts up to 100 Stellar public-key addresses and returns the vaccination status for each one by querying the backend's public verification endpoint. Useful for bulk verification workflows and third-party integrations.

**Request:**
```bash
curl -X POST "http://analytics:8000/batch/verify" \
  -H "Content-Type: application/json" \
  -d '{
    "wallets": [
      "GBRPYHIL2CI3WHZDTOOQFC6EB4KJJGUJJBBX7UYXNMWX5UXVJ5BNLHF",
      "GDEF456HIJKLMNOPQRSTUVWXYZ123456789ABCDEFGHIJKLMNOPQRST",
      "GABC789DEFGHIJKLMNOPQRSTUVWXYZ123456789ABCDEFGHIJKLMNOP"
    ]
  }'
```

**Request Schema:**

```json
{
  "wallets": [
    "string (Stellar public key, starts with 'G')",
    "..."
  ]
}
```

**Request Fields:**
| Field | Type | Constraints | Description |
|-------|------|-----------|-------------|
| `wallets` | array | 1-100 items | List of Stellar public-key addresses to verify |
| `wallets[]` | string | Valid Stellar key | Individual wallet address (56 characters, starts with 'G') |

**Request Validation:**
- Minimum 1 wallet
- Maximum 100 wallets per request
- Each wallet must be a valid Stellar public key format

**Response (200 OK):**
```json
{
  "results": [
    {
      "wallet": "GBRPYHIL2CI3WHZDTOOQFC6EB4KJJGUJJBBX7UYXNMWX5UXVJ5BNLHF",
      "vaccinated": true,
      "record_count": 2,
      "error": null
    },
    {
      "wallet": "GDEF456HIJKLMNOPQRSTUVWXYZ123456789ABCDEFGHIJKLMNOPQRST",
      "vaccinated": false,
      "record_count": 0,
      "error": null
    },
    {
      "wallet": "GABC789DEFGHIJKLMNOPQRSTUVWXYZ123456789ABCDEFGHIJKLMNOP",
      "vaccinated": null,
      "record_count": null,
      "error": "Connection timeout"
    }
  ],
  "total": 3
}
```

**Response Fields:**
| Field | Type | Description |
|-------|------|-------------|
| `results` | array | Per-wallet verification results |
| `results[].wallet` | string | Stellar public-key address that was checked |
| `results[].vaccinated` | boolean \| null | True if at least one valid vaccination record exists; null if error |
| `results[].record_count` | integer \| null | Number of vaccination records found; null if error |
| `results[].error` | string \| null | Error message if this wallet could not be verified; null on success |
| `total` | integer | Number of wallets processed |

**Error Responses:**

| Status | Condition | Response |
|--------|-----------|----------|
| 400 | More than 100 wallets provided | `{"detail": "Maximum 100 wallets per request"}` |
| 429 | Rate limit exceeded (30 req/min) | `{"detail": "rate limit exceeded"}` |
| 500 | Backend API unreachable | `{"detail": "Internal server error"}` |

**Correlation:**
- Accepts and returns `X-Request-ID` (see [Correlation IDs](#correlation-ids))
- The same ID is propagated to every per-wallet backend verification call, so all downstream calls for one batch can be traced together
- The ID is included in structured logs for each wallet result

**Performance:**
- Processes up to 100 wallets per request
- Response time: 5-15 seconds (depends on backend and network)
- Individual wallet failures do not fail the entire request
- Recommended batch size: 10-50 wallets for optimal performance

**Rate Limiting:**
- 30 requests per minute per IP
- Applies to the entire `/batch/verify` endpoint
- Returns 429 with `Retry-After` header when exceeded

---

## Rate Limiting

### Analytics Endpoints
- **No explicit rate limit** (relies on backend rate limits)
- Recommended: Implement client-side throttling (1 request per second)

### Batch Verification
- **30 requests per minute per IP**
- Applies to `POST /batch/verify` endpoint
- Returns HTTP 429 when exceeded
- Response includes `Retry-After` header

**Example Rate Limit Response:**
```json
{
  "detail": "rate limit exceeded"
}
```

---

## Error Handling

### Common Error Responses

#### 401 Unauthorized
```json
{
  "detail": "Authentication required"
}
```
**Causes:**
- Missing `X-API-Key` header or `Authorization` header
- Invalid API key
- Invalid or expired JWT token

#### 403 Forbidden
```json
{
  "detail": "Admin role required"
}
```
**Causes:**
- JWT token present but missing `role: "issuer"` claim

#### 400 Bad Request
```json
{
  "detail": "Maximum 100 wallets per request"
}
```
**Causes:**
- Batch verify request with more than 100 wallets
- Invalid request body format
- Invalid analytics filter (unknown region, time window exceeding 366 days, `from` after `to`, `to` in the future, or `window` combined with `from`)

#### 429 Too Many Requests
```json
{
  "detail": "rate limit exceeded"
}
```
**Causes:**
- Exceeded rate limit (30 req/min for batch verify)

#### 500 Internal Server Error
```json
{
  "detail": "Internal server error"
}
```
**Causes:**
- Backend API unreachable
- Backend API timeout
- Database connection failure

**Note:** Error responses never include internal stack traces or credentials. Use the `X-Request-ID` response header to correlate the error with server-side logs.

---

## Examples

### Example 1: Get Vaccination Rates (API Key Auth)

```bash
#!/bin/bash

API_KEY="your-analytics-api-key"
ANALYTICS_URL="http://analytics:8000"

curl -X GET "${ANALYTICS_URL}/analytics/rates" \
  -H "X-API-Key: ${API_KEY}" \
  -H "X-Request-ID: ${REQUEST_ID:-$(uuidgen)}" \
  -H "Content-Type: application/json"
```

**Response:**
```json
{
  "rates": {
    "Pfizer-BioNTech": 1240,
    "Moderna": 890
  },
  "total_mints": 2130
}
```

**Response header:** `X-Request-ID: <the ID you sent, or a generated one>`

### Example 2: Get Issuer Activity (JWT Auth)

```bash
#!/bin/bash

JWT_TOKEN="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
ANALYTICS_URL="http://analytics:8000"

curl -X GET "${ANALYTICS_URL}/analytics/issuers" \
  -H "Authorization: Bearer ${JWT_TOKEN}" \
  -H "Content-Type: application/json"
```

**Response:**
```json
{
  "issuers": [
    {
      "issuer": "GBRPYHIL2CI3WHZDTOOQFC6EB4KJJGUJJBBX7UYXNMWX5UXVJ5BNLHF",
      "total_issued": 1240,
      "last_ledger": 45678901
    }
  ]
}
```

### Example 3: Detect Anomalies

```bash
#!/bin/bash

API_KEY="your-analytics-api-key"
ANALYTICS_URL="http://analytics:8000"

curl -X GET "${ANALYTICS_URL}/analytics/anomalies" \
  -H "X-API-Key: ${API_KEY}" \
  -H "Content-Type: application/json"
```

**Response:**
```json
{
  "flagged_issuers": [
    {
      "issuer": "GBRPYHIL2CI3WHZDTOOQFC6EB4KJJGUJJBBX7UYXNMWX5UXVJ5BNLHF",
      "total_issued": 1240
    }
  ],
  "threshold": 50
}
```

### Example 4: Batch Verify Wallets (No Auth)

```bash
#!/bin/bash

ANALYTICS_URL="http://analytics:8000"

curl -X POST "${ANALYTICS_URL}/batch/verify" \
  -H "Content-Type: application/json" \
  -H "X-Request-ID: batch-verify-2024-01-15" \
  -d '{
    "wallets": [
      "GBRPYHIL2CI3WHZDTOOQFC6EB4KJJGUJJBBX7UYXNMWX5UXVJ5BNLHF",
      "GDEF456HIJKLMNOPQRSTUVWXYZ123456789ABCDEFGHIJKLMNOPQRST"
    ]
  }'
```

**Response header:** `X-Request-ID: batch-verify-2024-01-15`

**Response:**
```json
{
  "results": [
    {
      "wallet": "GBRPYHIL2CI3WHZDTOOQFC6EB4KJJGUJJBBX7UYXNMWX5UXVJ5BNLHF",
      "vaccinated": true,
      "record_count": 2,
      "error": null
    },
    {
      "wallet": "GDEF456HIJKLMNOPQRSTUVWXYZ123456789ABCDEFGHIJKLMNOPQRST",
      "vaccinated": false,
      "record_count": 0,
      "error": null
    }
  ],
  "total": 2
}
```

### Example 5: Python Client

```python
import httpx
import json

import uuid

# Analytics endpoint with API key and correlation ID
async def get_vaccination_rates(api_key: str, request_id: str | None = None):
    request_id = request_id or str(uuid.uuid4())
    async with httpx.AsyncClient() as client:
        response = await client.get(
            "http://analytics:8000/analytics/rates",
            headers={"X-API-Key": api_key, "X-Request-ID": request_id}
        )
        # Echo back the resolved correlation ID for log correlation
        print("request_id:", response.headers.get("X-Request-ID"))
        return response.json()

# Batch verify with error handling and correlation ID
async def batch_verify_wallets(wallets: list[str], request_id: str | None = None):
    request_id = request_id or str(uuid.uuid4())
    async with httpx.AsyncClient() as client:
        try:
            response = await client.post(
                "http://analytics:8000/batch/verify",
                json={"wallets": wallets},
                headers={"X-Request-ID": request_id},
                timeout=30
            )
            response.raise_for_status()
            return response.json()
        except httpx.HTTPStatusError as e:
            print("request_id:", e.response.headers.get("X-Request-ID"))
            if e.response.status_code == 429:
                print("Rate limited, retry after:", e.response.headers.get("Retry-After"))
            raise

# Usage
import asyncio

async def main():
    # Get rates
    rates = await get_vaccination_rates("your-api-key")
    print(f"Total mints: {rates['total_mints']}")
    
    # Batch verify
    results = await batch_verify_wallets([
        "GBRPYHIL2CI3WHZDTOOQFC6EB4KJJGUJJBBX7UYXNMWX5UXVJ5BNLHF",
        "GDEF456HIJKLMNOPQRSTUVWXYZ123456789ABCDEFGHIJKLMNOPQRST"
    ])
    print(f"Verified {results['total']} wallets")

asyncio.run(main())
```

---

## Environment Configuration

### Required Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `ANALYTICS_API_KEY` | (required) | Secret key for X-API-Key authentication |
| `JWT_SECRET` | (required) | Secret for JWT token validation |
| `BACKEND_URL` | `http://backend:4000` | Backend API URL for event queries |
| `ANOMALY_THRESHOLD` | `50` | Issuer mint count threshold for anomaly detection |
| `ANOMALY_ENV` | `development` | Environment name used to select per-environment anomaly thresholds (`development`, `staging`, `production`) |

### Optional Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `ANOMALY_THRESHOLD_DEVELOPMENT` | `50` | Threshold override for the `development` environment |
| `ANOMALY_THRESHOLD_STAGING` | `50` | Threshold override for the `staging` environment |
| `ANOMALY_THRESHOLD_PRODUCTION` | `50` | Threshold override for the `production` environment |
| `ANOMALY_AUDIT_LOG_ENABLED` | `true` | Emit anomaly review audit records to the audit sink |
| `LOG_LEVEL` | `INFO` | Logging level (DEBUG, INFO, WARNING, ERROR) |
| `ANALYTICS_MIN_GROUP_SIZE` | `10` | Minimum group size before a count is disclosed (privacy threshold) |
| `ANALYTICS_MIN_TOTAL` | `25` | Minimum total mints in the filtered window before any result is disclosed |
| `ANALYTICS_STALE_AFTER_SECONDS` | `300` | Age after which `meta.source_status` becomes `stale` |

**Threshold resolution order:** `ANOMALY_THRESHOLD_<ENV>` (where `<ENV>` is `ANOMALY_ENV` uppercased) → `ANOMALY_THRESHOLD` → default `50`.

---

## Acceptance Criteria Met

✅ **All four analytics endpoints are documented with full request/response schemas**
- GET /analytics/rates
- GET /analytics/issuers
- GET /analytics/anomalies
- POST /batch/verify

✅ **POST /batch/verify request body format is documented with an example**
- Request schema with field descriptions
- Validation constraints (1-100 wallets)
- Multiple curl and Python examples

✅ **Authentication requirements (if any) are documented**
- Route access policy table covering every route (`/analytics/*`, `/batch/verify`, `/health`, `/ready`)
- Analytics endpoints: API key or JWT with issuer role
- Batch verify, health, and readiness: intentionally public, no authentication required
- Detailed auth examples for missing, invalid, and valid credentials
- Policy enforced and covered by `tests/test_analytics_auth.py`

✅ **Rate limits and performance characteristics are noted**
- Analytics: No explicit limit (backend rate limits apply)
- Batch verify: 30 req/min per IP
- Response times: 1-3 seconds for analytics, 5-15 seconds for batch
- Performance recommendations included

✅ **Documentation is stored in docs/analytics-api.md**
- Comprehensive markdown documentation
- Located at `docs/analytics-api.md`
- Includes table of contents, examples, and configuration

✅ **Correlation IDs are documented**
- `X-Request-ID` header validation and generation rules
- Propagation to downstream backend and Stellar calls
- Presence in structured logs and response headers
- Examples for analytics and batch endpoints

✅ **Anomaly review workflow is documented**
- Alerts include a bounded, privacy-safe evidence summary and a human review status (`open`, `dismissed`, `escalated`)
- Thresholds are configurable per environment (`ANOMALY_THRESHOLD_<ENV>`)
- Alert dismissal and escalation are audited (append-only, reviewer identity, reason, timestamp)
- No automatic penalty is applied to flagged issuers
✅ **Region and time-window filters are documented**
- Bounded ranges (region codes, 366-day max window, no future `to`, `from <= to`)
- Consistent validation by API and UI, with `400` on out-of-range values
- Echoed back in `meta.filters`

✅ **Privacy aggregation thresholds are documented**
- `ANALYTICS_MIN_GROUP_SIZE` and `ANALYTICS_MIN_TOTAL`
- Suppression behavior and `suppressed` / `suppression_reason` fields

✅ **Data freshness and provenance are documented**
- `meta.last_updated`, `meta.source_status`, `meta.stale`, `meta.partial`, `meta.lag_seconds`
- UI treatment for `ok`, `stale`, `partial`, and `unavailable` states
