# Interoperability Export and Mapping Requirements

**Backlog item:** #234
**Status:** Draft — research / requirements definition
**Dependencies:** #233, #214
**Labels:** `product`, `interoperability`, `research`

> **Important:** This document defines *requirements* for evaluating and eventually implementing mapping to health credential formats. **No standards support is claimed, implied, or advertised** until the conformance tests described in [Section 6](#6-conformance-tests) pass against a released implementation and the results are published. Until then, any export produced by this project must be labelled as a non-conformant, experimental mapping.

---

## 1. Purpose and Scope

This document records the agreed requirements for exporting health credential data in formats that may be consumable by other systems. It covers:

- Which target standards are selected for evaluation, and why.
- The fields required for each target format.
- The trust model (issuance, verification, key material, revocation).
- Conformance tests that must pass before any support claim is made.
- Data-minimization rules that apply to every export path.

**Out of scope for this document:** implementation details, UI design, and any commitment to a release date for conformant export.

---

## 2. Guiding Principles

1. **No premature claims.** Marketing copy, documentation, API responses, and UI must not state or imply conformance to a standard until the corresponding conformance tests pass and results are published.
2. **Data minimization by default.** Exports include the minimum set of fields needed for the stated purpose. Private identifiers are never included by default.
3. **Explicit consent per export.** Every export is user-initiated and scoped to a declared purpose.
4. **Verifiability over compatibility.** A credential that cannot be verified by the relying party is not useful; trust model requirements take precedence over field-level convenience.
5. **Reversible decisions.** Target standards are evaluated behind an abstraction layer so that a standard can be dropped or replaced without breaking stored data.

---

## 3. Target Standards Selection

Stakeholders (product, engineering, privacy/legal, and at least one external relying-party representative) must confirm the final selection. The following are the **proposed** targets for evaluation, ordered by priority.

| Priority | Target | Format family | Rationale | Known gaps / risks |
| --- | --- | --- | --- | --- |
| P0 | **SMART Health Cards: Vaccination & Health Card** (SHC) | JWS-compressed (`shc:/` QR) + FHIR Bundle payload | Widely referenced in health credential discussions; open specification; well-defined trust framework (VCI/issuer keys directory). | Specification is still evolving; relying-party adoption is uneven; requires FHIR modelling work. |
| P1 | **W3C Verifiable Credentials Data Model 2.0** with **OpenID for Verifiable Credential Issuance (OID4VCI)** and **OpenID for Verifiable Presentations (OID4VP)** | JSON-LD / JWT VC | Broad ecosystem; supports selective disclosure and holder binding. | Multiple profiles in flight; JSON-LD context hosting and caching concerns; signature suite choice not final. |
| P2 | **EU Digital COVID Certificate (DCC) / EU Digital Identity Wallet** health credential profile | CBOR / COSE signed payload | Relevant for EU-based relying parties. | Regulatory scope is region-specific; schema is domain-specific; long-term status uncertain. |
| P3 | **HL7 FHIR `Immunization` / `Patient` resources** (as a payload, not a credential) | FHIR R4 JSON | Useful as an internal interchange format and as the payload inside SHC. | Not a credential format on its own; no trust model. |

**Decision rule:** A target moves from "evaluated" to "implemented" only when (a) the specification version is pinned, (b) the required-field list in [Section 4](#4-required-fields) is complete, (c) the trust model in [Section 5](#5-trust-model) is satisfied, and (d) the conformance tests in [Section 6](#6-conformance-tests) pass.

**Explicit non-goals:** We do not claim support for any standard listed above at the time of writing. We do not claim compatibility with any proprietary or closed credential format.

---

## 4. Required Fields

Field requirements are defined per target. The **core field set** below is the minimum that any export must be able to produce; target-specific mappings extend it.

### 4.1 Core field set (all targets)

| Field | Description | Required | Notes |
| --- | --- | --- | --- |
| `credential_id` | Opaque, non-identifying identifier for the credential instance | Yes | Must not encode personal data. |
| `issuer` | Identifier of the issuing organization | Yes | Must resolve to a verifiable issuer identity (see Section 5). |
| `issuance_date` | Date the credential was issued | Yes | ISO 8601. |
| `expiration_date` | Date the credential expires | Yes | ISO 8601. |
| `subject_reference` | Pseudonymous reference to the subject | Yes | See Section 7 — never a raw national ID, email, or phone number by default. |
| `credential_type` | Type of health credential (e.g., vaccination, test result) | Yes | Controlled vocabulary per target. |
| `status` | Revocation / validity status reference | Yes | Must be checkable without revealing subject identity. |
| `schema_version` | Version of the mapping schema used | Yes | Enables forward/backward compatibility handling. |

### 4.2 Target-specific required fields

**SMART Health Cards (P0)**
- FHIR `Bundle` (type `collection`) containing at minimum `Patient` and `Immunization` (or `Observation` for test results).
- `Patient` must include only the minimum demographics required by the SHC specification; `identifier` entries are omitted unless explicitly consented to.
- `Immunization.vaccineCode` using an agreed code system (e.g., CVX or SNOMED CT) with the code system URI recorded.
- `Immunization.occurrenceDateTime` and `Immunization.lotNumber` where available.
- JWS header must include `zip` and `alg` per the SHC specification; issuer key must be discoverable via the SHC trust framework.

**W3C VC 2.0 + OID4VCI/OID4VP (P1)**
- `@context` pinned to a specific, hosted context version.
- `type` array including `VerifiableCredential` and the health credential type.
- `credentialSubject` containing the core field set mapped to agreed property names.
- `credentialStatus` pointing to a status list credential.
- `proof` / `credentialSignature` using an agreed signature suite (to be selected; see Section 5.3).
- Holder binding via `cnf` / key binding where the profile requires it.

**EU DCC profile (P2)**
- CBOR map with the fields defined by the applicable EU schema version, pinned by version number.
- COSE signature with the EU trust-list key identifier.
- No fields beyond those defined by the schema.

**FHIR R4 payload (P3)**
- `Patient`, `Immunization` / `Observation`, and `Organization` resources.
- `meta.profile` set to the agreed profile URL.
- No `identifier` values unless explicitly consented to.

### 4.3 Field-level rules

- Every field must have a documented source in the internal data model. Fields with no source are not exported.
- Free-text fields are not exported unless the target schema requires them; when required, they are truncated to the schema maximum and stripped of control characters.
- Dates are exported at the precision required by the target; no finer precision is added.

---

## 5. Trust Model

### 5.1 Issuance

- Credentials are signed by an issuer key held in a managed key store. Private keys never leave the key store.
- Each issuer key is associated with a published issuer identity (organization name, contact, and key discovery URL).
- Key rotation is supported; old keys remain published for verification until all credentials signed with them have expired.

### 5.2 Verification

- Relying parties verify signatures using published issuer keys, not shared secrets.
- Revocation / status is checked via the target's status mechanism (e.g., status list credential, EU trust list) and must not require revealing the subject's identity to the status endpoint.
- Verification failures must be distinguishable: invalid signature, expired credential, revoked credential, unknown issuer.

### 5.3 Signature suites and algorithms

- Only algorithms on an approved list are permitted (currently: ES256, EdDSA). Symmetric algorithms and `none` are rejected.
- The signature suite for W3C VC is **not yet selected**; selection is a blocking prerequisite for P1 implementation.
- Algorithm identifiers are validated against the approved list at both issuance and verification time.

### 5.4 Trust anchors

- Issuer trust anchors are published at a stable, documented URL with a versioned format.
- Trust anchor updates are signed and auditable.
- Relying parties must be able to pin a trust anchor version.

### 5.5 Threat considerations

- Replay of a credential to a different relying party is mitigated by holder binding where the target supports it; where it does not, this limitation is documented for relying parties.
- Credential stuffing and enumeration are mitigated by opaque credential identifiers and rate-limited status endpoints.

---

## 6. Conformance Tests

No support claim may be made until **all** of the following pass for a given target and the results are published in the repository.

### 6.1 Required test categories

1. **Schema validation** — exported payload validates against the pinned schema / profile for the target.
2. **Signature verification** — an independent verifier (not our own code path) verifies the signature using only published trust material.
3. **Round-trip** — export → verify → decode produces the expected core field set with no added or lost required fields.
4. **Negative tests** — tampered payload, wrong key, expired credential, revoked credential, and unknown issuer are all rejected with the correct error classification.
5. **Status / revocation** — a revoked credential is rejected; status check does not leak subject identity.
6. **Data minimization** — automated check that no private identifier field appears in the export unless the consent flag for that field is set.
7. **Interoperability smoke test** — at least one external, independently maintained verifier or validator accepts the output (where such a tool exists for the target).

### 6.2 Test evidence

- Test fixtures are checked into the repository under `test/fixtures/interop/<target>/`.
- Results are recorded in `docs/interop-conformance-results.md` with the date, specification version, and tool versions used.
- A target's status in [Section 3](#3-target-standards-selection) is updated only after results are merged.

### 6.3 Claim gating

The following artefacts must not mention a standard as "supported" until Section 6.1 passes:

- README and user-facing documentation
- API response metadata and headers
- UI labels and export dialogs
- Release notes

Permitted wording before conformance: *"experimental export format, not yet conformant to <standard>"*.

---

## 7. Data Minimization Rules

These rules apply to **every** export path, including debug and admin paths.

1. **No private identifiers by default.** National ID numbers, passport numbers, driver's licence numbers, email addresses, phone numbers, full residential addresses, and precise dates of birth are excluded unless the user explicitly opts in for a specific export and the target schema requires the field.
2. **Pseudonymous subject reference.** The default subject reference is a salted hash of an internal subject ID, scoped per issuer and rotated per credential. The salt is not exported.
3. **Minimum demographics.** Where a target requires a name or date of birth, export the coarsest form the schema permits (e.g., year of birth rather than full date, if allowed).
4. **No free-text leakage.** Free-text fields are not exported unless required; when required, they are reviewed for embedded identifiers before export.
5. **Purpose binding.** Each export records the declared purpose and the relying party (if known). Exports without a declared purpose are not permitted.
6. **No silent inclusion.** Adding a field to an export requires a corresponding update to this document and a passing data-minimization test.
7. **Auditability.** Export events are logged with the credential ID, purpose, and field set — never with the exported field values.
8. **Revocation of exports.** Users can revoke an exported credential; revocation is reflected in the status mechanism for targets that support it.

---

## 8. Open Questions

| # | Question | Owner | Blocking |
| --- | --- | --- | --- |
| 1 | Which W3C VC signature suite and JSON-LD context hosting strategy will be used? | Engineering | P1 implementation |
| 2 | Which external relying parties will participate in the interoperability smoke test? | Product | Conformance claim |
| 3 | Is the EU DCC profile still in scope given regulatory changes? | Product / Legal | P2 implementation |
| 4 | What is the retention period for export audit logs? | Privacy / Legal | Implementation |
| 5 | How will holder binding be represented for targets that do not natively support it? | Engineering | P1 implementation |

---

## 9. Change Log

| Date | Change | Author |
| --- | --- | --- |
| — | Initial draft created for backlog item #234 | — |