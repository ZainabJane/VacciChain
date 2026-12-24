# Vaccination record schema (v1)

Defined in `backend/src/schemas/vaccinationRecord.js`. Canonical names follow the contract's `VaccinationRecord`.

> **Authoritative field reference:** [`docs/data-dictionary.md`](./data-dictionary.md) is the source of truth for cross-layer field mappings (API, database, contract, event, UI), units, accepted values, optionality, and semantics. This document describes the v1 record shape and its evolution rules; where the two differ, the data dictionary wins and this table should be updated to match.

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

## Governed vaccine vocabulary (backlog #233)

Vaccine naming and dose descriptions are currently free text, which produces inconsistent
records across issuers. This section defines the controlled-list strategy that replaces free
text. **No stored record may be changed until the API, frontend, and contract compatibility
approach below is reviewed and approved.**

### Strategy: versioned code list with localized display names

- **Codes, not names, are authoritative.** Each vaccine is identified by a stable,
  case-insensitive code from a governed list (for example `COVID19-MRNA`, `MMR`, `TDP`).
  Codes are opaque identifiers: they are never reused and never re-pointed to a different
  product.
- **Display names are localized data, not identifiers.** Each code carries a default
  English display name plus optional per-locale translations (`en`, `es`, `fr`, ...).
  Clients render the display name for the requested locale and fall back to English when a
  translation is missing. Display names may be corrected without changing the code.
- **The list is versioned.** The vocabulary has a monotonically increasing
  `vocabulary_version` (e.g. `2024-01`). Every code entry records the version in which it
  was introduced and, if retired, the version in which it was retired. Retired codes stay
  resolvable forever so historical records remain readable.
- **Governance.** Additions, corrections, and retirements go through a reviewed change to
  the vocabulary file; the version is bumped on every change. The vocabulary is published
  as a static, cacheable artifact served by the API and bundled with the frontend.

### Supported vaccine metadata

A vaccine entry in the vocabulary contains:

| Field | Required | Notes |
| --- | --- | --- |
| `code` | yes | Stable identifier, uppercase ASCII with `-` separators |
| `display_name` | yes | Default English name |
| `localized_names` | no | Map of locale tag to display name |
| `dose_series` | no | Default number of doses in a primary series, if applicable |
| `introduced_in` | yes | Vocabulary version that added the code |
| `retired_in` | no | Vocabulary version that retired the code |
| `aliases` | no | Legacy free-text names mapped to this code (see migration) |

Records may carry the following optional metadata alongside `vaccine_name`:

- `vaccine_code` — code from the vocabulary (preferred over free text).
- `vaccine_vocabulary_version` — version of the vocabulary used to resolve the code.
- `dose_number` / `dose_series` — integers, `1 <= dose_number <= dose_series`.
- `dose_description` — short controlled text (e.g. `primary-series`, `booster`) drawn from
  a fixed enum; free-text dose notes are not accepted in new records.

### Dose description rules

- `dose_number` and `dose_series` are positive integers; `dose_number` must not exceed
  `dose_series` when both are present.
- `dose_description`, when present, must be one of the controlled values
  (`primary-series`, `booster`, `additional-dose`). Unknown values are rejected on write
  and preserved as-is on read for legacy records.
- If `vaccine_code` is present and the vocabulary entry defines `dose_series`, a missing
  `dose_series` is filled from the vocabulary on read; the stored value is not rewritten.

### Backward-compatible API, frontend, and contract approach

**Version negotiation.** The API accepts an optional `X-Vaccine-Vocabulary-Version` header
(or `vocabulary_version` query parameter). Responses include the vocabulary version used
to resolve codes. Clients that omit the header receive the latest version. Unknown or
future versions are rejected with `400` and a list of supported versions.

**Validation.** On write, if `vaccine_code` is supplied it must exist in the requested
vocabulary version and must not be retired in that version. If only `vaccine_name` is
supplied, the API attempts to resolve it against the vocabulary's `aliases` and display
names; an unresolved name is accepted for v1 compatibility but flagged in the response
(`unresolved_vaccine_name: true`) so issuers can migrate. New records should send
`vaccine_code`; free-text-only writes may be deprecated in a future schema version.

**Mapping legacy free-text names to codes.** A read-time resolver maps known legacy names
and aliases to codes without modifying stored records. Unmapped names are returned
unchanged with `vaccine_code: null`. The mapping table is part of the versioned vocabulary
and is append-only.

**Frontend.** The frontend bundles the vocabulary, renders localized display names, and
falls back to the raw `vaccine_name` when no code resolves. It sends the vocabulary version
it used so the API can resolve consistently. No frontend change is required to read old
records.

**Contract compatibility.** The on-chain `VaccinationRecord` and mint event are unchanged:
`vaccine_name` remains required and `vaccine_code` is an optional off-chain metadata field.
Adding optional fields is backward compatible; removing or re-meaning `vaccine_name`
requires a new schema version beside v1.

**Migration.** Stored records are not rewritten in place. A backfill job may populate
`vaccine_code` and `vaccine_vocabulary_version` for records whose `vaccine_name` resolves
unambiguously, recording the vocabulary version used. Backfill runs only after this
approach is approved and is idempotent and reversible (the original `vaccine_name` is
retained).
## What the schema does and does not guarantee

The schema validates shape and types only. It does not verify the truthfulness of the data it carries:

- **`date_administered`** is an issuer-supplied date string. The contract checks that it is present and formatted as an ISO date; it does not validate that the date is truthful, that it is not in the future, or that it falls within any plausible range.
- **`vaccine_name`** is issuer-supplied text (at most 100 bytes). It is not checked against any vaccine registry or reference list, and the contract does not verify that the named vaccine was actually administered.
- **`issuer`** is the address that signed the mint transaction. The contract records who signed; it does not establish that the signer is a licensed clinician, clinic, or authority.
- **On-chain data is public and pseudonymous.** `patient`, `issuer`, `vaccine_name`, and the other emitted fields are readable by anyone with access to the chain or index. Addresses are pseudonymous identifiers, not anonymous ones: they can be linked across transactions and, if an address is ever associated with a real identity, that link is permanent and public. `date_administered` and `revoked` are not emitted in the mint event, but they remain readable from contract state.
- **Records are tamper-evident, not tamper-proof.** Once written, a record cannot be silently altered without changing on-chain state, but the issuer can still revoke a record, and the accuracy of the original entry depends entirely on the issuer.

The schema is designed to minimize personal data on-chain (no names, birth dates, or contact details), but it does **not** by itself provide anonymity, privacy compliance, or regulatory compliance. Any claim of certification, regulatory approval, or legal compliance must be backed by separate evidence and review; this document makes no such claim.
