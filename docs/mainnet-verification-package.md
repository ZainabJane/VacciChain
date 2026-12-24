# Mainnet Contract Verification Package

This document is the canonical verification package for the mainnet deployment of the contract. It provides operators and integrators with everything needed to independently audit the deployed contract: the source commit, reproducible WASM artifact hash, audit report, deployment transaction, and contract ID.

> **Backlog item:** #100 — Publish a mainnet contract verification package
> **Dependencies:** #73 (reproducible build), #93 (audit report), #94 (mainnet deployment)

> **⚠️ DRAFT — PLACEHOLDER VALUES.** Every value in this document that appears as a run of zeros (contract ID, WASM hash, source commit, transaction hash, ledger, artifact hashes) or as a generic name/date (e.g. "Example Security Firm", "2025-01-01", "1.XX.X") is a **placeholder**. This document must not be published, cited, or treated as evidence of a verified deployment until every placeholder has been replaced with the real values from the release and the reviewer checklist in Section 6 has been completed by an independent reviewer. Until then, the deployment described here is **unverified**.

> **Scope disclaimer.** This verification package demonstrates **artifact integrity and audit coverage only** — that the deployed WASM matches the pinned source commit and that an audit report exists for that commit and hash. It does **not** constitute regulatory compliance, certification, legal approval, or any form of endorsement by a regulator or standards body. It also does **not** guarantee that record data supplied by issuers or other third parties is truthful, complete, or lawful; the contract verifies integrity of records it stores, not the accuracy of the underlying facts. Any compliance or legal claims must be reviewed separately by qualified legal/compliance stakeholders with supporting evidence.
=======

---

## 1. Release Summary

| Field | Value |
| --- | --- |
| Network | Mainnet |
| Contract ID | `CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM` |
| WASM SHA-256 hash | `0000000000000000000000000000000000000000000000000000000000000000` |
| Source commit | `0000000000000000000000000000000000000000` |
| Source repository | `https://github.com/example/contracts` |
| Release tag | `v1.0.0` |
| Deployment transaction hash | `0000000000000000000000000000000000000000000000000000000000000000` |
| Deployment ledger | `00000000` |
| Audit report | [`audits/v1.0.0-audit-report.pdf`](../audits/v1.0.0-audit-report.pdf) |
| Auditor | Example Security Firm |
| Audit date | 2025-01-01 |
| Build toolchain | `rustc 1.XX.X`, `soroban-sdk X.X.X`, `stellar-cli X.X.X` |
| Security readiness review | [`docs/security-readiness-review.md`](security-readiness-review.md) |
| Go/no-go decision | ☐ GO ☐ NO-GO (recorded in the readiness review) |

> **Note to maintainers:** Replace every placeholder value above with the real values from the release before publication. The values in this table are the single source of truth referenced by all verification steps below. Do not remove the DRAFT banner at the top of this document until all placeholders are replaced and the independent reviewer sign-off in Section 6 is complete.
=======

> **Deployment gate:** Deployment to mainnet is **blocked** until the security readiness review (Backlog item #220) records a GO decision, all required control evidence is linked, and every named approver has accepted the residual risks listed in that review. See Section 9.

---

## 2. Artifacts

The release package contains the following artifacts. Each must be downloadable and hash-verifiable. All SHA-256 values below are placeholders until replaced with the real release values.
=======

| Artifact | Location | SHA-256 |
| --- | --- | --- |
| Contract WASM | `artifacts/contract.wasm` | `0000000000000000000000000000000000000000000000000000000000000000` |
| Audit report | `audits/v1.0.0-audit-report.pdf` | `0000000000000000000000000000000000000000000000000000000000000000` |
| Build manifest | `artifacts/build-manifest.json` | `0000000000000000000000000000000000000000000000000000000000000000` |
| Source archive | `artifacts/source-v1.0.0.tar.gz` | `0000000000000000000000000000000000000000000000000000000000000000` |

The **WASM SHA-256 hash** in the Release Summary is the hash of `artifacts/contract.wasm` and must match the on-chain contract code hash (see Step 4).

---

## 3. Reproducible Build

The WASM artifact is produced by a deterministic build. Anyone can rebuild it from the pinned source commit and confirm the hash matches.

### 3.1 Toolchain

The exact toolchain is pinned in `rust-toolchain.toml` and recorded in `artifacts/build-manifest.json`. The build uses the official Soroban/Stellar reproducible build container.

### 3.2 Build command

```bash
# Clone the repository and check out the pinned commit
git clone https://github.com/example/contracts.git
cd contracts
git checkout 0000000000000000000000000000000000000000

# Verify the working tree is clean and matches the tag
git status --porcelain   # must be empty
git rev-parse HEAD       # must equal the Source commit above

# Build inside the pinned reproducible container
docker run --rm -v "$PWD":/src -w /src \
  stellar/rust-reproducible-build:latest \
  cargo build --release --locked --target wasm32-unknown-unknown

# Compute the artifact hash
sha256sum target/wasm32-unknown-unknown/release/contract.wasm
```

The resulting hash **must equal** the WASM SHA-256 hash in the Release Summary. If it does not, stop and report a discrepancy — do not proceed.

---

## 4. On-Chain Verification

### 4.1 Confirm the deployment transaction

```bash
stellar contract fetch \
  --id CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM \
  --network mainnet \
  --out fetched.wasm

sha256sum fetched.wasm
```

The hash of the fetched WASM **must equal** the WASM SHA-256 hash in the Release Summary.

### 4.2 Inspect the deployment transaction

```bash
stellar tx info \
  --hash 0000000000000000000000000000000000000000000000000000000000000000 \
  --network mainnet
```

Confirm that:
- The transaction succeeded (`status: SUCCESS`).
- The transaction created/uploaded the contract code whose hash matches the Release Summary.
- The contract ID in the transaction result matches the Contract ID in the Release Summary.
- The ledger matches the Deployment ledger in the Release Summary.

### 4.3 Confirm the contract ID

```bash
stellar contract id wasm \
  --wasm fetched.wasm \
  --network mainnet
```

The printed contract ID **must equal** the Contract ID in the Release Summary.

---

## 5. Step-by-Step Verification Instructions

Follow these steps in order. Each step has an expected result; if any step fails, stop and file an issue referencing this document.

1. **Download the release package.** Obtain the artifacts listed in Section 2 from the release page.
2. **Verify artifact hashes.** Run `sha256sum` on each artifact and compare against the table in Section 2. All must match.
3. **Rebuild from source.** Follow Section 3. The rebuilt WASM hash must match the Release Summary.
4. **Fetch on-chain code.** Follow Section 4.1. The fetched WASM hash must match the Release Summary.
5. **Inspect the deployment transaction.** Follow Section 4.2. Confirm status, code hash, contract ID, and ledger.
6. **Confirm the contract ID.** Follow Section 4.3. The derived contract ID must match the Release Summary.
7. **Review the audit report.** Open the audit report and confirm it covers the pinned source commit and the audited WASM hash. Confirm there are no unresolved critical or high findings. Note that an audit report is a point-in-time technical assessment; it is not a certification or a statement of regulatory compliance.
8. **Record your result.** Complete the reviewer checklist in Section 6 and attach it to the release. Completing this checklist confirms artifact integrity and audit coverage only; it is not legal or compliance approval.
=======

---

## 6. Independent Reviewer Checklist

This checklist must be completed by a reviewer **independent of the deployer**. The reviewer must not have authored the deployment or the release artifacts. Completing this checklist confirms artifact integrity and audit coverage only; it does not constitute legal, regulatory, or compliance approval, and it does not verify the truthfulness of issuer-supplied record data.
=======

| # | Check | Expected | Result |
| --- | --- | --- | --- |
| 1 | Source commit matches release tag | `git rev-parse HEAD` == Source commit | ☐ |
| 2 | Working tree clean at pinned commit | `git status --porcelain` empty | ☐ |
| 3 | Rebuilt WASM hash matches Release Summary | Equal | ☐ |
| 4 | Fetched on-chain WASM hash matches Release Summary | Equal | ☐ |
| 5 | Deployment transaction status | `SUCCESS` | ☐ |
| 6 | Deployment transaction code hash matches | Equal | ☐ |
| 7 | Deployment transaction contract ID matches | Equal | ☐ |
| 8 | Deployment ledger matches | Equal | ☐ |
| 9 | Derived contract ID matches | Equal | ☐ |
| 10 | Audit report covers pinned commit and WASM hash | Confirmed | ☐ |
| 11 | No unresolved critical/high audit findings | Confirmed | ☐ |
| 12 | All artifact hashes in Section 2 match | Equal | ☐ |
| 13 | Security readiness review linked and decision is GO | Confirmed | ☐ |
| 14 | No unresolved critical/high findings across contract, application, cloud, privacy, recovery, and incident response | Confirmed | ☐ |
| 15 | All required control evidence linked in the readiness review | Confirmed | ☐ |
| 16 | Named approvers have accepted residual risks | Confirmed | ☐ |

**Reviewer sign-off**

- Reviewer name: ______________________
- Reviewer affiliation (independent of deployer): ______________________
- Date: ______________________
- Overall result: ☐ PASS ☐ FAIL
- Notes / discrepancies: ______________________

---

## 7. Discrepancy Reporting

If any verification step fails or any hash does not match, do **not** rely on this document as evidence of a verified deployment. Report the discrepancy by opening an issue in the source repository with the label `release` and include:

- The step number that failed.
- The expected and observed values.
- Your environment (OS, toolchain versions, container image digest).

Discrepancies in legal, regulatory, or compliance claims (for example, a statement implying certification without supporting evidence) should be reported to the maintainers for review by qualified legal/compliance stakeholders; this document is not a substitute for that review.
=======

---

## 8. References

- Backlog item #100 — Publish a mainnet contract verification package
- Backlog item #220 — Conduct a pre-mainnet security readiness review
- Dependency #73 — Reproducible build pipeline
- Dependency #93 — Security audit report
- Dependency #94 — Mainnet deployment
- Dependency #130 — Incident response runbook
- Dependency #186 — Cloud and infrastructure security controls
- Dependency #214 — Privacy and data-handling review
- Backlog item #153 — Clarify regulatory and product claims in public documentation
- Dependency #73 — Reproducible build pipeline
- Dependency #93 — Security audit report
- Dependency #94 — Mainnet deployment
=======
- Stellar CLI documentation: `https://developers.stellar.org/docs/tools/developer-tools/cli`
- Soroban reproducible builds: `https://github.com/stellar/rs-soroban-env`

---

## 9. Security Readiness Review Gate

This package is one input to the pre-mainnet security readiness review (Backlog item #220). The review consolidates contract, application, cloud, privacy, recovery, and incident-response evidence into a single production go/no-go decision, recorded in [`docs/security-readiness-review.md`](security-readiness-review.md).

### 9.1 Required evidence

The readiness review must link evidence for every required control. Deployment is **blocked** if any of the following is absent or unlinked:

| Domain | Required evidence | Linked in readiness review |
| --- | --- | --- |
| Contract | Audit report, reproducible build hash, on-chain verification (Sections 2–4 of this document) | ☐ |
| Application | Threat model, dependency and secret scanning results, access-control review | ☐ |
| Cloud | Infrastructure hardening, network segmentation, key-management and IAM review | ☐ |
| Privacy | Data-flow and data-retention review, PII handling assessment | ☐ |
| Recovery | Backup, restore, and key-recovery drill results | ☐ |
| Incident response | Runbook, on-call rota, escalation contacts, tabletop exercise record | ☐ |

### 9.2 Findings status

- No **unresolved critical or high** findings may remain open at the time of the go/no-go decision.
- Medium and low findings must be either remediated or explicitly accepted as residual risk (Section 9.3).
- Each finding must link to its tracking issue and its remediation or acceptance record.

### 9.3 Residual risk acceptance

Residual risks must be accepted by **named approvers** before deployment. An approval without a name, role, and date is not valid and does not unblock deployment.

| Residual risk | Severity | Accepted by (name) | Role | Date | Tracking issue |
| --- | --- | --- | --- | --- | --- |
| ______________________ | ______ | ______________________ | ______ | ______ | ______________________ |
| ______________________ | ______ | ______________________ | ______ | ______ | ______________________ |

### 9.4 Go/no-go decision

- Decision: ☐ GO ☐ NO-GO
- Decision date: ______________________
- Decision owner (name): ______________________
- Required evidence complete: ☐ Yes ☐ No
- Unresolved critical/high findings: ☐ None ☐ Present (deployment blocked)
- All residual risks accepted by named approvers: ☐ Yes ☐ No

If the decision is NO-GO, or if any required evidence is missing, or if any critical/high finding is unresolved, or if any residual risk lacks a named approver, **deployment must not proceed**.