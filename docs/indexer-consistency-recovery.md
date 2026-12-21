# Indexer Consistency and Recovery Guide

This guide is for operators running the event indexer. It explains how checkpoints are stored and versioned, how to measure indexer lag, how event replay and duplicate handling work, and how to safely repair index consistency after an RPC or database outage.

> **Safety rules (read first)**
>
> - **Never edit the database manually.** Do not run ad-hoc `UPDATE`, `DELETE`, or `INSERT` statements against indexer tables, and do not modify checkpoint rows by hand. All consistency repairs must go through the tested commands described in this guide.
> - **Never make unreviewed contract calls.** Do not invoke contract methods directly from a console, script, or wallet to "fix" indexer state. The indexer is the source of truth for on-chain events; repairs are performed by replaying or reconciling events through the indexer itself.
> - **Do not advance checkpoints manually.** Checkpoints move only when the indexer successfully processes and persists events.

---

## 1. How checkpoints are stored and versioned

The indexer persists its progress in a checkpoint record per indexer stream. A checkpoint captures:

| Field | Meaning |
| --- | --- |
| `stream` | Logical name of the indexer stream (e.g. the contract/event family being indexed). |
| `lastProcessedLedger` | The highest ledger whose events have been fully processed and committed. |
| `lastProcessedEventId` | The last event identifier processed within `lastProcessedLedger`, used to resume mid-ledger. |
| `version` | Monotonic checkpoint version, incremented on every successful commit. |
| `updatedAt` | Timestamp of the last successful checkpoint commit. |

**Versioning semantics**

- The `version` field increments each time the indexer commits progress. It is used for optimistic concurrency: a checkpoint update only succeeds if the stored version matches the version the indexer read. This prevents two indexer instances from silently overwriting each other's progress.
- A checkpoint is **only advanced after** the events for a ledger range have been written to the database in the same logical unit of work. If processing fails partway through, the checkpoint is **not** advanced, and the range will be retried.
- Checkpoints are append-safe: replaying a range that was already processed is harmless (see §4), so a checkpoint that lags behind reality is always safe to re-process.

**Inspecting checkpoint state**

Use the tested checkpoint inspection command:

```bash
# Show the current checkpoint for a stream
<indexer-cli> getCheckpoint --stream <stream-name>
```

The command prints `lastProcessedLedger`, `lastProcessedEventId`, `version`, and `updatedAt`. Use this to confirm where the indexer believes it is before and after any recovery action.

---

## 2. Measuring current indexer lag

Lag is the distance between the chain head and the indexer's committed progress:

```
lag = latestLedger - lastProcessedLedger
```

Use the tested status command:

```bash
<indexer-cli> getPollerStatus --stream <stream-name>
```

The output includes:

- `lastProcessedLedger` — the checkpoint's committed ledger.
- `latestLedger` — the latest ledger reported by the RPC provider.
- `lag` — `latestLedger - lastProcessedLedger` (computed for convenience).

**Interpreting lag**

- `lag = 0` (or a small steady value during normal operation) means the indexer is caught up.
- A lag that grows monotonically indicates the indexer is falling behind — check RPC health and indexer logs.
- A lag that stays constant while `latestLedger` advances means the indexer is stalled — see §6 and §7.
- A **negative** lag or a `lastProcessedLedger` ahead of `latestLedger` indicates an RPC provider reporting a stale head or a misconfigured stream; do not attempt manual fixes — verify the RPC endpoint and re-run `getPollerStatus`.

Run `getPollerStatus` before and after any recovery step to confirm progress.

---

## 3. Event replay semantics

The indexer is designed to be **replay-safe**:

- Events are keyed by their on-chain identity (ledger, transaction, event index / event id). Re-processing the same event produces the same database state.
- Replay is driven by the checkpoint: the indexer resumes from `lastProcessedLedger` (and `lastProcessedEventId` within that ledger) and processes forward.
- Because checkpoints are only advanced after a successful commit, a crash or outage at any point results in the affected range being replayed on restart. No events are skipped.
- Replaying a range that was already processed is a no-op for state (see §4) and simply re-advances the checkpoint.

**When replay happens automatically**

- On indexer restart after a crash or RPC outage.
- When the indexer detects a gap between its checkpoint and the RPC's available ledger range.
- When an operator triggers reconciliation (§5).

---

## 4. Duplicate handling and idempotent upserts

Duplicate delivery is expected (RPC retries, replays, overlapping ranges). The indexer handles duplicates through two mechanisms:

1. **Idempotent upserts.** All state writes are upserts keyed by the event's on-chain identity. Processing the same event twice results in a single row with the same values — never a duplicate row and never a double-counted aggregate.
2. **`processed_events` deduplication table.** Before applying an event, the indexer records/checks the event in the `processed_events` table (keyed by event id). If the event is already present, it is skipped. This table is the authoritative record of which events have been applied.

**Operational notes**

- Do **not** delete rows from `processed_events` to "force" reprocessing. If you need to reprocess a range, use `reconcileLedgerRange` with `repair=true` (§5), which handles deduplication correctly.
- If you suspect `processed_events` is inconsistent with the state tables, run the integrity checks in §7 rather than editing either table.
- Duplicate events observed in logs are normal and are not an error condition.

---

## 5. Safe repair with `reconcileLedgerRange`

When you suspect the indexer missed or mis-applied events in a ledger range (for example after an RPC outage that returned partial results), use the tested reconciliation command:

```bash
# Dry run: report what would change, without writing
<indexer-cli> reconcileLedgerRange \
  --stream <stream-name> \
  --from <start-ledger> \
  --to <end-ledger>

# Apply the repair
<indexer-cli> reconcileLedgerRange \
  --stream <stream-name> \
  --from <start-ledger> \
  --to <end-ledger> \
  --repair=true
```

**What it does**

- Fetches events for `[from, to]` from the RPC provider.
- Compares them against `processed_events` and the state tables.
- With `--repair=true`, re-applies any missing events using the same idempotent upsert and deduplication path as normal processing, then advances the checkpoint if the reconciled range extends past it.
- Without `--repair=true` (default), it only reports discrepancies and makes no writes.

**Guidelines**

- Always run the dry run first and review the reported discrepancies.
- Choose a range that starts at or before the suspected gap and ends at or before `latestLedger`.
- After repair, re-run `getPollerStatus` to confirm lag is decreasing and `getCheckpoint` to confirm the checkpoint advanced.
- Reconciliation is safe to run repeatedly; it will not create duplicates.

---

## 6. Recovery after an RPC outage

**Symptoms:** `getPollerStatus` shows lag growing or stalled; indexer logs show RPC timeouts or errors; `lastProcessedLedger` is not advancing.

**Expected behavior during an outage**

- The indexer retries RPC calls with exponential backoff. Transient errors are retried automatically.
- **The checkpoint is not advanced on failure.** If a ledger range cannot be fully fetched and processed, `lastProcessedLedger` remains at the last successfully committed ledger. This guarantees no events are skipped.
- Once the RPC provider recovers, the indexer resumes from the checkpoint and catches up automatically.

**Steps**

1. Confirm the outage:
   ```bash
   <indexer-cli> getPollerStatus --stream <stream-name>
   ```
   Note `lastProcessedLedger` and `latestLedger`.
2. Check indexer logs for RPC errors and confirm retry/backoff is active. Do not restart the indexer repeatedly — let backoff work.
3. Verify the RPC endpoint is healthy (provider status page or a read-only health check). If the endpoint is misconfigured, correct the configuration and restart the indexer; it will resume from the checkpoint.
4. After the RPC recovers, monitor catch-up:
   ```bash
   <indexer-cli> getPollerStatus --stream <stream-name>
   ```
   Lag should decrease steadily toward zero.
5. If lag stops decreasing after the RPC is healthy, or if you suspect partial results were processed, run a dry-run reconciliation over the affected range (§5), review the output, then apply with `--repair=true`.
6. Confirm final state with `getCheckpoint` and `getPollerStatus`.

---

## 7. Recovery after a database outage

**Symptoms:** indexer cannot write; checkpoint not advancing; database connection errors in logs.

**Expected behavior**

- The indexer does not advance the checkpoint while the database is unavailable. On reconnect it resumes from the last committed checkpoint.
- Because writes are transactional and idempotent, a crash mid-write leaves the database at the last committed state; the affected range is replayed on recovery.

**Steps**

1. Confirm the database is reachable and the indexer has reconnected. Check indexer logs for successful reconnection.
2. Run the database integrity checks provided by the indexer tooling:
   ```bash
   <indexer-cli> checkIntegrity --stream <stream-name>
   ```
   This verifies that `processed_events` and state tables are consistent and that the checkpoint does not reference uncommitted data. **Do not** run manual SQL to inspect or fix tables.
3. If integrity checks pass, monitor catch-up with `getPollerStatus`. The indexer will replay from the checkpoint automatically.
4. If integrity checks report corruption or inconsistency:
   - Stop the indexer.
   - Restore the database from the most recent verified backup using your standard backup/restore procedure.
   - Start the indexer. It will resume from the restored checkpoint.
   - Run `checkIntegrity` again to confirm the restore is consistent.
   - Run `getPollerStatus` and, if needed, a dry-run reconciliation (§5) over the range between the restored checkpoint and `latestLedger`, then apply with `--repair=true`.
5. **Never** repair a database by hand. If backup restore is not possible, escalate to the on-call database owner; do not attempt manual edits to `processed_events`, state tables, or checkpoint rows.

---

## 8. Quick reference

| Task | Command |
| --- | --- |
| Measure lag | `<indexer-cli> getPollerStatus --stream <stream-name>` |
| Inspect checkpoint | `<indexer-cli> getCheckpoint --stream <stream-name>` |
| Dry-run reconciliation | `<indexer-cli> reconcileLedgerRange --stream <stream-name> --from <start> --to <end>` |
| Apply reconciliation | `<indexer-cli> reconcileLedgerRange --stream <stream-name> --from <start> --to <end> --repair=true` |
| Database integrity check | `<indexer-cli> checkIntegrity --stream <stream-name>` |

**Forbidden actions**

- Manual `UPDATE`/`DELETE`/`INSERT` on indexer tables or checkpoint rows.
- Deleting rows from `processed_events` to force reprocessing.
- Direct contract calls to alter indexer-visible state.
- Manually setting `lastProcessedLedger` or checkpoint `version`.

All repairs must use the commands above. If a situation is not covered by this guide, escalate rather than improvising a manual fix.