# Network Outage Runbook

**Severity:** SEV-1 (total loss of connectivity) / SEV-2 (partial or degraded connectivity)
**Owner:** Platform / SRE on-call
**Last reviewed:** 2025-01-15
**Related runbooks:** [compromised-keys.md](./compromised-keys.md), [database-failure.md](./database-failure.md), [bad-deployment.md](./bad-deployment.md)

---

## 1. Overview

This runbook covers loss or severe degradation of network connectivity affecting production services, including:

- Total or partial loss of ingress (users cannot reach the service)
- Loss of egress (service cannot reach dependencies: database, third-party APIs, package registries)
- Inter-AZ / inter-region connectivity failures
- DNS resolution failures
- Load balancer, CDN, or edge proxy failures
- Firewall / security group / network policy misconfiguration

Use this runbook when connectivity is the suspected root cause. If the symptom is elevated 5xx errors with healthy network paths, start with [bad-deployment.md](./bad-deployment.md) instead.

---

## 2. Detection

### 2.1 Automated alerts

The following alerts should fire from the existing monitoring stack (Prometheus + Alertmanager, Grafana dashboards, and synthetic probes):

| Alert | Source | Threshold | Meaning |
|---|---|---|---|
| `IngressAvailabilityLow` | Synthetic HTTP probe (`monitoring/probes/`) | < 99% success over 2m | Users cannot reach the edge |
| `LoadBalancerUnhealthyHosts` | Cloud LB metrics / `nginx_ingress_upstream_health` | > 0 unhealthy backends for 2m | Backends unreachable from LB |
| `EgressProbeFailing` | Synthetic egress probe (`monitoring/probes/egress.sh`) | Any failure over 3m | Service cannot reach dependencies |
| `DNSResolutionFailure` | `blackbox_exporter` DNS probe | Any failure over 2m | DNS resolution broken |
| `PacketLossHigh` | Node exporter / network exporter | > 5% loss on any link for 5m | Underlying link degradation |
| `TLSHandshakeErrors` | Edge proxy metrics | > 1% error rate over 5m | TLS/edge termination problem |
| `ServiceMeshRetryStorm` | Envoy / Istio metrics | Retry rate > 10x baseline | Downstream connectivity failure |

### 2.2 Dashboards

- **Network Overview:** `monitoring/dashboards/network-overview.json` — ingress/egress throughput, error rates, latency by region.
- **Edge & LB:** `monitoring/dashboards/edge-lb.json` — LB health, TLS errors, upstream status.
- **Dependency Health:** `monitoring/dashboards/dependencies.json` — DB, cache, and third-party reachability.

### 2.3 Manual confirmation

Before declaring an incident, confirm the scope:

```bash
# From a workstation outside the cluster
curl -sS -o /dev/null -w "%{http_code} %{time_total}s\n" https://api.example.com/healthz

# From inside the cluster (kubectl exec into a debug pod)
kubectl -n prod run netdebug --rm -it --image=nicolaka/netshoot -- \
  curl -sS -o /dev/null -w "%{http_code} %{time_total}s\n" https://api.example.com/healthz

# DNS check
dig +short api.example.com @1.1.1.1
dig +short api.example.com @<internal-resolver>

# Egress check to dependencies
kubectl -n prod run netdebug --rm -it --image=nicolaka/netshoot -- \
  sh -c 'nc -zv db.internal 5432; nc -zv cache.internal 6379'
```

Record the exact commands and outputs — these are evidence (see §6).

### 2.4 Scope triage

Determine which of these is true and note it in the incident channel:

1. **Global** — all regions, all users affected.
2. **Regional** — one cloud region / AZ affected.
3. **Edge-only** — CDN/LB/DNS affected, backends healthy.
4. **Egress-only** — users can reach us, we cannot reach dependencies.
5. **Internal-only** — service-to-service mesh broken, external traffic fine.

---

## 3. Mitigation

Work through these in order. Each step should be time-boxed; if it does not help within the stated window, move on and escalate.

### 3.1 Stabilize the edge (target: 5 minutes)

1. **Check the status pages** of cloud provider, CDN, DNS provider, and any third-party dependency. If a provider incident is confirmed, note the incident ID and skip to §5 (escalation) while applying local workarounds below.
2. **Fail over to a healthy region** if regional:
   ```bash
   # Using the deployment tooling (see deploy/README.md)
   ./deploy/scripts/failover.sh --from us-east-1 --to us-west-2 --service api
   ```
   Confirm DNS/GeoDNS has switched (`dig` from multiple resolvers) and synthetic probes recover.
3. **Drain unhealthy backends** from the load balancer if backends are the problem:
   ```bash
   kubectl -n prod patch svc api -p '{"spec":{"selector":{"drain":"true"}}}'
   ```
   (Or use the LB console / `deploy/scripts/lb-drain.sh`.)
4. **Bypass CDN** if the CDN is the failing component: switch the DNS record to the origin LB using `deploy/scripts/dns-switch.sh --record api --target origin-lb`.

### 3.2 Restore egress (target: 10 minutes)

1. **Check NAT gateway / egress IP health** in the cloud console and via `monitoring/dashboards/network-overview.json`.
2. **Rotate to a standby NAT gateway** if one is unhealthy:
   ```bash
   ./deploy/scripts/nat-failover.sh --az us-east-1a
   ```
3. **Verify security group / network policy changes.** If a recent change is suspected, see §4 (rollback).
4. **Check DNS for dependencies.** If internal DNS is failing, verify CoreDNS pods:
   ```bash
   kubectl -n kube-system get pods -l k8s-app=kube-dns
   kubectl -n kube-system logs -l k8s-app=kube-dns --tail=100
   ```

### 3.3 Reduce blast radius

- **Enable rate limiting / circuit breaking** at the edge to protect remaining capacity:
  ```bash
  kubectl -n prod apply -f deploy/overlays/incident/ratelimit.yaml
  ```
- **Shed non-critical traffic** (e.g., disable batch/analytics endpoints) via feature flags in `config/feature-flags.yaml`.
- **Scale up healthy replicas** in unaffected regions if capacity allows:
  ```bash
  kubectl -n prod scale deploy/api --replicas=<N>
  ```

### 3.4 Communicate

- Post initial status in `#incident-<id>` and update the public status page within 15 minutes of declaration.
- Use the incident template in `docs/incident-comms/templates/initial.md`.

---

## 4. Rollback

If the outage correlates with a recent change (deploy, infra change, DNS change, firewall rule), roll back first — it is usually the fastest path to recovery.

### 4.1 Identify the change

```bash
# Recent deployments
./deploy/scripts/history.sh --service api --since 2h

# Recent infra changes (Terraform)
git -C infra log --since="2 hours ago" --oneline

# Recent DNS changes
./deploy/scripts/dns-history.sh --record api.example.com --since 2h
```

### 4.2 Roll back

- **Application deployment:** follow [bad-deployment.md](./bad-deployment.md) §4.
  ```bash
  ./deploy/scripts/rollback.sh --service api --to <previous-revision>
  ```
- **Infrastructure (Terraform):**
  ```bash
  cd infra/env/prod
  terraform plan -target=<resource>   # confirm the diff is the revert
  terraform apply -target=<resource>
  ```
- **DNS:** revert to the previous record set:
  ```bash
  ./deploy/scripts/dns-switch.sh --record api --target <previous-target> --ttl 60
  ```
- **Firewall / security group / network policy:** revert the specific rule via the IaC change or console, then re-verify with the §2.3 checks.

### 4.3 Verify recovery

Re-run the §2.3 manual checks and confirm all §2.1 alerts have cleared. Do not close the incident until synthetic probes have been green for at least 10 minutes.

---

## 5. Escalation

### 5.1 Escalation path

| Level | Who | When | Contact |
|---|---|---|---|
| L1 | On-call SRE | Immediately on alert | PagerDuty `sre-primary` |
| L2 | Platform lead | If not mitigated in 15 min, or SEV-1 declared | PagerDuty `platform-lead` |
| L3 | Network/infra engineer | If cloud networking or BGP/DNS is suspected | PagerDuty `network-oncall` |
| L4 | Engineering manager / CTO | SEV-1 > 30 min, or customer-facing data impact | Phone tree in `docs/oncall/contacts.md` |
| Vendor | Cloud provider TAM / support | Provider incident suspected | Support portal + TAM email in `docs/oncall/vendors.md` |

### 5.2 Escalation triggers

Escalate immediately (do not wait for the time box) if:

- Customer data may be exposed or lost.
- The outage is global and no workaround is found within 15 minutes.
- A security control (WAF, firewall, TLS) is bypassed as part of mitigation.
- The incident involves a suspected compromise — pivot to [compromised-keys.md](./compromised-keys.md).

### 5.3 Incident roles

For SEV-1, assign an **Incident Commander** (IC), **Communications Lead**, and **Scribe** per `docs/incident-response/roles.md`. The IC owns the timeline and decisions; the Scribe records every action with timestamps.

---

## 6. Evidence preservation

Preserve evidence **before** destructive remediation where possible, and always before closing the incident.

### 6.1 Capture immediately

```bash
# Create an evidence directory keyed by incident ID
export INC=INC-<id>
mkdir -p evidence/$INC

# Alert history
curl -s "$ALERTMANAGER_URL/api/v2/alerts" > evidence/$INC/alerts.json

# Metrics snapshot (last 2h, 15s step) for key series
./monitoring/scripts/snapshot.sh --since 2h --out evidence/$INC/metrics/

# Kubernetes state
kubectl -n prod get all,events -o yaml > evidence/$INC/k8s-state.yaml
kubectl -n prod describe pods > evidence/$INC/pods-describe.txt

# Network diagnostics
kubectl -n prod run netdebug --rm -it --image=nicolaka/netshoot -- \
  sh -c 'ip addr; ip route; cat /etc/resolv.conf; ss -tulpn' > evidence/$INC/netdebug.txt

# Edge/LB logs (last 30m)
./deploy/scripts/fetch-logs.sh --component edge --since 30m --out evidence/$INC/edge-logs/
```

### 6.2 Preserve configuration and change history

- Export the current DNS zone, LB config, security groups, and network policies to `evidence/$INC/config/`.
- Record the output of `./deploy/scripts/history.sh` and `git -C infra log` for the incident window.
- If a provider incident is involved, save the provider's status page snapshot and incident ID.

### 6.3 Handling rules

- **Do not** delete logs, rotate away evidence, or `kubectl delete` failing pods before capturing their state.
- Evidence directories are uploaded to the incident record in `docs/incidents/` and retained per the retention policy in `docs/compliance/retention.md` (minimum 1 year for SEV-1).
- If a security compromise is suspected, follow the chain-of-custody procedure in `docs/security/evidence-handling.md` and notify Security immediately.

---

## 7. Post-incident

1. **Timeline:** the Scribe compiles a minute-by-minute timeline from the incident channel and evidence.
2. **Postmortem:** schedule within 5 business days for SEV-1/SEV-2 using `docs/incidents/templates/postmortem.md`.
3. **Follow-up actions:** file tickets for every action item, assign owners and due dates, and track them in the reliability backlog.
4. **Runbook update:** if this runbook was missing a step or had a wrong threshold, open a PR against `monitoring/runbooks/network-outage.md` as part of the postmortem.

---

## 8. Quick reference

| Task | Command / Location |
|---|---|
| Network dashboard | `monitoring/dashboards/network-overview.json` |
| Synthetic probes | `monitoring/probes/` |
| Failover | `./deploy/scripts/failover.sh` |
| Rollback deploy | `./deploy/scripts/rollback.sh` |
| DNS switch | `./deploy/scripts/dns-switch.sh` |
| NAT failover | `./deploy/scripts/nat-failover.sh` |
| Evidence snapshot | `./monitoring/scripts/snapshot.sh` |
| Escalation contacts | `docs/oncall/contacts.md` |
| Incident roles | `docs/incident-response/roles.md` |