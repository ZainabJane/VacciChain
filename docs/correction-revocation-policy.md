# Correction and Revocation Policy

**Document owner:** Product & Privacy
**Status:** Active
**Related backlog item:** #224 (dependencies: #79, #142)
**Applies to:** All vaccination records issued, stored, or verified through the platform

---

## 1. Purpose and scope

This policy establishes an accountable workflow for correcting mistaken, incomplete, or disputed vaccination records, and for revoking records that should no longer be relied upon.

It defines:

- **Who** may request, approve, and execute a correction or revocation.
- **What** evidence and approvals are required before a change is made.
- **How** every change is audited and communicated.
- **The limits** of editing records that are immutable once written on-chain.

This policy covers all record states: draft, issued, verified, superseded, and revoked. It does not cover clinical decisions about whether a person should be vaccinated; those remain with licensed clinicians and public health authorities.

---

## 2. Guiding principles

1. **Immutability is a feature, not an obstacle.** Once a record is anchored on-chain, its original content cannot be altered or deleted. Corrections are expressed as *new* records that supersede the old one; revocations are expressed as a revocation event that references the original record. The history is always preserved.
2. **Accountability over deletion.** Every correction and revocation is attributable to a named actor, a reason code, and an approval decision. Nothing is silently changed.
3. **Least privilege.** The person who requests a change is never the sole approver or executor of that change.
4. **Patient dignity and transparency.** Patients are informed of changes to their records and can see the full history of corrections and revocations affecting them.
5. **No false reassurance.** A revoked or superseded record must never be presented to a verifier as currently valid.

---

## 3. Roles and responsibilities

| Role | Who fills it | May request | May approve | May execute |
| --- | --- | --- | --- | --- |
| **Patient / Record subject** | The vaccinated individual or their legal guardian / authorised representative | Yes (own record) | No | No |
| **Issuing clinician** | The licensed clinician who administered or documented the vaccination | Yes | Yes (for records they issued) | Yes (for records they issued, within their scope) |
| **Issuer organisation administrator** | Designated administrator at the clinic, pharmacy, or health authority that issued the record | Yes | Yes (for records issued by their organisation) | Yes |
| **Correction reviewer** | Trained staff member in the platform's Trust & Safety / Records Operations team | No (unless also an issuer) | Yes (second-level approval) | No |
| **Records Operations executor** | Trained operator in Records Operations | No | No | Yes (executes approved changes only) |
| **Privacy Officer** | Designated privacy lead | Yes | Yes (mandatory for privacy-sensitive cases) | No |
| **Security Administrator** | Platform security lead | Yes | Yes (for compromise/fraud cases) | Yes (emergency revocation only) |

**Separation of duties:** For every correction or revocation, the requester, approver, and executor must be three distinct people, except in the emergency revocation path described in §6.4, where the Security Administrator may execute immediately and the Privacy Officer reviews within 24 hours.

---

## 4. What can and cannot be changed

### 4.1 Immutable on-chain records

Once a record is anchored on-chain, the following are **permanently fixed** and cannot be edited, overwritten, or deleted:

- The record identifier and its cryptographic hash.
- The issuer identity and signature.
- The vaccination details as originally attested (vaccine, dose, date, lot, administering site).
- The timestamp of anchoring.

Any attempt to "edit" an on-chain record is technically impossible by design. The platform will never present an edited view of an anchored record as if it were the original.

### 4.2 Permitted operations

The only permitted ways to change the effective status of an anchored record are:

| Operation | Effect | Original record |
| --- | --- | --- |
| **Supersede (correction)** | A new corrected record is issued and linked to the original as its predecessor. Verifiers see the corrected record as current and the original as superseded. | Retained, marked `superseded`, visible in history. |
| **Revoke** | A revocation event is anchored referencing the original record. Verifiers see the record as revoked and must not rely on it. | Retained, marked `revoked`, visible in history. |
| **Annotate** | A non-authoritative note is attached (e.g., "patient disputes dose date"). Does not change validity. | Unchanged. |

### 4.3 Off-chain metadata

Off-chain metadata (e.g., contact details, display preferences, notification settings) may be corrected directly through the standard profile workflow, subject to the same audit logging requirements in §7. Off-chain metadata never alters the anchored record.

---

## 5. Correction workflow

A **correction** is used when a record is inaccurate or incomplete but the underlying vaccination event is believed to have occurred (e.g., wrong dose number, transposed date, misspelled name, missing lot number).

### 5.1 Request

Any of the following may submit a correction request:

- The patient or their authorised representative.
- The issuing clinician or issuer organisation administrator.
- A Correction Reviewer acting on a patient support ticket.
- The Privacy Officer.

The request must include:

- The record identifier being corrected.
- A reason code from the controlled list (§8).
- A description of the error and the proposed correction.
- Supporting evidence where available (e.g., clinic notes, immunisation register extract, patient statement).

### 5.2 Triage

Records Operations triages within **2 business days** and assigns a priority:

- **Standard:** 10 business days to decision.
- **Expedited:** 3 business days, where the error materially affects travel, employment, or access to services.
- **Urgent:** 24 hours, where a patient is at risk of harm or a legal deadline applies.

### 5.3 Approval

| Correction type | Required approver(s) |
| --- | --- |
| Minor data entry error (name spelling, date format, lot number) | Issuer organisation administrator **or** Correction Reviewer |
| Dose number, vaccine type, or date change | Issuing clinician **and** Correction Reviewer |
| Change that alters a record from invalid to valid (e.g., adding a missing dose) | Issuing clinician **and** Correction Reviewer **and** Privacy Officer |
| Any correction to a record already superseded or revoked | Correction Reviewer **and** Privacy Officer |

Approvers must record a decision (`approved`, `rejected`, `needs more information`) with a rationale. Rejections must state the reason and the appeal path.

### 5.4 Execution

Only a **Records Operations executor** (or the issuing clinician for their own records) may execute an approved correction. Execution:

1. Creates a new record with the corrected data.
2. Anchors the new record on-chain.
3. Links the new record to the original as `supersedes`.
4. Marks the original `superseded` with a pointer to the replacement.
5. Notifies the patient and the original issuer.

The original record is never modified or removed.

---

## 6. Revocation workflow

A **revocation** is used when a record should no longer be relied upon — for example, it was issued in error, the vaccination did not occur, the record was fraudulently obtained, or the issuer's authority is withdrawn.

### 6.1 Request

Revocation may be requested by the patient, the issuing clinician, the issuer organisation administrator, the Privacy Officer, or the Security Administrator. Requests must state the reason code and supporting evidence.

### 6.2 Approval

| Revocation reason | Required approver(s) |
| --- | --- |
| Issued in error / data entry error | Issuer organisation administrator **and** Correction Reviewer |
| Vaccination did not occur | Issuing clinician **and** Correction Reviewer **and** Privacy Officer |
| Suspected fraud or forgery | Security Administrator **and** Privacy Officer |
| Issuer authority withdrawn | Privacy Officer **and** Security Administrator |
| Patient request (right to withdraw consent, where applicable) | Privacy Officer |

### 6.3 Execution

Execution anchors a revocation event referencing the original record, marks the record `revoked`, and notifies the patient and issuer. Revoked records remain visible in history with a clear revoked status and must never be presented as valid.

### 6.4 Emergency revocation

Where there is an imminent risk of harm or active fraud, the Security Administrator may execute a revocation immediately without prior approval. The Privacy Officer must review within **24 hours** and either ratify or reverse the action (a reversal is itself a new anchored event; the revocation event is never deleted). The incident is logged in the security incident register.

---

## 7. Audit trail and recordkeeping

Every request, decision, and execution is recorded in an append-only audit log that captures:

- Timestamp (UTC) and actor identity (authenticated user ID and role).
- Action type (`request`, `triage`, `approve`, `reject`, `execute`, `notify`).
- Record identifier(s) affected and the on-chain transaction reference.
- Reason code and free-text rationale.
- Evidence references (stored securely, access-controlled).
- Approval chain, including any conflicts of interest declared.

Audit entries are retained for the lifetime of the record and for a minimum of **7 years** after the last event, or longer where local law requires. Audit logs are immutable and access is restricted to Records Operations, Privacy, Security, and authorised auditors.

Patients may request a copy of the audit history for their own records through the standard privacy request process.

---

## 8. Reason codes

A controlled list of reason codes is maintained by Product & Privacy and used in all requests:

- `DATA_ENTRY_ERROR` — typographical or transcription error.
- `WRONG_DOSE_NUMBER` — incorrect dose sequence.
- `WRONG_DATE` — incorrect administration date.
- `WRONG_VACCINE` — incorrect vaccine product recorded.
- `MISSING_DOSE` — a dose that occurred was not recorded.
- `DUPLICATE_RECORD` — the same vaccination recorded more than once.
- `ISSUED_IN_ERROR` — record created without a corresponding vaccination.
- `VACCINATION_DID_NOT_OCCUR` — asserted that the event did not happen.
- `SUSPECTED_FRAUD` — suspected forged or fraudulent record.
- `ISSUER_AUTHORITY_WITHDRAWN` — issuer no longer authorised.
- `PATIENT_REQUEST` — patient-initiated correction or withdrawal.
- `OTHER` — requires free-text explanation and Privacy Officer review.

---

## 9. Patient guidance

This section is written for patients and is reproduced in the patient help centre.

### 9.1 What you can ask for

You can ask us to **correct** a record if something in it is wrong or missing, and to **revoke** a record if it should not be relied upon. You can do this yourself, or ask your clinician or the organisation that issued the record to do it for you.

### 9.2 What happens to the original record

Vaccination records are stored in a way that makes them **tamper-evident and permanent**. Once a record is written, it cannot be edited or deleted — not by us, not by your clinician, and not by you. This is deliberate: it means nobody can quietly change your vaccination history.

Instead, when a correction is approved, we create a **new, corrected record** and mark the old one as **superseded**, with a link to the new one. When a revocation is approved, we add a **revocation notice** to the record. In both cases, the original record and the full history remain visible.

### 9.3 What verifiers see

Verifiers (such as employers, airlines, or border officials) see the **current** status of your record. A superseded record is shown as superseded and points to the corrected version. A revoked record is shown as revoked and must not be relied upon.

### 9.4 How long it takes

We aim to decide standard correction requests within 10 business days, expedited requests within 3 business days, and urgent requests within 24 hours. You will be told the outcome and the reason for any rejection, and you can appeal.

### 9.5 Your rights

You can ask for a copy of the history of changes to your records. You can also contact our Privacy Officer with any concern about how a correction or revocation was handled.

---

## 10. Issuer guidance

This section is written for clinicians, pharmacies, and health authorities that issue records.

### 10.1 Your responsibilities

As an issuer you are accountable for the accuracy of the records you issue. You may request corrections and revocations for records you issued, and you may approve and execute corrections within your scope (see §3 and §5.3).

### 10.2 What you cannot do

You cannot edit or delete a record once it has been anchored on-chain. If you discover an error, submit a correction request; the platform will create a superseding record. If a record should not be relied upon, submit a revocation request.

### 10.3 Evidence and auditability

Every correction and revocation you request, approve, or execute is logged against your identity and organisation. Approvals require a rationale. Do not approve your own requests — the platform enforces separation of duties.

### 10.4 Fraud and compromise

If you suspect a record has been forged or your issuing credentials have been compromised, contact the Security Administrator immediately. Emergency revocation is available under §6.4.

---

## 11. Appeals and disputes

A patient or issuer who disagrees with a decision may appeal within **30 days** to the Privacy Officer, who will review the decision and the audit trail. The appeal decision is final within the platform and is recorded in the audit log. Patients retain all statutory rights to complain to their data protection authority.

---

## 12. Review and change control

This policy is reviewed at least annually by Product & Privacy, and whenever there is a material change to the record model, the on-chain anchoring mechanism, or applicable law. Changes are versioned and communicated to issuers and published in the patient help centre.

| Version | Date | Author | Summary |
| --- | --- | --- | --- |
| 1.0 | — | Product & Privacy | Initial policy for backlog item #224. |