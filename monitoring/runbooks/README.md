# SLO Alert Runbooks

This directory contains runbooks for every service-level objective (SLO) alert defined in `monitoring/alerts.yml`. Each alert's `runbook_url` annotation points to the matching section below (or to an individual runbook file in this directory).

## SLO Framework

Service-level objectives are measured continuously from production telemetry (request metrics, poller metrics, and data-freshness gauges). Each SLO defines:

- **Measurement window** — the rolling window over which the indicator is evaluated, and the compliance period over which the objective must hold.
- **Error budget** — the amount of allowed bad time/events within the compliance period. When the budget is exhausted, feature work for the owning service pauses in favor of reliability work until the budget recovers.
- **User-facing impact** — what users or downstream consumers experience when the SLO is breached, which determines alert severity and urgency.

### Service-Level Objectives

| SLO | Indicator | Measurement window | Objective | Error budget | User-facing impact | Alert | Severity | Owner |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Latency | p95 request latency | 5-min rolling windows, evaluated over a 30-day compliance period | p95 < 500 ms for 99% of 5-min windows | 1% of 5-min windows (~7.2 h per 30 days) may exceed 500 ms | Slow pages, timeouts, and abandoned requests for API consumers | `HighLatency` | warning | Platform Team (`@platform-oncall`) |
| Error rate | 5xx responses / total requests | 30-min rolling window, evaluated over a 30-day compliance period | < 1% 5xx over 30 min | 1% of requests (~7.2 h of budget per 30 days) | Failed requests and visible errors for API consumers | `HighErrorRate` | critical | Platform Team (`@platform-oncall`) |
| Poller lag | Seconds behind source | 5-min rolling windows, evaluated over a 30-day compliance period | < 60 s for 99% of the time | 1% of time (~7.2 h per 30 days) may exceed 60 s lag | Delayed ingestion; downstream consumers see data arriving late | `PollerLagHigh` | warning | Data Engineering (`@data-oncall`) |
| Data freshness | Age of newest record | Continuous gauge, evaluated over a 30-day compliance period | < 5 min | 1% of time (~7.2 h per 30 days) may exceed 5 min staleness | Consumers read stale data and may make decisions on outdated information | `StaleData` | critical | Data Engineering (`@data-oncall`) |

Owners are responsible for keeping thresholds, severities, error budgets, and these runbooks current. Escalation follows the standard on-call rotation.

## Alert Ownership

| Alert | Owning team | Primary on-call | Escalation path |
| --- | --- | --- | --- |
| `HighLatency` | Platform Team | `@platform-oncall` | Platform on-call → Platform Team lead → Incident commander |
| `HighErrorRate` | Platform Team | `@platform-oncall` | Platform on-call → Platform Team lead → Incident commander |
| `PollerLagHigh` | Data Engineering | `@data-oncall` | Data on-call → Data Engineering lead → Incident commander |
| `StaleData` | Data Engineering | `@data-oncall` | Data on-call → Data Engineering lead → Incident commander |

Every alert in `monitoring/alerts.yml` must have a `runbook_url` annotation pointing to a section in this file (or an individual runbook file in this directory) and an `owner` annotation naming the responsible team. Adding or changing an alert requires updating this table in the same change.

## Escalation

1. **Acknowledge** the alert within the on-call acknowledgement target (5 minutes for critical, 30 minutes for warning).
2. **Triage** using the runbook section for the alert; record findings in the incident channel.
3. **Escalate** to the owning team lead if the alert is not mitigated within 30 minutes (critical) or 2 hours (warning), or immediately if user-facing impact is confirmed and growing.
4. **Declare an incident** and page the incident commander for any critical alert that is not mitigated within 30 minutes or any alert with confirmed broad user-facing impact.
5. **Post-incident:** the owning team updates the runbook and SLO thresholds if the alert was noisy, missing, or the runbook was not actionable.

## Support Boundaries

- **In scope for on-call:** production alerts defined in `monitoring/alerts.yml`, their runbooks, and mitigation of the user-facing impact described above.
- **Out of scope for on-call:** development/staging environments, individual customer data questions, feature requests, and non-production test failures. These go through the normal support and issue-tracking channels.
- **Upstream dependencies:** if the root cause is an external source or third-party outage, the owning team notifies consumers, monitors recovery, and does not attempt workarounds outside the runbook without lead approval.
- **Business hours vs. on-call:** warning-severity alerts are handled during business hours unless they are trending toward a critical breach; critical alerts are handled 24/7 by the owning on-call rotation.

---

## Critical Alert Ownership and Escalation Matrix

Every critical alert has a named owner, an escalation path, and an actionable runbook. Warning alerts follow the same ownership but page only during business hours.

| Alert | Owner | Escalation Path | Runbook |
| --- | --- | --- | --- |
| `HighErrorRate` | Platform Team (`@platform-oncall`) | Primary on-call → Platform Team lead → Engineering Manager → Incident Commander (open incident) | [HighErrorRate](#higherrorrate) |
| `StaleData` | Data Engineering (`@data-oncall`) | Primary on-call → Data Engineering lead → Engineering Manager → Incident Commander (open incident) | [StaleData](#staledata) |

Escalation timing: page the primary on-call immediately; if unacknowledged within 15 minutes, escalate to the team lead; if unresolved after 30 minutes, escalate to the Engineering Manager and open an incident using the [incident response runbook](incident-response.md).

---

## Incident Response and Recovery Runbooks

These runbooks cover infrastructure and operational incidents that may trigger or accompany the SLO alerts above. Each includes detection, mitigation, rollback, escalation, and evidence-preservation steps.

| Scenario | Runbook |
| --- | --- |
| Network outage | [network-outage.md](network-outage.md) |
| Compromised keys / credentials | [compromised-keys.md](compromised-keys.md) |
| Database failure | [database-failure.md](database-failure.md) |
| Bad deployment | [bad-deployment.md](bad-deployment.md) |
| General incident response | [incident-response.md](incident-response.md) |

### Tabletop Exercise

Procedures are validated through periodic tabletop exercises. The most recent exercise, its findings, and follow-up actions are recorded in [tabletop-exercises.md](tabletop-exercises.md).

---

## HighLatency

- **Meaning:** The p95 request latency SLO is burning budget — p95 latency has exceeded 500 ms for more than 5 minutes.
- **Severity:** warning
- **Owner:** Platform Team (`@platform-oncall`)
- **User-facing impact:** Slow responses, timeouts, and abandoned requests for API consumers.
- **Escalation:** Platform on-call → Platform Team lead → Incident commander (see [Escalation](#escalation)).
- **Investigation:**
  1. Check the latency dashboard for which endpoints/regions are affected.
  2. Correlate with recent deploys, config changes, or traffic spikes.
  3. Inspect downstream dependencies (database, cache, external APIs) for elevated response times.
  4. Review saturation metrics (CPU, memory, connection pools) on affected instances.
- **Remediation:**
  1. If caused by a recent deploy, roll back or scale out.
  2. If a downstream dependency is slow, apply circuit breaking / caching or fail over.
  3. If traffic-driven, scale horizontally and confirm autoscaling is functioning.
  4. If sustained, escalate to the Platform Team lead and open an incident.

## HighErrorRate

- **Meaning:** The error-rate SLO is burning budget — 5xx responses exceed 1% of total requests over 30 minutes.
- **Severity:** critical
- **Owner:** Platform Team (`@platform-oncall`)
- **User-facing impact:** Failed requests and visible errors for API consumers.
- **Escalation:** Platform on-call → Platform Team lead → Incident commander (see [Escalation](#escalation)).
- **Investigation:**
  1. Identify the failing endpoints and error codes from logs/traces.
  2. Check for recent deploys, feature-flag changes, or dependency outages.
  3. Verify database and external service health.
  4. Confirm whether errors are client-induced (bad input) or server-side.
- **Remediation:**
  1. Roll back the most recent change if errors started immediately after it.
  2. Fail over or disable the failing dependency path.
  3. If errors are client-induced, add validation and notify API consumers.
  4. Page the on-call lead and open an incident if the rate keeps climbing.

## PollerLagHigh

- **Meaning:** The poller is more than 60 seconds behind the source for over 10 minutes; data ingestion is falling behind.
- **Severity:** warning
- **Owner:** Data Engineering (`@data-oncall`)
- **User-facing impact:** Delayed ingestion; downstream consumers see data arriving late.
- **Escalation:** Data on-call → Data Engineering lead → Incident commander (see [Escalation](#escalation)).
- **Investigation:**
  1. Check poller logs for errors, retries, or rate limiting from the source.
  2. Inspect poller throughput and queue depth.
  3. Verify source API health and any upstream rate limits or outages.
  4. Check resource saturation on poller workers.
- **Remediation:**
  1. Scale out poller workers or increase batch size if throughput-bound.
  2. Back off and retry if rate-limited by the source.
  3. Restart stuck workers.
  4. If lag continues to grow, escalate to Data Engineering lead.
- **Related runbook:** For measuring current lag, inspecting checkpoints, replaying events, and repairing index consistency after an RPC or database outage, follow [docs/indexer-consistency-recovery.md](../../docs/indexer-consistency-recovery.md).

## StaleData

- **Meaning:** The data-freshness SLO is breached — the newest record is older than 5 minutes, so consumers may be seeing stale data.
- **Severity:** critical
- **Owner:** Data Engineering (`@data-oncall`)
- **User-facing impact:** Consumers read stale data and may make decisions on outdated information.
- **Escalation:** Data on-call → Data Engineering lead → Incident commander (see [Escalation](#escalation)).
- **Investigation:**
  1. Confirm whether the poller is running and producing records.
  2. Check for upstream source outages or schema changes.
  3. Inspect pipeline stages (ingest, transform, load) for failures.
  4. Review recent pipeline deploys or config changes.
- **Remediation:**
  1. Restart failed pipeline stages and re-run the affected window.
  2. If the source is down, notify consumers and monitor for recovery.
  3. If a schema change broke ingestion, patch the parser and backfill.
  4. Page the on-call lead and open an incident if freshness is not restored quickly.
- **Related runbook:** For measuring current lag, inspecting checkpoints, replaying events, and repairing index consistency after an RPC or database outage, follow [docs/indexer-consistency-recovery.md](../../docs/indexer-consistency-recovery.md).

---

## BreakGlassAccess

- **Meaning:** A human has activated emergency (break-glass) access to production AWS, databases, logs, or signing systems outside the normal time-bounded, approved access path.
- **Severity:** critical
- **Owner:** Security Team (`@security-oncall`)
- **Activation:**
  1. Confirm the incident or change requires production access that cannot wait for the normal approval flow.
  2. Request the break-glass role through the approved identity provider flow; strong authentication (MFA / hardware key) is mandatory and cannot be bypassed.
  3. State the incident/ticket reference and the reason in the access request. Access is granted for a short, fixed window (default 1 hour) and expires automatically.
  4. Never share credentials or extend the window manually; re-request if more time is needed.
- **Logging:**
  1. Every activation, role assumption, and privileged action is written to the immutable audit log (CloudTrail / database audit logs / signing-system audit trail).
  2. Confirm the activation event appears in the audit log before proceeding; if it does not, stop and escalate to `@security-oncall`.
- **Alerting:**
  1. Activation pages `@security-oncall` and posts to the `#security-alerts` channel automatically.
  2. The on-call security engineer acknowledges the alert and records the incident reference in the alert thread.
  3. If the activation is unexpected or unexplained, treat it as a potential compromise: revoke the session immediately and open a security incident.
- **Deactivation:**
  1. End the session and revoke the break-glass role as soon as the task is complete — do not wait for automatic expiry.
  2. Rotate any credentials or signing keys that were accessed or used during the session.
  3. Confirm in the audit log that the session is closed and no lingering sessions remain.
- **Post-incident review:**
  1. A post-incident review of every break-glass use is mandatory and must be completed within 5 business days.
  2. The review records who activated access, why, what actions were taken, whether the access was justified, and any follow-up actions.
  3. Findings are tracked to closure by the Security Team and reported in the periodic access review.

## AccessReview

- **Meaning:** Scheduled review of human access roles to production AWS, databases, logs, and signing systems to confirm roles remain time-bounded, least-privilege, and strongly authenticated.
- **Severity:** warning
- **Owner:** Security Team (`@security-oncall`)
- **Procedure:**
  1. Export the current list of production roles, their members, expiry/max session duration, and authentication requirements (MFA / hardware key).
  2. Confirm every role is time-bounded (no standing permanent production access) and requires strong authentication.
  3. For each member, confirm the access is still needed for their current responsibilities; remove or downgrade anything unjustified.
  4. Review all break-glass activations since the last review and confirm each has a completed post-incident review.
  5. Record the review outcome, approver, and date in the access review log; open tickets for any remediation and track them to closure.
- **Remediation:**
  1. Revoke stale or unjustified access immediately and notify the affected owner.
  2. Convert any permanent production access into a time-bounded, approval-gated role.
  3. Escalate repeated or unexplained break-glass use to the Security Team lead.
## CostBudgetThreshold

- **Meaning:** A per-environment infrastructure cost budget (ECS scaling, EFS, NAT gateways, logging, and monitoring) has crossed a configured threshold (e.g. 80% forecast, 100% actual, or an anomaly alert) for the current billing period.
- **Severity:** warning (80% forecast / anomaly) · critical (100% actual)
- **Owner:** Platform Team (`@platform-oncall`) — accountable owner for cost budgets; Finance partner is notified for review.
- **Investigation:**
  1. Open the cost explorer filtered by the environment's cost allocation tags (`env`, `service`, `owner`, `cost-center`) and identify which services drove the increase.
  2. Compare against the previous billing period and the budget forecast; check for new resources, scaling events, or untagged spend.
  3. Review ECS desired counts / autoscaling activity, EFS throughput and storage, NAT gateway data processing, and log/monitoring retention and ingestion volume.
  4. Check for runaway jobs, retry storms, or misconfigured retention policies that could inflate usage.
- **Remediation:**
  1. At 80% forecast: confirm the spend is expected; if not, right-size ECS tasks, tighten autoscaling limits, and review EFS/NAT usage.
  2. At 100% actual: apply immediate guardrails (cap autoscaling max counts, reduce log retention, disable non-production NAT egress where possible) and document the actions taken.
  3. Tag any untagged resources so they roll up to the correct environment budget.
  4. Record the outcome in the monthly budget review notes.
- **Escalation:** If the overage is not explained or cannot be bounded within the same business day, escalate to the Platform Team lead (accountable owner) and the Finance partner, and schedule a budget review. Persistent overages trigger a formal review of the environment's budget and cost allocation tags.

## Monthly Budget Review Procedure

1. **Schedule:** The Platform Team lead runs the review in the first week of each month for every environment (dev, staging, production).
2. **Inputs:** Actual vs. budgeted spend per environment, forecast for the current month, anomaly alerts raised, and any open cost actions from the previous review.
3. **Review:** Walk through each service category (ECS, EFS, NAT, logging, monitoring), confirm cost allocation tags are complete, and agree on remediation actions with named owners and due dates.
4. **Output:** Update the budget thresholds if needed, record decisions in the review notes, and confirm the accountable owner and escalation contacts are current.
5. **Follow-up:** Track actions to completion and re-check at the next review; escalate unresolved items to the Platform Team lead.

---

## Testing Alerts

All SLO alerts are validated with controlled failure injection in a non-production environment before being promoted. See the failure-injection test plan for the procedures used to trigger each alert and verify routing, severity, and runbook links.

Notification routing for Slack, PagerDuty, and email is verified by the alert delivery tests. Tests assert that each critical alert routes to its configured destination and that webhook URLs and credentials are never printed or exposed in test output or logs.
## Runbook Coverage Checklist

Before merging a change to `monitoring/alerts.yml`, confirm:

- [ ] Every alert has a `runbook_url` annotation that resolves to a section in this file or a runbook file in this directory.
- [ ] Every alert has an `owner` annotation naming the responsible team, and the team appears in the [Alert Ownership](#alert-ownership) table.
- [ ] The runbook section states the alert's meaning, severity, owner, user-facing impact, investigation steps, remediation steps, and escalation path.
- [ ] The SLO table lists the measurement window, error budget, and user-facing impact for the objective the alert protects.
