# Bad Deployment Runbook

**Severity:** SEV-2 (SEV-1 if customer-facing impact exceeds 15 minutes or data integrity is at risk)
**Owner:** Release Engineering on-call
**Last reviewed:** 2025-01-15
**Related:** [Network Outage](./network-outage.md) · [Compromised Keys](./compromised-keys.md) · [Database Failure](./database-failure.md) · [Tabletop Exercises](./tabletop-exercises.md)

---

## 1. Overview

A **bad deployment** is any release (application, configuration, infrastructure, or migration) that degrades service health, breaks functionality, or introduces a security regression. This runbook covers detection, mitigation, rollback, escalation, and evidence preservation.

**Golden rule:** *Stop the bleeding first, investigate second.* Roll back to the last known-good state before root-causing, unless the rollback itself is riskier than the fault (e.g., an irreversible schema migration — see §4.4).

---

## 2. Detection

### 2.1 Automated signals

| Signal | Source | Threshold | Dashboard / Alert |
|---|---|---|---|
| Error rate spike | Prometheus `http_requests_total{status=~"5.."}` | > 2% for 5 min | `DeployHealth` dashboard, alert `HighErrorRate` |
| Latency regression | `http_request_duration_seconds` p95 | > 2× 7-day baseline for 10 min | alert `LatencyRegression` |
| Saturation | CPU / memory / connection pool | > 85% sustained 10 min | alert `ResourceSaturation` |
| Health check failures | `/healthz`, `/readyz` | ≥ 3 consecutive failures | alert `PodNotReady` |
| Synthetic probes | Blackbox exporter (login, checkout, API smoke) | any failure | alert `SyntheticProbeFailed` |
| Deploy correlation | CI/CD webhook → `deploy_events` | error rate delta within 15 min of deploy | alert `DeployCorrelatedErrorSpike` |
| Crash loops | Kubernetes `restartCount` | > 3 in 10 min | alert `CrashLoopBackOff` |

### 2.2 Human signals

- Customer support tickets or status-page reports clustering after a release window.
- Engineer notices anomalous logs/traces during post-deploy verification.
- Security scanner or dependency audit flags a newly introduced vulnerable package.

### 2.3 Confirm it is deployment-related

1. Open the `DeployHealth` dashboard and check the **deploy timeline overlay**.
2. Compare error/latency curves against the deploy timestamp (`kubectl rollout history`, CI/CD deploy log).
3. Check whether the issue exists in the previous revision (canary/staging) — if yes, it is likely not this deploy.
4. Record the suspect revision SHA and deploy ID in the incident channel.

> **Timebox:** Spend no more than **5 minutes** on confirmation. If correlation is plausible, proceed to mitigation.

---

## 3. Mitigation

Choose the fastest safe path to restore service. All commands assume the standard deployment workflow (`.github/workflows/deploy.yml`) and `kubectl` context for the affected cluster.

### 3.1 Immediate triage (first 5 minutes)

```bash
# Identify the current and previous revisions
kubectl rollout history deployment/<service> -n <namespace>

# Check pod status and recent events
kubectl get pods -n <namespace> -l app=<service>
kubectl describe pod <pod> -n <namespace>
kubectl logs <pod> -n <namespace> --previous --tail=200
```

1. **Declare the incident** in `#incident-response` using the template in §6.1.
2. **Freeze the pipeline:** pause auto-deploys and block merges to `main` (`Settings → Environments → production → Require approval`, or set the `DEPLOY_FREEZE=true` repo variable).
3. **Notify** the incident commander and release engineering lead.

### 3.2 Feature-flag kill switch (fastest, if applicable)

If the regression is gated behind a flag, disable it before rolling back:

```bash
# Example using the flag management CLI
flags disable <flag-name> --env production --reason "INC-<id> bad deploy mitigation"
```

Verify the flag change propagated (flag audit log) and that error rates recover within 2–3 minutes.

### 3.3 Traffic shedding / canary halt

If the deploy is still rolling out:

```bash
# Halt the rollout immediately
kubectl rollout pause deployment/<service> -n <namespace>

# Or, if using Argo Rollouts
kubectl argo rollouts abort <rollout-name> -n <namespace>
```

If a canary is serving a small percentage, abort it and shift 100% traffic to the stable ReplicaSet.

### 3.4 Scale / drain (last resort before rollback)

Only if rollback is unavailable and the fault is load-related: scale down the new revision, scale up the previous, or drain the affected node pool. Document why rollback was not chosen.

---

## 4. Rollback

### 4.1 Standard rollback (preferred)

Use the documented rollback procedure in [`docs/deployment/rollback.md`](../../docs/deployment/rollback.md). Summary:

```bash
# 1. Roll back the Kubernetes deployment to the previous revision
kubectl rollout undo deployment/<service> -n <namespace>

# 2. Watch the rollback complete
kubectl rollout status deployment/<service> -n <namespace> --timeout=5m

# 3. Verify pods are healthy and on the previous image
kubectl get pods -n <namespace> -l app=<service> -o wide
kubectl get deployment <service> -n <namespace> -o jsonpath='{.spec.template.spec.containers[*].image}'
```

For CI/CD-managed releases, prefer the pipeline's rollback job so the deploy record stays consistent:

```bash
# Trigger the rollback workflow for the last known-good SHA
gh workflow run rollback.yml -f service=<service> -f target_sha=<last-good-sha> -f reason="INC-<id>"
```

### 4.2 Verify rollback

- [ ] Error rate and latency return to baseline within 10 minutes.
- [ ] Synthetic probes pass.
- [ ] No new crash loops or `OOMKilled` events.
- [ ] Health endpoints return `200`.
- [ ] Spot-check the critical user journey (login → core action → logout).

### 4.3 Configuration / infrastructure rollback

- **Config change:** revert the commit in the config repo and let the sync controller reconcile; confirm with `kubectl diff` before applying.
- **Terraform change:** `git revert` the change, then `terraform plan` (review the diff carefully) and `terraform apply`. Never `terraform destroy` a shared state.
- **Feature flag:** re-enable only after the underlying fix is deployed and verified in staging.

### 4.4 Irreversible changes (schema migrations, data backfills)

If the deploy included a **destructive or irreversible migration**:

1. **Do not** run `rollout undo` blindly — the previous code may be incompatible with the new schema.
2. Check whether the migration is backward-compatible (expand/contract pattern). If yes, roll back the application only.
3. If not compatible, mitigate forward: disable the affected feature, apply a hotfix, or restore from the pre-migration backup per the [Database Failure runbook](./database-failure.md#4-restore).
4. Escalate to the database owner and incident commander immediately.

### 4.5 Post-rollback

- Keep the deploy freeze in place until root cause is understood.
- Open a follow-up issue with the `postmortem` label and link the incident.
- Do **not** re-deploy the same SHA without a fix and a passing staging verification.

---

## 5. Escalation

### 5.1 Escalation matrix

| Condition | Escalate to | Channel | Target response |
|---|---|---|---|
| Any SEV-2 bad deploy | Incident Commander (on-call rotation) | `#incident-response` | 5 min |
| Customer-facing impact > 15 min | Engineering Manager + Support Lead | `#incident-response` | 10 min |
| Data loss / corruption suspected | Database owner + Security | `#incident-response` + page | Immediate |
| Security regression (auth bypass, secret leak) | Security on-call | Page via PagerDuty | Immediate |
| Rollback fails or is unavailable | Release Eng Lead + Platform Lead | `#incident-response` | 10 min |
| SEV-1 declared | VP Engineering + Comms | `#incident-response` | 15 min |

### 5.2 Escalation triggers

Escalate immediately if **any** of the following occur:

- Rollback does not restore health within 15 minutes.
- The fault affects authentication, payments, or data integrity.
- The deploy touched shared infrastructure (networking, DNS, IAM).
- You are unsure whether the change is reversible.
- The incident has been open > 30 minutes without a clear mitigation path.

### 5.3 Communication cadence

- **SEV-1:** status update every 15 minutes; public status page update within 30 minutes.
- **SEV-2:** status update every 30 minutes.
- Use the incident channel as the single source of truth; keep the timeline updated in real time.

---

## 6. Evidence Preservation

Preserve evidence **before** pods are garbage-collected or logs rotate. Do this in parallel with mitigation — do not wait until after recovery.

### 6.1 Capture immediately

```bash
INCIDENT=INC-<id>
EVIDENCE_DIR=evidence/${INCIDENT}
mkdir -p "${EVIDENCE_DIR}"

# Deployment and rollout state
kubectl rollout history deployment/<service> -n <namespace> > "${EVIDENCE_DIR}/rollout-history.txt"
kubectl get deployment <service> -n <namespace> -o yaml > "${EVIDENCE_DIR}/deployment.yaml"
kubectl get replicasets -n <namespace> -l app=<service> -o yaml > "${EVIDENCE_DIR}/replicasets.yaml"

# Pod state and events
kubectl get pods -n <namespace> -l app=<service> -o yaml > "${EVIDENCE_DIR}/pods.yaml"
kubectl get events -n <namespace> --sort-by=.lastTimestamp > "${EVIDENCE_DIR}/events.txt"

# Logs from the faulty revision (current and previous container)
kubectl logs -n <namespace> -l app=<service> --all-containers --tail=-1 > "${EVIDENCE_DIR}/logs-current.txt"
kubectl logs -n <namespace> -l app=<service> --all-containers --previous --tail=-1 > "${EVIDENCE_DIR}/logs-previous.txt"

# Metrics snapshot (Prometheus range query around the deploy window)
curl -sG "${PROM_URL}/api/v1/query_range" \
  --data-urlencode 'query=sum(rate(http_requests_total{status=~"5.."}[5m]))' \
  --data-urlencode "start=${DEPLOY_TS_MINUS_30M}" \
  --data-urlencode "end=${NOW}" \
  --data-urlencode 'step=60' > "${EVIDENCE_DIR}/error-rate.json"
```

### 6.2 Record the deploy metadata

- Deploy ID, commit SHA, image digest, and the diff (`git diff <last-good>..<bad>`).
- CI/CD run URL and logs (`.github/workflows/deploy.yml` run).
- Feature-flag state at the time of the incident (export the flag audit log).
- Any manual commands run during mitigation, with timestamps and operator names.

### 6.3 Handling and retention

- Store evidence in the incident's restricted folder (`s3://<org>-incident-evidence/${INCIDENT}/`), **not** in the public repo.
- Redact secrets, tokens, and PII before sharing outside the incident team.
- Retain for **90 days** (or longer if a security incident or legal hold applies).
- Attach the evidence index to the postmortem issue.

---

## 7. Post-Incident

1. **Postmortem** within 5 business days (blameless, template in `docs/postmortems/template.md`).
2. **Follow-up actions** tracked as issues with owners and due dates; link them in the postmortem.
3. **Runbook update:** if this runbook was missing a step or had a wrong command, open a PR against `monitoring/runbooks/bad-deployment.md`.
4. **Guardrail improvements:** add a canary gate, automated rollback trigger, or smoke test that would have caught this class of failure.
5. **Tabletop validation:** record any new failure modes in the [Tabletop Exercises](./tabletop-exercises.md) log.

---

## 8. Quick Reference Card

```
DETECT   → DeployHealth dashboard + deploy timeline correlation (≤5 min)
DECLARE  → #incident-response, freeze pipeline, notify IC
MITIGATE → flag kill switch → pause/abort rollout → rollback
ROLLBACK → kubectl rollout undo  |  gh workflow run rollback.yml
VERIFY   → error rate, latency, probes, critical journey
ESCALATE → §5.1 matrix; SEV-1 → VP Eng + Comms
EVIDENCE → evidence/INC-<id>/ (logs, events, metrics, deploy metadata)
CLOSE    → postmortem ≤5 days, follow-up issues, runbook PR
```

---

## 9. Revision History

| Date | Author | Change |
|---|---|---|
| 2025-01-15 | Release Engineering | Initial version (Backlog #130) |
| 2025-01-22 | Release Engineering | Added irreversible-migration guidance (§4.4) after tabletop exercise |
</｜｜DSML｜｜ parameter>
</｜｜DSML｜｜ invoke>
</｜｜DSML｜｜ calls>