# Analytics Database Restore Procedure

This document outlines the procedure to restore the analytics database (SQLite) from an S3 backup. The backup system automatically creates daily copies of the database to S3.

## Prerequisites
- Access to the S3 bucket where backups are stored (`S3_BUCKET_NAME`).
- AWS CLI installed locally, or access to the AWS Console.
- Access to the server running the Docker containers.

## Step-by-Step Restore Guide

### 1. Identify the Backup File
First, locate the desired backup file in S3. The files are named with timestamps: `vaccichain_YYYYMMDD_HHMMSS.db`.
If using the AWS CLI:
```bash
aws s3 ls s3://<S3_BUCKET_NAME>/
```
Identify the file you want to restore (e.g., `vaccichain_20231027_000000.db`).

### 2. Download the Backup
Download the selected backup to your server:
```bash
aws s3 cp s3://<S3_BUCKET_NAME>/vaccichain_20231027_000000.db ./vaccichain.db
```

### 3. Stop the Backend Service
Before replacing the database, you must stop the `backend` service to prevent any in-memory state from overwriting the restored file.
```bash
docker compose stop backend
```

### 4. Replace the Database File
Docker volumes in this project are typically stored in the local filesystem, or managed directly by Docker.
You can replace the file within the volume using a temporary container. Run the following command from the root of your VacciChain directory:

```bash
docker run --rm -v vaccichain_db:/data -v $(pwd):/backup alpine cp /backup/vaccichain.db /data/vaccichain.db
```
*(Note: Ensure that the downloaded `vaccichain.db` is in the directory where you run this command).*

### 5. Restart the Backend Service
Once the file is replaced, restart the backend service:
```bash
docker compose start backend
```

### 6. Verify the Restore
You can verify the restore by checking the logs of the `backend` container or by accessing the analytics API endpoints to confirm the data reflects the restored backup state.
```bash
docker compose logs -f backend
```
And then checking:
`curl http://localhost:8001/analytics/rates`

## Backup Integrity Checks
Before relying on any backup for a restore (including drills), confirm it passed the automated integrity checks. Backup jobs emit success/failure metrics and validate that each archive is complete, readable, and encrypted; an alert fires when an expected backup is missing or invalid. If a backup has not passed these checks, do not use it for a restore — select the most recent backup that did.

## Retention and Purge Interaction with Recovery

Automated retention/purge jobs run on a schedule and delete off-chain data that has exceeded its retention period (see the data retention policy for data classes and periods). These jobs must **never** delete records required for recovery or audit.

### Protected Records
The following records are exempt from automated purge and must survive any retention job:
- **Recovery checkpoints**: backup manifests, restore checkpoints, and the metadata needed to identify and validate a backup (e.g. `vaccichain_YYYYMMDD_HHMMSS.db` entries and their checksums).
- **Audit logs**: entries required for compliance and audit trails, which are retained per the audit retention period and are not subject to the standard operational purge.
- **Backup catalog records**: the index of available backups in S3, which is needed to locate a restore point.

Purge jobs must filter these classes out explicitly (by data class / table) rather than relying on age alone, so that a restore point is always available even after a purge cycle.

### Verifying Recovery Records Survive a Purge
Before relying on a backup for recovery, confirm that the retention jobs have not removed the records needed to restore:

1. List the available backups and confirm the expected restore point is still present:
   ```bash
   aws s3 ls s3://<S3_BUCKET_NAME>/
   ```
2. Check the backend logs for the most recent retention/purge run and confirm it reports zero deletions of protected classes (recovery checkpoints, audit logs, backup catalog):
   ```bash
   docker compose logs backend | grep -i purge
   ```
3. Query the backup catalog / checkpoint table to confirm the restore point metadata (timestamp, checksum) is intact:
   ```bash
   docker compose exec backend node -e "/* query checkpoint table and print rows */"
   ```
4. If any protected record is missing, do **not** proceed with the restore using that backup; select an older backup that still has intact checkpoint metadata, or escalate before continuing.

## Scheduled Restore Drills

### Cadence
A non-production restore drill runs **monthly** (first business week of each month). The drill is performed against the most recent backup that passed the integrity checks described above.

### Isolated Non-Production Environment
Drills are executed in a dedicated, isolated environment that never shares volumes, credentials, or network access with production:
- A separate Docker Compose project (e.g. `vaccichain-drill`) with its own `vaccichain_db` volume.
- A dedicated S3 read-only credential scoped to the backup bucket.
- No inbound production traffic; the drill backend is reachable only from the drill host.

### Drill Steps
1. Confirm the candidate backup passed the automated integrity checks (#118).
2. Download the backup into the drill environment:
   ```bash
   aws s3 cp s3://<S3_BUCKET_NAME>/vaccichain_YYYYMMDD_HHMMSS.db ./vaccichain.db
   ```
3. Start the drill stack with an empty database volume:
   ```bash
   docker compose -p vaccichain-drill up -d
   docker compose -p vaccichain-drill stop backend
   ```
4. Replace the drill database file using the temporary container approach from Step 4 above, targeting the drill volume:
   ```bash
   docker run --rm -v vaccichain-drill_db:/data -v $(pwd):/backup alpine cp /backup/vaccichain.db /data/vaccichain.db
   ```
5. Restart the drill backend and wait for it to become healthy:
   ```bash
   docker compose -p vaccichain-drill start backend
   docker compose -p vaccichain-drill logs -f backend
   ```

### Post-Restore Validation
Run both integrity checks against the restored drill environment and record the results:
- **Database integrity**: run `PRAGMA integrity_check;` against the restored SQLite file and confirm it returns `ok`. Also confirm expected tables are present and row counts are non-zero.
- **Indexed-ledger integrity**: verify the indexed ledger matches the database — recompute ledger hashes/chain links from the restored records and confirm they match the stored indexed values, with no gaps or orphaned entries.
- **API smoke check**: `curl http://localhost:8001/analytics/rates` returns valid data.

### RPO/RTO Targets
- **RPO (Recovery Point Objective):** ≤ 24 hours (daily backups).
- **RTO (Recovery Time Objective):** ≤ 2 hours from drill start to a validated, serving environment.

### Recording Results
Each drill records: drill date, backup file used, integrity-check outcome, database and indexed-ledger validation results, measured RPO (age of restored backup) and measured RTO (elapsed drill time), and any issues found. Results are recorded in the drill log (e.g. `docs/restore_drills.md` or the team's operations tracker) and reviewed at the next operations sync.

## Secure Disposal and Demo Reset

Demo resets and environment teardown must remove secrets and sensitive off-chain data while leaving immutable chain records untouched. The procedure below applies to the demo environment and to any non-production stack being torn down; it must never be run against production.

### Removable vs. Immutable Data

| Data class | Location | Disposition on reset/teardown |
| --- | --- | --- |
| Off-chain database records (analytics, user profiles, sessions, cached rates) | SQLite volume (`vaccichain_db`) | **Removable** — deleted by reset |
| Application secrets (API keys, signing keys, JWT secrets, DB credentials) | `.env` files, Docker secrets, secret manager entries | **Removable** — rotated/revoked and deleted |
| Backups and backup catalog | S3 bucket | **Removable for demo** — delete demo-scoped prefixes only; never touch production prefixes |
| Audit logs | Database / log store | **Retained** per audit retention period; not deleted by demo reset |
| On-chain ledger records (vaccination records, hashes, transactions) | Blockchain / immutable ledger | **Immutable** — cannot and must not be deleted; reset only clears the local index |

Because on-chain records are immutable, a demo reset cannot erase them. The reset therefore **records residual data**: the ledger entries and their hashes that remain visible on-chain after the off-chain data is gone. This residual record is written to the reset log (see below) so operators and auditors know exactly what persists.

### Demo Reset Procedure

1. **Confirm the target is non-production.** Verify the environment name and that the database volume, S3 bucket/prefix, and credentials are demo-scoped. Abort if any of these resolve to production values.
   ```bash
   echo "ENV=$APP_ENV S3_BUCKET=$S3_BUCKET_NAME"
   ```
   `APP_ENV` must be `demo` (or another non-production value) and the bucket/prefix must be the demo bucket. The automated safety test (see below) enforces this check.
2. **Stop the backend** so no in-memory state is flushed during reset:
   ```bash
   docker compose stop backend
   ```
3. **Delete removable off-chain data** by removing the demo database volume (or dropping the off-chain tables). Do not drop audit log tables.
   ```bash
   docker volume rm vaccichain_db
   ```
4. **Delete demo backups** under the demo prefix only:
   ```bash
   aws s3 rm s3://<DEMO_S3_BUCKET>/demo/ --recursive
   ```
5. **Rotate and remove secrets.** Revoke demo API keys and signing keys at their source, then delete the demo `.env` / secret entries. Never copy production keys into the demo environment, and never reuse demo keys in production.
6. **Record residual data.** Capture the on-chain ledger entries that remain after reset (record IDs and hashes) and append them to the reset log, e.g. `docs/demo_resets.md`, with the reset date, operator, environment, and the list of residual on-chain records. This is the authoritative record of what could not be removed.
7. **Restart** the demo stack from a clean state if it is to be reused:
   ```bash
   docker compose up -d
   ```

### Environment Teardown

For full teardown of a non-production environment, perform steps 1–6 above, then additionally:
- Remove the Docker Compose project and its volumes: `docker compose -p <project> down -v`.
- Delete any demo-scoped secret manager entries and revoke their credentials.
- Confirm no demo credentials remain valid by attempting a call with the revoked key and expecting an authentication failure.
- Record the teardown (date, environment, residual on-chain records, secrets revoked) in the reset/teardown log.

### Automated Safety Test

An automated test verifies that the reset procedure is safe. It asserts that:
- A reset run against a demo-configured environment **does not delete production data** (production database volume, production S3 prefix, and production tables remain intact).
- A reset run **does not reuse production keys** (no production credential is present in, or copied into, the demo environment, and demo keys are distinct from production keys).
- The reset **records residual on-chain data** in the reset log.

The test runs in CI alongside the other security tests. If it fails, do not run a manual reset until the failure is resolved.

## Troubleshooting
- **Database Locked / Corrupted**: Ensure the backend service is fully stopped before copying the database over. `sql.js` loads the DB entirely into memory, so live replacement will fail or cause corruption when it flushes.
- **Permissions**: Make sure the replacement database file has appropriate permissions so that the node.js backend user can read/write to it. Running the `docker run alpine cp ...` as shown above ensures it runs as root within the volume, which matches the default Docker volume behaviour.
- **Missing Restore Point After Purge**: If the expected backup or its checkpoint metadata is gone, a retention job may have deleted a protected record. Restore from the most recent backup with intact checkpoint metadata and file a bug against the purge job's data-class filters.
- **Reset Refused / Safety Test Failed**: If the reset aborts because the environment resolves to production or the safety test fails, stop and investigate. Never force a reset against production data or with production keys.
