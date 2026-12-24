# Privacy Data-Flow and Deletion Map

**Backlog item:** #146
**Status:** Draft — pending privacy and legal review
**Owner:** Engineering (Privacy & Compliance)
**Related documents:** [Privacy Policy](./privacy-policy.md) · [Threat Model](./security/threat-model.md) · [Restore Procedure](./restore_procedure.md)

---

## 1. Purpose and Scope

This document maps all patient-related data through the system so that privacy, legal, and engineering stakeholders can verify:

- **What** patient data exists and where it lives.
- **Why** it is collected (purpose).
- **Who** can access it (access).
- **How long** it is kept (retention).
- **What limits** deletion (deletion constraints).
- **Who processes** it (data processor).

### In scope

| Surface | Locations |
| --- | --- |
| Browser state | `localStorage`, in-memory caches in `frontend/src/hooks/useConsent.js` and `frontend/src/hooks/useVaccination.js`, client-side redaction in `frontend/src/utils/redact.js` |
| APIs | `backend/src/routes/patient.js`, `backend/src/routes/consent.js`, `backend/src/routes/verify.js` |
| Logs | `backend/src/logger.js`, `backend/src/middleware/auditLog.js` |
| Database | SQLite indexer database |
| Backups | `backup/backup.sh`, `docs/restore_procedure.md` |
| Public chain state | `contracts/src/storage.rs` |

### Out of scope

- Operator/administrative accounts that are not linked to a patient identity.
- Third-party infrastructure telemetry not configured by this project.

### Data classification

| Class | Definition | Examples |
| --- | --- | --- |
| **PII** | Directly identifies a patient | Patient ID, name, date of birth, contact details |
| **Sensitive health data** | Health status tied to an identity | Vaccination records, consent decisions |
| **Pseudonymous** | Linkable to a patient only with additional data | Wallet/public key, on-chain record hash |
| **Operational** | No patient linkage | Request counts, latency, error codes |

---

## 2. Data Inventory

Each row is a distinct data flow. "Processor" identifies the party that operates the storage or service on behalf of the data controller.

### 2.1 Browser state

| ID | Data | Location | Purpose | Access | Retention | Deletion constraints | Processor |
| --- | --- | --- | --- | --- | --- | --- | --- |
| B1 | Consent state (granted/revoked flags, consent version, timestamp) | `localStorage` via `frontend/src/hooks/useConsent.js` | Remember the patient's consent choices across sessions and avoid re-prompting | Patient (same browser origin); any script on the origin | Until the patient clears site data or revokes consent; overwritten on consent change | Cannot be deleted server-side; patient must clear browser storage. Revocation is propagated to the API and recorded (see A2). | Patient's device (self-hosted) |
| B2 | Vaccination cache (recent records, verification status) | In-memory cache in `frontend/src/hooks/useVaccination.js` | Avoid redundant API calls and keep UI responsive | Patient (same browser tab); any script on the origin | Lifetime of the page/tab; cleared on reload or logout | Not persisted; disappears when the tab closes. No server-side deletion required. | Patient's device (self-hosted) |
| B3 | Redacted display values (masked identifiers, truncated hashes) | Client-side output of `frontend/src/utils/redact.js` | Prevent accidental exposure of full identifiers in the UI and in client-side diagnostics | Patient; anyone viewing the screen | Rendered only; not stored | Redaction is display-only and does not affect stored data. | Patient's device (self-hosted) |

**Notes**

- `localStorage` is origin-scoped. No patient data is written to `sessionStorage`, cookies, or IndexedDB by these hooks.
- `redact.js` must be applied before any patient identifier is rendered in error states or copied to clipboard. Any new UI surface that displays patient data must call the redaction helpers.

### 2.2 APIs

| ID | Data | Location | Purpose | Access | Retention | Deletion constraints | Processor |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A1 | Patient record payloads (identifiers, vaccination entries) | `backend/src/routes/patient.js` | Create, read, and update patient vaccination records | Authenticated patient (own records); authorized operator roles per access-control policy | Request-scoped in memory; persisted to the SQLite indexer database (see D1) | Deletion handled by the database deletion procedure (D1). API returns 404 after deletion. | Application operator (self-hosted backend) |
| A2 | Consent records (grant/revoke events, consent text version, timestamp, actor) | `backend/src/routes/consent.js` | Record and enforce patient consent; provide an auditable consent trail | Authenticated patient (own consent); compliance/audit roles | Persisted in the SQLite indexer database and mirrored in audit logs (L2) | Consent history is retained for audit purposes and is **not** deleted on patient request; it is pseudonymized where feasible. See §4. | Application operator (self-hosted backend) |
| A3 | Verification requests and results (record reference, verification outcome) | `backend/src/routes/verify.js` | Verify a vaccination record against on-chain state | Authenticated patient; authorized verifiers | Request-scoped; outcome logged (L2) | Verification outcomes are retained as audit evidence; patient identifiers are minimized in the log entry. | Application operator (self-hosted backend) |

**Notes**

- All three routes must reject unauthenticated requests and must not echo full patient identifiers in error responses.
- Request bodies are not persisted beyond the handler unless explicitly written to the database or audit log.

### 2.3 Logs

| ID | Data | Location | Purpose | Access | Retention | Deletion constraints | Processor |
| --- | --- | --- | --- | --- | --- | --- | --- |
| L1 | Application logs (request metadata, error context) | `backend/src/logger.js` | Operate, debug, and monitor the service | Engineering/operations roles | Rolling retention per deployment configuration; must not exceed the period stated in the privacy policy | Log rotation deletes entries automatically. Patient identifiers must be redacted before logging; any accidental PII must be purged via the incident procedure. | Application operator (self-hosted backend) |
| L2 | Audit log (actor, action, target reference, timestamp, outcome) | `backend/src/middleware/auditLog.js` | Provide a tamper-evident trail of access to patient data and consent changes | Compliance/audit roles; engineering on break-glass basis | Retained for the audit retention period defined in the privacy policy | **Not deletable on patient request** where retention is required for legal/audit obligations; entries are pseudonymized (target stored as a hash/reference, not raw PII). | Application operator (self-hosted backend) |

**Notes**

- `logger.js` must never receive raw patient identifiers. Call sites are responsible for passing redacted values.
- `auditLog.js` records a reference to the patient (not the full record) so that audit entries remain useful after a patient deletion request.

### 2.4 Database

| ID | Data | Location | Purpose | Access | Retention | Deletion constraints | Processor |
| --- | --- | --- | --- | --- | --- | --- | --- |
| D1 | Indexed patient and vaccination records, consent state | SQLite indexer database | Serve patient queries, verification, and consent enforcement | Backend service account; operators with database access | Until patient deletion request or account closure, subject to legal retention | Deletion is a hard delete of the patient row plus dependent vaccination rows in a single transaction. Consent history rows are pseudonymized rather than deleted (see A2). Backups retain copies until they expire (see K1). | Application operator (self-hosted backend) |

**Notes**

- The indexer database is a derived index of on-chain state plus off-chain patient metadata. Deleting a row does **not** remove the corresponding on-chain data (see C1).
- Deletion must be executed through the documented procedure and recorded in the audit log (L2).

### 2.5 Backups

| ID | Data | Location | Purpose | Access | Retention | Deletion constraints | Processor |
| --- | --- | --- | --- | --- | --- | --- | --- |
| K1 | Full database snapshots | `backup/backup.sh` output | Disaster recovery and restore testing | Operations roles with backup access | Rolling backup window per backup policy; expired backups are deleted automatically | A patient deletion request cannot reach into existing backups. Deleted records persist in backups until the backup expires. Restores must re-apply pending deletion requests — see `docs/restore_procedure.md`. | Application operator (self-hosted backend) |

**Notes**

- `backup/backup.sh` must write to an access-controlled location and must not include plaintext credentials.
- `docs/restore_procedure.md` must be followed after any restore so that deletion requests processed after the backup timestamp are re-applied before the service returns to production.

### 2.6 Public chain state

| ID | Data | Location | Purpose | Access | Retention | Deletion constraints | Processor |
| --- | --- | --- | --- | --- | --- | --- | --- |
| C1 | Vaccination record commitments and verification anchors | `contracts/src/storage.rs` | Provide tamper-evident, independently verifiable proof that a record existed and was attested | Public — anyone can read chain state | Permanent; governed by the chain, not by this application | **Cannot be deleted.** On-chain data is immutable and public. Only pseudonymous commitments/hashes are written; raw PII must never be written to chain state. | Public blockchain network (decentralized; no single processor) |

**Notes**

- `contracts/src/storage.rs` must only store commitments (hashes) and non-identifying metadata. Any change that would write raw patient identifiers on-chain is a blocking privacy defect.
- Because on-chain data is permanent, the privacy policy must disclose this clearly and consent must be obtained before any on-chain write (see A2).

---

## 3. Data-Flow Summary

```
Patient browser
  ├─ localStorage (B1: consent state)
  ├─ in-memory cache (B2: vaccination records)
  └─ redact.js (B3: display-only masking)
        │  HTTPS
        ▼
Backend API
  ├─ patient.js  (A1) ──► SQLite indexer DB (D1)
  ├─ consent.js  (A2) ──► SQLite indexer DB (D1)
  └─ verify.js   (A3) ──► reads chain state (C1)
        │
        ├─► logger.js   (L1: redacted operational logs)
        └─► auditLog.js (L2: pseudonymous audit trail)

SQLite indexer DB (D1)
  └─► backup.sh (K1: snapshots, restore via restore_procedure.md)

Public chain (C1)
  └─► permanent, public, non-deletable commitments
```

---

## 4. Deletion Constraints and Patient Rights

| Constraint | Affected flows | Handling |
| --- | --- | --- |
| Immutable public chain state | C1 | Disclosed in the privacy policy; consent required before on-chain write. Deletion requests cannot remove on-chain commitments. |
| Audit and legal retention | L2, A2 | Consent history and audit entries are retained and pseudonymized rather than deleted. |
| Backup copies | K1 | Deleted records persist until backup expiry. Restore procedure re-applies pending deletions. |
| Browser-local state | B1, B2 | Patient-controlled; cleared via browser settings or consent revocation. |
| Derived index | D1 | Hard-deleted in a transaction; recorded in the audit log. |

**Deletion request workflow (summary)**

1. Patient submits a deletion request through the documented channel.
2. Backend hard-deletes the patient row and dependent vaccination rows from D1 in a single transaction.
3. Consent history (A2) and audit entries (L2) are pseudonymized.
4. The deletion is recorded in the audit log (L2).
5. The request is queued so that `docs/restore_procedure.md` re-applies it after any backup restore.
6. The patient is informed that on-chain commitments (C1) and unexpired backups (K1) cannot be deleted immediately.

---

## 5. Cross-References

- **Privacy policy:** [docs/privacy-policy.md](./privacy-policy.md) — authoritative statement of purposes, legal bases, retention periods, and patient rights. Where this map and the privacy policy differ, the privacy policy governs and this map must be updated.
- **Threat model:** [docs/security/threat-model.md](./security/threat-model.md) — threats and mitigations for each surface listed above (e.g., PII leakage via logs, unauthorized database access, on-chain deanonymization).
- **Restore procedure:** [docs/restore_procedure.md](./restore_procedure.md) — steps to re-apply deletion requests after a backup restore.

---

## 6. Stakeholder Review and Sign-Off

This map must be reviewed and approved by privacy and legal stakeholders **before production rollout**. Any change to a data flow, storage location, retention period, or processor requires re-review.

### Review checklist

- [ ] Data inventory (§2) is complete and matches the deployed code paths.
- [ ] Purposes are consistent with `docs/privacy-policy.md`.
- [ ] Retention periods are defined and enforceable for every flow.
- [ ] Deletion constraints (§4) are disclosed to patients and reflected in the deletion workflow.
- [ ] On-chain writes (C1) contain only pseudonymous commitments; no raw PII.
- [ ] Logs (L1, L2) are redacted/pseudonymized as described.
- [ ] Backups (K1) are access-controlled and the restore procedure re-applies deletions.
- [ ] Threat model (`docs/security/threat-model.md`) covers each surface.

### Sign-off

| Role | Name | Decision | Date | Notes |
| --- | --- | --- | --- | --- |
| Privacy Lead | | ☐ Approved ☐ Changes requested | | |
| Legal Counsel | | ☐ Approved ☐ Changes requested | | |
| Security Lead | | ☐ Approved ☐ Changes requested | | |
| Engineering Lead | | ☐ Approved ☐ Changes requested | | |

**Production rollout gate:** Production deployment is blocked until all four sign-offs above are recorded as **Approved**.

---

## 7. Change Log

| Date | Change | Author |
| --- | --- | --- |
| — | Initial draft created for backlog item #146 | Engineering |