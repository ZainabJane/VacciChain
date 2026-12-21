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

---

## Testing Alerts

All SLO alerts are validated with controlled failure injection in a non-production environment before being promoted. See the failure-injection test plan for the procedures used to trigger each alert and verify routing, severity, and runbook links.

## Runbook Coverage Checklist

Before merging a change to `monitoring/alerts.yml`, confirm:

- [ ] Every alert has a `runbook_url` annotation that resolves to a section in this file or a runbook file in this directory.
- [ ] Every alert has an `owner` annotation naming the responsible team, and the team appears in the [Alert Ownership](#alert-ownership) table.
- [ ] The runbook section states the alert's meaning, severity, owner, user-facing impact, investigation steps, remediation steps, and escalation path.
- [ ] The SLO table lists the measurement window, error budget, and user-facing impact for the objective the alert protects.