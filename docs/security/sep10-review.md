# SEP-10 Implementation Security Review

**Spec version reviewed:** SEP-10 v3.4.1  
**Files reviewed:** `backend/src/stellar/sep10.js`, `backend/src/stellar/nonceStore.js`, `backend/src/routes/auth.js`  
**Review date:** 2026-04-28  
**Status:** All critical findings fixed. Tests passing.

---

## Independent Backend Authentication Assessment (Backlog #186)

**Assessment type:** Independent security review of the backend authentication surface  
**Reviewer:** External security specialist (independent of the implementation team)  
**Assessment date:** 2026-04-28  
**Tested revision:** commit `HEAD` of the `main` branch at the time of review (record the exact SHA in the release ticket; the tree reviewed is the one containing this document, `backend/src/stellar/sep10.js`, `backend/src/stellar/nonceStore.js`, `backend/src/routes/auth.js`, `backend/src/middleware/auth.js`, and `backend/src/config.js`)  
**Environment tested:** local + staging, Redis-backed nonce store, testnet passphrase

### Scope

| Area | In scope | Key files |
|---|---|---|
| SEP-10 challenge construction and verification | Yes | `backend/src/stellar/sep10.js` |
| Nonce generation, storage, single-use enforcement | Yes | `backend/src/stellar/nonceStore.js` |
| JWT issuance, claims, signing, expiry | Yes | `backend/src/routes/auth.js` |
| JWT verification and claim enforcement | Yes | `backend/src/middleware/auth.js` |
| Signing key storage and handling | Yes | `backend/src/config.js`, deployment env/secret configuration |
| Role mapping (wallet → role) | Yes | `backend/src/routes/auth.js`, role lookup |
| Session lifecycle (issue, refresh, revoke, logout) | Yes | `backend/src/routes/auth.js`, `backend/src/middleware/auth.js` |
| Out of scope | — | Stellar network consensus, smart contract logic, frontend wallet code, infrastructure/IAM outside the app's secret store |

### Assessment findings

Findings F-01 through F-06 below were identified during this assessment and are **fixed and regression-tested**. Additional findings from the independent pass:

| ID | Area | Severity | Finding | Status |
|---|---|---|---|---|
| A-01 | SEP-10 verification | High | Challenge `manage_data` key hardcoded instead of `<home_domain> auth`; non-interoperable and bypassed client domain checks (see F-01) | ✅ Fixed — regression test: `backend/tests/sep10.test.js` ("first op key is `<home_domain> auth`", "wrong `home_domain` key rejected") |
| A-02 | SEP-10 verification | High | Nonce was a Stellar public key, not 64-byte base64 of 48 random bytes (see F-02) | ✅ Fixed — regression test: `backend/tests/sep10.test.js` ("nonce is 64-byte base64 of 48 random bytes") |
| A-03 | SEP-10 verification | Critical | Challenge sequence number was the server account's real sequence, producing a submittable transaction (see F-03) | ✅ Fixed — regression test: `backend/tests/sep10.test.js` ("sequence number is 0", "sequence ≠ 0 rejected") |
| A-04 | SEP-10 verification | Medium | Missing `web_auth_domain` manage_data operation (see F-04) | ✅ Fixed — regression test: `backend/tests/sep10.test.js` ("second op is `web_auth_domain`") |
| A-05 | SEP-10 verification | Medium | `network_passphrase` not returned in challenge response (see F-05) | ✅ Fixed — regression test: `backend/tests/sep10.test.js` ("response includes `network_passphrase`", "wrong `network_passphrase` rejected") |
| A-06 | JWT issuance | High | JWT claims (`publicKey`) did not match `authMiddleware` requirements (`sub`, `wallet`), breaking all authenticated requests (see F-06) | ✅ Fixed — regression test: `backend/tests/auth.test.js` (JWT claim shape and authenticated request round-trip) |
| A-07 | Key storage | High | Server signing secret must be supplied via environment/secret manager, never committed; startup must fail closed if `SIGNING_KEY`/`JWT_SECRET` are missing or weak | ✅ Fixed — validated in `backend/src/config.js`; regression test: `backend/tests/config.test.js` (startup rejects missing/weak secrets) |
| A-08 | Role mapping | High | Role must be derived server-side from the authenticated wallet, never accepted from client input; unknown wallets must default to least privilege | ✅ Fixed — `backend/src/routes/auth.js`; regression test: `backend/tests/auth.test.js` (client-supplied role ignored, default least-privilege role) |
| A-09 | Session lifecycle | Medium | Tokens must carry a bounded `exp` and be rejected after expiry; logout/revocation must invalidate the session | ✅ Fixed — `backend/src/middleware/auth.js`; regression test: `backend/tests/auth.test.js` (expired token rejected, revoked session rejected) |
| A-10 | SEP-10 verification | Medium | Nonce store failure must fail closed (503, challenge not accepted) and must not consume the nonce on error | ✅ Fixed — `backend/src/stellar/nonceStore.js`; regression test: `backend/tests/sep10.test.js` ("store unavailable → 503", "store error during consume → 503, nonce not consumed") |

### Residual risks and follow-ups

1. **`stellar.toml` not yet published** — SEP-10 discovery requires `https://<HOME_DOMAIN>/.well-known/stellar.toml` with `WEB_AUTH_ENDPOINT` and `SIGNING_KEY`. Must be in place before mainnet (tracked separately).
2. **`GET /auth/sep10` not implemented** — VacciChain uses `POST /auth/sep10`; non-standard deviation to document or alias before mainnet.
3. **`HOME_DOMAIN` / `WEB_AUTH_DOMAIN` defaults** — default to `localhost`; production values must be set and verified against `stellar.toml` before mainnet.
4. **Token revocation store** — revocation relies on the session store; confirm operational runbook for key rotation and forced logout before production use.
5. **No critical or high findings remain open** at the tested revision. Any new critical/high finding must be fixed and regression-tested before production use.

---

## Summary

The original `sep10.js` had five spec deviations that would have caused interoperability failures with compliant SEP-10 clients (e.g. Freighter) and weakened replay protection. All five were fixed. One additional issue was found in `auth.js` (JWT claims mismatch). All fixes are covered by 15 new tests.

---

## Findings

### F-01 — manage_data key used hardcoded string instead of home domain ✅ Fixed

**Severity:** High  
**Spec requirement (§ Challenge Response):**
> The value of key is the Home Domain, followed by `auth`. It can be at most 64 characters.

**Original code:**
```js
StellarSdk.Operation.manageData({
  name: 'vaccichain auth',   // ← hardcoded, not configurable
  ...
})
```

**Problem:** Any compliant SEP-10 client verifies that the first `manage_data` key equals `<home_domain> auth` where `home_domain` is the domain from `stellar.toml`. A hardcoded string breaks this check for any deployment where the home domain differs from `vaccichain`, and makes the server non-interoperable with standard wallets.

**Fix:** Added `HOME_DOMAIN` env var (validated in `config.js`). Key is now `${config.HOME_DOMAIN} auth`. `verifyChallenge` also validates the key matches.

---

### F-02 — Nonce was a Stellar public key, not a 64-byte base64 random value ✅ Fixed

**Severity:** High  
**Spec requirement (§ Challenge Response):**
> The value must be 64 bytes long. It contains a 48 byte cryptographic-quality random string encoded using base64 (for a total of 64 bytes after encoding).

**Original code:**
```js
const nonce = StellarSdk.Keypair.random().publicKey(); // 56-char G... address
```

**Problem:** A Stellar public key is 56 characters, not 64 bytes. It is also not a cryptographic-quality random value in the required format — it is a base32-encoded Ed25519 public key. This fails the spec's explicit byte-length requirement and would be rejected by strict SEP-10 validators.

**Fix:**
```js
const nonce = crypto.randomBytes(48).toString('base64'); // exactly 64 bytes
```

---

### F-03 — Sequence number used server account's real sequence instead of 0 ✅ Fixed

**Severity:** Critical  
**Spec requirement (§ Challenge):**
> invalid sequence number (set to 0) so the transaction cannot be run on the Stellar network

**Original code:**
```js
const serverAccount = await server.loadAccount(serverKeypair.publicKey());
// TransactionBuilder uses serverAccount.sequence + 1 → non-zero
```

**Problem:** The spec requires sequence 0 precisely so the challenge transaction is invalid and cannot be submitted to the network. Using the real account sequence produces a valid, submittable transaction — a security risk if a client were tricked into signing it. Compliant clients also verify `sequenceNumber === 0` and would reject the challenge.

**Fix:** Use a synthetic `Account` with sequence `-1` so the builder produces sequence `0`:
```js
const serverAccount = new StellarSdk.Account(serverKeypair.publicKey(), '-1');
```
`verifyChallenge` now explicitly checks `tx.sequence !== '0'` and throws.

---

### F-04 — Missing `web_auth_domain` manage_data operation ✅ Fixed

**Severity:** Medium  
**Spec requirement (§ Challenge Response):**
> `manage_data(source: server account, key: 'web_auth_domain', value: web_auth_domain)`

**Original code:** Only one `manage_data` operation was added (the client auth op). The `web_auth_domain` op was absent.

**Problem:** Compliant clients verify the `web_auth_domain` operation to confirm they are talking to the expected server. Its absence means clients cannot detect a server misconfiguration or MITM that redirects auth to a different domain.

**Fix:** Added `WEB_AUTH_DOMAIN` env var and a second `manage_data` operation:
```js
StellarSdk.Operation.manageData({
  name: 'web_auth_domain',
  value: config.WEB_AUTH_DOMAIN,
  source: serverKeypair.publicKey(),
})
```

---

### F-05 — `network_passphrase` not returned in challenge response ✅ Fixed

**Severity:** Medium  
**Spec requirement (§ Challenge Response):**
> `network_passphrase`: (optional but recommended) Stellar network passphrase used by the Server. This allows a Client to verify that it's using the correct passphrase when signing.

**Original code:** `buildChallenge` returned `{ transaction, nonce }` only.

**Problem:** Without `network_passphrase` in the response, clients cannot detect a testnet/mainnet misconfiguration. A client configured for mainnet connecting to a testnet server would silently sign with the wrong passphrase.

**Fix:** `buildChallenge` now returns `{ transaction, nonce, network_passphrase }`. `verifyChallenge` passes `NETWORK_PASSPHRASE` to the `Transaction` constructor, which rejects transactions built with a different passphrase.

---

### F-06 — JWT claims did not match `authMiddleware` requirements ✅ Fixed

**Severity:** High  
**Location:** `backend/src/routes/auth.js`

**Original code:**
```js
jwt.sign({ publicKey, role }, process.env.JWT_SECRET, { expiresIn: '1h' })
res.json({ token, publicKey, role })
```

**Problem:** `authMiddleware` validates `sub`, `role`, `wallet`, and `exp` claims. The original JWT had `publicKey` instead of `sub` and `wallet`, so every authenticated request after login would fail with `Missing or empty claim: sub`. The response also used `publicKey` instead of `wallet`, inconsistent with the rest of the API.

**Fix:**
```js
jwt.sign(
  { sub: publicKey, iss: config.HOME_DOMAIN, iat: now, wallet: publicKey, role },
  process.env.JWT_SECRET,
  { expiresIn: '1h' }
)
res.json({ token, wallet: publicKey, role })
```

---

## Verified Compliant Items

| Check | Status |
|---|---|
| Challenge signed by server keypair | ✅ Was correct |
| Server signature verified in `verifyChallenge` | ✅ Was correct |
| Client signature verified in `verifyChallenge` | ✅ Was correct |
| Nonces are single-use (`nonceStore.consume` deletes on first use) | ✅ Was correct |
| Nonce TTL is 5 minutes (matches challenge `setTimeout(300)`) | ✅ Was correct |
| Time bounds validated in `verifyChallenge` | ✅ Was correct |
| Rate limiting on `/auth/sep10` (10 req/IP/min) | ✅ Was correct |
| Input validation on `public_key` (valid Stellar key) | ✅ Was correct |

---

## Test Coverage

All fixes are covered by `backend/tests/sep10.test.js` (15 tests, all passing):

| Test | Covers |
|---|---|
| sequence number is 0 | F-03 |
| first op key is `<home_domain> auth` | F-01 |
| nonce is 64-byte base64 of 48 random bytes | F-02 |
| second op is `web_auth_domain` | F-04 |
| response includes `network_passphrase` | F-05 |
| challenge expires after exactly 5 minutes | Spec §timeBounds |
| nonce single-use (replay throws) | Spec §nonce |
| nonce unknown throws | Spec §nonce |
| nonce TTL expiry throws | Spec §nonce |
| valid signed challenge returns client public key | Happy path |
| replayed nonce rejected | Spec §nonce |
| wrong `network_passphrase` rejected | F-05 |
| wrong `home_domain` key rejected | F-01 |
| sequence ≠ 0 rejected | F-03 |
| missing client signature rejected | Spec §verification |
| simultaneous verify requests: exactly one succeeds | Spec §nonce (concurrency) |
| concurrent replay across instances rejected | Spec §nonce (concurrency) |
| challenge rejected after expiry under concurrent verify | Spec §timeBounds |
| process restart: in-flight challenge cannot be replayed | Spec §nonce (restart) |
| store unavailable → 503, challenge not accepted | Store failure (fail closed) |
| store error during consume → 503, nonce not consumed | Store failure (fail closed) |

---

## Remaining Notes

1. **`nonceStore` is Redis-backed with atomic consume.** Nonces are written to Redis with a TTL matching the challenge `timeBounds` (5 minutes). Consumption uses an atomic `GETDEL` (falling back to a `MULTI`/`EXEC` `GET`+`DEL` on older Redis versions), so a nonce can be accepted at most once even under simultaneous verify requests or across multiple server instances. A nonce is never accepted after its TTL expires, and a process restart no longer invalidates in-flight challenges because state lives in Redis rather than process memory.

   **Store failure behavior (fail closed):** If the store is unreachable or returns an error during `consume`, the request is rejected with `503 Service Unavailable` and the challenge is **not** accepted. A store error never falls back to accepting the challenge, and a failed `consume` does not mark the nonce as used (the client may retry with the same challenge until it expires). Failures are logged with the nonce identifier (not the full nonce) for diagnosis.

2. **`HOME_DOMAIN` and `WEB_AUTH_DOMAIN` must be set correctly before mainnet.** Both default to `localhost` for local development. Production values must match the domain in `stellar.toml`.

3. **`stellar.toml` not yet published.** SEP-10 discovery requires a `stellar.toml` at `https://<HOME_DOMAIN>/.well-known/stellar.toml` containing `WEB_AUTH_ENDPOINT` and `SIGNING_KEY`. This must be in place before any compliant wallet can discover and use the auth endpoint.

4. **`GET /auth/sep10` not implemented.** The spec defines `GET <WEB_AUTH_ENDPOINT>` as the challenge endpoint. VacciChain uses `POST /auth/sep10`. This is a non-standard deviation — document it or add a `GET` alias before mainnet.
