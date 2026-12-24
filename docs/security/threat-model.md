# VacciChain Threat Model

**Version:** 1.3  
**Date:** 2026-04-28  
**Status:** Active — must be reviewed and updated before mainnet launch  
**Scope:** Soroban smart contract, Node.js backend API, React frontend, Python analytics service, Soroban RPC / Horizon providers, backend database, CI/CD pipeline, AWS hosting environment

**Related documents:**
- Vulnerability disclosure and response process: [`SECURITY.md`](../../SECURITY.md) and [`docs/security/vulnerability-disclosure.md`](vulnerability-disclosure.md) (issue #213)
- Privacy impact assessment for immutable records: [`docs/security/privacy-impact-assessment.md`](privacy-impact-assessment.md) (issue #215)
- Telemetry redaction controls: §4.8 below (issue #216)

> **Claims and limitations notice (issue #153).** This document describes the *intended* security properties of VacciChain and the known gaps against them. It is an internal engineering artifact. Nothing in this document or in the product documentation should be read as a guarantee of tamper-proofness, immutability, anonymity, or privacy, and VacciChain makes **no claim of certification, regulatory compliance, or completed independent audit**. Where a control is described as "enforced", it means the control exists in the current code and is covered by the referenced tests — not that it has been independently verified. Residual risks in §5 remain open until the corresponding checklist items in §6 are evidenced. Any public-facing claim about security, privacy, or compliance must be traceable to a specific control and test in this document and reviewed by qualified legal/compliance stakeholders before publication.

---

## 1. Assets

| Asset | Location | Sensitivity |
|---|---|---|
| Vaccination records (soulbound NFTs) | On-chain (Soroban contract storage) | High — medical data |
| Patient wallet addresses | On-chain + backend indexer DB | Medium — pseudonymous but linkable |
| Admin secret key (`ADMIN_SECRET_KEY`) | Managed KMS/HSM-backed custody (non-exportable key; backend requests short-lived signing authorization) | Critical — controls issuer list and contract upgrades |
| Issuer secret key (`ISSUER_SECRET_KEY`) | Managed KMS/HSM-backed custody (non-exportable key; backend requests short-lived signing authorization) | High — signs all mint/revoke transactions |
| Admin secret key (`ADMIN_SECRET_KEY`) | Backend environment / secrets manager | Critical — controls issuer list and contract upgrades |
| Issuer secret key (`ISSUER_SECRET_KEY`) | Backend environment / secrets manager | High — signs all mint/revoke transactions |
| Server-signing key (`SERVER_SIGNING_KEY`) | Backend environment / secrets manager | High — signs backend-submitted Soroban transactions; must be distinct from issuer and admin keys |
| SEP-10 server key (`SEP10_SERVER_KEY`) | Backend environment | High — signs auth challenges |
| Key inventory (`docs/security/key-inventory.md`) | Repository (no secret values) | Medium — records role, environment, custody method, and permitted operations per key |
| JWT secret (`JWT_SECRET`) | Backend environment | High — forging it grants arbitrary role claims |
| Verifier API keys | Backend SQLite DB (`api_keys` table) | Medium — grants bulk verification access |
| SEP-10 nonces | In-memory nonce store | Medium — single-use; expiry limits window |
| Audit log (`audit.log`) | Backend filesystem | Medium — append-only NDJSON with hash chaining (tamper-evident); contains wallet + action history |
| Backend indexer SQLite DB | Backend filesystem | Medium — indexed on-chain events cache |
| Contract WASM / upgrade path | On-chain deployer | Critical — malicious upgrade replaces all logic |

---

## 2. Threat Actors

| Actor | Access | Motivation |
|---|---|---|
| External attacker | Public endpoints, on-chain read | Forge records, DoS, data harvest |
| Malicious patient | Valid patient JWT, own wallet | Access other patients' data, spam registration |
| Malicious issuer | Valid issuer JWT + on-chain issuer key | Mint fraudulent records, spam, extort patients |
| Compromised backend | Holds `ADMIN_SECRET_KEY`, `ISSUER_SECRET_KEY`, `SERVER_SIGNING_KEY`, `JWT_SECRET` | Full system takeover — blast radius limited by per-role, per-environment key separation (see §4.8) |
| Rogue admin | Holds admin key | Add malicious issuers, upgrade contract to backdoor |
| Malicious verifier | Valid API key | Bulk harvest patient vaccination status |
| Supply-chain attacker | npm / pip / cargo dependency | Inject malicious code into build artifacts |
| Insider (healthcare provider) | Physical access to issuer credentials | Mint records for unvaccinated patients |
| Insider (operations) | Standing production access to AWS, databases, logs, signing systems | Exfiltrate data, mint fraudulent records, cover tracks |
| Emergency responder (break-glass) | Temporary elevated production access | Abuse emergency access without accountability |
| Malicious RPC provider | Sees all submitted transactions; can withhold, reorder, or censor | Censor writes, front-run, infer patient activity |
| Cloud/AWS attacker | Misconfigured IAM, exposed metadata service, leaked CI credentials | Pivot to secrets manager, exfiltrate DB, tamper with deployments |
| CI/CD attacker | Pull request, dependency, or workflow file | Inject code into release artifacts, exfiltrate deploy secrets |
| Malicious database reader | Filesystem or backup access to SQLite DB | Harvest wallet addresses, API keys, audit history |
=======

---

## 3. Trust Boundaries

```
┌─────────────────────────────────────────────────────────────────────┐
│  UNTRUSTED (public internet)                                        │
│                                                                     │
│   Browser / Freighter wallet          Third-party verifiers         │
│         │                                      │                    │
└─────────┼──────────────────────────────────────┼────────────────────┘
          │ HTTPS                                 │ HTTPS + X-API-Key
┌─────────▼──────────────────────────────────────▼────────────────────┐
│  SEMI-TRUSTED (backend perimeter — Docker internal network)         │
│                                                                     │
│   Node.js Express API (port 4000)                                   │
│   Python FastAPI analytics (port 8001)  ──────► backend:4000        │
│                                                                     │
│   Both services hold secret keys and must be treated as high-value  │
│   targets. Compromise here = compromise of all off-chain controls.  │
└─────────────────────────────────────────────────────────────────────┘
          │ Soroban RPC / Horizon
┌─────────▼───────────────────────────────────────────────────────────┐
│  TRUSTED (Stellar network — on-chain enforcement)                   │
│                                                                     │
│   Soroban smart contract                                            │
│   • Issuer allowlist enforced at contract level                     │
│   • Patient allowlist enforced at contract level                    │
│   • Soulbound: transfer() always reverts                            │
│   • Admin two-step transfer with 24-hour expiry                     │
│                                                                     │
│   No backend path can override contract-level rules.                │
└─────────────────────────────────────────────────────────────────────┘
```

Key boundary: **on-chain vs. off-chain**. The contract is the authoritative record of what was written on-chain. The backend is a convenience layer — it can be compromised without altering already-written on-chain records, but it can mint fraudulent records if `ISSUER_SECRET_KEY` is leaked, and a compromised admin key can upgrade the contract to arbitrary logic (see C-T2, OR-4, OR-11). "On-chain" therefore means *resistant to off-chain tampering*, not tamper-proof: on-chain state is only as trustworthy as the admin and issuer keys that control it.

### 3.1 Boundary Inventory

Every trust boundary in scope is listed below with a pointer to the section that documents its assets, actors, abuse cases, mitigations, and residual risks.

| # | Boundary | Trust level | Primary assets at risk | Detailed analysis |
|---|---|---|---|---|
| TB-1 | Browser / Freighter wallet ↔ Frontend | Untrusted client | JWT, wallet signatures, patient identity | §4.3, §4.8 |
| TB-2 | Frontend / verifiers ↔ Backend API | Semi-trusted perimeter | `JWT_SECRET`, `ISSUER_SECRET_KEY`, `ADMIN_SECRET_KEY`, verifier API keys | §4.2, §4.8 |
| TB-3 | Backend ↔ Soroban RPC / Horizon provider | Third-party dependency | Transaction integrity, availability, metadata leakage | §4.8 |
| TB-4 | Backend / RPC ↔ Soroban contract | On-chain enforcement | Vaccination records, issuer allowlist, admin authority | §4.1, §4.5 |
| TB-5 | Analytics service ↔ Backend API | Semi-trusted perimeter | Bulk verification data, issuer activity | §4.4, §4.8 |
| TB-6 | Backend ↔ Database (SQLite + audit log) | Trusted storage | API keys, indexer cache, audit trail | §4.8 |
| TB-7 | Repository ↔ CI/CD pipeline | Build-time trust | Release artifacts, deploy credentials, signing keys | §4.8 |
| TB-8 | CI/CD ↔ AWS hosting environment | Cloud control plane | Secrets manager entries, IAM roles, network exposure | §4.8 |

---

## 4. STRIDE Analysis

### 4.1 Soroban Smart Contract

| ID | STRIDE | Threat | Mitigation | Residual Risk |
|---|---|---|---|---|
| C-S1 | Spoofing | Attacker impersonates an authorized issuer to call `mint_vaccination` | `issuer.require_auth()` in `mint.rs`; issuer must sign the invocation with their private key | Low — requires key compromise |
| C-S2 | Spoofing | Attacker impersonates admin to call `add_issuer` or `upgrade` | `admin.require_auth()` on every admin function | Low — requires admin key compromise |
| C-T1 | Tampering | Attacker modifies a vaccination record after minting | Records stored in persistent contract storage; no update path exists — only `revoke_vaccination` (marks revoked, never deletes) | Low — no mutation path exists in current code, but a malicious upgrade (C-T2) could add one; see OR-11 |
| C-T2 | Tampering | Malicious contract upgrade replaces all logic | `upgrade()` requires admin auth + emits `upgraded` event; two-step admin transfer limits key handoff risk | Medium — admin key compromise enables this; no independent audit of the upgrade path yet (OR-10) |
| C-T3 | Tampering | Revocation scope ambiguity — verifiers disagree on whether revocation affects a single record, the whole wallet, or the issuer's permission | Revocation is defined as **record-scoped and irreversible**: `revoke_vaccination` marks exactly one record revoked (never deletes, never cascades to other records or to the wallet), emits `VaccinationRevoked` with the record id, and `verify_vaccination` returns per-record status. Issuer permission is revoked only via the separate `remove_issuer` path. Contract and API specs must state this scope explicitly | Medium — until specs are formalized, integrators may over-interpret revocation |
| C-T4 | Tampering | Duplicate-record detection bypassed via formatting variants (case, whitespace, unicode normalization, vaccine-name aliases) or concurrent mint calls | Duplicate key definition (patient wallet + normalized vaccine code + dose number) must be documented and normalized identically in API and contract; contract-level uniqueness check is authoritative and atomic within a single invocation | Medium — normalization rules not yet formalized across layers |
| C-T5 | Tampering | Invalid issuer lifecycle transition (e.g., re-adding a removed issuer, handoff to a non-admin) leaves stale or escalated permissions | Issuer state machine (active → removed → re-added) and admin handoff transitions must be explicitly enumerated; disallowed transitions revert; repeated operations have defined idempotent-or-error semantics and emit events | Medium — state machine tests pending |
| C-R1 | Repudiation | Issuer denies minting a record | All mint/revoke/issuer-add/admin actions emit on-chain events (`VaccinationMinted`, `VaccinationRevoked`, `IssuerAdded`, etc.) | Low |
| C-R2 | Repudiation | Admin denies initiating a key rotation or recovery | Recovery/rotation proposals, acceptances, cancellations, and expiries must emit events and be recorded in the audit log | Medium — recovery flow not yet implemented |
| C-I1 | Information Disclosure | Patient vaccination history exposed to anyone | `verify_vaccination` is intentionally public (by design — verifiers need it); wallet addresses are pseudonymous | Medium — acceptable by design; patients should be aware. Pseudonymity is not anonymity: wallet addresses are linkable across issuers and over time (§4.6) |
| C-D1 | Denial of Service | Spam `register_patient` or `batch_verify` to exhaust contract storage / compute | `batch_verify` capped at 100 wallets; per-patient record limit (50) enforced in `mint.rs` | Low |
| C-D2 | Denial of Service | Attacker fills issuer list to degrade `get_all_issuers` pagination | Only admin can add issuers | Low |
| C-E1 | Elevation of Privilege | Non-admin calls `add_issuer` or `upgrade` | `admin.require_auth()` enforced; Soroban auth model rejects mismatched signers | None |
| C-E2 | Elevation of Privilege | Soulbound bypass — transfer NFT to another wallet | `transfer()` always returns `SoulboundToken` (error 15); no alternative transfer path. Full operation-by-operation enforcement matrix in §4.5 | Low — see §4.5 for residual integration paths |
| C-E3 | Elevation of Privilege | Double-initialization to replace admin | `AlreadyInitialized` check on `initialize()` | None |
| C-D3 | Denial of Service | Oversized vaccine names, metadata, issuer lists, or patient histories exhaust Soroban CPU/memory/ledger-entry limits | Every public argument and stored collection has a documented maximum enforced before any write; boundary tests cover zero, max, and max+1 (§4.7) | Low |

### 4.2 Backend API (Node.js / Express)

| ID | STRIDE | Threat | Mitigation | Residual Risk |
|---|---|---|---|---|
| B-S1 | Spoofing | Attacker replays a captured SEP-10 signed transaction to obtain a JWT | Nonces are single-use (`nonceStore.consume`); challenges expire after 5 minutes (tx `setTimeout(300)`) | Low |
| B-S2 | Spoofing | Attacker forges a JWT to claim `issuer` role | JWTs signed with `JWT_SECRET` (HS256); `authMiddleware` validates `sub`, `role`, `wallet`, `exp` claims | Low — depends on `JWT_SECRET` secrecy |
| B-S3 | Spoofing | Attacker submits a crafted SEP-10 transaction with a fake server signature | `verifyChallenge` checks server signature against `SEP10_SERVER_KEY` before accepting | Low |
| B-T1 | Tampering | Attacker injects malicious wallet address into `/vaccination/issue` body | `wallet.js` middleware validates Stellar public key format (starts with `G`, 56 chars); Soroban contract re-validates | Low |
| B-T2 | Tampering | Attacker tampers with audit log to hide actions | Audit log is append-only NDJSON; no delete endpoint exists; access is restricted to the `admin` and `auditor` roles (§4.8); integrity is verified by hash-chain recomputation (§4.8) | Medium — filesystem access enables tampering; use write-once storage in production |
| B-T2 | Tampering | Attacker tampers with audit log to hide actions | Audit log is append-only NDJSON with hash chaining; no delete endpoint exists | Medium — hash chaining makes tampering *detectable* (tamper-evident), not *impossible*; a process with filesystem access can rewrite or truncate the whole file, and wholesale replacement is not detectable without an external anchor. Use write-once storage in production (OR-5) |
| B-R1 | Repudiation | Issuer denies calling `/vaccination/issue` | `auditLog.js` middleware records every mutating request with wallet, role, endpoint, timestamp, and response status | Low |
| B-I3 | Information Disclosure | Ordinary application users (patient, issuer, verifier) read or bulk-export audit records to harvest wallet/action history | Audit read/export endpoints require the `admin` or `auditor` role; patient/issuer JWTs and verifier API keys are rejected; exports are bounded and paginated (§4.8) | Low — covered by role tests |
| B-T5 | Tampering | Unauthorized caller attempts to write, truncate, or delete audit records | No write/delete endpoint exists for audit records; any unauthorized read or write attempt is rejected and emits an operational security signal (§4.8) | Low |
| B-I1 | Information Disclosure | Secret keys leaked via error responses or logs | `config.js` validates env vars at startup; logger uses structured JSON (no raw error stack to client); request/error log serializers redact sensitive headers (`Authorization`, `X-API-Key`, cookies) and payload fields (`secret`, `secretKey`, `signedTx`, `jwt`, `apiKey`), and health endpoints omit internal detail (issue #58) | Low — redaction covered by automated tests asserting representative secrets never appear in emitted log records |
| B-I1 | Information Disclosure | Secret keys leaked via error responses or logs | `config.js` validates env vars at startup; logger uses structured JSON (no raw error stack to client); request/error log serializers redact sensitive headers (`Authorization`, `X-API-Key`, cookies) and payload fields (`secret`, `secretKey`, `signedTx`, `jwt`, `apiKey`), and health endpoints omit internal detail (issue #58). The same redaction policy is applied to metrics labels, trace attributes, and crash reports (§4.8, issue #216) | Low — redaction covered by automated tests asserting representative secrets never appear in emitted log records or telemetry payloads |
| B-I2 | Information Disclosure | CORS misconfiguration exposes API to arbitrary origins | CORS configured in `app.js`; verify allowed origins are restricted in production | Medium — confirm production CORS allowlist |
| B-D1 | Denial of Service | Flood `/auth/sep10` to exhaust Horizon account sequence numbers | Rate limiters on auth, public verification, onboarding, and batch verification use a trusted client identity resolver: `req.ip` is only trusted when the request comes from a configured trusted proxy (`TRUSTED_PROXIES` / Express `trust proxy`), otherwise the socket address is used. Responses include documented `Retry-After` and `RateLimit-*` headers (issue #55) | Low — spoofed `X-Forwarded-For` from untrusted peers is ignored; covered by tests |
| B-D2 | Denial of Service | Oversized request body crashes the parser | `body-limit` middleware enforced (tested in `body-limit.test.js`) | Low |
| B-D4 | Denial of Service | Unbounded record histories or batch inputs exhaust memory, CPU, or response bandwidth | Public record responses are paginated/truncated to a documented maximum; batch requests are capped at a documented maximum size and rejected above it; boundary behavior tested at, below, and above each limit | Low |
| B-D3 | Denial of Service | Soroban RPC unavailability blocks all minting | `withRetry` in `soroban.js` retries with exponential backoff up to `SOROBAN_RPC_MAX_RETRIES` | Medium — no circuit breaker; prolonged RPC outage blocks all writes |
| B-D4 | Denial of Service | Distributed deployment bypasses per-IP limits because each instance counts independently | Per-instance in-memory counters; document that multi-instance deployments must front the API with a shared limiter (e.g., nginx `limit_req` or Redis-backed store) | Medium — single-instance limits only; see OR-10 |
| B-T3 | Tampering | Corrupt or inaccessible indexer DB silently replaced with an empty database, hiding data loss | Startup and readiness checks validate schema version, required tables, and DB accessibility; corruption raises an actionable operator alert and fails fast instead of initializing an empty replacement (issue #63) | Low |
| B-T4 | Tampering | Ambiguous or offset-bearing vaccination dates shift across time zones, misrepresenting record dates | API schema documents date-only (`YYYY-MM-DD`, interpreted as UTC calendar date) versus timestamp (RFC 3339 with explicit offset, normalized to UTC) fields and rejects ambiguous values (issue #64) | Low |
| B-E1 | Elevation of Privilege | Patient JWT used to call issuer-only `/vaccination/issue` | `issuerMiddleware` checks `req.user.role === 'issuer'` after `authMiddleware` | Low |
| B-E2 | Elevation of Privilege | Verifier API key used to call authenticated patient/issuer routes | Verifier routes use `verifierApiKey` middleware, not JWT; separate middleware chains | Low |
| B-E3 | Elevation of Privilege | `ADMIN_SECRET_KEY` used for `register_patient` on behalf of patient | `register_patient` calls `patient.require_auth()` on-chain — backend cannot satisfy this with admin key alone. **Frontend must build an unsigned tx and have the patient sign via Freighter before mainnet.** | **High — must fix before mainnet** |
| B-E4 | Elevation of Privilege | A compromised key is reused across roles or environments (e.g., testnet issuer key accepted on mainnet, or server-signing key able to act as issuer/admin) | Separate least-privilege keys per role (admin, issuer, server-signing, SEP-10) and per environment (testnet, mainnet); key inventory records role, environment, custody method, and permitted operations without secret values; production config validation rejects testnet keys and keys whose configured role grants unnecessary signer privileges (issue #197, §4.8) | Low — residual risk limited to the single compromised role/environment |
| B-S4 | Spoofing | Cross-site request forgery — a malicious origin causes a logged-in user's browser to issue a state-changing request with ambient credentials | Credential transport is bearer-based (JWT in `Authorization: Bearer`, verifier key in `X-API-Key`), not cookie-based, so browsers do not attach credentials automatically to cross-site requests. Defence-in-depth: state-changing routes reject requests whose `Origin`/`Referer` is not in the configured allowlist, and any future cookie-based session must use `SameSite=Strict`/`Lax` plus a CSRF token. See §4.8 | Low — no ambient cookie credentials today; residual risk only if cookie auth is introduced without the controls in §4.8 |
=======

### 4.3 Frontend (React / Freighter)

| ID | STRIDE | Threat | Mitigation | Residual Risk |
|---|---|---|---|---|
| F-S1 | Spoofing | Phishing site mimics VacciChain to steal wallet signatures | Freighter shows the domain before signing; users must verify the URL | Medium — user education required |
| F-S2 | Spoofing | XSS injects script to exfiltrate JWT from localStorage | JWTs should be stored in `httpOnly` cookies, not localStorage; review current storage mechanism | **High — verify JWT storage before mainnet** |
| F-T1 | Tampering | Attacker intercepts API responses to display false vaccination status | HTTPS in transit; on-chain verification is the authoritative source — `VerifyPage` calls `/verify/:wallet` which reads from contract | Low |
| F-I1 | Information Disclosure | Patient's wallet address exposed in browser history via URL params | Verify page uses wallet address in URL — acceptable for public verification; no private data in URL | Low |
| F-D1 | Denial of Service | Freighter extension unavailable blocks all wallet operations | `FreighterBanner` component warns users when extension is not detected | Low |
| F-E1 | Elevation of Privilege | Frontend bypasses issuer check to call mint endpoint | Backend `issuerMiddleware` enforces role server-side; frontend check is UI-only | None |

### 4.4 Python Analytics Service

| ID | STRIDE | Threat | Mitigation | Residual Risk |
|---|---|---|---|---|
| A-S1 | Spoofing | Unauthenticated caller accesses analytics endpoints | `/analytics/*` endpoints currently have no auth; `_bearer` variable is defined but not applied as a dependency in routes | **High — add auth before production** |
| A-T1 | Tampering | Attacker sends crafted event data to skew analytics | Analytics reads from backend `/events` endpoint (read-only); no write path into analytics | Low |
| A-I1 | Information Disclosure | Bulk harvest of issuer activity and anomaly data | No rate limiting on analytics endpoints; no auth (see A-S1) | High — blocked by fixing A-S1; no privacy review of analytics outputs has been completed |
| A-D1 | Denial of Service | Flood `/batch/verify` with 100-wallet requests to amplify load on backend | Batch capped at 100 wallets per request (documented limit; oversized batches rejected); no rate limit on the analytics service itself | Medium — add rate limiting |
| A-E1 | Elevation of Privilege | Analytics service calls backend with elevated privileges | Analytics only calls public `/verify/:wallet` and `/events`; no JWT or admin key used | Low |

### 4.4.1 Production Access and Break-Glass Controls (issue #217)

Human access to production AWS accounts, databases, logs, and signing systems is restricted, time-bounded, and auditable. Standing access is not granted.

| ID | STRIDE | Threat | Mitigation | Residual Risk |
|---|---|---|---|---|
| P-S1 | Spoofing | Attacker authenticates as an operator using a stolen password or session | Strong authentication required for all production access: hardware security keys (FIDO2/WebAuthn) or phishing-resistant MFA; no password-only or SMS-based factors; sessions expire after a short idle timeout | Low — requires physical key compromise |
| P-S2 | Spoofing | Shared or long-lived credentials used by multiple people, defeating attribution | Per-person identities only; no shared accounts or static access keys; credentials issued via short-lived role assumption (e.g., AWS STS, SSO) | Low |
| P-T1 | Tampering | Operator retains access after role change or departure | Access roles are time-bounded (maximum grant window documented, e.g. 12 hours per session and 90 days per entitlement) and automatically expire; periodic access reviews (at least quarterly) reconcile grants against current role and employment | Medium — review cadence depends on reviewer diligence |
| P-T2 | Tampering | Break-glass credentials used silently to change production state | Break-glass access is a separate, sealed credential path; every use emits an immutable audit event (who, when, why, what was accessed), pages the on-call security contact immediately, and is linked to an incident ticket | Medium — alerting depends on monitoring availability |
| P-R1 | Repudiation | Operator denies performing a production action | All production access is logged to an append-only sink (see OR-5); break-glass use requires a recorded justification and incident reference before or immediately after use | Low |
| P-R2 | Repudiation | Emergency access is used without a post-incident review | Every break-glass use requires a post-incident review within a documented window (e.g. 5 business days) recording justification, actions taken, scope of access, and follow-up items; the review is stored as evidence and tracked to closure | Medium — overdue reviews must be escalated |
| P-I1 | Information Disclosure | Broad standing access exposes patient data or secrets beyond need | Least-privilege roles scoped per system (AWS, database, logs, signing); signing-system access requires separate approval and is never bundled with read access to patient data | Medium — role definitions must be reviewed as systems change |
| P-E1 | Elevation of Privilege | Operator escalates to admin or signing-system access without approval | Privileged roles require explicit approval by a second named approver; role assumption is logged; break-glass is the only path to bypass approval and is itself alerted and reviewed | Medium — approval workflow must be enforced technically, not by convention |
| P-D1 | Denial of Service | Break-glass path unavailable during an incident because the sealed credential is lost or the alerting path is down | Break-glass procedure documented with a tested recovery path (e.g. sealed credential escrow with two custodians); alerting has a secondary channel | Low |

**Break-glass lifecycle (required):**
1. **Request** — responder records incident reference and justification.
2. **Unseal** — sealed credential is retrieved by an authorized custodian; retrieval itself is logged and alerted.
3. **Use** — all actions are logged to the append-only sink with the incident reference attached.
4. **Alert** — security on-call is paged on unseal and on each privileged action.
5. **Revoke** — break-glass credential is rotated/revoked immediately after the incident closes.
6. **Review** — post-incident review completed within the documented window and stored as evidence.

### 4.5 Soulbound Enforcement Matrix (issue #75)

The soulbound guarantee is that **no public entry point can change the owner of an existing vaccination token**. The table below enumerates every public operation that could plausibly alter ownership, directly or through an integration path, and records the enforcement and the negative test that proves it.

| Operation | Ownership effect if unguarded | Enforcement | Negative test (must fail, no storage mutation, no event) |
|---|---|---|---|
| `transfer(from, to, token_id)` | Reassigns token to `to` | Always reverts with `SoulboundToken` (error 15) before any storage read/write | `test_transfer_reverts_soulbound` — asserts error 15, owner unchanged, no `Transfer` event |
| `transfer_from(spender, from, to, token_id)` | Reassigns token via allowance | Not implemented; any invocation fails with `UnknownFunction`/unsupported entry point | `test_transfer_from_unsupported` — asserts invocation fails, owner unchanged, no events |
| `approve` / `set_approval_for_all` | Grants a third party the right to move the token | Not implemented; no allowance storage key exists | `test_approve_unsupported` — asserts failure, no allowance entry created, no `Approval` event |
| `allowance(owner, spender)` | Leaks or implies transferability | Not implemented; returns nothing / unsupported | `test_allowance_unsupported` — asserts no allowance is ever non-zero |
| `clawback(from, token_id)` | Moves or destroys a token held by a patient | Not implemented; revocation is the only lifecycle action and it never changes `owner` | `test_clawback_unsupported` — asserts failure, owner unchanged, no events |
| `burn(token_id)` | Destroys token, enabling re-mint to a different wallet | Not implemented; `revoke_vaccination` only flips `revoked = true` and retains `owner` | `test_burn_unsupported` and `test_revoke_keeps_owner` — owner unchanged, record still present |
| `mint_vaccination` (re-mint to a new wallet for an existing record) | Duplicate/alternate ownership of the same vaccination | Requires `issuer.require_auth()`; per-patient record cap (50) enforced; duplicate record id rejected | `test_mint_duplicate_rejected` — asserts failure, original owner unchanged, no second `VaccinationMinted` event |
| `revoke_vaccination` then re-mint | Reassigns a revoked record to another wallet | Revoked records are terminal for that record id; re-mint with the same id fails | `test_remint_after_revoke_rejected` — asserts failure, storage unchanged, no events |
| `upgrade(new_wasm)` | Replaces logic with a transferable implementation | `admin.require_auth()`; emits `upgraded`; two-step admin transfer with 24h expiry | `test_upgrade_requires_admin` — non-admin call fails, WASM hash unchanged, no `upgraded` event |
| `set_admin` / `accept_admin` / `transfer_admin` | Rogue admin installs a transfer-enabling implementation | `admin.require_auth()`; pending admin must accept; 24h expiry | `test_admin_transfer_requires_auth`, `test_admin_transfer_expires` — unauthorized calls fail, admin unchanged |
| `add_issuer` / `remove_issuer` | Malicious issuer mints to arbitrary wallets | `admin.require_auth()`; emits `IssuerAdded`/`IssuerRemoved` | `test_add_issuer_requires_admin` — non-admin fails, issuer list unchanged, no event |
| `register_patient` | Registers a wallet the caller does not control | `patient.require_auth()` on-chain | `test_register_patient_requires_patient_auth` — admin-signed call fails, no patient entry created |
| `verify_vaccination` / `batch_verify` | Read-only; must never mutate | Pure read functions; no storage writes | `test_verify_is_read_only` — storage snapshot identical before/after, no events emitted |
| `initialize` (re-init to reset state) | Replaces admin/issuer state | `AlreadyInitialized` check | `test_double_initialize_rejected` — second call fails, admin unchanged |

**Integration paths reviewed:** backend `/vaccination/issue` and `/vaccination/revoke` (issuer-signed only), backend indexer (read-only event replay), Python analytics (read-only `/verify` and `/events`), and frontend Freighter flows (patient-signed `register_patient` only). No off-chain path can invoke a transfer-like operation because none exists on-chain.

**Test invariant:** every negative test above asserts three things — (1) the call fails with the expected error, (2) a storage snapshot taken before and after is byte-identical, and (3) no event is emitted (or, where an event is expected, it is not a misleading ownership event such as `Transfer`/`Approval`).

**Limits of this guarantee:** the matrix proves that *the currently deployed WASM* exposes no ownership-changing entry point. It does not prove that a future upgrade will not add one (OR-11), and it has not been independently verified (OR-10). The soulbound property should be described publicly as "no transfer path is implemented in the current contract version", not as "records can never be transferred".

### 4.6 Privacy Field Classification (issue #76)

On-chain contract state is publicly readable and, absent an upgrade, not mutable through any implemented entry point, so every field is classified before storage. Policy: **no personally identifying information (PII) and no unnecessary clinical detail may be written on-chain.** This classification is a design policy enforced by code review and tests — it is not a certification, and it does not make on-chain data anonymous.

| Field | Where stored | Classification | Justification |
|---|---|---|---|
| `owner` (patient wallet `G...`) | On-chain | Pseudonymous identifier — allowed | Required for soulbound ownership; linkable but not directly identifying |
| `record_id` | On-chain | Non-sensitive — allowed | Opaque identifier |
| `vaccine_name` | On-chain | Clinical — allowed, bounded | Needed for verification; must be a standardized code/name, not free-text notes |
| `date_administered` | On-chain | Clinical — allowed | Required for validity checks |
| `issuer` (issuer wallet) | On-chain | Pseudonymous identifier — allowed | Needed for provenance |
| `revoked` / `revoked_at` | On-chain | Non-sensitive — allowed | Lifecycle state |
| Patient name, date of birth, address, phone, email | **Never on-chain** | PII — prohibited | Must live off-chain (if at all) under separate consent and retention policy |
| Free-text clinical notes, adverse-event details, diagnoses | **Never on-chain** | Sensitive clinical — prohibited | Not required for verification; store off-chain only |
| Document/ID numbers, insurance identifiers | **Never on-chain** | PII — prohibited | Not required for verification |

**Residual linkability risks (documented, accepted with mitigations):**
- Wallet addresses are persistent pseudonyms; correlating a wallet across issuers reveals a vaccination history. Mitigation: patients may use distinct wallets per context; verification endpoints return only the minimum fields. **Residual risk remains — pseudonymity is not anonymity.**
- `date_administered` plus issuer identity can narrow a patient's location/time window. Mitigation: dates are day-granularity only; no timestamps. **Residual risk remains.**
- Public `verify_vaccination` enables enumeration of a known wallet's status. Mitigation: rate limiting on backend verification routes; on-chain reads are inherently public and this is accepted by design. **Residual risk remains — on-chain reads cannot be rate limited.**
- Event logs (`VaccinationMinted`, etc.) duplicate on-chain fields and are permanently retained. Mitigation: events carry only the same minimized fields listed above. **Residual risk remains — events are public and permanent.**

**No privacy guarantee is made.** The mitigations above reduce, but do not eliminate, linkability. Public documentation must not describe VacciChain records as anonymous, private, or unlinkable.

Privacy review sign-off is required before mainnet (see §6). That sign-off is an internal engineering gate; it is not a privacy certification or a regulatory compliance attestation.

### 4.7 Input and Collection Bound Policy (issue #77)

Every public argument and stored collection has a documented maximum, enforced **before** any storage write, to prevent oversized inputs from exceeding Soroban CPU/memory/ledger-entry limits (DoS mitigation, C-D3).

| Input / collection | Maximum | Enforcement point | Boundary tests |
|---|---|---|---|
| `vaccine_name` length | 64 bytes | `mint.rs` validation | zero, 64, 65 |
| record metadata / notes length | 256 bytes | `mint.rs` validation | zero, 256, 257 |
| `batch_verify` wallet count | 100 | `batch_verify` guard | zero, 100, 101 |
| Records per patient | 50 | `mint.rs` per-patient cap | 0, 50, 51 |
| Issuer list size | 100 | `add_issuer` guard | 0, 100, 101 |
| Patient history page size | 50 | pagination guard | 0, 50, 51 |
| Wallet address length | exactly 56 chars, `G` prefix | shared validator | malformed, valid, over-length |

Boundary tests assert that zero and maximum-valid inputs succeed, and one-over-limit inputs fail with a validation error **without mutating storage or emitting events**.

### 4.8 Data Protection and Jurisdictional Compliance Review (issue #214)

**Status: Not yet complete — no compliance or certification claims are supported until counsel sign-off is recorded below.**

VacciChain stores vaccination (health) data and pseudonymous wallet identifiers, so health-data and privacy obligations may apply in every jurisdiction where patients, issuers, or verifiers operate. This section tracks the assessment required before any production compliance claim is made.

**Required assessment (qualified counsel):**

| Item | Status | Owner | Notes |
|---|---|---|---|
| Identify applicable jurisdictions (patient, issuer, verifier, operator locations) | Open | Security / Legal | Must cover all launch markets and any market where the service is reachable |
| Classify data under each jurisdiction's health-data and privacy regime (e.g., GDPR/UK GDPR, HIPAA where applicable, state health-privacy laws) | Open | Security / Legal | On-chain immutability (§4.6) and pseudonymous wallet linkability must be assessed explicitly |
| Determine controller / processor / joint-controller roles for the operator, issuers, verifiers, and infrastructure providers | Open | Security / Legal | Roles drive lawful basis, DPA requirements, and data-subject request handling |
| Identify required controls (consent and notice, data-subject rights, retention and erasure limits given on-chain immutability, breach notification, cross-border transfer, DPIA where required) | Open | Security / Legal | Map each control to an engineering owner and a tracking issue |
| Document findings and remediation owners | Open | Security / Legal | Findings recorded in this section with an owner and target date per item |
| Remove or qualify unsupported compliance claims | Open | Security / Legal + Docs | Audit README, docs, UI copy, and marketing material; delete or qualify any claim not backed by counsel sign-off |

**Claim policy:** until counsel sign-off is recorded in this section, no document, UI string, or public statement may assert that VacciChain is "compliant", "certified", or "approved" under any privacy or health-data regulation. Descriptive statements of implemented controls (e.g., "records are stored on-chain and are publicly verifiable") are permitted; regulatory conclusions are not.

**Counsel sign-off:** _Pending._ Record counsel name/firm, date, jurisdictions covered, and the scope of the opinion here before making any production compliance claim.
### 4.8 Mutation Testing of Critical Authorization Logic (issue #172)

Security tests are only trustworthy if they fail when the protections they claim to cover are removed or inverted. To verify this, a **bounded mutation-testing job** runs in CI against the backend's critical authorization and validation modules.

**Tooling and bounds:** Stryker (`@stryker-mutator/core` with the Jest runner) is configured with an explicit `mutate` allowlist and a bounded run — a per-run timeout, a capped mutant count, and a `thresholds.break` value that fails the job when the mutation score drops below the agreed floor. The job runs on pull requests touching the in-scope modules and on a nightly schedule; it never mutates the whole repository.

**In-scope modules (allowlist):**

| Module | Why it is critical |
|---|---|
| `auth` (JWT verification, SEP-10 challenge validation, role checks) | Forging or escalating identity breaks every downstream control |
| `validate` (wallet, date, and input validation middleware) | Malformed input reaching the contract or DB is a tampering vector |
| `idempotency` (replay protection, nonce consumption, duplicate-request guards) | Removing replay protection enables SEP-10 replay and duplicate mints |
| `multiSig` (multi-signature / admin handoff checks) | Inverted threshold or signer checks grant unauthorized admin actions |
| `issuer` (issuer allowlist and role middleware) | Bypassing issuer checks allows unauthorized minting/revocation |

**Survivor review process:**

1. The CI job publishes the list of surviving mutants (file, line, mutation operator, and diff) as a build artifact and in the job summary.
2. Every surviving mutant in an in-scope module is triaged by the author of the change and a security reviewer.
3. Each survivor is resolved in one of two ways:
   - **Killed by a new test** — add or strengthen a test that fails when the mutation is applied (preferred for any mutant that weakens a role check, replay guard, or validation rule).
   - **Explicitly justified** — record it in the `## Mutation Testing Survivors` section below with the mutation location, the rationale for why the mutant is not meaningful (e.g., equivalent mutant, unreachable defensive branch, logging-only change), and the reviewer who approved it.
4. A PR that introduces an unjustified survivor in an in-scope module does not merge. Justified entries are re-reviewed whenever the surrounding code changes.

---

## Mutation Testing Survivors

Known surviving mutants that have been reviewed and explicitly justified. Every entry must include the mutation location, rationale, and reviewer. New entries are appended as part of the survivor review process (§4.8).

| Location (file:line) | Mutation | Rationale | Reviewer | Date |
|---|---|---|---|---|
| _None recorded yet_ | — | — | — | — |

<!-- Append new justified survivors below this line using the table format above. -->
### 4.8 Extended Boundary Analysis (issue #185)

The sections above cover the contract, backend, frontend, and analytics service in STRIDE detail. This section completes the system-wide review by documenting the remaining boundaries — browser wallets, RPC providers, database, CI, and AWS — using the same structure: **assets, actors, abuse cases, mitigations, residual risks**.

#### 4.8.1 Browser Wallet Boundary (TB-1)

**Assets:** patient/issuer private keys (never leave the extension), signed transaction envelopes, SEP-10 challenge signatures, session JWT, wallet address.

**Actors:** external attacker (phishing, XSS), malicious browser extension, malicious patient, compromised dependency in the frontend bundle.

**Abuse cases:**
- Phishing domain requests a signature on a transaction the user believes is a login.
- XSS in the frontend reads a JWT from `localStorage` and exfiltrates it.
- Malicious npm dependency in the frontend bundle intercepts `signTransaction` results.
- Attacker tricks a patient into signing `register_patient` for a wallet they do not control.

**Mitigations:** Freighter displays the requesting domain and transaction details before signing; SEP-10 challenges are domain-bound and expire after 5 minutes; backend enforces role checks server-side (F-E1); CSP and dependency review on the frontend bundle; JWT storage review tracked as OR-3.

**Residual risks:** user approval fatigue on signature prompts; extension compromise is outside our control; frontend supply-chain risk is only partially mitigated by lockfiles and review (see §4.8.6).

#### 4.8.2 API Boundary (TB-2)

**Assets:** `JWT_SECRET`, `ISSUER_SECRET_KEY`, `ADMIN_SECRET_KEY`, `SEP10_SERVER_KEY`, verifier API keys, patient wallet addresses, audit log.

**Actors:** external attacker, malicious patient, malicious issuer, malicious verifier, compromised backend process.

**Abuse cases:**
- Forged JWT granting `issuer` role (B-S2).
- Replay of a captured SEP-10 signed transaction (B-S1).
- Bulk harvesting of vaccination status via verifier API keys.
- Credential stuffing against `/auth/sep10` to exhaust Horizon sequence numbers (B-D1).
- Error responses or logs leaking secret material (B-I1).

**Mitigations:** HS256 JWTs with validated claims; single-use nonces with 5-minute expiry; server-signature verification on challenges; role-separated middleware chains (`authMiddleware`, `issuerMiddleware`, `verifierApiKey`); trusted-proxy-aware rate limiting with `Retry-After` headers; structured logging with redaction of sensitive headers and payload fields; body-size limits; CORS allowlist (OR-7).

**Residual risks:** per-instance rate limiting (OR-13); redaction is allowlist-based and must be extended for new endpoints (OR-14); `JWT_SECRET` compromise remains a full off-chain takeover until rotated.

#### 4.8.3 RPC / Horizon Provider Boundary (TB-3)

**Assets:** submitted transaction envelopes, transaction results, account sequence numbers, event streams used by the indexer, timing/activity metadata.

**Actors:** malicious or compromised RPC provider, network attacker, external attacker abusing provider quotas.

**Abuse cases:**
- Provider censors or withholds `mint_vaccination` / `revoke_vaccination` submissions, blocking writes.
- Provider reorders or delays submissions to influence event ordering observed by the indexer.
- Provider logs correlate patient wallet addresses with issuer activity (metadata leakage).
- Provider returns stale or fabricated simulation results, causing the backend to submit failing transactions.
- Provider outage blocks all writes (B-D3).

**Mitigations:** `withRetry` with exponential backoff in `soroban.js`; transaction results are verified against the contract's authoritative state rather than trusting provider responses; indexer replays events from ledger data and validates against contract reads; provider endpoints are configurable so a secondary provider can be swapped in; no secret keys are ever sent to the provider (only signed envelopes).

**Residual risks:** no circuit breaker or automatic provider failover (OR-8); a provider can still observe which wallets transact and when — this is inherent to public ledger submission and accepted; provider-side censorship cannot be prevented, only detected via failed submission monitoring.

#### 4.8.4 Contract Boundary (TB-4)

Covered in detail in §4.1 and the soulbound enforcement matrix in §4.5. Summary of boundary-specific residual risks: admin key compromise enables malicious upgrade (C-T2, OR-4); soulbound guarantees depend on the absence of transfer entry points and must be re-verified on every upgrade (OR-11); revocation scope and duplicate-detection normalization must be formalized across contract and API (C-T3, C-T4).

#### 4.8.5 Analytics Service Boundary (TB-5)

**Assets:** aggregated issuer activity, anomaly data, backend `/events` and `/verify/:wallet` responses, service availability.

**Actors:** unauthenticated external caller, malicious verifier, external attacker.

**Abuse cases:**
- Unauthenticated access to `/analytics/*` endpoints (A-S1).
- Bulk harvest of issuer activity and anomaly data (A-I1).
- Amplification of load on the backend via `/batch/verify` (A-D1).

**Mitigations:** analytics is read-only against backend public endpoints and holds no JWT or admin key (A-E1); batch requests capped at 100 wallets; service runs on the internal Docker network only.

**Residual risks:** authentication is not yet wired (OR-2) and there is no rate limiting on the service itself (OR-6); until both are fixed the service must not be exposed outside the internal network.

#### 4.8.6 Database Boundary (TB-6)

**Assets:** `api_keys` table (verifier API keys), indexer cache of on-chain events, `audit.log` (append-only NDJSON with hash chaining), SQLite database file and backups.

**Actors:** compromised backend process, insider with filesystem access, attacker with backup access, accidental operator error.

**Abuse cases:**
- Reading `api_keys` to harvest verifier credentials.
- Deleting or truncating `audit.log` to hide issuer actions (B-T2).
- Replacing the indexer DB with an empty file, silently hiding data loss (B-T3).
- Exfiltrating a backup containing wallet addresses and audit history.
- SQL injection through unparameterized queries in new endpoints.

**Mitigations:** API keys are stored server-side and never returned by list endpoints; audit log is append-only with hash chaining so tampering is detectable; startup and readiness checks validate schema version, required tables, and DB accessibility and fail fast on corruption (B-T3); all queries use parameterized statements; database file permissions restricted to the service user; backups encrypted at rest in the AWS environment (§4.8.7).

**Residual risks:** hash chaining detects tampering but not wholesale replacement of the file (OR-5); filesystem access by the service process means a compromised backend can still write to the DB; backup retention and restore procedures require documented testing.

#### 4.8.7 CI/CD Boundary (TB-7)

**Assets:** source repository, build artifacts (backend image, contract WASM, frontend bundle), deploy credentials, signing keys used in release, test fixtures.

**Actors:** supply-chain attacker (malicious npm/pip/cargo package), attacker with PR or workflow-file write access, compromised maintainer account.

**Abuse cases:**
- Malicious dependency executes during `npm install` / `pip install` and exfiltrates CI secrets.
- Attacker opens a PR that modifies a workflow file to print secrets or publish a backdoored artifact.
- Compromised maintainer account pushes directly to the release branch.
- Contract WASM built from an unpinned revision differs from the audited artifact.
- Secrets committed to the repository or printed in CI logs.

**Mitigations:** dependency lockfiles with pinned versions; branch protection and required review on the default branch; workflow files require review like any other change; CI secrets scoped to the minimum required job and never exposed to pull requests from forks; contract WASM hash recorded and compared against the audited revision (OR-10); secret scanning on push; log redaction in CI output.

**Residual risks:** transitive dependency compromise remains possible despite lockfiles; a maintainer account compromise can bypass review if branch protection is misconfigured; build reproducibility of the contract WASM is not yet verified end-to-end.

#### 4.8.8 AWS Hosting Boundary (TB-8)

**Assets:** secrets manager entries (`ADMIN_SECRET_KEY`, `ISSUER_SECRET_KEY`, `JWT_SECRET`, `SEP10_SERVER_KEY`), IAM roles and policies, EC2/ECS task definitions, security groups, load balancer configuration, CloudWatch logs, S3 backups, instance metadata service.

**Actors:** external attacker, attacker with a compromised workload identity, insider with console access, misconfigured automation.

**Abuse cases:**
- Over-permissive IAM role allows a compromised backend task to read all secrets.
- SSRF from the backend reaches the instance metadata service and steals task credentials.
- Security group or load balancer misconfiguration exposes the analytics service or database port to the internet.
- CloudTrail/CloudWatch logs not retained long enough to investigate an incident.
- Unencrypted S3 backup of the SQLite DB exposes wallet addresses and audit history.

**Mitigations:** secrets stored in AWS Secrets Manager and injected at runtime, never baked into images; per-service IAM roles with least privilege; IMDSv2 enforced to block SSRF credential theft; security groups restrict backend and analytics to the internal network and only the load balancer is public; TLS terminated at the load balancer; S3 backups encrypted with SSE and access restricted to the backup role; CloudTrail enabled with retention aligned to the audit policy; `TRUSTED_PROXIES` configured to match the load balancer topology (OR-13).

**Residual risks:** a compromised backend task can still read the secrets its role is permitted to access — least privilege limits but does not eliminate this; console-level insider access is governed by IAM and MFA but not technically prevented; cloud misconfiguration drift requires periodic review.
### 4.8 Managed Signing and Signing Authorization Auditability (issue #198)

**Decision.** Long-lived signing secrets (`ADMIN_SECRET_KEY`, `ISSUER_SECRET_KEY`) are removed from application tasks where possible. High-impact on-chain operations (issuer management, contract upgrade, admin transfer, mint/revoke) are signed through managed custody rather than by secrets present in the backend process environment.

**Threat and feasibility review — current task secrets vs. managed alternatives:**

| Option | Key export | Signing authorization | Feasibility | Outcome |
|---|---|---|---|---|
| Current: secret key in backend env / secrets manager | Exportable to process memory; any code execution in the task can exfiltrate it | None beyond possession of the secret | Already deployed | Rejected for mainnet |
| Managed KMS/HSM signing (cloud KMS or HSM-backed key) | Key material never leaves the managed boundary; tasks call a sign API | Per-request authorization via IAM policy scoped to the task identity; every sign call is logged by the KMS | Supported by Stellar/Soroban signing (signing a transaction hash); requires a signing adapter in `soroban.js` | **Chosen** |
| Hardware wallet / offline signer for admin operations | Key never in cloud; manual approval per operation | Human approval; slow, not automatable for issuer mint/revoke | Feasible for rare admin actions (upgrade, admin transfer) | Retained as an optional extra control for admin-only operations |
| Short-lived delegated signing credentials (ephemeral keys authorized on-chain) | Ephemeral key in task memory only; expires quickly | On-chain allowlist of ephemeral signers with expiry | Requires contract changes to accept delegated signers | Deferred — not required for the chosen approach |

**Chosen approach controls:**
- **Key export limited:** admin and issuer keys are created in and remain within the managed KMS/HSM; the backend holds only a key identifier and an IAM role that permits `Sign` on that key. No export or `GetPublicKey`-to-secret path is used.
- **Least privilege:** the signing role is scoped to the specific key and to the backend task identity; the analytics service and frontend have no signing permission.
- **Auditable signing authorization:** every signing request is recorded both by the KMS (caller identity, key id, timestamp, operation) and by the backend audit log (`audit.log`, hash-chained NDJSON) with the acting role, wallet, endpoint, and the on-chain operation being signed. On-chain events (`IssuerAdded`, `IssuerRemoved`, `upgraded`, `VaccinationMinted`, `VaccinationRevoked`) provide an independent record that can be correlated with the signing log.
- **Rotation and revocation:** rotating a key is a KMS operation that does not require redeploying tasks; revoking the task's signing role immediately blocks further signing.

**Residual risks:**
- A compromised backend task can still request signatures for operations its IAM role permits while the role is active. Mitigation: scope the role to the minimum key and operations, alert on anomalous signing volume, and require human approval (hardware wallet) for admin-only operations.
- The KMS signing log and backend audit log are separate stores; correlation depends on timestamps and operation identifiers. Mitigation: include a request id in both records and ship both to the append-only log sink (OR-5).
- Environments not yet migrated still hold exportable secrets. Mitigation: tracked under OR-4; migration must complete before mainnet sign-off.
### 4.8 Patient Consent as a Security Boundary (issue #208)

Consent is a **server-side authorization boundary**, not a frontend toggle. The frontend may render consent state for UX, but every backend read and issuance path re-evaluates consent from the authoritative consent store before returning or writing data. A client that omits, replays, or forges a consent flag gains nothing: the backend ignores client-supplied consent claims and derives them from stored, patient-signed consent grants.

**Consent model.** A consent grant is scoped to `(patient wallet, issuer wallet, operation, expiry)`. Grants are created only by an authenticated patient (patient JWT bound to the wallet, or patient-signed transaction) and are revocable at any time by the patient. Absence of a grant is treated as denial (default-deny).

**Access matrix per operation:**

| Operation | Issuer access | Verifier access | Patient access | Public (no credential) |
|---|---|---|---|---|
| `POST /vaccination/issue` (mint) | Allowed only with an active consent grant for `(patient, issuer, issue)`; otherwise `403 consent_required` | Denied | Denied (issuers mint) | Denied |
| `POST /vaccination/revoke` | Allowed for records the issuer originally minted; consent revocation does not block revocation of a previously issued record | Denied | Denied | Denied |
| `GET /vaccination/patient/:wallet` (full history) | Allowed only with an active consent grant for `(patient, issuer, read)` | Denied — verifiers never receive full history | Allowed for own wallet | Denied |
| `POST /verify/:wallet` (single verification) | Allowed with consent grant or for records the issuer minted | Allowed with a valid API key carrying the `verify:read` scope; response limited to §4.9 fields | Allowed for own wallet | Denied |
| `POST /batch/verify` | Denied | Allowed with `verify:batch` scope, subject to quota (§4.9) | Denied | Denied |
| `GET /verify/:wallet` (public chain read) | n/a | n/a | n/a | Allowed — reads contract state directly; see below |
| Consent grant/revoke endpoints | Denied | Denied | Allowed for own wallet only | Denied |

**Enforcement points.** Consent checks live in backend middleware applied to the route chain (after `authMiddleware` / `verifierApiKey`, before any DB or contract read), and in the issuance service before a mint transaction is built. The Python analytics service inherits the same rule because it only calls backend endpoints; it must not be given a credential that bypasses consent checks.

**Revocation semantics.** Revoking consent immediately blocks all subsequent issuer reads and new issuances for that `(patient, issuer)` pair. It does **not** delete or alter already-minted on-chain records, and it does **not** change public chain visibility: `verify_vaccination` on the Soroban contract remains a permissionless read of on-chain state (C-I1), and the public `GET /verify/:wallet` path continues to report on-chain status. Consent governs *off-chain* access to aggregated/patient-scoped data and *new* issuance — it is not a mechanism for hiding on-chain facts, and documentation must not claim otherwise.

**Test expectations (issue #208):**
- Missing consent → issuer read and issuance return `403 consent_required` with no data in the body and no mint transaction submitted.
- Revoked consent → same as missing, effective on the very next request (no caching window beyond a documented, bounded TTL).
- Client-supplied consent flags in headers/body are ignored; a forged flag does not grant access.
- Consent revocation does not change the result of public on-chain verification (`verify_vaccination`) or the public `GET /verify/:wallet` response for already-minted records.
- Cross-patient attempts (patient A's JWT reading patient B's history) fail regardless of consent state.

### 4.9 Third-Party Verifier Access Controls (issue #209)

Verifier credentials are limited to the minimum data needed to answer "is this wallet's vaccination record valid?" Scopes, quotas, response fields, and credential lifecycle are enforced server-side in the `verifierApiKey` middleware and the verification handlers.

**Scopes.** Each API key carries an explicit scope set; a request requiring a scope the key lacks is rejected with `403 insufficient_scope`.

| Scope | Grants | Default for new keys |
|---|---|---|
| `verify:read` | Single-wallet verification (`POST /verify/:wallet`) | Yes |
| `verify:batch` | Batch verification (`POST /batch/verify`), capped per §4.7 | No — must be requested and approved |
| `issuer:read` | Issuer-scoped record reads, still gated by patient consent (§4.8) | No |

No scope grants access to patient PII, free-text notes, audit logs, admin routes, or consent management.

**Quotas.** Per-key quotas are enforced server-side and return `429` with `Retry-After` and `RateLimit-*` headers when exceeded: a documented requests-per-minute limit, a documented daily request cap, and a documented maximum batch size (100 wallets, §4.7). Quota counters are keyed on the API key identity, not on client-supplied headers. Over-quota requests must not reach the contract or indexer.

**Allowed response fields.** Verification responses are built from an explicit allowlist, never by serializing a record object: `record_id`, `wallet` (the queried wallet only), `vaccine_name`, `date_administered` (day granularity), `issuer`, `revoked`, `revoked_at`, and `valid`. Fields outside this list — including any PII, clinical notes, other patients' records, or internal identifiers — must never appear, even if present in storage. Response-shape tests assert the exact key set.

**Credential lifecycle.**
- *Provisioning:* keys are generated server-side with sufficient entropy, stored only as a hash plus a lookup prefix, and returned once at creation. Each key records owner, scopes, creation time, and expiry.
- *Rotation:* a new key can be issued alongside the old one; both remain valid until the old key is revoked, allowing zero-downtime rotation.
- *Revocation:* revocation takes effect immediately on the next request; revoked keys return `401`/`403` and are retained in the DB as revoked (never reused or re-activated).
- *Expiration:* every key has a maximum lifetime (documented, default 90 days); expired keys are rejected identically to revoked keys and must be re-provisioned.
- *Audit:* provisioning, scope changes, rotation, revocation, and expiry are written to the audit log with key prefix (never the full key).

**Abuse-test expectations (issue #209):**
- Revoked key → protected operations fail with no data returned and no contract/indexer call.
- Expired key → same as revoked.
- Key lacking `verify:batch` → batch endpoint returns `403 insufficient_scope`.
- Over-quota key → `429` with `Retry-After`; no upstream call is made.
- Response-shape test → verification responses contain exactly the allowlisted fields and no PII.
- Log/audit test → full API key values never appear in logs or audit records.
### 4.8 Audit Log Access Controls (issue #200)

The audit log records wallet addresses, roles, endpoints, and action history, so it is treated as sensitive operational data. Access is limited to explicitly privileged roles, and every unauthorized access attempt is both blocked and surfaced as a security signal.

**Access roles**

| Role | Read audit records | Export audit records | Verify integrity | Write/delete audit records |
|---|---|---|---|---|
| `admin` | Yes | Yes | Yes | No (append-only via middleware only) |
| `auditor` | Yes | Yes | Yes | No |
| `issuer` | No | No | No | No |
| `patient` | No | No | No | No |
| Verifier API key | No | No | No | No |
| Unauthenticated | No | No | No | No |

- Audit read/export/verify routes are mounted behind `authMiddleware` plus an `auditAccessMiddleware` that requires `req.user.role` to be `admin` or `auditor`. Patient and issuer JWTs and verifier API keys are rejected with `403`.
- There is no API path to write, modify, truncate, or delete audit records. Records are appended only by `auditLog.js` middleware on mutating requests.
- Ordinary application users cannot list, search, or bulk-download audit records; any such request is denied.

**Retention policy**

- Audit records are retained for a documented minimum period (default 365 days, configurable via `AUDIT_RETENTION_DAYS`) and are never deleted on demand through the API.
- Rotation is size- and age-based; rotated segments are shipped to the append-only sink (OR-5) before local pruning.
- Pruning only removes segments older than the retention window and only after the segment's integrity has been verified and its sink copy confirmed.

**Export procedure**

- Exports are available only to `admin` and `auditor` roles via the audit export endpoint.
- Exports are bounded (maximum record count and time range per request), paginated, and streamed; oversized or unbounded requests are rejected.
- Every export request is itself recorded in the audit log (actor, role, filter range, record count) and emits an operational security signal.
- Exported files are treated as sensitive: they contain wallet addresses and action history, must be transferred over TLS, and must not be committed to source control or shared outside the authorized role.

**Integrity-verification procedure**

- Each audit record includes a hash chain link to the previous record; the verification routine recomputes the chain from the first retained record and reports the first mismatching record id.
- Verification is run on a schedule (and before any pruning or export) by an `admin` or `auditor`, and on demand via the integrity-verify endpoint.
- A verification failure (broken chain, missing segment, unexpected gap) raises an operator alert and blocks pruning until resolved.
- Verification results are recorded in the audit log.

**Operational security signal on unauthorized access**

- Any unauthorized read, export, or write/delete attempt against audit endpoints (wrong role, missing/invalid credentials, or attempt to mutate the log) is rejected and emits a structured security signal (`audit_access_denied`) containing actor identity if known, role, endpoint, source address, and timestamp.
- The signal is written to the operational security log/alert channel (not only the audit log) so it is visible to operators even if the audit log is under attack, and is rate-limited to avoid alert flooding.
- Repeated denials from the same actor or source raise an elevated alert for operator review.
### 4.8 Least-Privilege Stellar Key Separation (issue #197)

To reduce blast radius, every Stellar keypair has exactly one role and one environment. No key is shared between roles or between testnet and mainnet.

| Role | Environment | Custody method | Permitted operations | Must NOT be able to |
|---|---|---|---|---|
| Admin | mainnet | Hardware wallet / cloud HSM (see OR-4) | `add_issuer`, `remove_issuer`, `upgrade`, admin transfer | Sign mint/revoke transactions or SEP-10 challenges |
| Issuer | mainnet | Secrets manager, per-issuer key | `mint_vaccination`, `revoke_vaccination` | Call admin functions or sign SEP-10 challenges |
| Server-signing | mainnet | Secrets manager | Submit backend-built Soroban transactions (fees/source) | Act as issuer or admin signer |
| SEP-10 server | mainnet | Secrets manager | Sign SEP-10 auth challenges | Sign contract invocations |
| Admin | testnet | Developer-held, non-production | Testnet admin operations | Be accepted by production configuration |
| Issuer | testnet | Developer-held, non-production | Testnet mint/revoke | Be accepted by production configuration |
| Server-signing | testnet | Developer-held, non-production | Testnet transaction submission | Be accepted by production configuration |
| SEP-10 server | testnet | Developer-held, non-production | Testnet auth challenges | Be accepted by production configuration |

**Key inventory:** `docs/security/key-inventory.md` is the authoritative inventory. Each entry records the key's role, environment, custody method, public key (or reference to it), and permitted operations. **Secret values are never recorded in the inventory, in this threat model, or in any repository file.**

**Production configuration validation:** when `STELLAR_NETWORK=mainnet`, backend startup validation (`config.js`) must:
- Reject any key whose public key is listed in the inventory as a testnet key (or otherwise known to be a testnet key).
- Reject configurations where a single public key is assigned to more than one role (admin, issuer, server-signing, SEP-10).
- Reject configurations where the issuer or server-signing key is also the admin key, or where any non-admin key is granted admin signer privileges on the contract account.
- Fail fast with an actionable error naming the offending variable (never the secret value).

**Verification:** automated tests assert that production configuration rejects testnet keys and role-overlapping keys, and that the inventory contains no secret-shaped values.
### 4.8 Telemetry Redaction Controls (issue #216)

Sensitive-data controls apply to **all** telemetry, not only application logs. The policy is deny-by-allowlist: telemetry emitters must explicitly select the fields they record, and any field not on the allowlist is dropped or replaced with a stable pseudonym before the payload leaves the process.

| Telemetry channel | Sensitive data of concern | Control | Verification |
|---|---|---|---|
| Application logs (structured JSON) | Wallet addresses, tokens, vaccination fields, secrets | Request/error serializers redact sensitive headers (`Authorization`, `X-API-Key`, cookies) and payload fields (`secret`, `secretKey`, `signedTx`, `jwt`, `apiKey`); wallet addresses are truncated to a non-reversible prefix or hashed; vaccination fields (`vaccine_name`, `date_administered`, `record_id`) are never logged in full | Automated tests assert representative secrets, wallet addresses, and vaccination fields never appear in emitted log records |
| Metrics labels | Wallet addresses, tokens, vaccination fields | Labels are restricted to a fixed allowlist of low-cardinality dimensions (route template, status class, role, error code). Wallet addresses, tokens, and vaccination fields are never used as label values; if correlation is required, a keyed hash (HMAC with a server-side key) is used instead | Automated tests inspect representative metric payloads for sensitive values and for unbounded label cardinality |
| Distributed traces | Wallet addresses, tokens, vaccination fields in span attributes and events | Span attributes are allowlisted; HTTP headers and request/response bodies are not captured; wallet addresses are pseudonymized with the same keyed hash used for metrics; vaccination fields are excluded from span names, attributes, and events | Automated tests inspect representative span payloads for sensitive values |
| Crash reports / error reporting | Secrets, wallet addresses, vaccination fields in stack traces, breadcrumbs, and request context | Crash reporters are configured with a `beforeSend` scrubber that strips request bodies, headers, cookies, and known sensitive fields; breadcrumbs are filtered through the same redaction rules as logs; local variables and source context are not attached | Automated tests feed representative crash payloads through the scrubber and assert sensitive values are absent |

**Pseudonymization key management:** the keyed hash used for wallet correlation in metrics and traces is derived from a dedicated secret (`TELEMETRY_HASH_KEY`) held in the secrets manager, rotated on the same schedule as other secrets, and never emitted to telemetry. Rotating the key breaks correlation across the rotation boundary, which is an accepted trade-off.

**Residual risk:** redaction is deny-by-allowlist on known fields, so a new endpoint or telemetry emitter that bypasses the shared serializers could leak data (see OR-14). Mitigation: redaction tests are extended whenever a new endpoint or emitter is added, and serializers are reviewed in code review.
### 4.8 Patient Account and Lost-Wallet Recovery (issue #225)

**Status:** Policy defined below; **not yet approved**. No recovery implementation may be built, merged, or enabled until the approval gate in §4.8.5 is satisfied.

#### 4.8.1 Scope and non-goals

Recovery covers a patient who has lost access to their Stellar wallet (lost device, lost secret key, lost recovery phrase) and therefore can no longer sign `register_patient` or authenticate via SEP-10.

**Recovery restores access to the patient's account and control of a wallet key. It never alters, transfers, revokes, or deletes any on-chain vaccination record.** Specifically:

- Soulbound records remain bound to the original wallet address forever (§4.5). Recovery does not and cannot move a record to a new wallet.
- `revoke_vaccination` is the only lifecycle change to a record, is issuer-only, and is out of scope for recovery.
- If a patient needs records associated with a new wallet, the only supported path is for an authorized issuer to mint new records to that wallet under the normal issuance rules (duplicate detection per C-T4 applies). The original records stay on the original wallet and remain publicly verifiable.
- Product documentation must state this distinction in plain language: **"Wallet recovery restores your access. It does not change your vaccination records."**

#### 4.8.2 Assets and trust boundaries for recovery

| Asset | Location | Sensitivity |
|---|---|---|
| Recovery request record (patient identifier, proofing outcome, timestamps) | Backend DB (proposed) | High — contains identity data; must be minimized and retained per policy |
| Identity-proofing evidence (documents, liveness results) | Third-party identity provider (proposed) | High — PII; must not be stored on-chain or in the audit log |
| Recovery approval token / proof | Backend, short-lived | High — replayable if leaked |
| Support-agent credentials | Support tooling | High — enables social-engineering abuse if over-privileged |
| New wallet address supplied by patient | Backend | Medium — must be verified as patient-controlled before any action |

Recovery introduces a new trust boundary: **the identity-proofing provider and support staff are semi-trusted**. A compromise or insider misuse on that side must not be sufficient to take over an account. Therefore recovery requires **two independent factors**: (1) a successful identity-proofing result from the provider, and (2) a patient-controlled cryptographic proof (signature from the new wallet over a server-issued, single-use challenge). Neither factor alone authorizes recovery.

#### 4.8.3 Recovery threats

| ID | STRIDE | Threat | Mitigation | Residual Risk |
|---|---|---|---|---|
| R-S1 | Spoofing | Attacker initiates recovery for a victim's account to take over access | Identity proofing must bind the claimant to the registered patient identity; recovery never grants control of the original wallet key and never changes on-chain ownership | Medium — depends on proofing provider strength |
| R-S2 | Spoofing | Social engineering of support staff to approve a fraudulent recovery | Support staff cannot approve recovery unilaterally; approval requires provider proofing result **and** a signature from the patient's new wallet over a single-use challenge; all recovery actions are logged and reviewed | Medium — training and dual control required |
| R-T1 | Tampering | Replay of a captured recovery proof or approval token | Recovery challenges and approval tokens are single-use, bound to the requesting account and new wallet address, and expire (target: ≤ 15 minutes); consumed tokens are rejected | Low |
| R-T2 | Tampering | Attacker substitutes their own new wallet address into an in-flight recovery | New wallet address is bound into the signed challenge and the proofing result; any mismatch rejects the request | Low |
| R-R1 | Repudiation | Patient or agent denies initiating or approving a recovery | Every recovery request, proofing outcome, approval, rejection, and completion emits an audit log entry with actor, timestamp, and request id | Low |
| R-I1 | Information Disclosure | Identity documents or proofing evidence leak via logs or API responses | Proofing evidence stays with the provider; backend stores only a provider reference and outcome; log redaction (§4.2 B-I1) extended to recovery fields | Medium — provider data-handling review required |
| R-I2 | Information Disclosure | Recovery endpoint used to enumerate registered patients | Uniform responses and rate limiting on recovery initiation; no indication of whether an account exists | Low |
| R-D1 | Denial of Service | Flood of recovery requests exhausts support or provider quota | Rate limiting per IP and per account; queue with backoff; provider quota alerts | Medium |
| R-E1 | Elevation of Privilege | Recovery flow used to obtain issuer or admin privileges | Recovery applies to patient accounts only; issuer/admin keys are out of scope and use the separate rotation path (C-R2) | Low |
| R-E2 | Elevation of Privilege | Insider (support or provider staff) abuses recovery to take over an account | Dual control (provider result + patient signature), least-privilege support tooling, separation of duties, and audit review of all completed recoveries | Medium — insider threat cannot be fully eliminated; detection via audit review |
| R-E3 | Elevation of Privilege | Recovery used to attempt modification of on-chain records | No recovery code path can call `mint_vaccination`, `revoke_vaccination`, or any admin function; recovery has no on-chain write capability | None |

#### 4.8.4 Supported identity-proofing process (proposed)

The supported process, to be approved before implementation, is:

1. **Initiation** — patient requests recovery through the official channel; a recovery request id is created and rate limits applied.
2. **Identity proofing** — the patient completes verification with the approved identity-proofing provider (government-issued ID plus liveness check). The backend receives only a signed outcome and provider reference, never raw documents.
3. **New-wallet proof** — the backend issues a single-use, short-lived challenge bound to the request id and the patient's new wallet address; the patient signs it with the new wallet (Freighter or equivalent).
4. **Dual approval** — recovery proceeds only if both the proofing outcome is positive and the wallet signature verifies. Support staff may assist but cannot override either check.
5. **Completion** — the account is linked to the new wallet for off-chain access (SEP-10 login, patient views). On-chain records are untouched; the patient is shown an explicit notice that existing records remain on the original wallet.
6. **Audit** — the full sequence is recorded in the audit log and reviewed periodically for anomalies.

#### 4.8.5 Approval gate

Before any recovery implementation begins, the following must be completed and recorded in this document:

- [ ] Threat model section §4.8 reviewed and approved by security and product owners
- [ ] Identity-proofing provider selected and its assurance level documented
- [ ] Product documentation updated to distinguish wallet recovery from immutable chain records (§4.8.1 wording)
- [ ] Data-retention and privacy review of recovery records completed (§4.6 principles apply)
- [ ] Support-staff procedure and dual-control requirements documented and trained

Until every box is checked, recovery remains a documented policy only; no endpoints, UI, or support tooling for recovery may be shipped.
### 4.8 CSRF Analysis: Credential Transport and Controls (issue #192)

**Credential transport (confirmed):** the backend does **not** use cookie-based authentication state. All authenticated requests carry explicit credentials in headers:

| Caller | Credential | Transport | Browser auto-attaches? |
|---|---|---|---|
| Patient / issuer | SEP-10 JWT | `Authorization: Bearer <jwt>` | No — must be set by application JS |
| Verifier | API key | `X-API-Key: <key>` | No — must be set by application JS |
| Analytics service | none today (see A-S1 / OR-2) | — | — |

Because no session cookie is issued or read, a cross-site page cannot cause the browser to attach authentication state to a forged request: a cross-origin `fetch`/form submission without the `Authorization` header is unauthenticated and is rejected by `authMiddleware` / `issuerMiddleware` / `verifierApiKey`. CSRF is therefore **not exploitable against the current design**. The controls below are required to keep it that way and to cover the case where cookie-based sessions are introduced (e.g. OR-3, moving the JWT to an `httpOnly` cookie).

**State-changing endpoints (must be protected if cookie auth is ever added):**

| Method | Path | Auth | Effect |
|---|---|---|---|
| POST | `/auth/sep10` | none (challenge/verify) | Issues JWT; consumes nonce |
| POST | `/vaccination/issue` | issuer JWT | Mints on-chain record |
| POST | `/vaccination/revoke` | issuer JWT | Revokes on-chain record |
| POST | `/patients/register` | patient JWT (target: patient-signed tx, OR-1) | Registers patient |
| POST | `/batch/verify` | verifier API key | Bulk read (no state change, but rate-limited) |
| POST | `/admin/issuers` (add/remove) | admin JWT | Mutates issuer allowlist |

**Applicable CSRF controls:**

1. **Origin/Referer validation on state-changing requests.** For every non-`GET`/`HEAD`/`OPTIONS` request, the backend compares the `Origin` header (falling back to the `Referer` origin) against the configured frontend allowlist (the same list used for CORS, OR-7). Requests with a missing or non-allowlisted origin are rejected with `403` before any handler runs. Requests with neither `Origin` nor `Referer` (e.g. server-to-server) are only accepted when they carry an explicit `Authorization`/`X-API-Key` credential, since those cannot be forged by a browser.
2. **No ambient credentials.** Continue to require `Authorization: Bearer` / `X-API-Key` headers; never accept a JWT from a cookie or query string.
3. **SameSite cookies (if cookie auth is introduced).** Any session cookie must be set with `HttpOnly`, `Secure`, and `SameSite=Strict` (or `Lax` where top-level navigation must work), and scoped to the API path.
4. **CSRF tokens (if cookie auth is introduced).** Cookie-authenticated state-changing requests must also carry a per-session synchronizer token (double-submit cookie or header token) validated server-side; token mismatch returns `403`.
5. **CORS allowlist.** `Access-Control-Allow-Origin` restricted to the production frontend domain with `Access-Control-Allow-Credentials` **not** enabled unless cookie auth is adopted (OR-7).
6. **Content-Type enforcement.** State-changing endpoints accept only `application/json`, preventing simple cross-site form submissions (`application/x-www-form-urlencoded`, `multipart/form-data`, `text/plain`) from reaching handlers.

**Tests (acceptance criterion):** automated tests assert that state-changing endpoints (`/vaccination/issue`, `/vaccination/revoke`, `/patients/register`, `/admin/issuers`, `/auth/sep10`) reject requests with a foreign `Origin` (e.g. `https://evil.example`) and with no credential, returning `403`/`401` without mutating state; and that a request with an allowlisted origin plus a valid bearer credential succeeds. These tests must remain green if cookie auth is introduced, at which point the CSRF-token assertions become mandatory.

---

## 5. Open Risks (Prioritized)
=======

| ID | Risk | Severity | Owner | Action Required Before Mainnet |
|---|---|---|---|---|
| OR-1 | `register_patient` uses `ADMIN_SECRET_KEY` as placeholder — patient auth not satisfied on-chain | **Critical** | Backend + Frontend | Build unsigned tx in backend, return to frontend for Freighter signing |
| OR-2 | Analytics endpoints have no authentication (`_bearer` defined but not wired) | **High** | Python service | Apply `HTTPBearer` dependency to all analytics routes |
| OR-3 | JWT storage in frontend — if stored in localStorage, vulnerable to XSS | **High** | Frontend | Move to `httpOnly` cookie or confirm current storage is safe |
| OR-4 | Admin key is a single point of failure; compromise enables malicious issuer addition and contract upgrade | **Medium** (reduced from High) | DevOps | Mitigation in progress (#198): admin and issuer signing keys are held in managed KMS/HSM custody and never exported to application tasks; tasks request short-lived signing authorization that is recorded in the audit log (§4.8). Remaining: complete migration of all environments, verify key-export policy is enforced, and monitor `iss_add` and `upgraded` events |
| OR-5 | Audit log on local filesystem — writable by process; hash chaining detects tampering but not wholesale replacement | **Medium** | Backend / Infra | Ship to append-only log sink (e.g., Loki, CloudWatch Logs); document and test rotation, retention, integrity verification, and failure handling |
| OR-4 | Admin key is a single point of failure; compromise enables malicious issuer addition and contract upgrade | **High** | DevOps | Store in hardware wallet or cloud HSM; monitor `iss_add` and `upgraded` events |
| OR-5 | Audit log on local filesystem — writable by process; hash chaining detects tampering but not wholesale replacement | **Medium** | Backend / Infra | Access controls, retention, export, and integrity-verification procedures are defined in §4.8 (issue #200); ship to append-only log sink (e.g., Loki, CloudWatch Logs) and test rotation, retention, integrity verification, and failure handling |
| OR-6 | No rate limiting on Python analytics service | **Medium** | Python service | Add `slowapi` or nginx rate limiting in front of the service |
| OR-7 | CORS allowlist not verified for production — may be open | **Medium** | Backend | Restrict `Access-Control-Allow-Origin` to known frontend domain |
| OR-8 | Soroban RPC outage has no circuit breaker — prolonged outage blocks all writes with no user feedback | **Low** | Backend | Add circuit breaker or health-check endpoint |
| OR-9 | `nonceStore` is in-memory — restarting the backend invalidates all in-flight SEP-10 challenges | **Low** | Backend | Acceptable for single-instance; use Redis-backed store for multi-instance deployments |
| OR-10 | Independent security audit (authorization, storage, lifecycle, upgrade, privacy) **not yet started/complete**; scope, pinned revision, WASM hash, and findings must be recorded. Until it is complete, no statement may describe the system as audited | **Critical** | Security | Complete audit (issue #73); fix and independently verify all critical/high findings before mainnet approval |
| OR-11 | Soulbound enforcement relies on absence of transfer/approve/clawback/burn entry points — a future upgrade could reintroduce them | **High** | Contracts | Keep §4.5 negative tests in CI; audit any upgrade that adds token operations |
| OR-12 | Residual wallet linkability across issuers (see §4.6) | **Medium** | Architecture | Privacy review sign-off; document patient guidance on wallet separation |
| OR-13 | Rate limits are per-instance and keyed on trusted client identity; behind an untrusted or misconfigured proxy, limits may be bypassed or over-applied | **Medium** | Backend / Infra | Configure `TRUSTED_PROXIES` to match the deployment topology; add shared limiter for multi-instance deployments |
| OR-14 | Log redaction is deny-by-allowlist on known fields — new endpoints may log unredacted payloads | **Medium** | Backend | Extend redaction tests when adding endpoints; review serializers in code review |
| OR-15 | Date/timezone normalization rejects ambiguous input — legacy records with offset-bearing dates may need migration | **Low** | Backend | Backfill historical records to UTC; document accepted formats in API schema |
| OR-16 | Production access roles may drift from least privilege; time-bounded grants and periodic reviews are not yet enforced technically | **High** | Security / Operations | Enforce time-bounded role assumption with strong authentication; run and record periodic access reviews; remove standing access |
| OR-17 | Break-glass use may go unalerted or unreviewed if monitoring or the review process lapses | **High** | Security / Operations | Wire break-glass unseal and privileged-action alerting; require and track post-incident review evidence to closure |
| OR-16 | Mutation testing covers only the allowlisted auth/validation modules; logic outside the allowlist (and equivalent mutants) can survive undetected | **Medium** | Backend / Security | Keep the §4.8 allowlist current as auth logic moves; review every surviving mutant and record justified survivors in `## Mutation Testing Survivors` |
| OR-16 | RPC provider is a single point of trust for submission and event observation — censorship, reordering, or metadata correlation | **Medium** | Backend / Infra | Configure a secondary RPC provider with failover; monitor submission failures; document provider trust assumptions |
| OR-17 | CI/CD pipeline can be subverted via dependency compromise, workflow-file edits, or maintainer account takeover | **High** | DevOps / Security | Enforce branch protection and required review on workflow files; scope CI secrets per job; verify contract WASM hash against audited revision |
| OR-18 | AWS IAM or security-group misconfiguration could expose secrets, the analytics service, or the database | **High** | DevOps | Least-privilege per-service roles, IMDSv2 enforced, internal-only security groups, encrypted backups, CloudTrail retention verified |
| OR-19 | Database backups and `api_keys` table are high-value targets for exfiltration | **Medium** | Backend / Infra | Encrypt backups at rest, restrict backup role, rotate verifier API keys on suspected exposure |

### 5.1 High-Risk Findings Register (issue #185)

Every finding rated **Critical** or **High** in §4 and §5 must have a named owner, a due date, and a tracked remediation issue. This register is the authoritative list; it is reviewed at each threat-model revision.

| Finding | Boundary | Severity | Owner | Due date | Tracked remediation issue |
|---|---|---|---|---|---|
| OR-1 — `register_patient` uses `ADMIN_SECRET_KEY` placeholder; patient auth not satisfied on-chain | Contract / Backend / Frontend | Critical | Backend + Frontend leads | 2026-05-15 | #186 |
| OR-10 — Independent security audit not complete; scope, pinned revision, WASM hash, and findings unrecorded | Contract | Critical | Security lead | 2026-05-22 | #73 |
| OR-2 — Analytics endpoints have no authentication | Analytics (TB-5) | High | Python service owner | 2026-05-08 | #187 |
| OR-3 — JWT storage in frontend may be `localStorage` (XSS-exposed) | Browser wallet (TB-1) | High | Frontend lead | 2026-05-08 | #188 |
| OR-4 — Admin key is a single point of failure; no HSM or event monitoring | Contract / AWS (TB-4, TB-8) | High | DevOps lead | 2026-05-15 | #189 |
| OR-11 — Soulbound enforcement depends on absence of transfer entry points; future upgrades could reintroduce them | Contract (TB-4) | High | Contracts lead | 2026-05-15 | #190 |
| OR-17 — CI/CD pipeline subversion via dependency, workflow-file, or maintainer compromise | CI/CD (TB-7) | High | DevOps / Security leads | 2026-05-15 | #191 |
| OR-18 — AWS IAM or security-group misconfiguration could expose secrets, analytics, or database | AWS (TB-8) | High | DevOps lead | 2026-05-15 | #192 |
| A-S1 / A-I1 — Unauthenticated analytics access enables bulk harvest of issuer activity | Analytics (TB-5) | High | Python service owner | 2026-05-08 | #187 |
| B-E3 — `ADMIN_SECRET_KEY` used for `register_patient` on behalf of patient | Backend API (TB-2) | High | Backend lead | 2026-05-15 | #186 |
| F-S2 — XSS could exfiltrate JWT if stored in `localStorage` | Browser wallet (TB-1) | High | Frontend lead | 2026-05-08 | #188 |

Due dates are targets for remediation to be merged and verified; any finding not closed by its due date must be escalated at the next security review and recorded in §7.
| OR-16 | Consent enforcement depends on every read/issuance route being wired to the consent middleware; a new route added without it silently bypasses the boundary | **High** | Backend | Route-level consent tests in CI; code review checklist item for any new patient-scoped route |
| OR-17 | Verifier API keys are long-lived bearer credentials; a leaked key grants bulk verification until revoked or expired | **Medium** | Backend | Enforce max key lifetime, per-key quotas, and immediate revocation; monitor anomalous verification volume per key |
| OR-16 | Key reuse across roles or environments (testnet key in production, server-signing key with issuer/admin privileges) widens blast radius of a single compromise | **High** | DevOps / Security | Enforce least-privilege key separation (§4.8); maintain key inventory without secret values; production config validation rejects testnet and over-privileged keys |
| OR-16 | Independent backend authentication assessment (SEP-10 verification, JWT issuance, key storage, role mapping, session lifecycle) not yet complete; scope, tested revision, and findings must be recorded | **Critical** | Security | Complete assessment (issue #186); record scope and tested revision; fix and regression-test all critical/high findings before production use |
| OR-17 | Dependency vulnerabilities in Node, Python, Rust, and container dependencies lack a defined response policy (ownership, severity-based remediation deadlines, exception handling) | **High** | Security / Engineering | Adopt dependency vulnerability response policy (issue #202); triage findings with owner and due date; require rationale, expiry, and compensating controls for exceptions |
| OR-16 | No published vulnerability disclosure process — researchers have no secure channel to report findings, and triage/disclosure/remediation timelines are undefined | **High** | Security | Publish security contact and disclosure policy in repository metadata and documentation; run a simulated report triage to confirm no sensitive patient data or unnecessary exploit detail is requested (issue #213, see `SECURITY.md`) |
| OR-17 | Privacy impact of linking wallet addresses to vaccination data on a public ledger has not been formally assessed and approved | **Critical** | Product + Legal | Complete the privacy impact assessment covering linkability, retention, consent, erasure limits, and mitigations; obtain product and legal sign-off on whether the current public-chain model is acceptable (issue #215, see `docs/security/privacy-impact-assessment.md`) |
| OR-18 | Telemetry redaction covers logs only — metrics labels, trace attributes, and crash reports may leak wallet addresses, tokens, or vaccination fields | **High** | Backend / Observability | Apply the deny-by-allowlist redaction policy in §4.8 to metrics, traces, and crash reports; add automated tests inspecting representative telemetry payloads (issue #216) |
| OR-16 | Lost-wallet recovery policy (§4.8) is defined but not approved; no recovery path exists for patients who lose wallet access | **High** | Product + Security | Complete the §4.8.5 approval gate before implementing any recovery flow; keep recovery strictly off-chain and never record-modifying |
| OR-16 | If JWT storage moves to `httpOnly` cookies (OR-3), authentication becomes ambient and CSRF becomes applicable | **Medium** | Backend + Frontend | When adopting cookie auth, enforce `SameSite=Strict`/`Lax`, `Secure`, `HttpOnly`, add CSRF tokens, and keep Origin/Referer validation (§4.8) |
=======
| OR-16 | Public documentation and marketing claims (tamper-proof, private, compliant, certified, audited) are not yet reconciled with implemented behavior and residual risks | **High** | Product + Legal/Compliance | Complete the claims review (issue #153); every public claim must map to a control and test in this document; obtain legal/compliance sign-off before publication |

---

## 6. Mainnet Launch Checklist

> **This checklist is an internal engineering gate, not a regulatory certification or compliance attestation.** Passing it means the engineering team has evidence that the listed controls exist and are tested. It does not mean VacciChain is certified, compliant with any regulation (e.g., HIPAA, GDPR), independently audited, or free of vulnerabilities. Any external statement about security, privacy, or compliance requires separate review by qualified legal/compliance stakeholders.
>
> **Current status:** the independent security audit (OR-10) is **not complete**. Items below are unchecked unless evidence has been recorded.

- [ ] OR-1: `register_patient` flow uses patient-signed transaction (not admin key)
- [ ] OR-2: Analytics routes protected with JWT or API key auth
- [ ] OR-3: JWT stored in `httpOnly` cookie, not localStorage
- [ ] OR-4: Admin and issuer keys in managed KMS/HSM custody with no export to tasks; signing authorization recorded in audit log (§4.8); event monitoring configured
- [ ] OR-5: Audit log shipped to tamper-evident sink; rotation, retention, integrity verification, and failure handling documented and tested
- [ ] OR-4: Admin key in HSM or hardware wallet; event monitoring configured
- [ ] OR-5: Audit log access restricted to `admin`/`auditor` roles with unauthorized access blocked and signaled (§4.8); shipped to tamper-evident sink; rotation, retention, integrity verification, and failure handling documented and tested
- [ ] OR-6: Rate limiting on analytics service
- [ ] OR-7: CORS restricted to production frontend domain
- [ ] OR-10: Independent audit complete; scope, pinned source revision, WASM hash, and findings recorded; critical/high findings fixed and independently verified
- [ ] OR-16: Independent backend authentication assessment (issue #186) complete; scope and tested revision recorded; critical/high findings fixed and regression-tested before production use
- [ ] OR-17: Dependency vulnerability response policy (issue #202) adopted; findings triaged with owner and due date; exceptions have rationale, expiry, and compensating controls
- [ ] OR-10: Independent audit **not yet complete** — complete audit; record scope, pinned source revision, WASM hash, and findings; fix and independently verify critical/high findings. Do not describe the system as audited until this box is checked and the report is available
- [ ] OR-11: Soulbound enforcement matrix (§4.5) negative tests green in CI
- [ ] OR-12: Privacy review approves minimized on-chain schema (§4.6) and residual linkability risks documented
- [ ] Input/collection bounds (§4.7) enforced with boundary tests passing
- [ ] OR-13: Trusted proxy configuration verified; shared rate limiter in place for multi-instance deployment
- [ ] OR-14: Log redaction tests cover all request/error serializers
- [ ] OR-16: Secondary RPC provider configured with failover; provider trust assumptions documented
- [ ] OR-17: CI/CD hardening complete — branch protection, workflow-file review, per-job secret scoping, WASM hash verification
- [ ] OR-18: AWS least-privilege IAM, IMDSv2, internal-only security groups, encrypted backups, and CloudTrail retention verified
- [ ] OR-19: Database backups encrypted and backup role restricted; verifier API key rotation procedure documented
- [ ] All high-risk findings in §5.1 closed or explicitly accepted with sign-off
- [ ] OR-16: Security contact and vulnerability disclosure policy published in repository metadata and documentation; simulated report triaged without requesting sensitive patient data or unnecessary exploit details
- [ ] OR-17: Privacy impact assessment for immutable records completed and approved by product and legal stakeholders
- [ ] OR-18: Telemetry redaction (§4.8) applied to metrics, traces, and crash reports with automated payload tests passing
- [ ] OR-16: CSRF controls (§4.8) verified — Origin/Referer validation on state-changing routes, no cookie-based credentials without SameSite + CSRF tokens, cross-origin state-change tests green
=======
- [ ] Database integrity checks enabled at startup and readiness; operator alerting wired for corruption
- [ ] Date/timezone normalization documented in API schema and historical records backfilled to UTC
- [ ] OR-16: Bounded mutation-testing job (§4.8) green in CI; every surviving meaningful mutation in scope is either covered by a test or justified in `## Mutation Testing Survivors`
- [ ] OR-16: Consent middleware applied to all patient-scoped read and issuance routes; missing/revoked consent tests green in CI (§4.8)
- [ ] OR-17: Verifier key scopes, quotas, response allowlist, and lifecycle (provisioning, rotation, revocation, expiry) implemented and abuse-tested (§4.9)
- [ ] All secret keys rotated from testnet values
- [ ] OR-16: Separate least-privilege keys per role and environment (§4.8); key inventory current and free of secret values; production config validation rejects testnet keys and unnecessary signer privileges
- [ ] `STELLAR_NETWORK` set to `mainnet` with correct `STELLAR_NETWORK_PASSPHRASE`
- [ ] OR-16: Production access roles are time-bounded, least-privilege, protected by strong authentication, and periodically reviewed with recorded evidence
- [ ] OR-17: Break-glass use is logged to the append-only sink, alerted to security on-call, revoked after the incident, and reviewed post-incident with evidence stored
- [ ] OR-16: Lost-wallet recovery policy (§4.8) approved per §4.8.5 gate; product docs distinguish recovery from immutable chain records
- [ ] Threat model reviewed and signed off by security reviewer
- [ ] OR-16: Qualified counsel has identified applicable jurisdictions, controller/processor roles, and required controls; findings and remediation owners documented in §4.8
- [ ] OR-17: All unsupported compliance/certification claims removed or qualified pending counsel sign-off
- [ ] OR-16: Public documentation claims reviewed against implemented behavior; no claim of certification, regulatory compliance, tamper-proofness, anonymity, or completed audit without evidence; legal/compliance sign-off recorded

---

## 7. Review History

| Date | Version | Author | Notes |
|---|---|---|---|
| 2026-04-28 | 1.0 | — | Initial full threat model (issue #112) |
| 2026-04-28 | 1.1 | — | Added soulbound enforcement matrix (§4.5, #75), privacy field classification (§4.6, #76), input/collection bounds (§4.7, #77), audit risk OR-10 (#73) |
| 2026-04-28 | 1.1 | — | Added trusted-proxy rate limiting, log redaction, DB integrity checks, and date/timezone normalization (issues #55, #58, #63, #64) |
| 2026-04-28 | 1.2 | — | Added revocation scope, duplicate detection, issuer lifecycle, and admin recovery/rotation threats (issues #79–#82) |

---

## 8. Threat Model Maintenance

This document is a living artifact. It must stay current as routes, providers, contract methods, and deployment boundaries change. A stale threat model is treated as a security defect.

### 8.1 Owners

| Area | Owner | Responsibility |
|---|---|---|
| Overall document | Security lead | Approves changes, signs off reviews, tracks open risks (§5) |
| Soroban contract (§4.1, §4.5, §4.7) | Contracts owner | Updates contract threats, enforcement matrix, and bounds when contract methods or storage change |
| Backend API (§4.2) | Backend owner | Updates threats when routes, middleware, auth, logging, or rate limiting change |
| Frontend (§4.3) | Frontend owner | Updates threats when wallet flows, token storage, or API calls change |
| Python analytics (§4.4) | Analytics owner | Updates threats when analytics routes, auth, or data sources change |
| Deployment / infrastructure (§3, §5) | DevOps owner | Updates trust boundaries, secret storage, proxy topology, and log sinks |
| Privacy classification (§4.6) | Privacy reviewer | Reviews any change to on-chain or off-chain data fields |

Each owner is responsible for flagging changes in their area that trigger a review (see §8.3). The security lead is the default owner for any area without a named owner.

### 8.2 Review Cadence

| Cadence | Activity | Output |
|---|---|---|
| **Per pull request** | Author completes the PR checklist (§8.4) and updates this document when a trigger applies | Updated threat model in the same PR, or a linked follow-up issue |
| **Monthly** | Security lead reviews open risks (§5), owners, and review history; confirms no unrecorded changes | Review entry in §7; new or closed risks in §5 |
| **Quarterly** | Full walkthrough of §3 trust boundaries, §4 STRIDE tables, and §4.6 privacy classification against the deployed system | Version bump and §7 entry |
| **Before every release / mainnet launch** | Verify §6 checklist and confirm the model matches the release candidate (pinned revision, WASM hash) | Signed-off §6 checklist |
| **After any security incident** | Post-incident review updates affected threats, mitigations, and residual risk | Incident-driven §7 entry and risk updates |

### 8.3 Change Triggers

A threat model review is **required** when any of the following changes are proposed. The trigger applies whether the change is in code, configuration, infrastructure, or dependencies.

| Trigger | Examples | Sections to update |
|---|---|---|
| **New or changed route / endpoint** | New Express route, new FastAPI endpoint, changed auth middleware, new public vs. authenticated surface | §3 (boundary crossing), §4.2 / §4.4 (STRIDE rows), §4.7 (input bounds), §5 (new risks) |
| **New or changed provider / dependency** | New Soroban RPC or Horizon provider, new identity/auth provider, new storage or queue, new npm/pip/cargo dependency with network or secret access | §2 (supply-chain actor), §3 (trust boundary), §4 (relevant table), §5 |
| **New or changed contract method** | New public function, changed auth requirement, new storage key, new event, upgrade path change | §4.1, §4.5 (enforcement matrix + negative tests), §4.6 (field classification), §4.7 (bounds) |
| **Deployment boundary change** | New service, new network segment, proxy/load-balancer topology change, multi-instance deployment, new region, changed `TRUSTED_PROXIES` | §3 (diagram and boundary notes), §4.2 (rate limiting, CORS), §5 (OR-13 and related) |
| **Sensitive data flow change** | New field stored on-chain or off-chain, new PII/clinical field, new log field, new export or analytics feed, changed retention | §1 (assets), §4.6 (classification), §4.2 B-I1 (log redaction), §5 |
| **Secret or key handling change** | New secret, changed storage (env → HSM), rotation procedure, new signer | §1 (assets), §2 (actors), §4 (spoofing/elevation rows), §5 (OR-4) |
| **Auth or authorization change** | New role, changed JWT claims, new API key scope, changed SEP-10 flow | §4.2, §4.3, §4.4 (spoofing/elevation rows), §5 |
| **Dependency or toolchain security advisory** | CVE affecting a runtime dependency, compromised package | §2, §5, §6 as applicable |

If a change does not clearly match a trigger, the author should ask the security lead in the PR rather than assume no review is needed.

### 8.4 Pull-Request Checklist

Copy this checklist into the PR description (or confirm the PR template includes it) and complete it for every PR:

- [ ] Does this PR add or change a **route/endpoint**? If yes, update §3 and the relevant §4 table, and document input bounds in §4.7.
- [ ] Does this PR add or change a **provider or dependency** with network, secret, or data access? If yes, update §2, §3, and §4.
- [ ] Does this PR add or change a **contract method**, storage key, event, or upgrade path? If yes, update §4.1, §4.5 (including negative tests), §4.6, and §4.7.
- [ ] Does this PR change a **deployment boundary** (new service, proxy, network segment, multi-instance, region)? If yes, update §3 and §5.
- [ ] Does this PR change a **sensitive data flow** (new on-chain/off-chain field, PII/clinical data, log field, export, retention)? If yes, update §1, §4.6, and confirm log redaction coverage (B-I1 / OR-14).
- [ ] Does this PR change **secret/key handling or auth/authorization**? If yes, update §1, §2, §4, and §5.
- [ ] If any box above is checked: this document (`docs/security/threat-model.md`) is updated **in this PR**, or a linked follow-up issue is filed with an owner and due date.
- [ ] If no box is checked: confirm in the PR description that no trust boundary, sensitive data flow, route, provider, or contract method changed.
- [ ] If the change affects a mainnet-blocking risk (§5 / §6), update the risk status and checklist item.

### 8.5 How to Update This Document

1. **Identify the trigger** from §8.3 and the sections it maps to.
2. **Edit the affected sections** — keep the table formats intact; add new STRIDE rows with a unique ID (e.g., `B-T5`, `C-D4`) rather than renumbering existing rows.
3. **Update §5 Open Risks** — add new risks with severity, owner, and pre-mainnet action; close or downgrade risks only with a note explaining why.
4. **Update §6 Mainnet Launch Checklist** if a new blocking item is introduced.
5. **Bump the version** in the header (minor for additions, major for structural or boundary changes) and update the **Date**.
6. **Record the review** in §7 Review History with date, version, author, and a short note referencing the issue/PR.
7. **Request review** from the owner of each affected area (§8.1); the security lead approves the change.

### 8.6 Recording Reviews

Every review — scheduled or trigger-driven — must produce a row in §7 Review History containing:

- **Date** (UTC, `YYYY-MM-DD`)
- **Version** after the review
- **Author / reviewer** (name or team)
- **Notes** — what changed and why, with issue or PR references

Scheduled reviews with no changes still get a row noting "No changes — reviewed against deployed system" so the cadence is auditable. Incident-driven reviews must reference the incident and list any risk status changes.
| 2026-04-28 | 1.3 | — | Added mutation-testing scope and survivor review process (§4.8), justified-survivors section, and risk OR-16 (issue #172) |
| 2026-04-28 | 1.3 | — | System-wide threat-model review (issue #185): added boundary inventory (§3.1), extended boundary analysis for browser wallets, APIs, RPC providers, contract, analytics, database, CI, and AWS (§4.8), new open risks OR-16–OR-19, and high-risk findings register with owners, due dates, and remediation issues (§5.1) |
| 2026-04-28 | 1.3 | — | Added managed signing decision, signing authorization auditability, and residual risks (§4.8); updated asset table and OR-4 (issue #198) |
| 2026-04-28 | 1.3 | — | Added patient consent security boundary (§4.8, #208) and third-party verifier access controls (§4.9, #209); added OR-16, OR-17 |
| 2026-04-28 | 1.3 | — | Added audit log access controls: roles, retention, export, integrity verification, and unauthorized-access security signal (§4.8, #200) |
| 2026-04-28 | 1.3 | — | Added least-privilege Stellar key separation, key inventory, and production config validation (§4.8, OR-16, issue #197) |
| 2026-04-28 | 1.3 | — | Added independent backend authentication assessment risk OR-16 (#186) and dependency vulnerability response policy risk OR-17 (#202); added corresponding mainnet checklist items |

---

## 8. Independent Backend Authentication Assessment (issue #186)

**Status:** Pending — must be completed before production use.

**Review scope:** SEP-10 challenge generation and verification, JWT issuance and claim validation, secret key storage and handling, role mapping (patient / issuer / verifier / admin), and session lifecycle (expiry, revocation, nonce handling).

**Tested revision:** _to be recorded at assessment time_ — pin the exact Git commit SHA (and container image digest, if applicable) of the backend under review.

**Findings:** _to be recorded at assessment time_ — each finding must include severity, affected component, reproduction steps, and remediation owner.

**Exit criteria:**
- Scope and tested revision are recorded with actionable findings.
- All critical/high findings are fixed and covered by regression tests before production use.
- Residual medium/low findings are tracked in §5 with an owner and due date.
| 2026-04-28 | 1.3 | — | Added telemetry redaction controls (§4.8, #216), references to the vulnerability disclosure process (#213) and privacy impact assessment (#215), and risks OR-16–OR-18 |
| 2026-04-28 | 1.3 | — | Added patient account and lost-wallet recovery policy, threats, identity-proofing process, and approval gate (§4.8, OR-16; issue #225) |
| 2026-04-28 | 1.3 | — | Added CSRF analysis: credential transport, state-changing endpoints, and CSRF controls (§4.8, OR-16, issue #192) |
=======
| 2026-04-28 | 1.3 | — | Claims review (#153): added claims/limitations notice, qualified tamper-evidence and soulbound wording, restated residual linkability and key-compromise risks, marked independent audit as not complete, added OR-16, and clarified that the launch checklist is an internal engineering gate and not a certification or compliance attestation |
