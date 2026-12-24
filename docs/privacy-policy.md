# VacciChain Privacy Policy & Data Retention

> **Status:** Draft — **not yet reviewed or approved by qualified counsel.** No compliance claim in this document should be relied upon until the assessment in [`docs/compliance-assessment.md`](./compliance-assessment.md) is completed and signed off.
> **Status:** Draft — **not yet reviewed or approved by a qualified legal/compliance advisor.**
> This document is a design and engineering description only. It is **not legal advice**, and it must not be relied on as a statement of legal compliance. It must be reviewed and approved by a qualified legal/compliance advisor before any production or mainnet use.
> **Last updated:** 2026-04-28
>
> **Related documents:** [Privacy Impact Assessment — Immutable Records](./privacy-impact-assessment-immutable-records.md) (backlog #215). This policy summarises the assessment's findings; where the two differ, the assessment is authoritative for on-chain linkability, retention, consent, and erasure analysis.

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

VacciChain issues vaccination records as soulbound NFTs on the Stellar blockchain. This document describes what data is collected, where it is stored, how long it is retained, and the intended approach to data-subject rights.

**Compliance status:** The applicable jurisdictions, controller/processor roles, lawful bases, and required controls are being assessed under backlog item #214 (see [`docs/compliance-assessment.md`](./compliance-assessment.md)). Until that assessment is signed off by qualified counsel, this document is a **design intent**, not a statement of legal compliance. References to GDPR, HIPAA, or other regimes below describe the requirements the design is intended to accommodate, not a determination that VacciChain is compliant with them.

**Companion document:** The end-to-end data-flow and deletion map — covering browser state, APIs, logs, database, backups, and public chain state, with purpose, access, retention, deletion constraints, and data processor recorded for each flow — is maintained in [`docs/privacy-data-flow.md`](./privacy-data-flow.md) (backlog #146). That map is the authoritative inventory; this policy summarises the retention and deletion rules and must be kept consistent with it.
VacciChain issues vaccination records as soulbound NFTs on the Stellar blockchain. This document describes what data the system is designed to collect, where it is stored, how long it is retained, and what mechanisms exist to support data-subject requests.

The document is written with reference to frameworks such as GDPR, HIPAA, and equivalent regulations as **design considerations**. It does not assert that any of those frameworks apply to a given deployment or that their requirements are met. Determining applicability and compliance is the responsibility of the deploying organisation and its legal/compliance advisors.

---

## 2. Data Stores & Retention Policy

For what a public verification lookup reveals and how it maps to these fields, see [public-verification-privacy.md](public-verification-privacy.md).

### 2.1 On-Chain Data (Stellar / Soroban)

| Data | Examples |
|---|---|
| Vaccination records | `vaccine_name`, `date_administered`, `issuer`, `patient_address` |
| Issuer registry | Authorized issuer public keys |
| Contract events | Mint, revoke, issuer-add/remove events |

**Retention:** Permanent by design. Blockchain data written to the Stellar/Soroban ledger is immutable and **cannot be deleted or erased** by VacciChain or by any participant. This is a hard technical limitation, not a policy choice.

**Data minimisation:** Because on-chain data cannot be erased, VacciChain is designed to minimise personal data written to the chain. Patient identity is represented only by a Stellar public key (pseudonymous). No names, dates of birth, or contact details are intended to be stored on-chain. Issuers must not include additional PII in the `vaccine_name` or other fields.

**Public-chain data is not private.** Everything written to the Stellar/Soroban ledger — including the pseudonymous patient address, `vaccine_name`, `date_administered`, issuer key, and all contract events — is publicly readable by anyone, permanently. **Pseudonymity is not anonymity:** a public key can be correlated with other on-chain activity and, once linked to a person, all associated records become linkable to that person. Patients and issuers must treat on-chain records as public disclosures and must not rely on the chain to keep any data confidential.

**Data subject requests:** Deletion of on-chain records is technically impossible. Issuers may *revoke* a vaccination record (setting its status to revoked), which removes its clinical validity while the pseudonymous record remains on-chain. Patients should be informed of this limitation at enrolment. The full analysis of erasure limits — including why revocation is not erasure, what remains linkable after revocation, and the mitigations that apply — is set out in the [Privacy Impact Assessment — Immutable Records](./privacy-impact-assessment-immutable-records.md) (backlog #215).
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

These risks cannot be fully eliminated on a public immutable ledger. They are disclosed to patients at enrolment, and the minimized schema above is the primary control. The full risk evaluation — linkability, retention, consent, erasure limits, and mitigations — is maintained in the [Privacy Impact Assessment — Immutable Records](./privacy-impact-assessment-immutable-records.md) (backlog #215); this section is a summary of it.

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

**Stakeholder approval of the public-chain model (backlog #215):** The privacy impact assessment for immutable records evaluates whether linking wallet addresses to vaccination data on a public ledger is acceptable. Product and legal stakeholders must record their approval (or rejection) of the current public-chain model in that assessment before mainnet. Until that approval is recorded, the public-chain model is **not** approved for production use, and this policy remains a draft.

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

Implementation: `backend/scripts/purge_audit_log.mjs` (referenced by this policy but not yet present in the repository, see `backend/scripts/`).

**Privacy note (pending counsel review):** Audit logs may contain IP addresses, which are generally treated as personal data under EU data-protection law. Logs must be stored with access controls (read: security team only) and must not be shared with third parties without a lawful basis. Whether the 2-year retention period is appropriate for each deployment jurisdiction is an open finding in [`docs/compliance-assessment.md`](./compliance-assessment.md).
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

**Important:** Revoking consent stops *future* issuance only. It does **not** erase or hide records already written to the public chain. Patients must be told this before granting consent. Consent must be specific to the public, immutable disclosure described in the [Privacy Impact Assessment — Immutable Records](./privacy-impact-assessment-immutable-records.md) (backlog #215); consent that does not disclose permanence and linkability is not sufficient for on-chain issuance.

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

**Recommendation (pending counsel review):** Issuers should maintain their own consent records for the period required by the law applicable to them, in addition to the on-chain allowlist state. A 6-year period is commonly cited for US healthcare records, but the correct period depends on jurisdiction and record type and must be confirmed in [`docs/compliance-assessment.md`](./compliance-assessment.md).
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

### 2.8 Recovery Identity Proofing Records

When a patient loses access to their wallet, VacciChain may operate a **wallet recovery** process. Recovery restores the patient's ability to control their wallet and to grant or revoke consent for *future* issuance. It never alters, deletes, or re-assigns records already written to the chain (see §2.8.3).

#### 2.8.1 What recovery is and is not

| Recovery **is** | Recovery **is not** |
|---|---|
| Re-issuing access to a wallet the patient already controls, after identity proofing | Transferring ownership of an existing on-chain record to a different public key |
| A process that requires evidence of identity before any recovery action | A self-service reset based on an email address or phone number alone |
| Recorded in the compliance audit trail (§3) | A change to immutable chain state |

#### 2.8.2 Identity proofing evidence collected

Recovery requires identity proofing before any recovery action is taken. Only the minimum evidence needed to establish that the requester is the same person who enrolled is collected:

| Evidence | Purpose | Storage |
|---|---|---|
| Proof-of-identity document reference (e.g. issuer-verified attestation or in-person verification reference) | Confirms the requester matches the enrolled patient | Compliance audit trail only; the document image itself is **not** retained by VacciChain |
| Recovery request metadata (request ID, timestamp, channel/source, outcome) | Auditability and dispute resolution | Compliance audit trail |
| Contact channel used to notify the patient of the request | Prevent silent takeover; allow the patient to object | Compliance audit trail |
| Operator/approver identifier (role, not personal name where avoidable) | Accountability for the approval decision | Compliance audit trail |

**Not collected for recovery:** government identifiers beyond what the issuer already holds, biometric templates, or any clinical data. Recovery evidence is never written on-chain and never included in contract calldata or events.

#### 2.8.3 Relationship to immutable chain records

Wallet recovery and changing chain records are distinct operations and must not be conflated in product documentation or patient communications:

- **Wallet recovery** restores the patient's ability to *act* with their wallet (grant/revoke consent, authorise future issuance). It does not modify any existing on-chain record.
- **Chain records are immutable.** A record's `patient_address`, `vaccine_name`, `date_administered`, and `issuer` cannot be changed by recovery, by the platform operator, or by the issuer.
- **Revocation is not recovery.** Revoking a record changes its validity status only; the pseudonymous record remains on-chain permanently (§2.1).
- If a patient's wallet is permanently lost and cannot be recovered, previously issued records remain bound to the lost address. New records may be issued to a new address after fresh consent and identity proofing; the old records are not re-pointed.

#### 2.8.4 Lawful basis, retention and deletion

| Processing activity | Lawful basis | Retention |
|---|---|---|
| Identity proofing for wallet recovery | Legitimate interests — preventing unauthorised ownership takeover (Art. 6(1)(f)); explicit consent where the issuer is the controller | Compliance audit trail: 6 years (HIPAA-aligned), then deleted |
| Recovery request metadata and outcome | Legitimate interests — security, audit and dispute resolution | Compliance audit trail: 6 years |
| Recovery notifications to the patient | Legitimate interests — account security | Same as the recovery record |

**Deletion:** Recovery records are held in the compliance audit trail and are **never** removed by automated retention jobs (§3.2). They are deleted only by an approved manual deletion after the retention period, or earlier where a valid erasure request applies and no legal hold or open incident prevents it. Deletion of recovery records never affects on-chain data.

**Threat model approval:** The recovery threat model and the supported identity proofing process must be reviewed and approved by the security and legal/compliance advisors before implementation (backlog #225). Any change to the proofing evidence collected requires re-approval.
### 2.8 Patient Data Export (Portable Copy)

Patients can request a portable copy of their own records (GDPR Article 20 "right to data portability"). The export is generated on demand and is **not** persisted by VacciChain; it is streamed to the authenticated patient and discarded once the response completes.

**Scope — only the connected patient's authorized data**

- The export is bound to the authenticated session's Stellar public key. The backend derives the subject from the verified JWT and never accepts a patient address from the request body or query string.
- Only records whose `patient_address` equals the authenticated key are included. Records belonging to any other address are never read into the export, even if the caller supplies them as parameters.
- Only data the patient is authorized to see is included: the patient's own vaccination records (public-safe and pseudonymous fields per §2.1.1), their own allowlist/consent state (§2.5), and their own audit-log entries (§2.2) where the subject is the patient.
- Data that is not the patient's to receive is excluded: other patients' records, issuer registry internals, other actors' audit entries, caller IP addresses, JWT/session material, SEP-10 nonces, and internal indexer bookkeeping fields.

**Documented schema**

The export is a self-describing JSON document. Its schema is documented alongside the export endpoint and includes, at minimum:

| Field | Content |
|---|---|
| `schema_version` | Version identifier of the export format |
| `generated_at` | ISO-8601 UTC timestamp of export generation |
| `subject` | The authenticated patient's Stellar public key |
| `records[]` | The patient's vaccination records (`vaccine_name`, `date_administered`, `issuer`, `status`, `token_id`) |
| `consent` | The patient's current allowlist/consent state |
| `audit_entries[]` | The patient's own audit-log entries (excluding IP addresses) |

The schema is versioned so that consumers can detect format changes; a change to the exported fields requires a privacy review (Section 7).

**User intent**

- The export requires an explicit, affirmative action by the authenticated patient (a dedicated export request). It is never triggered automatically, on login, or as a side effect of another request.
- The UI must clearly state what will be exported and that the file contains the patient's personal data before the request is submitted.

**Empty, partial, and unavailable data**

- **Empty:** If the patient has no records, the export still succeeds and returns a valid document with an empty `records` array and an explicit indication that no records were found — it does not error or fabricate data.
- **Partial:** If some data sources are unavailable (e.g. the indexer cache is rebuilding or the RPC is unreachable), the export completes with the data that is available and marks the unavailable sections explicitly (e.g. `"unavailable": true` with a reason), rather than silently omitting them or failing the whole export.
- **Unavailable:** If the export cannot be produced at all (e.g. authentication cannot be verified), the request fails closed with an error and no partial file is returned.

**Protection of the export**

- The export endpoint requires a valid authenticated session (JWT) and is subject to the same access controls as other patient endpoints (§6).
- The response is served over TLS in production and marked `Cache-Control: no-store` so intermediaries and browsers do not retain the file.
- Export requests are state-changing/auditable events and are recorded in the audit log (§2.2) without logging the exported contents.
- The export is generated in memory/streamed; no copy is written to the indexer database or any persistent store.

---

## 3. Off-Chain Data Classes, Retention & Deletion Constraints

The following table summarises every off-chain data class, its retention period, and the constraints that govern deletion. It is the authoritative reference for the automated retention jobs described in section 3.1.

| Data class | Store / location | Retention period | Deletion constraints |
|---|---|---|---|
| Audit logs | `AUDIT_LOG_PATH` (NDJSON, append-only) | 2 years from entry date | Purged only by `purge_audit_log.mjs`. Entries flagged as **compliance/recovery records** (see 3.2) are exempt and never purged. |
| Indexed records | SQLite indexer DB (`DATABASE_PATH`) | Cache — retained indefinitely, rebuildable | May be wiped/rebuilt at any time; per-subject rows deleted via `purge_indexer.mjs`. Wiping never affects on-chain data. |
| Operational data | Backend runtime (nonces, JWT state, temp files) | Ephemeral (≤ 1 hour; nonces 5 min) | Expires automatically; no manual purge required. |
| Compliance audit trail | Separate compliance log (outside main audit log) | 6 years (provisional — pending counsel confirmation) | **Never** deleted by automated jobs; manual, approved deletion only. |
| Compliance audit trail | Separate compliance log (outside main audit log) | 6 years (HIPAA-aligned) | **Never** deleted by automated jobs; manual, approved deletion only. |
| Recovery identity proofing records | Compliance audit trail (see §2.8) | 6 years (HIPAA-aligned) | **Never** deleted by automated jobs; manual, approved deletion only. Never affects on-chain data. |
| Off-chain data access history | Backend access-history store (see §2.9) | 2 years from event date | Purged by the same retention job as audit logs; contains no clinical content. |
| Recovery records | Backups / restore snapshots | 90 days rolling | **Never** deleted by automated retention jobs; expired only via the approved backup-rotation process. |

**Approval:** This retention schedule is provisional. It must be reviewed and approved by qualified counsel (see section 8 and [`docs/compliance-assessment.md`](./compliance-assessment.md)) before mainnet. Any change to a retention period requires re-approval. Retention periods listed here are design defaults, not legal determinations.

### 3.0 Deletion Constraints by Data Store (Summary)

The table below is a quick-reference summary of what can and cannot be deleted for each store. The full flow-by-flow inventory (including browser state and API request/response handling) lives in [`docs/privacy-data-flow.md`](./privacy-data-flow.md).

| Data store | Deletable? | Mechanism / constraint |
|---|---|---|
| Browser state (local storage, session storage, cookies, in-memory wallet state) | Yes — by the user | Cleared by the user at any time; no server-side copy is retained beyond the session. |
| API request/response payloads | No persistent store | Processed in memory; not logged with PII beyond the audit-log fields in §2.2. |
| Audit logs (`AUDIT_LOG_PATH`) | Partially | Purged after 2 years by `purge_audit_log.mjs`, or per-subject via `--wallet`. Compliance/recovery-flagged entries and legal holds are never auto-deleted. |
| SQLite indexer DB (`DATABASE_PATH`) | Yes | Cache only; per-subject rows removed via `purge_indexer.mjs --wallet`, or the whole DB wiped and rebuilt. On-chain data is unaffected. |
| Backups / recovery snapshots | Time-bound | 90-day rolling rotation only; never deleted by automated retention jobs outside the approved rotation process. |
| Compliance audit trail | No (manual only) | Retained 6 years (HIPAA-aligned); deletion requires manual approval by the compliance advisor. |
| Public chain state (Stellar / Soroban) | **No** | Immutable and permanent. Only revocation is possible; pseudonymous records remain publicly readable forever. |
| Operational data (nonces, JWT state, temp files) | Automatic | Expires within ≤ 1 hour (nonces 5 minutes); no manual purge required. |
**Approval:** This retention schedule must be reviewed and approved by the legal/compliance advisor (see section 7) before mainnet. Any change to a retention period requires re-approval. On-chain retention is permanent and is outside the scope of this schedule; the mitigations that compensate for it are defined in the [Privacy Impact Assessment — Immutable Records](./privacy-impact-assessment-immutable-records.md) (backlog #215).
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

### 2.9 Patient Data Access History

Where technically recorded, VacciChain maintains an access history so that patients can see meaningful information about authorised access to their **off-chain** record data (backlog #232). Access history is shown to the patient in their account view and is limited to the fields below.

#### 2.9.1 Events recorded

| Field | Content |
|---|---|
| `purpose` | Why the data was accessed, from a fixed enumeration (e.g. `verification`, `care_delivery`, `patient_request`, `support`, `audit`) |
| `actor_category` | Category of the actor, not their identity where avoidable (e.g. `issuer`, `verifier`, `platform_operator`, `patient`) |
| `timestamp` | ISO-8601 UTC time of the access |
| `source` | Originating service or endpoint (e.g. `api:/verify/:id`, `indexer`) |
| `record_ref` | Pseudonymous reference to the record accessed (token ID or public key) |

Events never include unrelated patient data, clinical content, free-text notes, or the identity of individual verifiers beyond the actor category.

#### 2.9.2 How patients view their access history

Patients can view their own access history from their authenticated account view. The view is scoped to the patient's own public key and requires authentication; it is never exposed through the unauthenticated public verification endpoint (§2.5.3).

#### 2.9.3 Limitations

- **Public on-chain queries cannot be attributed to an individual verifier.** Anyone can read the Stellar/Soroban ledger directly, so reads of on-chain data are not recorded and cannot be attributed to a specific person or organisation. The access history covers off-chain record data only.
- Access history is recorded only where technically recorded; gaps may exist for direct chain reads or for services that do not route through the backend.
- Access history is a transparency measure, not a complete audit of every read of public data.
## 3.3 Patient-Data Minimization Policy (Backlog #187)

This section is the authoritative **data minimization policy** for VacciChain. It applies to every field that is collected, transmitted, logged, or retained by the vaccination and verification workflows. The rule is: **a field may exist only if it is necessary for a defined vaccination or verification workflow, and it must be limited to the minimum form that satisfies that purpose.**

The companion field inventory lives in [`docs/data-minimization-inventory.md`](./data-minimization-inventory.md) and must be updated in the same pull request as any change that adds, removes, or alters a field.

### 3.3.1 Minimization principles

1. **Purpose limitation** — every field has exactly one documented purpose tied to a workflow (issuance, verification, revocation, authentication, or security audit). Fields without a purpose are removed.
2. **Necessity** — if a workflow can be completed without a field, the field is not collected. Coarse values (e.g. date without time) are preferred over precise ones.
3. **No free-text** — all string fields are validated against fixed enumerations or public keys (see §2.1.1).
4. **Least privilege** — each field has an explicit access policy naming who may read it and who may write it. Default is deny.
5. **Retention by default** — every field has a retention rule; fields with no rule are treated as a defect and blocked from release.
6. **No shadow copies** — a field must not be duplicated into logs, caches, analytics, or error messages beyond the inventory entry that authorises it.

### 3.3.2 Field inventory (summary)

The full inventory — including purpose, access policy, and retention rule for each field — is maintained in [`docs/data-minimization-inventory.md`](./data-minimization-inventory.md). The summary below lists the data classes covered:

| Data class | Fields covered | Access policy (read) | Retention rule |
|---|---|---|---|
| On-chain record | `patient_address`, `issuer`, `vaccine_name`, `date_administered`, `status`, `token_id` | Public (anyone) | Permanent — immutable (§2.1) |
| Contract events | `mint`, `revoke`, `issuer_add`, `issuer_remove` payloads | Public (anyone) | Permanent — immutable (§2.1) |
| Audit log | `timestamp`, `action`, `actor`, `patient`, `ip` | Security team only | 2 years, then purged (§2.2, §3.1) |
| Indexer cache | Mirrors on-chain fields only | Backend service | Rebuildable cache; per-subject purge on request (§2.4) |
| Authentication | SEP-10 nonce, JWT session | Backend service | 5 minutes / 1 hour, in-memory only (§2.6, §2.7) |
| Consent / allowlist | Allowlist state per patient address | Contract + backend service | On-chain, permanent (§2.5) |

Any field not listed in the inventory must not be collected, transmitted, logged, or retained.

### 3.3.3 API and UI payload review

All API request/response payloads and UI-rendered payloads were reviewed against the inventory. The following identifiers and metadata were identified as unnecessary for the vaccination and verification workflows and must be **removed or never introduced**:

| Payload / surface | Unnecessary identifier or metadata | Action |
|---|---|---|
| `POST /vaccinations` request | Patient name, date of birth, contact details, or any free-text note | Reject at validation; never forward to the contract |
| `POST /vaccinations` request | Caller-supplied `token_id` or `timestamp` | Ignore; assigned by the contract |
| `POST /vaccinations` response | Internal database row IDs, indexer bookkeeping fields, raw transaction envelope | Omit; return only `token_id` and transaction hash |
| `GET /verify/:id` response | Caller IP, audit-log metadata, consent/allowlist state, consent history | Omit (see §2.5.3) |
| `GET /verify/:id` response | Patient name, DOB, contact details, clinical detail beyond vaccine code and date | Never stored; never returned |
| Error responses | Stack traces, SQL fragments, internal file paths, echoed request bodies | Replace with generic error codes |
| Audit log entries | Request bodies, headers, JWTs, API keys, full URLs with query strings | Log only the fields in §2.2 |
| UI — verification page | Wallet address history, linked records, issuer contact details | Render only the fields in §2.5.3 |
| UI — issuance form | Optional free-text fields, patient notes, clinician identity | Remove from the form |
| UI — client-side telemetry | Device identifiers, geolocation, session replay, third-party analytics | Prohibited; no telemetry beyond aggregate error counts |
| HTTP access logs | Full query strings, `Authorization` headers, cookies | Redact before logging |

**Review cadence:** API and UI payloads must be re-reviewed whenever a new endpoint, response field, log line, or UI component is added. The review is recorded in the pull request description and referenced from the inventory.

### 3.3.4 Enforcement

- Contract entry points reject any argument outside the allow-listed schema (§2.1.1).
- Backend request validators reject unknown or prohibited fields rather than silently ignoring them.
- Logging helpers accept only the fields listed in §2.2; arbitrary object logging is prohibited.
- CI must fail if a new field is added to an API response, log entry, or contract call without a corresponding inventory entry.
- Any change to the inventory requires a privacy review sign-off (Section 7).

---

## 4. Off-Chain Data Purge Mechanism

For data subject deletion requests (the intended workflow for erasure-style requests; the legal applicability of any right to erasure is subject to the counsel assessment in [`docs/compliance-assessment.md`](./compliance-assessment.md)):
For data subject deletion requests (for example, requests framed as a "right to erasure" under GDPR Article 17, where that framework applies):

1. **Audit logs** — run `purge_audit_log.mjs` targeting the subject's public key:
   ```bash
   node backend/scripts/purge_audit_log.mjs --wallet <STELLAR_PUBLIC_KEY>
   ```
2. **Indexer database** — delete rows referencing the subject's public key:
   ```bash
   node backend/scripts/purge_indexer.mjs --wallet <STELLAR_PUBLIC_KEY>
   ```
3. **On-chain records** — cannot be deleted. Inform the data subject that pseudonymous on-chain records are permanent and remain linkable to their wallet address. Offer revocation as an alternative, and explain that revocation removes clinical validity but not the record itself (see the erasure-limits analysis in the [Privacy Impact Assessment — Immutable Records](./privacy-impact-assessment-immutable-records.md), backlog #215).
3. **On-chain records** — **cannot be deleted.** Inform the data subject that pseudonymous on-chain records are permanent and publicly readable. Offer revocation as an alternative, and explain that revocation removes clinical validity but does not erase the record.
4. **Issuer consent records** — handled by the issuing healthcare provider under their own data controller obligations.

All purge operations must be logged in a separate compliance audit trail (outside the main audit log).

**Limitation:** Because on-chain records cannot be erased, VacciChain cannot guarantee full erasure of a data subject's data. This limitation must be communicated to data subjects before they consent to on-chain issuance.

---

## 5. Data Controller & Processor Responsibilities

> **Provisional.** The role allocation below is the current design assumption and is **not** a legal determination. Controller/processor roles, joint-controllership questions, and sub-processor obligations are being assessed by qualified counsel under backlog item #214; see [`docs/compliance-assessment.md`](./compliance-assessment.md). This section will be updated to match counsel's findings.

| Role | Party | Obligations (provisional) |
|---|---|---|
| Data Controller | Healthcare provider / issuer | Obtains patient consent, determines purpose of processing |
| Data Processor | VacciChain platform operator | Processes data on behalf of the controller per this policy |
| Sub-processor | Stellar Foundation (Horizon API) | Provides public blockchain infrastructure |

**Open questions for counsel:** whether the platform operator is a controller, processor, or joint controller for on-chain writes; whether public-ledger publication constitutes a disclosure to third parties; and whether a data-processing agreement is required between issuers and the operator.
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

## 7. Intended Legal Bases for Processing (provisional — not legal advice)

> ⚠️ The table below records the **intended** legal bases for the design. It has **not** been validated by qualified counsel and must not be presented to users or regulators as a compliance position. The authoritative analysis will live in [`docs/compliance-assessment.md`](./compliance-assessment.md).

| Processing activity | Intended legal basis (to be confirmed) |
## 7. Legal Basis for Processing (Design Considerations)

The table below lists *intended* legal bases for consideration where GDPR applies. It is not a legal determination and must be confirmed by a qualified legal/compliance advisor for each deployment.

| Processing activity | Intended legal basis (subject to legal review) |
|---|---|
| Issuing vaccination records | Vital interests or explicit consent |
| Patient allowlisting / consent grant & revoke | Explicit consent |
| Audit logging | Legitimate interests — security and fraud prevention |
| On-chain verification | Public interest / official authority |
| Issuing vaccination records | Vital interests (Art. 9(2)(c)) or explicit consent (Art. 9(2)(a)) |
| Patient allowlisting / consent grant & revoke | Explicit consent (Art. 9(2)(a)) |
| Audit logging | Legitimate interests — security and fraud prevention (Art. 6(1)(f)) |
| Wallet recovery identity proofing | Legitimate interests — preventing unauthorised ownership takeover (Art. 6(1)(f)); explicit consent where the issuer is the controller |
| Patient data access history | Legitimate interests — transparency and accountability (Art. 6(1)(f)) |
| On-chain verification | Public interest / official authority (Art. 6(1)(e)) |
| Patient data export (portable copy) | Data subject request — right to data portability (Art. 20), fulfilled on the patient's explicit request |

**Note on public-chain disclosure:** Because on-chain records are public and permanent, processing that writes to the chain is intended to be covered by explicit consent that specifically discloses the public, immutable nature of the disclosure. Consent obtained without this disclosure is not sufficient for on-chain issuance. Whether explicit consent can validly ground an irreversible public disclosure is an open question for counsel.
**Note on public-chain disclosure:** Because on-chain records are public and permanent, processing that writes to the chain must be covered by explicit consent that specifically discloses the public, immutable nature of the disclosure, including the linkability of the patient's wallet address to their vaccination records. Consent obtained without this disclosure is not sufficient for on-chain issuance. The consent and mitigation requirements are detailed in the [Privacy Impact Assessment — Immutable Records](./privacy-impact-assessment-immutable-records.md) (backlog #215).

---

## 8. Compliance Review Requirement

> ⚠️ **This policy must be reviewed and approved by qualified counsel before mainnet deployment.** The review must identify the applicable jurisdictions, controller/processor roles, required controls, and any remediation owners and due dates. Findings are recorded in [`docs/compliance-assessment.md`](./compliance-assessment.md).

**Unsupported claims:** Any statement in this repository, UI, or marketing material asserting GDPR, HIPAA, or other regulatory compliance must be removed or qualified until the assessment is signed off. Compliance claims are tracked and remediated in the assessment document.

### 8.1 Privacy Data-Flow & Deletion Map Sign-Off (Backlog #146)

The data-flow and deletion map in [`docs/privacy-data-flow.md`](./privacy-data-flow.md) must be reviewed and signed off by both privacy and legal stakeholders before production rollout. Production deployment is blocked until every row below is marked approved.

| Review item | Reviewer role | Status |
|---|---|---|
| Data inventory complete: purpose, access, retention, deletion constraints, and data processor recorded for every flow | Privacy stakeholder | ☐ Pending |
| Browser state, API, log, database, backup, and public-chain flows mapped end-to-end | Privacy stakeholder | ☐ Pending |
| Deletion constraints consistent with §2 and §3 of this policy | Legal / compliance advisor | ☐ Pending |
| Public-chain immutability and residual linkability risks disclosed to data subjects | Legal / compliance advisor | ☐ Pending |
| Retention periods and legal holds approved | Legal / compliance advisor | ☐ Pending |
| Sign-off recorded before production rollout | Privacy + legal stakeholders | ☐ Pending |

> **Reviewer:** Privacy and legal stakeholders (backlog #146) · **Date:** _pending_
> Any new data flow, data store, or change to a deletion constraint requires the map to be updated and re-reviewed before deployment.
> ⚠️ **This policy must be reviewed and approved by a qualified legal/compliance advisor before mainnet deployment.** The review should cover GDPR (EU), HIPAA (US), and any jurisdiction-specific health data regulations applicable to the deployment region.
>
> The review must also confirm that product and legal stakeholders have approved the current public-chain model in the [Privacy Impact Assessment — Immutable Records](./privacy-impact-assessment-immutable-records.md) (backlog #215). If that approval is withheld or qualified, on-chain issuance must not be enabled until the assessment is updated and re-approved.
> ⚠️ **This policy must be reviewed and approved by a qualified legal/compliance advisor before any production or mainnet deployment.** The review should cover GDPR (EU), HIPAA (US), and any jurisdiction-specific health data regulations applicable to the deployment region.
>
> **This document is not legal advice.** It describes intended system behaviour and design considerations only. It does not state or imply that VacciChain is certified, accredited, or compliant with GDPR, HIPAA, or any other regulatory framework. No such compliance should be claimed or relied upon until a qualified legal/compliance advisor has reviewed the implementation and approved this policy in writing.

---

## 9. Contact

For data subject requests or compliance enquiries, contact the platform operator at the address provided during onboarding.