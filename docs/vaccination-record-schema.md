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

## What the schema does and does not guarantee

The schema validates shape and types only. It does not verify the truthfulness of the data it carries:

- **`date_administered`** is an issuer-supplied date string. The contract checks that it is present and formatted as an ISO date; it does not validate that the date is truthful, that it is not in the future, or that it falls within any plausible range.
- **`vaccine_name`** is issuer-supplied text (at most 100 bytes). It is not checked against any vaccine registry or reference list, and the contract does not verify that the named vaccine was actually administered.
- **`issuer`** is the address that signed the mint transaction. The contract records who signed; it does not establish that the signer is a licensed clinician, clinic, or authority.
- **On-chain data is public and pseudonymous.** `patient`, `issuer`, `vaccine_name`, and the other emitted fields are readable by anyone with access to the chain or index. Addresses are pseudonymous identifiers, not anonymous ones: they can be linked across transactions and, if an address is ever associated with a real identity, that link is permanent and public. `date_administered` and `revoked` are not emitted in the mint event, but they remain readable from contract state.
- **Records are tamper-evident, not tamper-proof.** Once written, a record cannot be silently altered without changing on-chain state, but the issuer can still revoke a record, and the accuracy of the original entry depends entirely on the issuer.

The schema is designed to minimize personal data on-chain (no names, birth dates, or contact details), but it does **not** by itself provide anonymity, privacy compliance, or regulatory compliance. Any claim of certification, regulatory approval, or legal compliance must be backed by separate evidence and review; this document makes no such claim.