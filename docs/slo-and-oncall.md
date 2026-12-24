# Service-Level Objectives and On-Call Documentation

This document defines the service-level objectives (SLOs) for the platform, the error budgets derived from them, alert ownership, escalation paths, and on-call responsibilities. It is the source of truth for what "healthy" means in production and who is responsible when it is not.

**Related documents**
- Backlog dependencies: #125 (observability/metrics pipeline), #130 (alerting and paging configuration)
- Runbooks live in [`docs/runbooks/`](./runbooks/) — every production alert below links to one.

---

## 1. Scope and support boundaries

### 1.1 Services covered

| Service | Description | Tier |
| --- | --- | --- |
| `api-gateway` | Public HTTP API entry point, auth, rate limiting | Tier 1 |
| `core-api` | Business logic, persistence, background jobs | Tier 1 |
| `web-app` | Customer-facing web application | Tier 1 |
| `ingest-pipeline` | Data ingestion and normalization | Tier 2 |
| `reporting` | Scheduled reports and exports | Tier 2 |
| `admin-console` | Internal operations tooling | Tier 3 |

**Tier definitions**
- **Tier 1** — Customer-facing; outage directly blocks revenue or core workflows. 24×7 paging.
- **Tier 2** — Degraded experience or delayed data; paging during business hours, best-effort after hours.
- **Tier 3** — Internal only; ticket-based, no paging.

### 1.2 Support boundaries

**In scope for on-call**
- Production incidents affecting Tier 1 and Tier 2 services.
- Alert triage and mitigation, including rollback and feature-flag disablement.
- Customer-impacting data freshness or correctness regressions.
- Security incidents are **out of scope** for on-call — page the Security Incident Response team via the `security-incident` escalation policy (see §5).

**Out of scope for on-call**
- Feature requests, bug reports without production impact, and account/billing questions → route to Support (`support@`).
- Customer-specific configuration or data fixes → route to Customer Success.
- Non-production environments (staging, dev) → owning team during business hours.
- Third-party provider outages → on-call monitors and communicates status, but does not own remediation. See §6.

### 1.3 Support hours

| Tier | Paging | Business-hours support | Best-effort |
| --- | --- | --- | --- |
| Tier 1 | 24×7 | 24×7 | — |
| Tier 2 | 24×7 (severity ≥ SEV2) | Mon–Fri 09:00–18:00 local | After hours |
| Tier 3 | No paging | Mon–Fri 09:00–18:00 local | — |

---

## 2. Service-level objectives

All SLOs are measured over a **rolling 28-day window** unless noted otherwise. Windows are computed on a rolling basis (not calendar-aligned) so that error-budget burn is always current.

**Definitions used throughout**
- **Good event** — a request or job that meets the success criterion for that SLI.
- **Error budget** — `1 − SLO target`, expressed as a percentage of events in the window.
- **User-facing impact** — the observable effect on customers when the SLO is breached.

### 2.1 Availability

| Service | SLI | SLO target | Measurement window | Error budget | User-facing impact when breached |
| --- | --- | --- | --- | --- | --- |
| `api-gateway` | Proportion of non-5xx responses to valid requests | 99.95% | Rolling 28 days | 0.05% (~21 min/month) | API calls fail; integrations and web app show errors |
| `core-api` | Proportion of successful requests (non-5xx) | 99.9% | Rolling 28 days | 0.1% (~43 min/month) | Core workflows (create/update/read) fail or time out |
| `web-app` | Proportion of page loads served successfully (HTTP < 500) | 99.9% | Rolling 28 days | 0.1% (~43 min/month) | Customers cannot load the application |
| `ingest-pipeline` | Proportion of scheduled ingestion runs that complete successfully | 99.5% | Rolling 28 days | 0.5% | Data delayed; downstream reports stale |
| `reporting` | Proportion of scheduled report jobs that complete | 99.0% | Rolling 28 days | 1.0% | Reports missing or late for customers |
| `admin-console` | Proportion of successful requests | 99.0% | Rolling 28 days | 1.0% | Internal tooling unavailable; no direct customer impact |

**Exclusions:** Planned maintenance announced ≥ 72 hours in advance is excluded from availability calculations. Client errors (4xx) are excluded from the denominator except where they indicate a server-side defect (tracked separately).

### 2.2 Latency

| Service | SLI | SLO target | Measurement window | Error budget | User-facing impact when breached |
| --- | --- | --- | --- | --- | --- |
| `api-gateway` | Proportion of requests served in < 300 ms (p95) | 99.0% | Rolling 28 days | 1.0% | Slow API responses; client timeouts and retries |
| `core-api` | Proportion of requests served in < 500 ms (p95) | 99.0% | Rolling 28 days | 1.0% | Sluggish UI interactions; background jobs back up |
| `web-app` | Proportion of page loads with LCP < 2.5 s (p75) | 95.0% | Rolling 28 days | 5.0% | Perceived slowness; abandonment risk |
| `reporting` | Proportion of report jobs completing in < 5 min | 95.0% | Rolling 28 days | 5.0% | Reports arrive late; exports time out |

Latency is measured server-side at the gateway and client-side via RUM for `web-app`. Both are reported on the SLO dashboard.

### 2.3 Data freshness

| Data set | SLI | SLO target | Measurement window | Error budget | User-facing impact when breached |
| --- | --- | --- | --- | --- | --- |
| Ingested events | Proportion of events visible in `core-api` within 5 min of receipt | 99.0% | Rolling 28 days | 1.0% | Customers see stale data; dashboards lag |
| Reporting aggregates | Proportion of daily aggregates refreshed by 06:00 local | 99.0% | Rolling 28 days | 1.0% | Morning reports show yesterday's or older data |
| Search index | Proportion of writes reflected in search within 60 s | 99.5% | Rolling 28 days | 0.5% | Newly created records not findable |

---

## 3. Error budgets and policy

### 3.1 Budget consumption policy

Error budgets are tracked on the SLO dashboard and reviewed weekly in the reliability sync.

| Budget remaining | Policy |
| --- | --- |
| > 50% | Normal operation. Feature work proceeds. |
| 25–50% | Reliability review at next sync. Non-critical changes to the affected service require a second reviewer. |
| 10–25% | **Freeze on non-critical changes** to the affected service. Owning team prioritizes reliability work. |
| < 10% | **Full change freeze** for the affected service except fixes that directly improve the SLI. Incident review required before unfreezing. |
| Exhausted (0%) | Change freeze plus mandatory postmortem and remediation plan approved by the service owner. |

### 3.2 Burn-rate alerting

Multi-window burn-rate alerts are configured per SLO (see §4). A burn rate of `1×` consumes the entire 28-day budget in 28 days. Alerts fire on:
- **Fast burn:** 14.4× over 1 hour (2% of budget in 1 hour) → page.
- **Slow burn:** 6× over 6 hours (5% of budget in 6 hours) → page.
- **Ticket burn:** 1× over 3 days (10% of budget in 3 days) → ticket.

---

## 4. Production alerts, ownership, and runbooks

Every production alert must have an **owner team** and a **linked runbook**. Alerts without both are not permitted in production (enforced by the alerting config lint in #130).

### 4.1 Alert ownership matrix

| Alert | Condition | Severity | Owning team | Runbook |
| --- | --- | --- | --- | --- |
| `GatewayAvailabilityBurn` | `api-gateway` availability fast burn (14.4× / 1h) | SEV1 | Platform | [runbooks/gateway-availability.md](./runbooks/gateway-availability.md) |
| `GatewayLatencyBurn` | `api-gateway` p95 latency fast burn | SEV2 | Platform | [runbooks/gateway-latency.md](./runbooks/gateway-latency.md) |
| `CoreApiAvailabilityBurn` | `core-api` availability fast burn | SEV1 | Core Services | [runbooks/core-api-availability.md](./runbooks/core-api-availability.md) |
| `CoreApiLatencyBurn` | `core-api` p95 latency fast burn | SEV2 | Core Services | [runbooks/core-api-latency.md](./runbooks/core-api-latency.md) |
| `WebAppAvailabilityBurn` | `web-app` availability fast burn | SEV1 | Web | [runbooks/web-app-availability.md](./runbooks/web-app-availability.md) |
| `WebAppLcpRegression` | `web-app` LCP p75 > 2.5 s for 30 min | SEV3 | Web | [runbooks/web-app-lcp.md](./runbooks/web-app-lcp.md) |
| `IngestFreshnessBurn` | Ingested events freshness fast burn | SEV2 | Data Platform | [runbooks/ingest-freshness.md](./runbooks/ingest-freshness.md) |
| `IngestJobFailures` | ≥ 3 consecutive ingestion run failures | SEV2 | Data Platform | [runbooks/ingest-job-failures.md](./runbooks/ingest-job-failures.md) |
| `ReportingAggregateLate` | Daily aggregates not refreshed by 06:00 local | SEV2 | Data Platform | [runbooks/reporting-aggregate-late.md](./runbooks/reporting-aggregate-late.md) |
| `ReportingJobFailures` | ≥ 2 consecutive report job failures | SEV3 | Data Platform | [runbooks/reporting-job-failures.md](./runbooks/reporting-job-failures.md) |
| `SearchIndexLag` | Search index lag > 60 s for 10 min | SEV2 | Search | [runbooks/search-index-lag.md](./runbooks/search-index-lag.md) |
| `DatabaseReplicationLag` | Replica lag > 30 s for 5 min | SEV2 | Platform | [runbooks/db-replication-lag.md](./runbooks/db-replication-lag.md) |
| `ErrorBudgetExhausted` | Any Tier 1 SLO budget at 0% | SEV2 | Service owner | [runbooks/error-budget-exhausted.md](./runbooks/error-budget-exhausted.md) |
| `AdminConsoleDown` | `admin-console` availability < 99% for 1h | SEV3 | Platform | [runbooks/admin-console-down.md](./runbooks/admin-console-down.md) |

### 4.2 Runbook requirements

Each runbook must contain, at minimum:
1. **Alert description** — what fired and why it matters.
2. **Immediate triage steps** — dashboards to open, queries to run, first 5 minutes.
3. **Mitigation actions** — rollback, feature-flag disable, failover, scaling, with exact commands/links.
4. **Escalation contacts** — who to page if mitigation fails.
5. **Verification** — how to confirm the alert has cleared and the SLI has recovered.
6. **Post-incident** — link to the incident template and postmortem process.

Runbooks are reviewed quarterly and after every SEV1/SEV2 incident that touched the alert.

---

## 5. Escalation paths

### 5.1 Severity definitions

| Severity | Definition | Response target |
| --- | --- | --- |
| SEV1 | Tier 1 service down or severely degraded; broad customer impact | Acknowledge ≤ 5 min, mitigate ≤ 30 min |
| SEV2 | Tier 1 degraded or Tier 2 down; partial customer impact | Acknowledge ≤ 15 min, mitigate ≤ 2 h |
| SEV3 | Minor impact, workaround available, or internal-only | Acknowledge ≤ 1 business day |

### 5.2 Escalation ladder

1. **Primary on-call** (owning team) — paged by the alerting system. Acknowledge within the severity target.
2. **Secondary on-call** (owning team) — auto-paged if primary does not acknowledge within the target, or manually if primary requests help.
3. **Team lead / service owner** — paged if the incident is not mitigated within 2× the target, or immediately for SEV1.
4. **Engineering manager on-call** — paged for SEV1 if not mitigated within 60 min, or if multiple teams are needed.
5. **Incident commander** — assigned for SEV1 and multi-team SEV2. Owns communication and coordination; does not debug.
6. **Security Incident Response** — paged directly for suspected security incidents (out of band from the reliability ladder).

### 5.3 Communication

- **Status page** updated within 15 min of SEV1 confirmation, and every 30 min thereafter until resolved.
- **Customer support** notified via the `#incidents` channel for any customer-impacting incident.
- **Postmortem** required for all SEV1 and SEV2 incidents, due within 5 business days.

---

## 6. On-call responsibilities

### 6.1 Rotation

- Rotations are **weekly**, handing over Monday 10:00 local.
- Each team maintains a primary and secondary rotation in the paging tool.
- On-call schedules are published at least 4 weeks ahead; swaps are the responsibility of the individuals involved and must be reflected in the schedule.

### 6.2 Primary on-call duties

- **Acknowledge** pages within the severity response target.
- **Triage** using the linked runbook; mitigate customer impact first, root-cause later.
- **Escalate** early when the runbook does not resolve the issue or when the incident exceeds the response target.
- **Communicate** status in `#incidents` and update the status page for customer-impacting incidents.
- **Hand over** open incidents and ongoing investigations at rotation change.
- **File** a postmortem for SEV1/SEV2 incidents and link it to the alert.

### 6.3 Secondary on-call duties

- Back up the primary; take over if the primary does not acknowledge.
- Handle non-urgent alerts and tickets during business hours.
- Review and update runbooks for alerts that fired during the rotation.

### 6.4 What on-call is *not* responsible for

- Feature development or non-urgent bug fixes.
- Customer support tickets without production impact.
- Changes to SLO targets (requires service owner approval).
- Third-party provider remediation (monitor and communicate only).

### 6.5 Handover checklist

At each rotation change, the outgoing on-call briefs the incoming on-call on:
- Open incidents and their current status.
- Alerts that fired during the rotation and any runbook gaps found.
- Error-budget status for the team's services.
- Upcoming changes or maintenance windows that may affect reliability.

---

## 7. Review cadence

| Activity | Frequency | Owner |
| --- | --- | --- |
| SLO dashboard review | Weekly | Reliability sync (all service owners) |
| Error-budget policy enforcement | Weekly | Service owners |
| Runbook review | Quarterly + after each SEV1/SEV2 | Owning teams |
| On-call rotation health check | Monthly | Engineering managers |
| SLO target review | Quarterly | Service owners + SRE |

---

## 8. Change log

| Date | Change | Author |
| --- | --- | --- |
| — | Initial version (Backlog #148) | SRE |