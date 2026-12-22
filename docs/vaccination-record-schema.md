# Vaccination record schema (v1)

Defined in `backend/src/schemas/vaccinationRecord.js`. Canonical names follow the contract's `VaccinationRecord`.

| Field | Issue request | Contract / API record | Indexed mint event |
| --- | --- | --- | --- |
| `schema_version` | optional, must be 1 | required; absent in old records, read as 1 | added on write or read |
| `token_id` | rejected | required; u64 as a string | event topic, not in payload |
| `patient` | required, as `patient_address` | required | required |
| `vaccine_name` | required, at most 100 bytes | required | required |
| `date_administered` | required, ISO date | required | not emitted |
| `issuer` | from signer | required | required |
| `timestamp` | rejected | nullable for old records | optional |
| `revoked` | rejected | defaults to `false` | not emitted |
| `dose_number`, `dose_series` | optional, number <= series | nullable | not emitted |
| `lot_number`, `tx_hash` | rejected | legacy, kept if present | legacy |

Legacy names read as aliases: `patient_address`, `issuer_address`, `tokenId`.
Old index rows with positional keys (`"0"`–`"3"`) are mapped on read.

To evolve: add a new version beside v1 and map old versions forward; never change v1's meaning.

## Immutability and corrections

Records are **immutable**. Once a record is minted, its fields (`patient`, `vaccine_name`, `date_administered`, `issuer`, `dose_number`, `dose_series`) cannot be edited in place, and the record is never deleted. This is a deliberate property of the design: a vaccination record is an attestation by an issuer at a point in time, and rewriting it would erase who attested to what and when.

Mistaken or incomplete records are therefore handled through **revocation and supersession**, not editing:

- **Revocation** sets `revoked` to `true` on the existing record. The record remains readable and its history remains intact; it is simply marked as no longer valid. Revocation is the only supported way to withdraw a record.
- **Supersession** issues a new record that corrects or completes the original (for example, a corrected `date_administered` or a filled-in `lot_number`). The new record is linked to the superseded one through the audit history rather than by mutating the original. Both records remain on chain; consumers are expected to treat the superseding record as authoritative and the superseded record as historical.
- **Audit history** is the ordered set of mint, revocation, and supersession events for a record and its lineage. It is append-only and is the source of truth for "what happened to this record". Any correction path must preserve it; no operation may remove or rewrite prior events.

### Who may request, approve, and execute corrections

- **Request:** the patient named in the record, or the issuer that minted it, may request a correction or revocation. Requests are recorded with the requester's identity and the reason.
- **Approve:** a correction or revocation requires approval by an accountable party other than the requester — for revocations initiated by a patient, the issuing organization; for issuer-initiated corrections, the patient (or their authorized representative) where the correction changes patient-identifying or clinical content. Approval is recorded in the audit history.
- **Execute:** only the issuer (or an operator acting on the issuer's behalf under the issuer's authority) may execute the on-chain revocation or mint the superseding record. Patients cannot execute writes against issuer-attested records; they can only request and approve.

The full policy, including escalation and dispute handling, lives with the product policy documentation; this schema note records the invariants the data model must uphold: records are immutable, corrections are additive (revocation and supersession), and every correction leaves an auditable trail.

### Guidance for patients and issuers

- **Patients:** you cannot edit a record once it is issued. If a record is wrong or incomplete, request a correction from the issuer; the issuer will revoke the incorrect record and issue a corrected one. Both the original and the correction remain visible in your record's history, so anyone verifying your record can see what changed and why. Revocation does not delete your data.
- **Issuers:** you cannot silently change a record you have already minted. To fix a mistake, revoke the record and mint a superseding one, recording the reason. Expect the original to remain visible forever; do not mint records you would not be comfortable seeing in a permanent audit log. Never put private identifiers in fields that are emitted to the index or event log.

## Interoperability mapping notes

This section records **research notes only**. It does not claim conformance with, or support for, any external health credential standard. No mapping is implemented, and nothing in this schema should be read as a statement that the system produces or consumes a standard-compliant credential.

Candidate target formats under evaluation include SMART Health Cards and related verifiable-credential profiles. Evaluation is tracked in the interoperability backlog; target standards, required fields, trust model, and conformance tests are to be selected by stakeholders before any mapping work begins.

Constraints any future mapping must satisfy:

- **Data minimization:** map only the fields required by the target format. Do not add fields to the canonical record to satisfy a mapping; derive them at export time.
- **No private identifiers by default:** exports must not include patient-identifying or private identifiers (for example, full legal name, date of birth, national identifiers, or contact details) unless the patient explicitly opts in for that export. Default exports carry only the minimum needed for verification.
- **Trust model alignment:** any mapping must state how issuer trust is established in the target format and how it relates to the on-chain issuer identity; do not assume the two are equivalent.
- **Conformance:** a mapping is not "supported" until conformance tests against the selected standard pass and are checked in. Until then, documentation must describe the mapping as experimental or planned.
- **Immutability:** exports are snapshots. A mapping must not imply that an exported credential can be updated; corrections are reflected only by re-exporting from the current record state and audit history.

To evolve: add a new version beside v1 and map old versions forward; never change v1's meaning.