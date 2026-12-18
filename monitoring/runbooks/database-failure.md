# Database Failure Runbook

**Runbook ID:** RB-DB-001
**Owner:** Platform / Reliability Engineering
**Severity:** SEV1 (data unavailable) / SEV2 (degraded)
**Last reviewed:** 2025-01-15
**Related:** `docs/restore_procedure.md`, `monitoring/runbooks/network-outage.md`, `monitoring/runbooks/bad-deployment.md`

---

## 1. Scope

This runbook covers failure of the primary PostgreSQL database cluster, including:

- Primary instance crash or unresponsiveness
- Storage exhaustion or corruption
- Replication lag / broken replication
- Accidental data deletion or destructive migration
- Failover failure (primary and standby both unavailable)

It does **not** cover application-level query performance issues (see the performance runbook) or credential compromise (see `monitoring/runbooks/compromised-keys.md`).

---

## 2. Detection

### 2.1 Automated alerts

| Alert | Source | Threshold | Severity |
|---|---|---|---|
| `PostgresDown` | Prometheus `up{job="postgres"}` | `== 0` for 1m | SEV1 |
| `PostgresReplicationLag` | `pg_replication_lag_seconds` | `> 300s` for 5m | SEV2 |
| `PostgresDiskSpaceLow` | `node_filesystem_avail_bytes` | `< 10%` for 5m | SEV2 |
| `PostgresConnectionSaturation` | `pg_stat_activity_count` | `> 90%` of `max_connections` for 5m | SEV2 |
| `PostgresBackupFailed` | backup job exit code | any failure | SEV2 |
| `PostgresBackupAgeHigh` | `pg_backup_last_success_timestamp` | `> 26h` | SEV2 |

### 2.2 Manual / user-reported signals

- API returns `5xx` with `connection refused` or `too many connections` in logs
- `psql` connection attempts time out
- Application health check `/healthz` reports `database: unhealthy`
- Support reports of missing or stale data

### 2.3 First-response triage (target: 5 minutes)

```bash
# 1. Is the primary reachable?
pg_isready -h "$PGHOST" -p 5432

# 2. Check cluster state (Patroni / managed equivalent)
patronictl list

# 3. Check recent logs
kubectl logs -l app=postgres --tail=200 --since=15m

# 4. Check disk and connections
psql -c "SELECT pg_size_pretty(pg_database_size(current_database()));"
psql -c "SELECT count(*) FROM pg_stat_activity;"
```

Record the triage outcome in the incident channel before proceeding.

---

## 3. Mitigation

Choose the branch that matches the triage outcome. **Do not skip evidence preservation (Section 6) before destructive actions.**

### 3.1 Primary instance down, standby healthy

1. Confirm standby is caught up: `patronictl list` shows `Lag in MB` near `0`.
2. Trigger failover:
   ```bash
   patronictl failover --candidate <standby-name> --force
   ```
3. Verify new primary accepts writes:
   ```bash
   psql -h <new-primary> -c "SELECT pg_is_in_recovery();"  # expect f
   ```
4. Confirm application reconnects (connection pooler health endpoint).
5. Announce recovery in the incident channel; keep the incident open until replication is re-established.

### 3.2 Disk space exhaustion

1. Identify the largest consumers:
   ```sql
   SELECT relname, pg_size_pretty(pg_total_relation_size(relid))
   FROM pg_catalog.pg_statio_user_tables
   ORDER BY pg_total_relation_size(relid) DESC LIMIT 20;
   ```
2. Check for runaway WAL retention:
   ```bash
   du -sh $PGDATA/pg_wal
   ```
3. Safe immediate relief:
   - Terminate long-running idle-in-transaction sessions:
     ```sql
     SELECT pg_terminate_backend(pid) FROM pg_stat_activity
     WHERE state = 'idle in transaction' AND now() - state_change > interval '30 minutes';
     ```
   - Archive and truncate old application logs on the volume.
   - If WAL is the cause, verify archiving is working (`pg_stat_archiver`) before removing anything.
4. **Never** delete files under `$PGDATA` directly. If space cannot be reclaimed safely, fail over to a standby with adequate capacity (Section 3.1).

### 3.3 Replication lag / broken replication

1. Check `pg_stat_replication` on the primary and `pg_last_wal_receive_lsn()` on the standby.
2. If lag is growing due to a long transaction on the primary, identify and terminate it (see 3.2 step 3).
3. If the standby is unreachable, rebuild it from a fresh base backup (see `docs/restore_procedure.md`, "Rebuilding a standby").
4. Do **not** promote a lagging standby unless data loss is acceptable and approved by the incident commander.

### 3.4 Accidental data deletion / destructive migration

1. **Stop writes immediately** to prevent further damage:
   ```bash
   patronictl pause
   ```
   or put the application into maintenance mode.
2. Preserve evidence (Section 6) — capture the current state before any restore.
3. Follow `docs/restore_procedure.md` for point-in-time recovery (PITR) to the timestamp immediately before the destructive action.
4. Validate restored data against the pre-incident snapshot before resuming traffic.

### 3.5 Connection saturation

1. Identify the source of connections:
   ```sql
   SELECT application_name, client_addr, count(*)
   FROM pg_stat_activity GROUP BY 1,2 ORDER BY 3 DESC;
   ```
2. Terminate idle connections from runaway clients.
3. If a single service is leaking connections, scale it down or restart it.
4. Consider temporarily raising `max_connections` only if memory headroom allows; prefer fixing the leak.

---

## 4. Rollback

Rollback means returning to the last known-good database state. The authoritative procedure is in **`docs/restore_procedure.md`**; this section summarizes the decision points.

### 4.1 Before any rollback — verify backup integrity

A backup is only usable if it has passed integrity checks. Confirm:

```bash
# Latest successful backup and its checksum
ls -lt /backups/postgres/ | head
sha256sum -c /backups/postgres/<latest>.sha256

# Verify the backup is restorable (dry-run into a scratch instance)
pg_restore --list /backups/postgres/<latest>.dump > /dev/null && echo "archive OK"
```

Also confirm the backup job's own verification step passed:

```bash
kubectl get jobs -l app=postgres-backup --sort-by=.status.completionTime | tail -5
```

**If the latest backup fails integrity checks, do not restore it.** Step back to the previous verified backup and note the gap in the incident record.

### 4.2 Rollback decision matrix

| Scenario | Rollback target | Data loss window |
|---|---|---|
| Primary crash, standby healthy | Failover (no restore) | None |
| Corrupted primary, standby healthy | Failover, then rebuild old primary | None |
| Accidental deletion | PITR to pre-deletion timestamp | Seconds (to last WAL segment) |
| Destructive migration | PITR to pre-migration timestamp | Seconds |
| Both primary and standby lost | Restore latest verified backup | Up to backup interval (RPO) |

### 4.3 Executing the rollback

1. Follow `docs/restore_procedure.md` step by step.
2. Restore into a **new** instance where possible; do not overwrite the failed instance until evidence is captured.
3. Run post-restore validation:
   ```bash
   psql -c "SELECT count(*) FROM <critical_table>;"
   psql -c "SELECT max(created_at) FROM <critical_table>;"
   ```
   Compare against expected values recorded in the incident channel.
4. Re-point the application (update connection string / service selector) and verify `/healthz`.
5. Resume writes only after the incident commander signs off.

### 4.4 Rollback of a failed rollback

If the restore itself fails, **stop and escalate** (Section 5). Do not attempt repeated restores against the same target — each attempt risks further corruption of the evidence set.

---

## 5. Escalation

### 5.1 Escalation path

| Time since detection | Action |
|---|---|
| 0–5 min | On-call engineer acknowledges alert, begins triage |
| 5–15 min | If not mitigated, page **Database On-Call** (secondary) |
| 15–30 min | If SEV1 persists, page **Incident Commander** and open a war room |
| 30+ min | Notify **Engineering Leadership** and **Customer Support** lead |
| Any data loss | Notify **Security** and **Legal/Compliance** per data-incident policy |

### 5.2 Contacts

| Role | Contact | When |
|---|---|---|
| Primary on-call | PagerDuty `platform-primary` | Always |
| Database on-call | PagerDuty `database-secondary` | 5 min unmitigated |
| Incident Commander | PagerDuty `incident-commander` | SEV1 > 15 min |
| Engineering Leadership | `#eng-leadership` + phone tree | SEV1 > 30 min |
| Security | `security@example.com` | Suspected breach or data loss |
| Vendor support (managed DB) | Support portal, case priority P1 | Infrastructure-level failure |

### 5.3 Escalation content

Include in every escalation: incident ID, severity, current impact (users/services affected), what has been tried, current hypothesis, and the specific ask (e.g., "need approval for PITR to 14:32 UTC").

---

## 6. Evidence Preservation

Preserve evidence **before** any destructive mitigation or rollback. Evidence is required for post-incident review and, where applicable, compliance.

### 6.1 Capture checklist

- [ ] **Timeline**: first alert timestamp, detection time, each action taken with UTC timestamps.
- [ ] **Logs**: database logs, application logs, and orchestrator events for the 60 minutes preceding the incident.
  ```bash
  kubectl logs -l app=postgres --since=60m > /tmp/incident-<id>-pg.log
  kubectl get events --sort-by=.lastTimestamp > /tmp/incident-<id>-events.txt
  ```
- [ ] **Metrics snapshot**: export Prometheus data for the incident window (see `monitoring/` dashboards).
- [ ] **Cluster state**: output of `patronictl list`, `pg_stat_replication`, `pg_stat_activity` at time of detection.
- [ ] **Disk image / volume snapshot** of the failed primary (if storage corruption is suspected) — take a snapshot before rebuilding.
- [ ] **Backup manifest**: list of backups considered, their checksums, and integrity-check results.
- [ ] **Configuration**: current `postgresql.conf`, `pg_hba.conf`, and migration version at time of failure.

### 6.2 Storage and retention

- Store all artifacts under `s3://incident-evidence/<incident-id>/` with restricted access.
- Do **not** delete failed instances, volumes, or snapshots until the post-incident review is closed.
- Retain evidence for a minimum of 90 days (or per compliance policy, whichever is longer).

### 6.3 Chain of custody

Record who captured each artifact and when. If a security incident is suspected, hand off evidence collection to the Security team immediately and do not modify artifacts further.

---

## 7. Post-Incident

1. Schedule a blameless post-incident review within 5 business days.
2. Record follow-up actions as tracked issues with owners and due dates.
3. Update this runbook if any step was unclear, missing, or incorrect.
4. Verify backup integrity checks and restore drills remain green.

---

## 8. Quick Reference

```bash
# Triage
pg_isready -h $PGHOST && patronictl list

# Failover
patronictl failover --candidate <standby> --force

# Pause writes
patronictl pause

# Verify backup
sha256sum -c /backups/postgres/<latest>.sha256
pg_restore --list /backups/postgres/<latest>.dump > /dev/null

# Restore (see docs/restore_procedure.md for full steps)
./scripts/restore.sh --backup <path> --target <timestamp>