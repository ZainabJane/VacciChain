# Privacy Impact Assessment: Immutable Vaccination Records

| Field | Value |
| --- | --- |
| Document ID | PIA-215 |
| Backlog item | #215 — Add privacy impact assessment for immutable records |
| Status | Draft — pending product and legal approval |
| Priority | Critical |
| Dependencies | #76 (wallet identity model), #214 (on-chain record schema) |
| Owners | Security, Privacy, Legal, Product |
| Review cadence | Re-assess on any change to on-chain schema, wallet model, or retention policy |

---

## 1. Purpose and scope

This assessment evaluates the privacy risks created by linking wallet addresses to vaccination data on a public ledger. It covers:

- **Linkability** — whether a wallet address can be tied to a person, a vaccination event, or other records.
- **Retention** — how long data persists and whether it can be removed.
- **Consent** — how consent is captured, evidenced, and withdrawn.
- **Erasure limits** — what can and cannot be deleted once written to an immutable ledger.
- **Mitigations** — technical and organizational controls that reduce the above risks.

**In scope:** the on-chain vaccination record schema (#214), the wallet identity model (#76), off-chain storage and APIs that support them, and the operational processes around issuance, verification, and support.

**Out of scope:** clinical accuracy of vaccination data, provider credentialing, and general platform security controls (covered by separate assessments).

---

## 2. Data inventory

| Data element | Location | Personal data? | Notes |
| --- | --- | --- | --- |
| Wallet address (public key) | Public ledger | Yes — pseudonymous identifier | Persists indefinitely; publicly readable |
| Transaction hash / timestamp | Public ledger | Indirect | Enables correlation across records |
| Record type / schema version | Public ledger | No | Minimal on-chain field |
| Commitment / hash of vaccination payload | Public ledger | Indirect | Must be non-reversible; see §5.1 |
| Vaccination payload (vaccine, dose, date, issuer) | Off-chain store | Yes — health data (special category) | Access-controlled; deletable |
| Holder identity (name, DOB, contact) | Off-chain store | Yes — special category | Never written on-chain |
| Consent record | Off-chain store | Yes | Versioned, timestamped, auditable |
| Verification audit logs | Off-chain store | Yes | Retained per policy |

**Principle applied:** the public ledger carries the minimum fields required to prove existence and integrity of a record; all identifying and clinical detail stays off-chain.

---

## 3. Risk analysis

### 3.1 Linkability

**Risk:** A wallet address is a stable pseudonymous identifier. Because ledger data is public and permanent, an observer can:

1. Correlate multiple vaccination records issued to the same wallet (e.g., dose 1 and dose 2), revealing a vaccination history.
2. Correlate a wallet with other on-chain activity (transfers, other credentials, DeFi/NFT activity) to deanonymize the holder.
3. Combine the ledger with off-chain data leaks, provider disclosures, or chain-analytics heuristics to attribute a record to a named individual.
4. Infer sensitive information (e.g., vaccination status, timing, issuer) from metadata alone, even without the payload.

**Likelihood:** High. **Impact:** High (special-category health data; potential discrimination, stigma, or targeting).

**Rating:** Critical.

### 3.2 Retention

**Risk:** On-chain data is replicated across all nodes and cannot be expired. Even if the application deletes its off-chain copy, the wallet address, timestamps, and commitments remain publicly queryable forever. Retention obligations (e.g., data minimization, storage limitation) cannot be fully satisfied for on-chain elements.

**Likelihood:** Certain. **Impact:** Medium–High.

**Rating:** High.

### 3.3 Consent

**Risk:** Consent must be informed, specific, and revocable. Holders may not understand that writing to a public ledger is irreversible and globally visible. If consent is captured only at the application layer, it may not adequately cover the permanence of on-chain data. Withdrawal of consent cannot undo an on-chain write.

**Likelihood:** Medium. **Impact:** High.

**Rating:** High.

### 3.4 Erasure limits

**Risk:** Data-subject erasure requests cannot be fully honored for on-chain data. The organization must be able to demonstrate that:

- Off-chain personal and clinical data is deleted on request.
- On-chain data is limited to non-identifying commitments and pseudonymous addresses.
- The residual on-chain data does not constitute identifiable personal data on its own, or that a documented legal basis supports its retention.

If the commitment or metadata is reversible or linkable to off-chain data that is retained elsewhere, erasure is ineffective.

**Likelihood:** High. **Impact:** High.

**Rating:** Critical.

### 3.5 Additional risks

- **Re-identification via issuer metadata:** issuer identifiers or batch numbers on-chain could narrow a holder to a small cohort.
- **Cross-border transfer:** public ledger replication constitutes transfer to all jurisdictions hosting nodes.
- **Secondary use:** third parties may scrape the ledger for purposes not contemplated at issuance.

---

## 4. Mitigations

### 4.1 Pseudonymization

- Wallet addresses are generated per holder and are not derived from identity attributes.
- **Recommended:** support per-record or per-issuer derived addresses (e.g., stealth addresses or HD-derived sub-addresses) so multiple records cannot be trivially correlated to one wallet.
- Never write names, dates of birth, national IDs, or contact details on-chain.

### 4.2 Off-chain storage

- Store the full vaccination payload, holder identity, and consent records off-chain in an access-controlled store.
- On-chain, store only a salted cryptographic commitment (hash) to the off-chain payload.
- Salt is held off-chain and is unique per record; without the salt the commitment is not reversible.
- Define and enforce a deletion process for off-chain data that renders the commitment unlinkable to any retained data.

### 4.3 Minimal on-chain fields

- Restrict the on-chain schema to: record type, schema version, commitment, issuer public key (or issuer commitment), and timestamp.
- Do not include vaccine name, dose number, date of birth, or free-text fields on-chain.
- Review the schema in #214 against this list before mainnet deployment.

### 4.4 Access controls

- Off-chain payload access requires authenticated, authorized requests; verification is performed by presenting the payload and proving it matches the on-chain commitment.
- Role-based access for issuers, verifiers, and support staff; least privilege; audit logging.
- Verifiers receive only the minimum assertion needed (e.g., "valid vaccination record") rather than the full payload where feasible.

### 4.5 Consent and transparency

- Capture explicit, versioned consent before any on-chain write, clearly stating that the write is permanent and publicly visible.
- Provide a plain-language notice covering linkability, retention, and erasure limits.
- Record consent withdrawal off-chain and delete off-chain data; document that on-chain commitments remain but are non-identifying.
- Provide a data-subject request workflow with defined SLAs.

### 4.6 Operational controls

- Maintain a register of on-chain writes and their off-chain mappings, access-restricted.
- Monitor for scraping or correlation attacks and publish a responsible-disclosure policy.
- Conduct a re-assessment before any schema change or new on-chain field.

---

## 5. Residual risks

After applying the mitigations above, the following residual risks remain:

| ID | Residual risk | Likelihood | Impact | Acceptance owner |
| --- | --- | --- | --- | --- |
| R1 | Wallet address remains a stable pseudonym; correlation across records is possible if per-record addresses are not adopted | Medium | High | Product + Legal |
| R2 | On-chain commitments and timestamps persist indefinitely and cannot be erased | Certain | Medium | Legal |
| R3 | Chain-analytics or off-chain leaks could re-identify a holder | Low–Medium | High | Security |
| R4 | Consent withdrawal cannot remove on-chain data | Certain | Medium | Legal |
| R5 | Public ledger replication constitutes transfer to multiple jurisdictions | Medium | Medium | Legal |
| R6 | Third-party scraping for secondary use cannot be prevented | Medium | Medium | Product |

**R1 and R2 are the primary residual risks.** If per-record derived addresses (mitigation 4.1) are not implemented, R1 should be treated as High likelihood.

---

## 6. Product and legal approval

The current public-chain model is acceptable **only if** the following conditions are met:

1. On-chain schema is limited to the fields in §4.3 and reviewed against #214.
2. Per-record derived addresses (or an equivalent unlinkability control) are implemented or a documented risk acceptance is signed for R1.
3. Consent capture explicitly discloses permanence and public visibility (§4.5).
4. Off-chain deletion process is implemented and tested (§4.2).
5. Residual risks R1–R6 are reviewed and accepted by the named owners.

### Sign-off

| Role | Name | Decision | Date | Conditions / notes |
| --- | --- | --- | --- | --- |
| Product owner | | ☐ Approve ☐ Approve with conditions ☐ Reject | | |
| Legal / Privacy counsel | | ☐ Approve ☐ Approve with conditions ☐ Reject | | |
| Security lead | | ☐ Approve ☐ Approve with conditions ☐ Reject | | |
| Data Protection Officer | | ☐ Approve ☐ Approve with conditions ☐ Reject | | |

**Decision on whether the current public-chain model is acceptable:**

> _To be completed at sign-off. Record the decision, any conditions, and the date. If approved with conditions, link the tracking issues for each condition._

---

## 7. Review and change log

| Date | Version | Author | Change |
| --- | --- | --- | --- |
| | 0.1 | Security / Privacy | Initial draft for review (backlog #215) |

This assessment must be re-reviewed on any change to the on-chain schema (#214), the wallet identity model (#76), or applicable privacy regulation.