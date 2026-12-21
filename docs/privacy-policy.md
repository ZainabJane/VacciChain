# VacciChain Privacy Policy & Data Retention

> **Status:** Draft — **not yet reviewed or approved by a qualified legal/compliance advisor.**
> This document is a design and engineering description only. It is **not legal advice**, and it must not be relied on as a statement of legal compliance. It must be reviewed and approved by a qualified legal/compliance advisor before any production or mainnet use.
> **Last updated:** 2026-04-28

---

## 0. Important Notice — Compliance Status

VacciChain does **not** claim certification, accreditation, or achieved compliance with any regulatory framework. In particular:

- **No GDPR compliance is claimed.** References to GDPR in this document describe *design considerations* and *intended alignment* (for example, data minimisation, retention limits, and support for data-subject requests). They are not a determination that VacciChain meets GDPR requirements, and they are subject to review by a qualified legal/compliance advisor.
- **No HIPAA compliance is claimed.** VacciChain is not represented as a HIPAA-covered entity or business associate, and no HIPAA certification, audit, or attestation has been obtained. References to HIPAA describe *intended alignment* of retention practices and are subject to legal review.
- **No other regulatory compliance is claimed.** References to "equivalent regulations" are illustrative only. Applicability depends on the deployment jurisdiction, the role of each participating party, and the facts of each deployment.
- **No security certification is claimed.** No SOC 2, ISO 27001, or similar certification is asserted.

Any statement in this document that describes a control, retention period, or process is a description of *intended or implemented system behaviour*, not a legal conclusion. Where this document and implemented behaviour differ, implemented behaviour governs and this document must be corrected.

**Legal review requirement:** This policy must be reviewed and approved by a qualified legal/compliance advisor before any production or mainnet use (see Section 8).

---

## 1. Overview

VacciChain issues vaccination records as soulbound NFTs on the Stellar blockchain. This document describes what data the system is designed to collect, where it is stored, how long it is retained, and what mechanisms exist to support data-subject requests.

The document is written with reference to frameworks such as GDPR, HIPAA, and equivalent regulations as **design considerations**. It does not assert that any of those frameworks apply to a given deployment or that their requirements are met. Determining applicability and compliance is the responsibility of the deploying organisation and its legal/compliance advisors.

---

## 2. Data Stores & Retention Policy

### 2.1 On-Chain Data (Stellar / Soroban)

| Data | Examples |
|---|---|
| Vaccination records | `vaccine_name`, `date_administered`, `issuer`, `patient_address` |
| Issuer registry | Authorized issuer public keys |
| Contract events | Mint, revoke, issuer-add/remove events |

**Retention:** Permanent by design. Blockchain data written to the Stellar/Soroban ledger is immutable and **cannot be deleted or erased** by VacciChain or by any participant. This is a hard technical limitation, not a policy choice.

**Data minimisation:** Because on-chain data cannot be erased, VacciChain is designed to minimise personal data written to the chain. Patient identity is represented only by a Stellar public key (pseudonymous). No names, dates of birth, or contact details are intended to be stored on-chain. Issuers must not include additional PII in the `vaccine_name` or other fields.

**Public-chain data is not private.** Everything written to the Stellar/Soroban ledger — including the pseudonymous patient address, `vaccine_name`, `date_administered`, issuer key, and all contract events — is publicly readable by anyone, permanently. **Pseudonymity is not anonymity:** a public key can be correlated with other on-chain activity and, once linked to a person, all associated records become linkable to that person. Patients and issuers must treat on-chain records as public disclosures and must not rely on the chain to keep any data confidential.

**Data subject requests:** Deletion of on-chain records is technically impossible. Issuers may *revoke* a vaccination record (setting its status to revoked), which removes its clinical validity while the pseudonymous record remains on-chain and publicly readable. Patients must be informed of this limitation before consenting to on-chain issuance.

#### 2.1.1 On-Chain Field Policy (Privacy-Safe Schema)

Every field written to immutable contract state is classified below. The guiding rule: **if a field is not required to verify that a vaccination was administered by an authorized issuer, it does not belong on-chain.** Anything that identifies a person, enables contact, or describes clinical detail beyond the minimum is prohibited.

**Classification legend**

| Class | Meaning |
|---|---|
| **Public-safe** | Non-personal, non-clinical metadata. Safe to publish and index. |
| **Pseudonymous** | Indirectly identifying via a public key. Permitted only where required for verification. |
| **Prohibited** | Must never be written to contract state, events, or calldata. |

**Field-by-field classification**

| Contract field | Class | Rationale |
|---|---|---|
| `patient_address` (Stellar public key) | Pseudonymous | Required to bind the record to the holder. Not a name; linkable only via external correlation (see 2.1.2). |
| `issuer` (authorized issuer public key) | Public-safe | Organizational identifier; issuers are public entities. |
| `vaccine_name` (controlled code, e.g. `COVID19`, `MMR`) | Public-safe | Must be drawn from a fixed allow-list of vaccine codes. Free-text is prohibited. |
| `date_administered` (date only, no time) | Pseudonymous | Coarse date is needed for validity checks; time-of-day is prohibited as it increases correlation risk. |
| `status` (`active` / `revoked`) | Public-safe | Lifecycle flag; no clinical content. |
| `token_id` (sequential) | Pseudonymous | Sequential IDs leak issuance volume and ordering (see 2.1.2). |
| `issuer_registry` entries | Public-safe | Public keys of authorized issuers only. |
| Contract events (`mint`, `revoke`, `issuer_add`, `issuer_remove`) | Pseudonymous | Emit only the fields above; no additional payload. |

**Explicitly prohibited on-chain**

- **Patient names** (given, family, or any component), aliases, or initials.
- **Contact data**: email addresses, phone numbers, postal addresses, messaging handles.
- **Government / national identifiers**: SSN, national ID, passport, insurance or policy numbers.
- **Dates of birth** and any age-revealing field.
- **Unnecessary clinical details**: dose lot numbers, administering clinician identity, clinic/site name, adverse-event notes, diagnoses, allergies, free-text remarks, and any field derived from a medical record beyond the vaccine code and administration date.
- **Free-text fields of any kind** — all string fields must be validated against fixed enumerations or public keys.
- **IP addresses, device identifiers, or geolocation** in events or calldata.

**Enforcement:** Contract entry points must reject any argument outside the allow-listed schema (unknown enum values, malformed keys, over-length strings). Off-chain services must not pass prohibited data into contract calls. Any schema change requires a new privacy review (Section 8).

#### 2.1.2 Residual Linkability Risks

Even with the minimized schema, on-chain data is public and permanent. The following residual risks are accepted and must be documented to data subjects:

| Risk | Description | Mitigation |
|---|---|---|
| **Wallet-to-record correlation** | A `patient_address` links all of that wallet's vaccination records together, and to any other on-chain activity of the same key. If the key is ever linked to a real identity (e.g. by the issuer, an exchange, or voluntary disclosure), all associated records become identifiable. | Patients should use a dedicated wallet for VacciChain; issuers must not publish wallet-to-identity mappings. |
| **Timing correlation** | `date_administered` combined with mint event timestamps can narrow down when and where a person was vaccinated, potentially revealing health status. | Store date only (no time); avoid minting in real time where feasible. |
| **Sequential token IDs** | Monotonic `token_id` values reveal total issuance volume, issuance order, and can be used to infer issuer activity patterns or enumerate records. | Treat IDs as pseudonymous; do not expose mappings between token IDs and identities off-chain. |
| **Issuer linkage** | The `issuer` field reveals which provider administered the vaccine, which in small populations may narrow identity. | Accepted; issuers are public entities and this is required for verification. |
| **Revocation events** | A `revoke` event publicly signals a change in a record's validity, which may imply a health or data-integrity event. | Revocation reason is never recorded on-chain. |

These risks cannot be fully eliminated on a public immutable ledger. They are disclosed to patients at enrolment, and the minimized schema above is the primary control.

#### 2.1.3 Privacy Review Sign-Off

The minimized on-chain schema in 2.1.1 and the residual risk assessment in 2.1.2 were reviewed internally under backlog item #76.

| Item | Status |
|---|---|
| Field classification complete (public-safe / pseudonymous / prohibited) | ✅ Internal review complete |
| Patient names, contact data, and unnecessary clinical details excluded | ✅ Internal review complete |
| Residual linkability risks documented | ✅ Internal review complete |
| Schema minimization approved for implementation | ✅ Internal review complete |

> **Reviewer:** Internal privacy review (backlog #76) · **Date:** 2026-04-28
> This is an internal engineering/privacy review, **not** a legal or compliance approval. Any addition of a new on-chain field, event payload, or free-text value requires re-review and sign-off before deployment, and the overall policy remains subject to legal/compliance review (Section 8).

---

### 2.2 Audit Logs (`AUDIT_LOG_PATH`, default `./audit.log`)

Audit logs are append-only NDJSON files written by the backend for every state-changing operation (mint, revoke, issuer changes).

| Field | Content |
|---|---|
| `timestamp` | ISO-8601 UTC |
| `action` | e.g. `mint`, `revoke`, `add_issuer` |
| `actor` | Stellar public key of the authenticated caller |
| `patient` | Stellar public key (pseudonymous) |
| `ip` | Caller IP address |

**Retention:** 2 years from the date of the log entry, then purged.

**Purge mechanism:** Run the following command (or schedule it via cron):

```bash
# Purge audit log entries older than 2 years
node backend/scripts/purge_audit_log.mjs --older-than 730
```

See [`backend/scripts/purge_audit_log.mjs`](../backend/scripts/purge_audit_log.mjs) for implementation.

**Personal data note:** Audit logs may contain IP addresses, which may be personal data under applicable law. Logs must be stored with access controls (read: security team only). Logs must not be shared with third parties without a lawful basis. Whether and how GDPR, HIPAA, or other rules apply to these logs is a matter for legal review.

---

### 2.3 Analytics Data (Python Service — in-memory / Horizon queries)

The analytics service (`python-service/`) does not persist data. All analytics are computed on-demand by querying the Stellar Horizon API and the on-chain contract state.

**Retention:** No persistent storage — no retention period applies.

**Note:** If a future version introduces a persistent analytics database, this policy must be updated before deployment.

---

### 2.4 SQLite Indexer Database (`DATABASE_PATH`, default `/data/vaccichain.db`)

The backend indexer caches on-chain events in a local SQLite database to serve fast queries without hitting the RPC on every request.

| Table | Content |
|---|---|
| `events` | Indexed contract events (mirrors on-chain data) |

**Retention:** The indexer database is a cache of public on-chain data. It may be wiped and rebuilt at any time by restarting the backend with an empty `DATABASE_PATH`. No additional personal data is stored beyond what is already on-chain.

**Data subject requests:** Wiping the indexer database does not affect on-chain records. It will be rebuilt automatically on next startup.

---

### 2.5 Consent & Allowlist Records

VacciChain does not maintain a separate consent database. Consent is expressed on-chain through the patient **allowlist** and is enforced by the contract at the issuance boundary. Issuers remain responsible for obtaining and recording informed consent in accordance with applicable law before requesting an issuance.

**Consent must disclose public immutable disclosure.** Because issuance writes to a public, permanent ledger, any consent relied on for on-chain issuance must specifically disclose that the record (including the pseudonymous patient address, vaccine code, administration date, issuer key, and status) will be publicly readable forever and cannot be erased. Consent that does not disclose this is not sufficient for on-chain issuance. Whether such consent satisfies any particular legal standard is a question for legal review.

#### 2.5.1 Allowlist / consent state machine

Each patient address has a consent state that the contract tracks. The table below describes the state transitions and the resulting contract/API behaviour.

| State | How it is reached | Issuance behaviour | Verification behaviour |
|---|---|---|---|
| **Absent** (no entry) | Default for any address that has never been allowlisted | Issuance **rejected** (`Unauthorized` / not allowlisted). No record is written. | No record exists; verification returns "not found". |
| **Granted** | Patient (or their authorised representative) calls the allowlist/consent grant entry point | Issuance **permitted** by an authorised issuer for the allowlisted patient | Record is verifiable by anyone via public verification |
| **Revoked** | Patient calls the revoke/withdraw-consent entry point | Further issuance **rejected**; existing records are not deleted | Existing records remain publicly verifiable (on-chain data is immutable) |
| **Changed** | Consent is re-granted after revocation, or allowlist metadata (e.g. scope/issuer restrictions) is updated | Issuance permitted again under the new terms; previously issued records are unaffected | Previously issued records remain verifiable; new records reflect the new terms |

**Important:** Revoking consent stops *future* issuance only. It does **not** erase or hide records already written to the public chain. Patients must be told this before granting consent.

#### 2.5.2 API behaviour

- `POST /vaccinations` (issuance) returns `403 Forbidden` (or the contract's `Unauthorized` error mapped to HTTP 403) when the patient is **absent** or **revoked** from the allowlist. No transaction is submitted.
- Issuance by a caller that is not a registered/authorised issuer is rejected regardless of allowlist state.
- `GET /verify/:id` (public verification) is unauthenticated and returns only the public, non-prohibited fields (see §2.5.3). It does not reveal allowlist/consent state.
- Consent grant/revoke operations are state-changing and are recorded in the audit log (§2.2).

#### 2.5.3 Fields omitted from public verification

Public verification deliberately omits fields that are not required to prove a vaccination record's validity. The following are **never** returned by the public verification endpoint:

- Patient name, date of birth, contact details, or any other PII (never stored on-chain).
- Caller IP addresses and audit-log metadata.
- Consent/allowlist state and consent history.
- Internal database identifiers and indexer bookkeeping fields.

Only the pseudonymous patient address, `vaccine_name`, `date_administered`, issuer key, and record status (valid/revoked) are exposed.

**Recommendation:** Issuers should maintain their own consent records for a period determined by their legal/compliance advisors (for example, HIPAA-aligned retention periods where HIPAA applies, or as required by local law), in addition to the on-chain allowlist state.

---

### 2.6 SEP-10 Nonces (`nonceStore`)

Short-lived nonces used for replay protection during SEP-10 authentication.

**Retention:** Nonces expire after 5 minutes and are evicted from the in-memory store automatically. No persistent storage.

---

### 2.7 JWT Sessions

JWTs are stateless and short-lived (1 hour). No session store is maintained server-side.

**Retention:** Not applicable — tokens expire automatically.

---

## 3. Off-Chain Data Classes, Retention & Deletion Constraints

The following table summarises every off-chain data class, its retention period, and the constraints that govern deletion. It is the authoritative reference for the automated retention jobs described in section 3.1.

| Data class | Store / location | Retention period | Deletion constraints |
|---|---|---|---|
| Audit logs | `AUDIT_LOG_PATH` (NDJSON, append-only) | 2 years from entry date | Purged only by `purge_audit_log.mjs`. Entries flagged as **compliance/recovery records** (see 3.2) are exempt and never purged. |
| Indexed records | SQLite indexer DB (`DATABASE_PATH`) | Cache — retained indefinitely, rebuildable | May be wiped/rebuilt at any time; per-subject rows deleted via `purge_indexer.mjs`. Wiping never affects on-chain data. |
| Operational data | Backend runtime (nonces, JWT state, temp files) | Ephemeral (≤ 1 hour; nonces 5 min) | Expires automatically; no manual purge required. |
| Compliance audit trail | Separate compliance log (outside main audit log) | 6 years (intended HIPAA-aligned period, subject to legal review) | **Never** deleted by automated jobs; manual, approved deletion only. |
| Recovery records | Backups / restore snapshots | 90 days rolling | **Never** deleted by automated retention jobs; expired only via the approved backup-rotation process. |

**Approval:** This retention schedule must be reviewed and approved by the legal/compliance advisor (see section 8) before mainnet. Any change to a retention period requires re-approval.

### 3.1 Automated Retention Jobs

| Job | Target | Schedule (recommended) | Protects |
|---|---|---|---|
| `purge_audit_log.mjs --older-than 730` | Audit logs older than 2 years | Daily (cron) | Skips compliance/recovery-flagged entries |
| `purge_indexer.mjs --wallet <KEY>` | Per-subject indexer rows | On data-subject request | On-chain data untouched |
| Backup rotation | Recovery snapshots older than 90 days | Daily (cron) | Retains the most recent 90 days |

All jobs are idempotent and dry-run capable (`--dry-run`). Jobs must be covered by tests that assert required audit and recovery records are **not** deleted (see `backend/test/retention.test.mjs`).

### 3.2 Protected Records (Never Auto-Deleted)

The following records are explicitly excluded from all automated retention/purge jobs:

- Audit entries marked `retain: true` or belonging to the compliance audit trail.
- Any record referenced by an open incident, legal hold, or data-subject request in progress.
- Recovery/backup snapshots within the 90-day window.

A legal hold flag overrides all retention periods until cleared by the compliance advisor.

---

## 4. Off-Chain Data Purge Mechanism

For data subject deletion requests (for example, requests framed as a "right to erasure" under GDPR Article 17, where that framework applies):

1. **Audit logs** — run `purge_audit_log.mjs` targeting the subject's public key:
   ```bash
   node backend/scripts/purge_audit_log.mjs --wallet <STELLAR_PUBLIC_KEY>
   ```
2. **Indexer database** — delete rows referencing the subject's public key:
   ```bash
   node backend/scripts/purge_indexer.mjs --wallet <STELLAR_PUBLIC_KEY>
   ```
3. **On-chain records** — **cannot be deleted.** Inform the data subject that pseudonymous on-chain records are permanent and publicly readable. Offer revocation as an alternative, and explain that revocation removes clinical validity but does not erase the record.
4. **Issuer consent records** — handled by the issuing healthcare provider under their own data controller obligations.

All purge operations must be logged in a separate compliance audit trail (outside the main audit log).

**Limitation:** Because on-chain records cannot be erased, VacciChain cannot guarantee full erasure of a data subject's data. This limitation must be communicated to data subjects before they consent to on-chain issuance.

---

## 5. Data Controller & Processor Responsibilities

| Role | Party | Obligations |
|---|---|---|
| Data Controller | Healthcare provider / issuer | Obtains patient consent, determines purpose of processing |
| Data Processor | VacciChain platform operator | Processes data on behalf of the controller per this policy |
| Sub-processor | Stellar Foundation (Horizon API) | Provides public blockchain infrastructure |

These role descriptions are a design model. Actual controller/processor/sub-processor classification depends on the deployment and applicable law and must be confirmed by legal review.

---

## 6. Security Measures

- Audit logs stored with filesystem permissions restricted to the backend process user.
- Database volume (`vaccichain_db`) not exposed outside the Docker network.
- All API endpoints protected by JWT or verifier API key.
- TLS required in production (enforced at load balancer / reverse proxy level).
- Secrets managed via environment variables; never logged.

These are described security measures, not a security certification or guarantee.

---

## 7. Legal Basis for Processing (Design Considerations)

The table below lists *intended* legal bases for consideration where GDPR applies. It is not a legal determination and must be confirmed by a qualified legal/compliance advisor for each deployment.

| Processing activity | Intended legal basis (subject to legal review) |
|---|---|
| Issuing vaccination records | Vital interests (Art. 9(2)(c)) or explicit consent (Art. 9(2)(a)) |
| Patient allowlisting / consent grant & revoke | Explicit consent (Art. 9(2)(a)) |
| Audit logging | Legitimate interests — security and fraud prevention (Art. 6(1)(f)) |
| On-chain verification | Public interest / official authority (Art. 6(1)(e)) |

**Note on public-chain disclosure:** Because on-chain records are public and permanent, processing that writes to the chain must be covered by explicit consent that specifically discloses the public, immutable nature of the disclosure. Consent obtained without this disclosure is not sufficient for on-chain issuance.

---

## 8. Compliance Review Requirement

> ⚠️ **This policy must be reviewed and approved by a qualified legal/compliance advisor before any production or mainnet deployment.** The review should cover GDPR (EU), HIPAA (US), and any jurisdiction-specific health data regulations applicable to the deployment region.
>
> **This document is not legal advice.** It describes intended system behaviour and design considerations only. It does not state or imply that VacciChain is certified, accredited, or compliant with GDPR, HIPAA, or any other regulatory framework. No such compliance should be claimed or relied upon until a qualified legal/compliance advisor has reviewed the implementation and approved this policy in writing.

---

## 9. Contact

For data subject requests or compliance enquiries, contact the platform operator at the address provided during onboarding.