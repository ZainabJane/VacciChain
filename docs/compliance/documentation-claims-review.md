# Documentation Claims Review Record

**Document ID:** COMP-DOC-153
**Backlog Item:** #153 — Clarify regulatory and product claims in public documentation
**Status:** Draft — pending legal/compliance sign-off
**Owner:** Product Documentation
**Dependencies:** #134 (verification behavior), #146 (privacy/retention behavior)
**Last updated:** 2025-01-01

---

## 1. Purpose

This record exists to ensure that every public claim we make about **tamper-proof records**, **privacy**, **compliance**, and **verification** accurately reflects implemented system behavior and its limits.

It serves three functions:

1. **Claim inventory** — a single place where each public claim category is mapped to the evidence that supports it, the limitation that bounds it, and the revised wording that is approved for publication.
2. **Sign-off record** — a traceable record of which qualified legal and compliance stakeholders reviewed and approved each claim.
3. **Publication gate** — a checklist that must be completed before any new or changed claim is published.

**Governing rule:** No certification, regulatory compliance, or equivalent assurance may be stated or implied in public documentation without documented supporting evidence and recorded legal/compliance sign-off. Where evidence does not exist, the claim must be removed, softened to describe only implemented behavior, or explicitly scoped to a limitation.

---

## 2. Scope

**In scope:** all externally visible material — product documentation, marketing pages, landing pages, sales decks and collateral, help-center articles, API reference, release notes, blog posts, conference talks, and in-product copy (tooltips, empty states, onboarding, error messages).

**Out of scope:** internal-only engineering design documents, unless their content is quoted or summarized in external material.

---

## 3. Claim Categories

Each category below records: the claim as currently published, the implemented behavior it rests on, the limitation that must be disclosed, the revised wording approved for publication, and the required sign-off.

### 3.1 Tamper-proof records

| Field | Detail |
|---|---|
| **Claim as previously published** | "Records are tamper-proof." / "Immutable, tamper-proof audit trail." |
| **Implemented behavior** | Records are append-only at the application layer; each entry is chained to its predecessor by a cryptographic hash; any modification to a stored entry breaks the chain and is detectable on verification. |
| **Limitation to disclose** | Tamper-*evidence*, not tamper-*proof*. Detection depends on verification being run and on the integrity of the verification anchor. A party with sufficient privileged access to the underlying storage and to the verification anchor can rewrite history in a way that is not detectable by the system alone. The system does not prevent deletion or modification by an operator with full infrastructure access. |
| **Revised wording** | "Records are append-only and hash-chained. Modifications to stored entries are detectable when the chain is verified. This provides tamper **evidence**, not a guarantee that records cannot be altered by an operator with full infrastructure access." |
| **Evidence** | Implementation of append-only write path and hash chaining (#134); verification procedure and its documented trust assumptions. |
| **Required sign-off** | Legal (claims review), Compliance, Security Engineering (technical accuracy) |

### 3.2 Privacy

| Field | Detail |
|---|---|
| **Claim as previously published** | "Your data is private and secure." / "We never see your data." / "Fully private by design." |
| **Implemented behavior** | Access controls restrict record access to authorized principals; data is encrypted in transit and at rest; access is logged; retention and deletion behavior is as documented in the privacy policy. |
| **Limitation to disclose** | "Private" is not an absolute. Authorized personnel and subprocessors may access data as described in the privacy policy and data processing agreement. Encryption at rest is managed by the platform and does not protect against a party holding the relevant keys. The system is not a substitute for a customer's own regulatory obligations regarding the data they choose to store. |
| **Revised wording** | "Access to your data is restricted to authorized principals and logged. Data is encrypted in transit and at rest. Authorized personnel and subprocessors may access data as described in our Privacy Policy and Data Processing Agreement. See the Privacy Policy for retention and deletion details." |
| **Evidence** | Access-control implementation; encryption configuration; audit logging; published Privacy Policy and DPA; retention/deletion behavior (#146). |
| **Required sign-off** | Legal (privacy), Compliance, Data Protection Officer (where applicable), Security Engineering |

### 3.3 Compliance

| Field | Detail |
|---|---|
| **Claim as previously published** | "Compliant with GDPR / SOC 2 / HIPAA / ISO 27001." / "Enterprise-grade compliance out of the box." |
| **Implemented behavior** | Controls exist that are *relevant to* several frameworks (access control, logging, encryption, retention). These controls support a customer's own compliance efforts. |
| **Limitation to disclose** | **No certification or regulatory compliance is claimed unless a current, verifiable attestation or certificate exists and is referenced.** Where no attestation exists, the documentation must not name a framework in a way that implies certification. Controls that are relevant to a framework are not the same as compliance with it. Compliance obligations for data a customer chooses to store remain the customer's responsibility. |
| **Revised wording** | "Our platform implements controls relevant to several security and privacy frameworks, including access control, audit logging, encryption, and configurable retention. These controls can support your own compliance program. [If and only if an attestation exists: 'Our current SOC 2 Type II report is available under NDA on request.'] We do not claim certification or compliance with any framework for which we do not hold a current attestation." |
| **Evidence** | Control inventory mapped to framework requirements; list of current attestations/certificates with issue and expiry dates (maintained by Compliance); DPA and subprocessor list. |
| **Required sign-off** | Legal, Compliance (owner of attestation register), Security Engineering |

> **Hard rule:** Any sentence naming a certification, attestation, or regulation must link to the attestation register entry or be removed. "Compliant with X" is prohibited without a current attestation for X.

### 3.4 Verification

| Field | Detail |
|---|---|
| **Claim as previously published** | "Every record is verified." / "Guaranteed integrity." / "Verification proves your records are authentic." |
| **Implemented behavior** | A verification procedure recomputes the hash chain and compares it against the recorded anchor; it reports whether the chain is intact as of the last anchor. |
| **Limitation to disclose** | Verification proves the chain is internally consistent relative to the anchor — it does not prove the *content* of a record is true, nor that the anchor itself was not replaced by a party with sufficient access. Verification is a point-in-time check; integrity between verifications is not continuously asserted unless continuous verification is enabled and documented. |
| **Revised wording** | "Verification recomputes the hash chain and compares it to the recorded anchor, reporting whether the chain is intact as of that anchor. Verification confirms internal consistency of the chain; it does not attest to the truth of the recorded content, and it depends on the integrity of the anchor. [If continuous verification is enabled: 'Continuous verification checks the chain on a documented schedule.']" |
| **Evidence** | Verification implementation and anchor storage design (#134); documented trust assumptions; schedule for continuous verification, if offered. |
| **Required sign-off** | Legal, Security Engineering (technical accuracy), Compliance |

---

## 4. Sign-Off Record

Each claim category requires recorded approval before publication. Approval is recorded by name, role, and date. A category with no recorded approval may not be published.

| Category | Legal | Compliance | Security Engineering | Other (e.g., DPO) | Date approved | Status |
|---|---|---|---|---|---|---|
| Tamper-proof records | _pending_ | _pending_ | _pending_ | — | — | **Blocked** |
| Privacy | _pending_ | _pending_ | _pending_ | _pending_ | — | **Blocked** |
| Compliance | _pending_ | _pending_ | _pending_ | — | — | **Blocked** |
| Verification | _pending_ | _pending_ | _pending_ | — | — | **Blocked** |

**Sign-off meaning:** the signer confirms that (a) the revised wording accurately describes implemented behavior, (b) the stated limitation is sufficient and not misleading, and (c) no certification or regulatory compliance is implied beyond documented evidence.

**Re-review triggers:** a change to the underlying behavior (e.g., #134, #146), a change to the attestation register, a new framework named in documentation, or a new public surface (new site, deck, or channel). Sign-off expires when any trigger occurs.

---

## 5. Checklist for Future Documentation Changes

Complete this checklist for every new or changed public claim in the four categories above. Attach the completed checklist to the change (PR description or ticket).

**Evidence**
- [ ] The claim is mapped to a specific implemented behavior, with a link to the implementation or its design document.
- [ ] The limitation of that behavior is stated in the same passage as the claim (not only in a footnote or separate page).
- [ ] Any named certification, attestation, or regulation has a current entry in the attestation register, and the documentation links to it.
- [ ] No certification or regulatory compliance is stated or implied without documented supporting evidence.
- [ ] Absolute terms ("tamper-proof", "guaranteed", "fully private", "never", "always", "100%") have been removed or replaced with the scoped wording from Section 3.
- [ ] The claim does not describe a capability that is planned but not yet implemented; roadmap items are labeled as such and carry no assurance language.

**Review**
- [ ] Legal has reviewed the wording.
- [ ] Compliance has reviewed any framework, certification, or regulatory reference.
- [ ] Security Engineering has confirmed technical accuracy of the behavior and limitation.
- [ ] Data Protection Officer has reviewed privacy-related wording, where applicable.
- [ ] Sign-off is recorded in Section 4 (or the equivalent record for the change) with name, role, and date.

**Publication**
- [ ] The revised wording matches the approved wording in Section 3, or a new Section 3 entry has been added and approved.
- [ ] The same claim has been checked across all public surfaces where it appears (docs, marketing, sales collateral, in-product copy, release notes).
- [ ] The change is dated and the reviewer is recorded in version control.

**A change that cannot tick every box above is not ready to publish.**

---

## 6. Prohibited Wording (without documented evidence)

The following phrasings may not appear in public documentation unless the evidence and sign-off requirements in Section 5 are met:

- "tamper-proof", "immutable", "unalterable", "cannot be modified"
- "guaranteed integrity", "guaranteed compliance"
- "fully private", "completely private", "we never see your data"
- "GDPR compliant", "SOC 2 compliant", "HIPAA compliant", "ISO 27001 certified" (or any framework name used as an assurance)
- "enterprise-grade compliance", "compliance out of the box"
- "verification proves authenticity" / "verified records are true"

Preferred alternatives are the revised wordings in Section 3.

---

## 7. Open Items

- [ ] Obtain and record sign-off for all four categories (Section 4).
- [ ] Confirm attestation register contents and expiry dates with Compliance.
- [ ] Audit existing public surfaces for prohibited wording (Section 6) and remediate.
- [ ] Confirm whether continuous verification is offered; if so, document its schedule and add to Section 3.4.
- [ ] Re-review after #134 and #146 land, as both change the underlying behavior described here.

---

## 8. Revision History

| Date | Author | Change |
|---|---|---|
| 2025-01-01 | Product Documentation | Initial draft created for backlog item #153. Pending legal/compliance sign-off. |