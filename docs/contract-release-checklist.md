# Contract Release Checklist

> **Applies to:** every contract release (testnet and mainnet).
> **Owner:** Contracts Release Manager.
> **Related:** [`docs/release-and-change-management.md`](./release-and-change-management.md), [`docs/deployment.md`](./deployment.md), [`docs/mainnet-launch.md`](./mainnet-launch.md), release-gate script [`scripts/check-release-gates.sh`](../scripts/check-release-gates.sh).
>
> This checklist is the **contract layer** of the cross-layer release checklist defined in [`docs/release-and-change-management.md`](./release-and-change-management.md). The contract compatibility checks in Section 3 must be completed alongside the database, API, and frontend compatibility checks in that guide before any release is promoted.

This checklist consolidates **all** prerequisites for a contract release — test, audit, artifact, network, admin-key, and verification — into explicit **go/no-go gates**. A release may only proceed when **every** gate below is marked **GO** with a recorded sign-off. Any **NO-GO** blocks the release.

---

## How to use this checklist

1. Copy this file into the release record (e.g. `releases/<version>/checklist.md`) or fill it in place and attach it to the release ticket.
2. Complete each gate in order. Each gate has **explicit go/no-go criteria** and a **sign-off block** (name, role, date, approval reference).
3. A gate is **GO** only when *all* of its criteria are satisfied and a sign-off is recorded. Otherwise it is **NO-GO**.
4. The **Mainnet Gate** (Section 8) is mandatory and is additionally enforced by `scripts/check-release-gates.sh`. Mainnet deployment is refused unless approval records and the expected contract/network identifiers are present.
5. Archive the completed checklist with the release artifacts.

**Release metadata**

| Field | Value |
|---|---|
| Release version / tag | |
| Contract name | |
| Target network | `testnet` / `mainnet` |
| Expected contract ID | |
| Expected network passphrase | |
| Expected RPC URL | |
| Expected artifact SHA-256 | |
| Release commit SHA | |
| Release manager | |

---

## 1. Security Gate

**Go/No-Go criteria (all required):**
- [ ] Independent security audit completed and **audit sign-off** recorded.
- [ ] **No open critical or high severity findings.** Medium/low findings are either fixed or have an accepted, documented risk with owner and due date.
- [ ] Dependency vulnerability scans are **clean** (no critical/high) for all build and runtime dependencies.
- [ ] Static analysis / linters pass with no blocking issues.
- [ ] Secrets scan clean (no credentials committed).

| Result | ☐ GO | ☐ NO-GO |
|---|---|---|

**Sign-off**

| Name | Role | Date | Approval reference |
|---|---|---|---|
| | Security Lead | | |
| | Auditor (external) | | |

---

## 2. Resource Gate

**Go/No-Go criteria (all required):**
- [ ] CPU and memory limits verified against the target network's constraints.
- [ ] Ledger entry / storage footprint verified within limits.
- [ ] Gas / resource benchmarks recorded and **within budget** (attach benchmark report).
- [ ] No unbounded loops or unbounded storage growth identified in review.

| Result | ☐ GO | ☐ NO-GO |
|---|---|---|

**Sign-off**

| Name | Role | Date | Approval reference |
|---|---|---|---|
| | Performance Engineer | | |

---

## 3. Compatibility Gate

> **Cross-layer alignment:** these checks are the contract layer of the cross-layer compatibility checklist in [`docs/release-and-change-management.md`](./release-and-change-management.md). Record the results in the release record alongside the database, API, and frontend compatibility checks so the whole release is promoted as one unit.

**Go/No-Go criteria (all required):**
- [ ] SDK version compatibility verified (contract built and tested against the pinned SDK version).
- [ ] Network passphrase compatibility verified for the target network.
- [ ] Contract interface compatibility verified (ABI/interface unchanged or migration documented).
- [ ] Contract interface changes are reflected in the API and frontend compatibility checks in the release and change-management guide (no consumer left on a removed or renamed interface).
- [ ] **Testnet dry-run** completed successfully with the release artifact.

| Result | ☐ GO | ☐ NO-GO |
|---|---|---|

**Sign-off**

| Name | Role | Date | Approval reference |
|---|---|---|---|
| | Integration Lead | | |

---

## 4. Artifact Integrity Gate

**Go/No-Go criteria (all required):**
- [ ] WASM **SHA-256 hash recorded** below.
- [ ] Recorded hash **matches the build output** (recomputed and compared).
- [ ] Build is reproducible from the tagged commit.
- [ ] **Provenance attestation verified** (signed build / SLSA attestation present and valid).

| Artifact | SHA-256 |
|---|---|
| `contract.wasm` | |

| Result | ☐ GO | ☐ NO-GO |
|---|---|---|

**Sign-off**

| Name | Role | Date | Approval reference |
|---|---|---|---|
| | Build/Release Engineer | | |

---

## 5. Network Identifiers Gate

**Go/No-Go criteria (all required):**
- [ ] Expected **network passphrase** recorded and matches target network.
- [ ] Expected **RPC URL** recorded and reachable.
- [ ] Expected **contract ID** recorded (for upgrades: matches the deployed contract).
- [ ] Identifiers match those used in the testnet dry-run.

| Identifier | Expected value |
|---|---|
| Network passphrase | |
| RPC URL | |
| Contract ID | |

| Result | ☐ GO | ☐ NO-GO |
|---|---|---|

**Sign-off**

| Name | Role | Date | Approval reference |
|---|---|---|---|
| | Network Operations | | |

---

## 6. Admin-Key Handling Gate

**Go/No-Go criteria (all required):**
- [ ] Admin key ceremony performed using a **hardware wallet** or **air-gapped** machine.
- [ ] Key rotation procedure documented and, if applicable, executed.
- [ ] **Multisig approval** configured/obtained for admin operations.
- [ ] No admin keys present in CI, source, or logs.

| Result | ☐ GO | ☐ NO-GO |
|---|---|---|

**Sign-off**

| Name | Role | Date | Approval reference |
|---|---|---|---|
| | Key Custodian | | |
| | Security Lead | | |

---

## 7. Verification Gate

**Go/No-Go criteria (all required):**
- [ ] **Smoke tests** pass against the deployed contract.
- [ ] **Release smoke test** (Section 7a) passes against the configured network.
- [ ] **Event checks** confirm expected events are emitted.
- [ ] **Post-deploy verification** completed (state, balances, admin config as expected).
- [ ] Rollback / incident plan confirmed and consistent with the rollback procedure in [`docs/release-and-change-management.md`](./release-and-change-management.md).

| Result | ☐ GO | ☐ NO-GO |
|---|---|---|

**Sign-off**

| Name | Role | Date | Approval reference |
|---|---|---|---|
| | QA / Verification Lead | | |

---

## 8. Pre-Mainnet Security Readiness Gate (MANDATORY)
## 7a. Release Smoke Test Gate (Network Identity)

> Confirms that the expected code and contract are deployed to the configured Stellar network **before application promotion**. A mismatch in network, contract ID, or artifact hash is a **NO-GO** and blocks promotion.

**Go/No-Go criteria (all required):**
- [ ] Smoke test executed against the **configured target network** (network passphrase and RPC URL match the release metadata and Section 5).
- [ ] **Contract identity verified**: the contract ID returned by the network matches the expected contract ID recorded above.
- [ ] **Artifact hash verified**: the deployed WASM hash matches the expected artifact SHA-256 recorded in Section 4.
- [ ] A **safe read-only method** on the contract was invoked successfully and returned the expected result (no state-changing calls).
- [ ] Smoke test output (network, contract ID, artifact hash, method result, exit code) attached to the release record.

**Smoke test results**

| Check | Expected | Observed | Pass |
|---|---|---|---|
| Network passphrase | | | ☐ |
| RPC URL | | | ☐ |
| Contract ID | | | ☐ |
| Artifact SHA-256 | | | ☐ |
| Read-only method result | | | ☐ |

| Result | ☐ GO | ☐ NO-GO |
|---|---|---|

**Sign-off**

| Name | Role | Date | Approval reference |
|---|---|---|---|
| | QA / Verification Lead | | |
| | Contracts Release Manager | | |

---

## 8. Mainnet Gate (MANDATORY)

> **Mainnet release cannot proceed without a completed pre-mainnet security readiness review, recorded approval, and the expected contract/network identifiers.**
> **Related:** Backlog item #220; dependencies #73, #186, #214, #130.

This gate consolidates contract, application, cloud, privacy, recovery, and incident-response evidence into a single production **go/no-go** decision. Every required control below must have a linked evidence artifact; a missing link is treated as a missing control and blocks the release.

**Go/No-Go criteria (all required):**
- [ ] All gates 1–7 marked **GO** with sign-offs recorded.
- [ ] **No unresolved critical or high severity findings** across contract, application, cloud, privacy, recovery, and incident-response reviews. Any residual critical/high finding is an automatic **NO-GO**.
- [ ] Every required control below has a **linked evidence artifact** (audit report, scan output, runbook, test report, or ticket) recorded in the release record.
- [ ] Residual risks are documented and **explicitly accepted by the named approvers** below (owner, description, mitigation, due date).
- [ ] **Recorded approval** from the required approvers (see below) present in the release record.
- [ ] **Expected contract ID** recorded and present in the release record.
- [ ] **Expected network passphrase** recorded and present in the release record.
- [ ] **Expected RPC URL** recorded and present in the release record.
- [ ] **Release smoke test** (Section 7a) passed with matching network, contract ID, and artifact hash; any mismatch blocks promotion.
- [ ] `scripts/check-release-gates.sh` executed and returned success (exit code 0).

**Required controls and evidence links**

| Domain | Required control | Evidence link | Status |
|---|---|---|---|
| Contract | Independent audit sign-off; no open critical/high findings | | ☐ Verified |
| Application | Dependency and static-analysis scans clean (no critical/high) | | ☐ Verified |
| Cloud | Infrastructure/IAM review and least-privilege verification | | ☐ Verified |
| Privacy | Data-handling and PII review; no sensitive data in logs or artifacts | | ☐ Verified |
| Recovery | Backup, restore, and rollback procedure tested and documented | | ☐ Verified |
| Incident response | On-call rota, escalation path, and runbooks confirmed | | ☐ Verified |

**Residual risk acceptance**

| Risk | Severity | Owner | Mitigation | Due date | Accepted by |
|---|---|---|---|---|---|
| | | | | | |

**Approval records**

| Approver | Name | Role | Date | Approval reference |
|---|---|---|---|---|
| Approver 1 | | Engineering Lead | | |
| Approver 2 | | Security Lead | | |
| Approver 3 | | Operations Lead | | |

| Result | ☐ GO | ☐ NO-GO |
|---|---|---|

---

## Release-Gate Enforcement

Mainnet deployment is **refused** unless the pre-mainnet readiness review is complete, approval records are present, and the expected contract/network identifiers are present. Deployment is **blocked** when:

- any required control in Section 8 lacks a linked evidence artifact;
- any critical or high severity finding remains unresolved;
- any residual risk lacks acceptance by a named approver; or
- any approval record or expected contract/network identifier is missing.

This is enforced by:

```
scripts/check-release-gates.sh
```

The script validates the release record (approval records + expected contract ID, network passphrase, RPC URL, and artifact hash) and exits non-zero if any are missing, blocking the mainnet deployment step in CI. Run it as a mandatory step before any mainnet deploy:

```
./scripts/check-release-gates.sh --network mainnet --release-record <path>
```

Document the script output (exit code and summary) in the release record.

For the full release process — versioning, changelog updates, environment promotion, rollback, and public communication — see [`docs/release-and-change-management.md`](./release-and-change-management.md). This checklist covers only the contract layer; the release and change-management guide covers the database, API, and frontend layers and the cross-layer compatibility checks that must be completed together.
In addition, the **release smoke test** (Section 7a) must be run against the configured network before promotion. It verifies the network identity, contract ID, deployed artifact hash, and a safe read-only method; a mismatch in any of these blocks promotion.

---

## Final Sign-Off

| Field | Value |
|---|---|
| Overall result | ☐ GO (all gates GO) / ☐ NO-GO |
| Release manager | |
| Date | |
| Approval reference | |
</｜｜DSML｜｜ parameter>
</｜｜DSML｜｜ invoke>
</｜｜DSML｜｜ calls>