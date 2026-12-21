# API error responses

Every error from the backend uses one shape (`backend/src/errors.js`):

```json
{
  "error": "Invalid or expired token",
  "code": "TOKEN_INVALID",
  "requestId": "b6f1c3e2-…"
}
```

| Field | Meaning |
| --- | --- |
| `error` | Safe, human-readable message. Kept as a string for backward compatibility. For **5xx it is always `"Internal Server Error"`**: stack traces, RPC payloads and secrets are logged server-side only. |
| `code` | Stable value clients should branch on (see below). |
| `requestId` | Same value as the `X-Request-ID` response header. Quote it when reporting a problem so it can be found in the logs. |
| `details` | Optional field-level validation details. 4xx only. |

## Codes

| Code | HTTP | When |
| --- | --- | --- |
| `VALIDATION_FAILED` | 400 | Request body, params or query failed validation (also malformed JSON). |
| `UNAUTHENTICATED` | 401 | No `Authorization: Bearer …` header. |
| `TOKEN_INVALID` | 401 | Bad signature, expired, wrong `iss`/`aud`/`alg`, retired key, missing claims, or `sub` ≠ `wallet`. |
| `FORBIDDEN` | 403 | Authenticated, but not allowed, e.g. a patient reading another wallet's records, or an issuer revoked on-chain. |
| `NOT_FOUND` | 404 | Resource doesn't exist. |
| `RATE_LIMITED` | 429 | Too many requests. |
| `RPC_ERROR` | 502 | An upstream Stellar/Soroban dependency failed or couldn't be reached. |
| `INTERNAL_ERROR` | 500 | Anything unexpected. |

Errors that reach the global handler (`middleware/errorHandler.js`) are normalized automatically. A thrown `ApiError(status, code, message)` keeps its code, and a plain error with a 4xx `statusCode`/`status` gets the default code for that status.

The authentication and object-authorization middleware (`middleware/auth.js`) respond with this shape directly. Some older route handlers still send `{ error }` without `code`; migrate them with `sendError(req, res, status, code, message)` when you touch them.

## Object-level authorization (#45)

| Caller | `GET /v1/vaccination/{wallet}` and `GET /v1/patient/consent/{wallet}` |
| --- | --- |
| Unauthenticated | 401 `UNAUTHENTICATED` |
| Patient, own wallet | 200 |
| Patient, another wallet | 403 `FORBIDDEN` |
| Issuer (re-verified on the on-chain allowlist on every request) | 200, or 403 if revoked, or 502 `RPC_ERROR` if the allowlist can't be checked |
| Admin | 200 |

`GET /v1/patient/consent/{wallet}` previously needed no authentication; it now requires a JWT under these rules. The caller's wallet always comes from the verified token, never from the request.

## Stable unauthorized responses (#161)

The authorization matrix tests (`backend/test/authorization.matrix.test.js`) assert the exact response shape below for every private route. Clients may branch on `code`; the `error` string is stable for these cases and must not change without updating the tests.

### Missing or malformed credentials — 401

| Situation | HTTP | `code` | `error` |
| --- | --- | --- | --- |
| No `Authorization` header, or not `Bearer <token>` | 401 | `UNAUTHENTICATED` | `"Authentication required"` |
| Signature invalid, expired, wrong `iss`/`aud`/`alg`, retired key, missing claims, `sub` ≠ `wallet` | 401 | `TOKEN_INVALID` | `"Invalid or expired token"` |

The body is always `{ error, code, requestId }` — never `details`, never a stack trace, never the offending claim values.

### Authenticated but not permitted — 403

| Situation | HTTP | `code` | `error` |
| --- | --- | --- | --- |
| Patient reading or writing another wallet's resource | 403 | `FORBIDDEN` | `"Forbidden"` |
| Issuer revoked on the on-chain allowlist | 403 | `FORBIDDEN` | `"Forbidden"` |
| Principal's role is not in the route's allowed set | 403 | `FORBIDDEN` | `"Forbidden"` |

### Non-disclosure guarantee

Authorization failures must not reveal whether a protected record exists. Concretely, for every private route:

- **401 and 403 bodies are identical regardless of the target resource.** A patient requesting another wallet's existing record and another wallet's non-existent record receive the same 403 `FORBIDDEN` body (differing only in `requestId`). The same holds for a revoked issuer and for a role that is not allowed on the route.
- **Existence is only ever disclosed to a caller who is already authorized to read it.** An unauthorized caller never sees 404 for a record that exists, and never sees 200/404 differences that would let them enumerate wallets or record IDs.
- **Authorization is checked before lookup.** Middleware rejects the request before the handler queries the database or the chain, so timing and error codes do not depend on record existence.
- **No resource identifiers are echoed back** in unauthorized responses — not the wallet, not the record ID, not the issuer address.
- **The caller's identity always comes from the verified token**, never from a path parameter, query string or body field.

### Route classes in the matrix

The matrix test exercises five principals — **anonymous**, **patient**, **issuer**, **admin**, **verifier** — against each route class. The required principal for each private route is recorded in `docs/API_ROUTE_INVENTORY.md`; that table is the source of truth the test is generated from, so a route added or re-gated without updating the inventory fails the matrix.

| Route class | Anonymous | Patient | Issuer | Admin | Verifier |
| --- | --- | --- | --- | --- | --- |
| Public (health, metadata, issuer list) | 200 | 200 | 200 | 200 | 200 |
| Patient-owned read (`GET /v1/vaccination/{wallet}`, `GET /v1/patient/consent/{wallet}`) | 401 | 200 own / 403 other | 200 (allowlisted) / 403 revoked | 200 | 403 |
| Patient-owned write (consent grant/revoke, profile) | 401 | 200 own / 403 other | 403 | 200 | 403 |
| Issuer write (record issuance, revocation) | 401 | 403 | 200 (allowlisted) / 403 revoked | 200 | 403 |
| Admin-only (allowlist management, audit export) | 401 | 403 | 403 | 200 | 403 |
| Verifier read (proof verification) | 401 | 403 | 403 | 200 | 200 |

Where a cell says 403, the response is the stable `FORBIDDEN` body above whether or not the target record exists. Where a cell says 401, the response is `UNAUTHENTICATED` (or `TOKEN_INVALID` for a bad token) before any lookup happens.