# VacciChain Uptime Monitoring

Prometheus + Blackbox Exporter + Alertmanager + Grafana stack for health checks and alerting.

## Services monitored

| Service | Endpoint | Check |
|---|---|---|
| Backend (Node.js) | `http://backend:4000/health` | HTTP 200 + `"status":"ok"` |
| Analytics (FastAPI) | `http://python-service:8001/health` | HTTP 200 + `"status":"ok"` |
| Frontend (nginx) | `http://frontend:80` | HTTP 200 |
| Staging backend | `$STAGING_BACKEND_URL/health` | HTTP 200 + `"status":"ok"` |

## Service-level objectives (SLOs)

Beyond basic availability, the stack tracks the following service-level indicators (SLIs) and objectives. Each objective has an owner, a severity for its alert, and a runbook link.

| SLI | Objective (SLO) | Alert | Severity | Owner | Runbook |
|---|---|---|---|---|---|
| Availability | 99.9% of probes succeed over 30d | `ServiceDown` | critical | Platform On-call | [runbooks/service-down.md](runbooks/service-down.md) |
| Latency (p95) | p95 response < 500ms over 5m | `ServiceSlowResponse` | warning | Backend Team | [runbooks/latency.md](runbooks/latency.md) |
| Error rate | < 1% of requests return 5xx over 5m | `HighErrorRate` | critical | Backend Team | [runbooks/error-rate.md](runbooks/error-rate.md) |
| Poller lag | Poller lag < 60s over 10m | `PollerLagHigh` | warning | Data Team | [runbooks/poller-lag.md](runbooks/poller-lag.md) |
| Data freshness | Latest record < 5m old | `StaleData` | warning | Data Team | [runbooks/data-freshness.md](runbooks/data-freshness.md) |

### Alert rules

| Alert | Condition | Severity | Fires after |
|---|---|---|---|
| `ServiceDown` | `probe_success == 0` | critical | 2 minutes |
| `ServiceSlowResponse` | p95 response > 500ms | warning | 5 minutes |
| `ServiceDegraded` | HTTP 503 | warning | 2 minutes |
| `HighErrorRate` | 5xx rate > 1% | critical | 5 minutes |
| `PollerLagHigh` | poller lag > 60s | warning | 10 minutes |
| `StaleData` | data age > 5m | warning | 5 minutes |

Every alert must carry `owner`, `severity`, and `runbook_url` labels (see `alertmanager.yml` routing and `prometheus/alerts.yml`). Alerts missing any of these labels fail CI validation.

## Infrastructure cost budgets and anomaly alerts

Cost budgets are defined per environment in `infrastructure/cost/budgets.yml` (see the [cost budget runbook](runbooks/cost-budget.md) for the full procedure). They cover ECS scaling, EFS storage, NAT gateway data processing, CloudWatch logging ingestion, and monitoring (Prometheus/Grafana) storage.

### Budgets and allocation tags

| Environment | Monthly budget | Alert thresholds | Accountable owner |
|---|---|---|---|
| `staging` | $150 | 50% (forecast), 80% (actual), 100% (actual) | Platform On-call |
| `production` | $600 | 50% (forecast), 80% (actual), 100% (actual) | Platform Lead |

Every billable resource must carry the cost allocation tags `Project=VacciChain`, `Environment=<env>`, `Component=<service>`, and `Owner=<team>`. Resources missing any of these tags are flagged by the weekly tag-compliance check and reported to the accountable owner.

### Budget alert routing and escalation

Budget alerts are emitted as `CostBudgetThresholdExceeded` (warning at 80%, critical at 100%) and `CostAnomalyDetected` (warning) by the cost monitoring job, and are routed through the same Alertmanager instance as the uptime alerts. Each alert carries `owner`, `severity`, `runbook_url`, `environment`, and `budget_name` labels.

| Stage | Trigger | Route | Action |
|---|---|---|---|
| 1. Notify | 50% forecast or 80% actual | Slack `#cost-alerts` + email to accountable owner | Owner reviews the cost breakdown within 2 business days |
| 2. Escalate | 100% actual or anomaly > 25% day-over-day | PagerDuty (accountable owner) + Slack `#cost-alerts` | Owner acknowledges within 1 business day and opens a cost review ticket |
| 3. Review | Any stage 2 escalation | Weekly cost review meeting | Owner documents root cause, remediation, and budget adjustment in the ticket |

### Accountable owner review procedure

1. **Acknowledge** the alert and confirm the affected environment, component, and budget line in the cost dashboard.
2. **Attribute** the spend using the allocation tags; untagged spend is treated as an incident and assigned to the owning team.
3. **Investigate** the top cost drivers (ECS task count/size, EFS growth, NAT data processing, log retention, monitoring retention) and compare against the previous period.
4. **Remediate** with the least invasive change first (e.g. right-size tasks, shorten log retention, enable EFS lifecycle policies) and record the action in the cost review ticket.
5. **Close out** by updating the budget or thresholds in `infrastructure/cost/budgets.yml` if the change is permanent, and confirming the next billing cycle stays within budget.

## Failure-injection testing (non-production)

Alerts are validated with controlled failure injection in a non-production environment before being promoted. Never run these against production.

```bash
# Run the full failure-injection suite against the staging stack
./monitoring/scripts/failure-injection.sh --env staging --scenario all

# Run a single scenario (e.g. latency)
./monitoring/scripts/failure-injection.sh --env staging --scenario latency
```

Available scenarios: `down`, `latency`, `error-rate`, `poller-lag`, `stale-data`. Each scenario injects the fault, waits for the expected alert to fire in Alertmanager, asserts the alert labels (`owner`, `severity`, `runbook_url`), then clears the fault and confirms recovery. Results are written to `monitoring/reports/failure-injection-<timestamp>.json`.

## Notification channels

Configure via environment variables before starting:

```bash
export SLACK_WEBHOOK_URL=https://hooks.slack.com/services/...
export PAGERDUTY_ROUTING_KEY=...
export ALERT_EMAIL=ops@example.com
export SMTP_HOST=smtp.example.com
export SMTP_USER=...
export SMTP_PASSWORD=...
```

## Access control and network exposure

Grafana and Prometheus are **not** exposed to the public internet. By default the stack binds their ports to `127.0.0.1` (localhost) / private interfaces only. Production access must go through a controlled network path — a VPN, a bastion host, or an SSH tunnel — and must be authenticated and authorized.

```bash
# Example: reach Grafana/Prometheus through an SSH tunnel to the bastion
ssh -L 3001:127.0.0.1:3001 -L 9090:127.0.0.1:9090 ops@bastion.example.com
```

### Required credentials

There are no default or shared admin credentials. Grafana and Prometheus refuse to start unless strong credentials are supplied via environment variables:

```bash
export GRAFANA_ADMIN_USER=grafana-admin
export GRAFANA_PASSWORD="$(openssl rand -base64 32)"   # strong, unique, stored in a secret manager
export PROMETHEUS_USER=prometheus
export PROMETHEUS_PASSWORD="$(openssl rand -base64 32)"
```

- Never commit these values or reuse the legacy `admin` / `admin` defaults.
- Anonymous access must remain disabled (`GF_AUTH_ANONYMOUS_ENABLED=false`); Grafana requires login for all routes.
- Prometheus must be fronted by an authenticating reverse proxy (or equivalent) using `PROMETHEUS_USER` / `PROMETHEUS_PASSWORD`.
- Do not publish listener ports on `0.0.0.0` or any public interface. Deployment validation rejects default passwords and public listener exposure, so a misconfigured deployment fails before it is promoted.
### Alert ownership and escalation

Every critical alert has a named owner, an escalation path, and an actionable runbook. Ownership is encoded in the `owner` label on the alert rule and enforced by CI validation.

| Alert | Owner | Primary channel | Escalation path | Runbook |
|---|---|---|---|---|
| `ServiceDown` | Platform On-call | PagerDuty (P1) + Slack `#alerts-critical` | Primary on-call → Platform lead (15m) → Engineering manager (30m) | [runbooks/service-down.md](runbooks/service-down.md) |
| `HighErrorRate` | Backend Team | PagerDuty (P1) + Slack `#alerts-critical` | Backend on-call → Backend lead (15m) → Platform lead (30m) | [runbooks/error-rate.md](runbooks/error-rate.md) |
| `ServiceSlowResponse` | Backend Team | Slack `#alerts-warnings` + email | Backend on-call → Backend lead (next business day) | [runbooks/latency.md](runbooks/latency.md) |
| `PollerLagHigh` | Data Team | Slack `#alerts-warnings` + email | Data on-call → Data lead (next business day) | [runbooks/poller-lag.md](runbooks/poller-lag.md) |
| `StaleData` | Data Team | Slack `#alerts-warnings` + email | Data on-call → Data lead (next business day) | [runbooks/data-freshness.md](runbooks/data-freshness.md) |

Escalation timings are configured in `alertmanager.yml` (`repeat_interval` and `group_wait` per route). Critical alerts page immediately; warnings are batched and delivered to Slack and email.

### Notification routing tests

Slack, PagerDuty, and email routing is covered by automated tests that validate the configured routes without exposing webhook credentials:

```bash
# Validate Alertmanager routing and notification config (no network calls)
./monitoring/scripts/test-notifications.sh
```

The tests assert that each alert label set matches the expected receiver (`slack`, `pagerduty`, `email`), that critical alerts route to PagerDuty, and that any webhook URL, routing key, or SMTP password is redacted in test output and logs. Credentials are never printed, committed, or included in test reports.

## Incident response runbooks

Actionable procedures for major incidents live under `monitoring/runbooks/`:

| Scenario | Runbook |
|---|---|
| Network outage | [runbooks/incident-network-outage.md](runbooks/incident-network-outage.md) |
| Compromised keys | [runbooks/incident-compromised-keys.md](runbooks/incident-compromised-keys.md) |
| Database failure | [runbooks/incident-database-failure.md](runbooks/incident-database-failure.md) |
| Bad deployment | [runbooks/incident-bad-deployment.md](runbooks/incident-bad-deployment.md) |

Each runbook covers detection, mitigation, rollback, escalation, and evidence preservation. Procedures are validated by a tabletop exercise; the most recent exercise and its follow-up actions are recorded in [runbooks/tabletop-exercise.md](runbooks/tabletop-exercise.md).

## Run

```bash
# Start monitoring stack alongside the main app
docker compose -f docker-compose.yml -f monitoring/docker-compose.monitoring.yml up

# Or standalone
cd monitoring
docker compose -f monitoring/docker-compose.monitoring.yml up
```

## Dashboards

All consoles are bound to localhost/private interfaces and require authentication. Access them only through the controlled network path described above.

- Grafana: http://127.0.0.1:3001 (login with `$GRAFANA_ADMIN_USER` / `$GRAFANA_PASSWORD`)
- Prometheus: http://127.0.0.1:9090 (authenticated via `$PROMETHEUS_USER` / `$PROMETHEUS_PASSWORD`)
- Alertmanager: http://127.0.0.1:9093
- Blackbox Exporter: http://127.0.0.1:9115
