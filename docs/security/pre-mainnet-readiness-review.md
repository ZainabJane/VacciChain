# Pre-Mainnet Security Readiness Review

**Backlog item:** #220 — Conduct a pre-mainnet security readiness review
**Priority:** Critical · **Effort:** Large
**Dependencies:** #73, #186, #214, #130
**Labels:** `security`, `release`, `audit`
**Document owner:** Security Lead
**Review cadence:** Re-run in full before every mainnet release candidate; incremental updates permitted between candidates.

---

## 1. Purpose

This document consolidates the evidence required to make a production **go/no-go** decision for mainnet launch. It covers six control domains:

1. **Contract** — smart contract correctness, audits, and on-chain safety controls
2. **Application** — web/API security, authentication, and dependency hygiene
3. **Cloud** — infrastructure, IAM, network, and secrets management
4. **Privacy** — data minimization, retention, and regulatory posture
5. **Recovery** — backups, key management, and disaster recovery
6. **Incident response** — detection, escalation, and runbooks

The review is **evidence-driven**: every required control must link to verifiable evidence (audit report, test output, configuration export, ticket, or signed attestation). A control without linked evidence is treated as **not satisfied**.

---

## 2. Decision Rule (Blocking Policy)

> **Deployment to mainnet is BLOCKED if any of the following is true:**
>
> 1. Any **critical** or **high** severity finding in any domain is **unresolved** (open, or "fixed" without verified evidence).
> 2. Any **required control** in the Evidence Index (§4) lacks linked evidence.
> 3. Any **residual risk** is not explicitly accepted by a named approver (§6).
> 4. Any required approver in §6 has not signed off.
> 5. The evidence index has not been re-verified against the release candidate commit/tag.

The release manager must confirm this rule against the release checklist before tagging mainnet artifacts. There is no implicit waiver: exceptions require a documented, time-boxed risk acceptance signed by the Security Lead **and** the Engineering Lead, recorded in §6.

---

## 3. Go/No-Go Criteria

| # | Criterion | Required state | Verification method |
|---|-----------|----------------|---------------------|
| G1 | Contract audit(s) complete | No unresolved critical/high findings | Audit report + remediation tracker |
| G2 | Application security testing | SAST/DAST/dependency scans clean of critical/high | CI scan artifacts linked in §4 |
| G3 | Cloud posture review | IAM least-privilege, no public data stores, secrets in managed store | Config export / posture scan |
| G4 | Privacy review | Data map current; retention & consent controls verified | Privacy review sign-off |
| G5 | Recovery tested | Backup restore and key-recovery drills passed within last 90 days | Drill reports |
| G6 | Incident response ready | On-call rota, runbooks, and escalation contacts current | IR readiness checklist |
| G7 | Residual risks accepted | Every residual risk has a named approver | §6 sign-off table |
| G8 | Evidence index complete | All required controls have linked evidence | §4 index |

**Decision:** `GO` only if G1–G8 are all satisfied. Otherwise `NO-GO` with a list of blocking gaps and owners.

---

## 4. Evidence Index

Each row must link to evidence (URL, artifact path, or ticket). **Required = Yes** rows are blocking per §2.

### 4.1 Contract

| Control ID | Control | Required | Evidence link | Status |
|------------|---------|----------|---------------|--------|
| C-01 | Independent smart contract audit completed | Yes | _TBD_ | ☐ |
| C-02 | All critical/high audit findings remediated & re-verified | Yes | _TBD_ | ☐ |
| C-03 | Access control / admin role review (multisig, timelock) | Yes | _TBD_ | ☐ |
| C-04 | Upgrade / pause / emergency-stop procedures documented & tested | Yes | _TBD_ | ☐ |
| C-05 | Contract test coverage & fuzz/invariant testing results | Yes | _TBD_ | ☐ |
| C-06 | Deployment scripts & address verification reviewed | Yes | _TBD_ | ☐ |

### 4.2 Application

| Control ID | Control | Required | Evidence link | Status |
|------------|---------|----------|---------------|--------|
| A-01 | SAST scan — no unresolved critical/high | Yes | _TBD_ | ☐ |
| A-02 | DAST / penetration test — no unresolved critical/high | Yes | _TBD_ | ☐ |
| A-03 | Dependency & container vulnerability scan | Yes | _TBD_ | ☐ |
| A-04 | Authentication & session management review | Yes | _TBD_ | ☐ |
| A-05 | Input validation / injection controls verified | Yes | _TBD_ | ☐ |
| A-06 | Security headers & TLS configuration verified | Yes | _TBD_ | ☐ |

### 4.3 Cloud

| Control ID | Control | Required | Evidence link | Status |
|------------|---------|----------|---------------|--------|
| CL-01 | IAM least-privilege review; no standing admin keys | Yes | _TBD_ | ☐ |
| CL-02 | Network segmentation; no public data stores | Yes | _TBD_ | ☐ |
| CL-03 | Secrets in managed secret store; rotation policy | Yes | _TBD_ | ☐ |
| CL-04 | Logging, monitoring, and alerting enabled | Yes | _TBD_ | ☐ |
| CL-05 | Cloud posture scan (CSPM) — no critical/high | Yes | _TBD_ | ☐ |

### 4.4 Privacy

| Control ID | Control | Required | Evidence link | Status |
|------------|---------|----------|---------------|--------|
| P-01 | Data inventory / data-flow map current | Yes | _TBD_ | ☐ |
| P-02 | Data minimization & retention controls verified | Yes | _TBD_ | ☐ |
| P-03 | Consent / privacy notice reviewed | Yes | _TBD_ | ☐ |
| P-04 | PII handling & access controls verified | Yes | _TBD_ | ☐ |

### 4.5 Recovery

| Control ID | Control | Required | Evidence link | Status |
|------------|---------|----------|---------------|--------|
| R-01 | Backup policy & restore drill (≤90 days) | Yes | _TBD_ | ☐ |
| R-02 | Key management & recovery procedure tested | Yes | _TBD_ | ☐ |
| R-03 | Disaster recovery runbook current & exercised | Yes | _TBD_ | ☐ |
| R-04 | RTO/RPO targets documented and met in drill | Yes | _TBD_ | ☐ |

### 4.6 Incident Response

| Control ID | Control | Required | Evidence link | Status |
|------------|---------|----------|---------------|--------|
| IR-01 | On-call rota & escalation contacts current | Yes | _TBD_ | ☐ |
| IR-02 | Incident runbooks (incl. contract exploit, key compromise) | Yes | _TBD_ | ☐ |
| IR-03 | Detection/alerting coverage for critical paths | Yes | _TBD_ | ☐ |
| IR-04 | Post-incident review process documented | Yes | _TBD_ | ☐ |

---

## 5. Findings Summary

| Domain | Critical open | High open | Medium open | Low open | Notes |
|--------|---------------|-----------|-------------|----------|-------|
| Contract | | | | | |
| Application | | | | | |
| Cloud | | | | | |
| Privacy | | | | | |
| Recovery | | | | | |
| Incident Response | | | | | |

**Rule:** Any non-zero Critical or High count ⇒ **NO-GO** until remediated and re-verified.

---

## 6. Named Approver Sign-Off & Residual Risk Acceptance

Each approver confirms the evidence in §4 for their domain and accepts the listed residual risks. Sign-off is recorded by name, role, and date.

| Role | Name | Domain(s) | Residual risks accepted | Signature / date |
|------|------|-----------|-------------------------|------------------|
| Security Lead | _TBD_ | All | _TBD_ | ☐ |
| Engineering Lead | _TBD_ | Contract, Application | _TBD_ | ☐ |
| Cloud / Infrastructure Lead | _TBD_ | Cloud, Recovery | _TBD_ | ☐ |
| Privacy / Legal Lead | _TBD_ | Privacy | _TBD_ | ☐ |
| Incident Response Lead | _TBD_ | Incident Response | _TBD_ | ☐ |
| Release Manager | _TBD_ | Release gate | _TBD_ | ☐ |

### 6.1 Residual Risk Register

| Risk ID | Description | Severity | Mitigation | Accepted by | Expiry / review date |
|---------|-------------|----------|------------|-------------|----------------------|
| RR-01 | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ |

---

## 7. Final Decision

| Field | Value |
|-------|-------|
| Release candidate (commit/tag) | _TBD_ |
| Review date | _TBD_ |
| Decision | ☐ GO  ☐ NO-GO |
| Blocking gaps (if NO-GO) | _TBD_ |
| Decision owner | Release Manager |

**Attestation:** By signing below, the decision owner confirms that all required evidence in §4 is present and verified, no unresolved critical/high findings remain, and all residual risks are accepted by named approvers in §6.

| Name | Role | Signature | Date |
|------|------|-----------|------|
| _TBD_ | Release Manager | | |

---

## 8. Revision History

| Date | Author | Change |
|------|--------|--------|
| _TBD_ | Security Lead | Initial template created for backlog #220 |