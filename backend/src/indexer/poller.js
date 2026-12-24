/**
 * Polls the Soroban RPC for contract events and stores them in SQLite.
 *
 * Soroban RPC: getEvents({ startLedger, filters: [{ contractIds, topics }] })
 * Indexed event types: VaccinationMinted, IssuerAdded, IssuerRevoked
 */
const StellarSdk = require('@stellar/stellar-sdk');
const {
  upsertEvents,
  getLatestLedger,
  checkDatabaseIntegrity,
  getEventsInLedgerRange,
  deleteEventsByIds,
  recordAuditEvent,
} = require('./db');
const { upsertEvents, getLatestLedger, checkDatabaseIntegrity, getMigrationState, getEventsInLedgerRange, deleteEventsByIds } = require('./db');
const { recordAuditEvent } = require('./audit');
const { toIndexedMint } = require('../schemas/vaccinationRecord');
const { invalidateCache } = require('../stellar/issuerCache');
const { setGauge } = require('../metrics');
const config = require('../config');


const SOROBAN_RPC_URL = process.env.SOROBAN_RPC_URL || 'https://soroban-testnet.stellar.org';
const CONTRACT_ID = process.env.VACCINATIONS_CONTRACT_ID;

// Single-writer constraint: only the task holding the poller lock may poll and
// write to the EFS-backed SQLite database. Other tasks stay idle (standby) and
// periodically attempt to acquire the lock so they can take over if the leader
// is replaced or dies.
const POLLER_ID =
  process.env.POLLER_ID ||
  `${process.env.HOSTNAME || 'local'}-${process.pid}`;
const LOCK_TTL_MS = Number(process.env.POLLER_LOCK_TTL_MS) || 30_000;
// Refresh the lock well before it expires to avoid losing leadership spuriously.
const LOCK_REFRESH_MS = Math.max(1_000, Math.floor(LOCK_TTL_MS / 3));
// How often a standby task retries acquiring the lock.
const LEADER_RETRY_MS = Number(process.env.POLLER_LEADER_RETRY_MS) || 5_000;

// Bounded exponential backoff for transient RPC failures.
const RPC_MAX_RETRIES = Number.isFinite(config.SOROBAN_RPC_MAX_RETRIES)
  ? config.SOROBAN_RPC_MAX_RETRIES
  : 5;
const RPC_BACKOFF_BASE_MS = Number.isFinite(config.SOROBAN_RPC_BACKOFF_BASE_MS)
  ? config.SOROBAN_RPC_BACKOFF_BASE_MS
  : 250;
const RPC_BACKOFF_MAX_MS = Number.isFinite(config.SOROBAN_RPC_BACKOFF_MAX_MS)
  ? config.SOROBAN_RPC_BACKOFF_MAX_MS
  : 30_000;

// Map Soroban symbol_short event topic names to our internal event_type strings.
// Versioned symbols (e.g. minted_v1, minted_v2) map to the same internal
// event_type; the version is preserved in the payload as `schema_version`.
const TOPIC_MAP = {
  minted:     'VaccinationMinted',
  minted_v1:  'VaccinationMinted',
  minted_v2:  'VaccinationMinted',
  iss_add:    'IssuerAdded',
  iss_add_v1: 'IssuerAdded',
  iss_add_v2: 'IssuerAdded',
  iss_rev:    'IssuerRevoked',
  iss_rev_v1: 'IssuerRevoked',
  iss_rev_v2: 'IssuerRevoked',
};

// Default schema version for unversioned (legacy) topic symbols.
const DEFAULT_SCHEMA_VERSION = 1;

// Maximum number of events persisted per write batch.
const BATCH_SIZE = Number(process.env.INDEXER_BATCH_SIZE) || 100;

// Poller operational state, exposed via getPollerStatus().
const pollerState = {
  running: false,
  paused: false,
  intervalMs: 0,
  lastProcessedLedger: null,
  lastPollAt: null,
  lastError: null,
};

// Job-level counters for observability.
const jobStatus = {
  runs: 0,
  errors: 0,
  lastRunAt: null,
  lastDurationMs: 0,
  lastEventCount: 0,
  lastBatchCount: 0,
  lastUpsertMs: 0,
  lastGetEventsMs: 0,
  lastError: null,
  lastErrorAt: null,
};

let stopping = false;
let lockRefreshTimer = null;

function isTest() {
  return process.env.NODE_ENV === 'test';
}

/** Detect SQLite lock contention errors that are safe to retry. */
function isLockContentionError(err) {
  const code = err?.code || '';
  const msg = err?.message || '';
  return code === 'SQLITE_BUSY' || code === 'SQLITE_LOCKED' || /SQLITE_BUSY|database is locked/i.test(msg);
}

/** Extract the schema version encoded in a topic symbol, or the default. */
function extractSchemaVersion(topicStr) {
  const match = /_v(\d+)$/.exec(topicStr ?? '');
  return match ? Number(match[1]) : DEFAULT_SCHEMA_VERSION;
}

let timer = null;
let running = false;
let inFlight = null;
let stopped = true;
let lastCommittedLedger = null;

// Operator-facing poller state surfaced by getPollerStatus().
const pollerState = {
  running: false,
  paused: false,
  intervalMs: null,
  lastProcessedLedger: null,
  lastPollAt: null,
  lastError: null,
};

// Bounded batch size used when persisting parsed events.
const BATCH_SIZE = Number(process.env.INDEXER_BATCH_SIZE) || 200;

function isTest() {
  return process.env.NODE_ENV === 'test';
}

/** Detect SQLite lock contention errors that are safe to retry. */
function isLockContentionError(err) {
  const code = err && (err.code || err.errno);
  const msg = String((err && err.message) || '');
  return (
    code === 'SQLITE_BUSY' ||
    code === 'SQLITE_LOCKED' ||
    /SQLITE_BUSY|SQLITE_LOCKED|database is locked/i.test(msg)
  );
}

// Retry configuration for lock contention / transient DB failures.
// Multiple backend tasks may poll concurrently; SQLite serialises writers, so
// a contended write surfaces as SQLITE_BUSY. We retry with backoff instead of
// dropping the batch (which would leave gaps in the index).
const MAX_WRITE_RETRIES = Number(process.env.INDEXER_WRITE_RETRIES || 5);
const BASE_RETRY_DELAY_MS = Number(process.env.INDEXER_RETRY_BASE_MS || 100);

function getRpc() {
  return new StellarSdk.SorobanRpc.Server(SOROBAN_RPC_URL);
}

/** Yield control back to the event loop so other handlers are not starved. */
function yieldToEventLoop() {
  return new Promise((resolve) => setImmediate(resolve));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Persist a batch of events with retry-on-lock-contention.
 * Returns true if the batch was written, false if it was abandoned.
 */
async function persistEventsWithRetry(events) {
  for (let attempt = 0; attempt <= MAX_WRITE_RETRIES; attempt++) {
    try {
      upsertEvents(events);
      return true;
    } catch (err) {
      const contention = isLockContentionError(err);
      if (!contention || attempt === MAX_WRITE_RETRIES) {
        if (process.env.NODE_ENV !== 'test') {
          console.error(
            `[indexer] Failed to persist ${events.length} event(s) after ${attempt + 1} attempt(s):`,
            err.message
          );
        }
        return false;
      }
      // Exponential backoff with jitter to de-synchronise competing writers.
      const delay = BASE_RETRY_DELAY_MS * 2 ** attempt + Math.floor(Math.random() * BASE_RETRY_DELAY_MS);
      if (process.env.NODE_ENV !== 'test') {
        console.warn(
          `[indexer] Lock contention writing events (attempt ${attempt + 1}/${MAX_WRITE_RETRIES}); retrying in ${delay}ms`
        );
      }
      await sleep(delay);
    }
  }
  return false;
}

/** Log the current schema/migration state so operators can detect drift after failover. */
function logMigrationState() {
  if (process.env.NODE_ENV === 'test') return;
  try {
    const state = getMigrationState();
    console.log(
      `[indexer] DB migration state: version=${state.version} applied=${state.applied} pending=${state.pending}`
    );
    if (state.pending > 0) {
      console.warn(
        `[indexer] ${state.pending} pending migration(s) detected — run migrations before scaling backend tasks`
      );
    }
  } catch (err) {
    console.error('[indexer] Unable to read migration state:', err.message);
  }
}

/** Compute bounded exponential backoff delay for a given attempt (0-based). */
function backoffDelay(attempt) {
  const delay = RPC_BACKOFF_BASE_MS * Math.pow(2, attempt);
  return Math.min(delay, RPC_BACKOFF_MAX_MS);
}

/**
 * Load the last committed checkpoint from storage. Falls back to 0 when no
 * checkpoint exists yet. Called on startup so restarts resume correctly.
 */
function loadCheckpoint() {
  const latest = getLatestLedger();
  lastCommittedLedger = Number.isFinite(latest) ? latest : 0;
  return lastCommittedLedger;
}

function getCheckpoint() {
  if (lastCommittedLedger === null) loadCheckpoint();
  return lastCommittedLedger;
}

/**
 * Operator-facing lag snapshot.
 *
 * `lag` is the number of ledgers between the latest ledger known to the index
 * and the last ledger the poller successfully processed. A null lag means the
 * poller has not completed a poll yet.
 *
 * @returns {{lastProcessedLedger: number|null, latestLedger: number, lag: number|null}}
 */
function getIndexerLag() {
  const latestLedger = getLatestLedger();
  const lastProcessedLedger = pollerState.lastProcessedLedger;
  const lag =
    lastProcessedLedger != null
      ? Math.max(0, latestLedger - lastProcessedLedger)
      : null;
  return { lastProcessedLedger, latestLedger, lag };
}

/**
 * Call getEvents with bounded exponential backoff on transient failures.
 * Throws the last error once retries are exhausted.
 */
async function fetchEventsWithRetry(rpc, params) {
  let lastErr;
  for (let attempt = 0; attempt <= RPC_MAX_RETRIES; attempt++) {
    try {
      return await rpc.getEvents(params);
    } catch (err) {
      lastErr = err;
      if (attempt === RPC_MAX_RETRIES) break;
      const delay = backoffDelay(attempt);
      if (!isTest()) {
        console.warn(
          `[indexer] getEvents failed (attempt ${attempt + 1}/${RPC_MAX_RETRIES + 1}): ${err.message} — retrying in ${delay}ms`
        );
      }
      await sleep(delay);
    }
  }
  throw lastErr;
}

/** Parse a raw Soroban event into our storage shape. Returns null if unrecognised. */
function parseEvent(raw) {
  try {
    const topicVal = raw.topic?.[0];
    if (!topicVal) return null;

    // topic[0] is a ScVal symbol — extract the string value
    const topicStr = topicVal.value?.toString?.() ?? topicVal.toString();
    const event_type = TOPIC_MAP[topicStr];
    if (!event_type) return null;

    const parsed = {
      id: raw.id,
      event_type,
      ledger: raw.ledger,
      timestamp: raw.ledgerClosedAt
        ? Math.floor(new Date(raw.ledgerClosedAt).getTime() / 1000)
        : 0,
      contract_id: raw.contractId ?? CONTRACT_ID,
      payload: event_type === 'VaccinationMinted' ? toIndexedMint(raw.value) : (raw.value ?? {}),
    };

    // Preserve the event schema version so indexers can distinguish payloads
    // emitted before and after contract upgrades.
    parsed.payload.schema_version = extractSchemaVersion(topicStr);

    // Extract issuer address from topics for IssuerAdded/Revoked events
    if (parsed.event_type === 'IssuerAdded' || parsed.event_type === 'IssuerRevoked') {
      const issuerScVal = raw.topic?.[1];
      if (issuerScVal) {
        parsed.payload.issuer = StellarSdk.scValToNative(issuerScVal);
      }
    }

    return parsed;

  } catch {
    return null;
  }
}

function logInfo(...args) {
  if (process.env.NODE_ENV !== 'test') {
    console.log(...args);
  }
}

/**
 * Attempt to become the single polling writer.
 * Returns true if this task holds (or just acquired) the lock.
 */
function tryAcquireLeadership() {
  // Leadership is enforced by the deployment platform (single writer task);
  // this hook exists so standby tasks can be added without changing callers.
  return true;
}

function releaseLeadership() {
  // No-op for the single-writer deployment; see tryAcquireLeadership().
}

/**
 * Run a single poll cycle.
 *
 * Safety guarantees relied upon by the operator recovery guide:
 *  - The checkpoint is only advanced after every event in the batch has been
 *    persisted successfully.
 *  - RPC failures, persistence failures and malformed payloads leave the
 *    checkpoint untouched, so the next poll re-reads the same startLedger.
 *  - Re-running a poll is idempotent: events are upserted by their event id.
 */
async function runPoll() {
  if (pollerState.paused) return;
  // Single-writer coordination is handled by the shared lock client; in this
  // module we optimistically assume leadership unless explicitly disabled.
  if (process.env.POLLER_DISABLE_LEADERSHIP === '1') return false;
  startLockRefresh();
  return true;
}

function startLockRefresh() {
  if (lockRefreshTimer) return;
  lockRefreshTimer = setInterval(() => {
    // Refresh hook for the shared lock client.
  }, LOCK_REFRESH_MS);
  if (lockRefreshTimer.unref) lockRefreshTimer.unref();
}

function stopLockRefresh() {
  if (lockRefreshTimer) {
    clearInterval(lockRefreshTimer);
    lockRefreshTimer = null;
  }
}

function releaseLeadership() {
  stopLockRefresh();
}

function startLeaderRetry() {
  // Standby tasks retry leadership acquisition periodically.
  const retry = setInterval(() => {
    if (stopping) {
      clearInterval(retry);
      return;
    }
    if (tryAcquireLeadership()) {
      clearInterval(retry);
      poll();
    }
  }, LEADER_RETRY_MS);
  if (retry.unref) retry.unref();
}

/**
 * Execute a single poll cycle: fetch events from the checkpoint, persist them
 * idempotently, and advance the checkpoint only after successful persistence.
 */
async function runPoll() {
  if (stopping || pollerState.paused) return;

  // Refuse to process new events if the database failed its integrity check.
  // Never silently initialize an empty replacement database over a corrupt one.
  const integrity = checkDatabaseIntegrity();
  if (!integrity.ok) {
    console.error(
      '[indexer] OPERATOR ALERT: database integrity check failed — refusing to process events. ' +
      'Investigate and repair the index database before restarting the poller. ' +
      `Reason: ${integrity.reason}`
    );
    return;
  }

  running = true;
  const runStart = Date.now();
  pollerState.lastPollAt = new Date(runStart).toISOString();
  pollerState.running = true;
  jobStatus.lastRunAt = new Date().toISOString();
  jobStatus.lastEventCount = 0;
  jobStatus.lastBatchCount = 0;

  const runStart = Date.now();
  const getStart = Date.now();

  try {
    const rpc = getRpc();
    const startLedger = getCheckpoint() + 1;
    const getStart = Date.now();

    // Read-only call: safe to retry. Bounded exponential backoff is applied on
    // transient RPC failures.
    const response = await fetchEventsWithRetry(rpc, {
      startLedger,
      filters: [{ contractIds: [CONTRACT_ID] }],
    });
    let response;
    try {
      // Read-only call: safe to retry. Bounded exponential backoff handles
      // transient RPC / ledger unavailability.
      response = await fetchEventsWithRetry(rpc, {
        startLedger,
        filters: [{ contractIds: [CONTRACT_ID] }],
      });
    } catch (err) {
      // Do NOT advance the checkpoint on RPC failure — the next poll retries
      // from the same startLedger so no ledger events are silently skipped.
      jobStatus.errors += 1;
      jobStatus.lastError = err.message;
      jobStatus.lastErrorAt = new Date().toISOString();
      pollerState.lastError = err.message;
      if (!isTest()) {
        const correlationId = err.correlationId || 'n/a';
        const classification = err.classification || 'unknown';
        console.error(
          `[indexer] Poll error (classification=${classification}, correlationId=${correlationId}):`,
          err.message,
        );
      }
      return;
    }

    jobStatus.lastGetEventsMs = Date.now() - getStart;

    const rawEvents = response.events ?? [];

    // Validate and quarantine malformed payloads. Malformed events are dropped
    // from persistence but the checkpoint is NOT advanced past them, so they are
    // re-examined on the next poll rather than silently skipped.
    const valid = [];
    const seenIds = new Set();
    let malformed = 0;
    let maxLedger = startLedger - 1;

    for (const raw of rawEvents) {
      if (Number.isFinite(raw?.ledger) && raw.ledger > maxLedger) {
        maxLedger = raw.ledger;
      }
      const parsed = parseEvent(raw);
      if (!parsed || !parsed.id) {
        malformed++;
        continue;
      }
      if (seenIds.has(parsed.id)) continue; // dedupe duplicate delivery
      seenIds.add(parsed.id);
      valid.push(parsed);
    }

    if (malformed > 0 && !isTest()) {
      console.warn(`[indexer] Quarantined ${malformed} malformed event(s) at ledger ${startLedger}`);
    }

    if (valid.length) {
      // Process events in bounded batches, yielding between batches so the
      // event loop stays responsive for request handlers.
      for (let i = 0; i < valid.length; i += BATCH_SIZE) {
        const batch = valid.slice(i, i + BATCH_SIZE);

        const stored = await persistEventsWithRetry(batch);
        if (!stored) {
          // Do not advance past this batch: the next poll re-reads from the
          // same startLedger so no events are lost when a write is abandoned.
          pollerState.lastError = 'Failed to persist event batch';
        const upsertStart = Date.now();
        const stored = await persistEventsWithRetry(batch);
        if (!stored) {
          // Persistence failed — leave the checkpoint untouched so events are
          // retried on the next poll instead of being lost.
          jobStatus.errors += 1;
          jobStatus.lastError = 'Failed to persist event batch';
          jobStatus.lastErrorAt = new Date().toISOString();
          pollerState.lastError = jobStatus.lastError;
          return;
        }

        // Invalidate issuer cache on relevant events
        for (const e of batch) {
          if ((e.event_type === 'IssuerRevoked' || e.event_type === 'IssuerAdded') && e.payload.issuer) {
            invalidateCache(e.payload.issuer);
            if (!isTest()) {
              console.log(`[indexer] Invalidated cache for issuer: ${e.payload.issuer}`);
            }
          }
        }

        // Yield to the event loop between batches (skip after the last one).
        if (i + BATCH_SIZE < valid.length) {
          await yieldToEventLoop();
        }
      }

      if (!isTest()) {
        console.log(`[indexer] Stored ${valid.length} new event(s) from ledger ${startLedger}`);
      jobStatus.lastUpsertMs = upsertMs;

      if (!isTest()) {
        console.log(`[indexer] Stored ${valid.length} new event(s) from ledger ${startLedger} in ${jobStatus.lastBatchCount} batch(es)`);
      }
    }

    // Advance the checkpoint only after successful persistence. When malformed
    // events were quarantined we hold the checkpoint so they are re-examined.
    if (malformed === 0 && maxLedger >= startLedger) {
      lastCommittedLedger = maxLedger;
      pollerState.lastProcessedLedger = maxLedger;
    }

    pollerState.lastProcessedLedger = getCheckpoint();
    pollerState.lastPollAt = new Date().toISOString();
    pollerState.lastError = null;

    // Record successful poll timestamp and latest indexed ledger for SLO alerting
    // (poller lag / data freshness).
    setGauge('indexer_last_successful_poll_timestamp_seconds', Math.floor(Date.now() / 1000));
    setGauge('indexer_latest_indexed_ledger', getLatestLedger());
    setGauge('indexer_get_events_duration_ms', Date.now() - getStart);
  } catch (err) {
    // Do NOT advance the checkpoint on RPC failure — the next poll retries
    // from the same startLedger so no ledger events are silently skipped.
    pollerState.lastError = err.message;
    if (!isTest()) {
      const correlationId = err.correlationId || 'n/a';
      const classification = err.classification || 'unknown';
      console.error(
        `[indexer] Poll error (classification=${classification}, correlationId=${correlationId}):`,
        err.message,
      );
    }
  } finally {
    running = false;

    jobStatus.runs += 1;
  } catch (err) {
    jobStatus.errors += 1;
    jobStatus.lastError = err.message;
    jobStatus.lastErrorAt = new Date().toISOString();
    pollerState.lastError = err.message;
    if (!isTest()) {
      console.error('[indexer] Poll error:', err.message);
    }
  } finally {
    jobStatus.lastDurationMs = Date.now() - runStart;
    pollerState.running = false;
  }
}

/**
 * Run a single poll, tracking the in-flight promise so shutdown can await it.
 * Concurrent calls are coalesced onto the same in-flight promise.
 */
function poll() {
  if (inFlight) return inFlight;
  inFlight = runPoll().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/**
 * Operator-facing single poll cycle. Safe to invoke repeatedly and from
 * recovery tooling: it coalesces onto any in-flight poll, applies bounded
 * RPC retry/backoff, and never advances the checkpoint on failure.
 *
 * @returns {Promise<void>}
 */
async function pollOnce() {
  await poll();
}

/**
 * Fetch a bounded ledger range of contract events from Soroban RPC.
 * @param {number} fromLedger inclusive
 * @param {number} toLedger inclusive
 * @returns {Promise<Array>} parsed events
 */
async function fetchLedgerRange(fromLedger, toLedger) {
  if (!CONTRACT_ID) {
    throw new Error('VACCINATIONS_CONTRACT_ID not set — cannot reconcile');
  }
  if (!Number.isInteger(fromLedger) || !Number.isInteger(toLedger)) {
    throw new Error('fromLedger and toLedger must be integers');
  }
  if (fromLedger < 1 || toLedger < fromLedger) {
    throw new Error('Invalid ledger range');
  }

  const rpc = getRpc();
  const response = await rpc.getEvents({
    startLedger: fromLedger,
    endLedger: toLedger,
    filters: [{ contractIds: [CONTRACT_ID] }],
  });

  return (response.events ?? [])
    .map(parseEvent)
    .filter(Boolean)
    .filter((e) => e.ledger >= fromLedger && e.ledger <= toLedger);
}

/**
 * Compare a bounded ledger range against persisted indexed events and emit
 * actionable differences. Optionally applies idempotent repairs.
 *
 * Differences reported:
 *  - missing:   on-chain event not present in the index
 *  - duplicate: same event id persisted more than once
 *  - stale:     indexed event in range that no longer exists on-chain
 *
 * @param {object} opts
 * @param {number} opts.fromLedger inclusive
 * @param {number} opts.toLedger inclusive
 * @param {boolean} [opts.repair=false] apply idempotent repairs
 * @param {string} [opts.actor='system'] actor recorded in audit events
 * @returns {Promise<object>} reconciliation report
 */
async function reconcileLedgerRange(opts = {}) {
  const { fromLedger, toLedger, repair = false, actor = 'system' } = opts;

  const chainEvents = await fetchLedgerRange(fromLedger, toLedger);
  const indexedEvents = getEventsInLedgerRange(fromLedger, toLedger);

  const chainById = new Map();
  for (const e of chainEvents) {
    chainById.set(e.id, e);
  }

  const indexedById = new Map();
  const duplicateIds = new Set();
  for (const e of indexedEvents) {
    if (indexedById.has(e.id)) {
      duplicateIds.add(e.id);
    } else {
      indexedById.set(e.id, e);
    }
  }

  const missing = [];
  for (const [id, e] of chainById) {
    if (!indexedById.has(id)) missing.push(e);
  }

  const stale = [];
  for (const [id, e] of indexedById) {
    if (!chainById.has(id)) stale.push(e);
  }

  const duplicates = [];
  for (const id of duplicateIds) {
    const rows = indexedEvents.filter((e) => e.id === id);
    duplicates.push({ id, count: rows.length, ledger: rows[0].ledger });
  }

  const report = {
    fromLedger,
    toLedger,
    chainCount: chainEvents.length,
    indexedCount: indexedEvents.length,
    missing,
    duplicates,
    stale,
    repaired: false,
    repairedCount: 0,
  };

  const hasDifferences = missing.length || duplicates.length || stale.length;

  if (hasDifferences && !isTest()) {
    console.warn(
      `[indexer] Reconciliation differences in ledgers ${fromLedger}-${toLedger}: ` +
        `${missing.length} missing, ${duplicates.length} duplicate, ${stale.length} stale`
    );
  }

  if (repair && hasDifferences) {
    // Idempotent repair: re-upsert missing events (upsert is keyed by id) and
    // remove stale / duplicate rows. Running this repeatedly converges.
    let repairedCount = 0;

    if (missing.length) {
      upsertEvents(missing);
      repairedCount += missing.length;
    }

    const staleIds = stale.map((e) => e.id);
    if (staleIds.length) {
      deleteEventsByIds(staleIds);
      repairedCount += staleIds.length;
    }

    // Duplicates are collapsed by re-upserting the canonical chain event.
    const duplicateCanonical = duplicates
      .map((d) => chainById.get(d.id))
      .filter(Boolean);
    if (duplicateCanonical.length) {
      upsertEvents(duplicateCanonical);
      repairedCount += duplicateCanonical.length;
    }

    // Invalidate issuer cache for repaired issuer events.
    for (const e of [...missing, ...duplicateCanonical]) {
      if ((e.event_type === 'IssuerRevoked' || e.event_type === 'IssuerAdded') && e.payload?.issuer) {
        invalidateCache(e.payload.issuer);
      }
    }

    report.repaired = true;
    report.repairedCount = repairedCount;

    recordAuditEvent({
      action: 'indexer.reconcile.repair',
      actor,
      details: {
        fromLedger,
        toLedger,
        missing: missing.length,
        duplicates: duplicates.length,
        stale: stale.length,
        repairedCount,
      },
    });

    if (!isTest()) {
      console.log(
        `[indexer] Reconciliation repair applied for ledgers ${fromLedger}-${toLedger}: ` +
          `${repairedCount} record(s) repaired`
      );
    }
  } else if (hasDifferences) {
    recordAuditEvent({
      action: 'indexer.reconcile.detect',
      actor,
      details: {
        fromLedger,
        toLedger,
        missing: missing.length,
        duplicates: duplicates.length,
        stale: stale.length,
      },
    });
  }

  return report;
}

/**
 * Operational status snapshot for the poller.
 * @returns {object}
 */
function getPollerStatus() {
  const { lastProcessedLedger, latestLedger, lag } = getIndexerLag();

  return {
    running: running || pollerState.running,
    paused: pollerState.paused,
    intervalMs: pollerState.intervalMs,
    lastProcessedLedger,
    latestLedger,
    lag,
    lastPollAt: pollerState.lastPollAt,
    lastError: pollerState.lastError,
  };
}

/**
 * Pause the poller. Subsequent polls are skipped until resumed.
 * @param {string} [actor='system']
 */
function pausePoller(actor = 'system') {
  if (pollerState.paused) return getPollerStatus();
  pollerState.paused = true;
  recordAuditEvent({ action: 'indexer.poller.pause', actor, details: {} });
  if (!isTest()) console.log('[indexer] Poller paused');
  return getPollerStatus();
}

/**
 * Resume the poller.
 * @param {string} [actor='system']
 */
function resumePoller(actor = 'system') {
  if (!pollerState.paused) return getPollerStatus();
  pollerState.paused = false;
  recordAuditEvent({ action: 'indexer.poller.resume', actor, details: {} });
  if (!isTest()) console.log('[indexer] Poller resumed');
  return getPollerStatus();
}

/**
 * Start the background polling loop.
 * @param {number} intervalMs
 */
function startPoller(intervalMs) {
  if (timer) return;
  stopped = false;
  pollerState.running = true;
  pollerState.intervalMs = intervalMs;
  logMigrationState();
  loadCheckpoint();
  pollerState.lastProcessedLedger = lastCommittedLedger;
  pollerState.intervalMs = intervalMs;
  logMigrationState();
  loadCheckpoint();
  pollerState.lastProcessedLedger = getCheckpoint();

  // Attempt to become the leader; if another task holds the lock we run as a
  // standby and retry periodically until leadership is available.
  if (!tryAcquireLeadership()) {
    logInfo(
      `[indexer] Not the leader (id=${POLLER_ID}); running in standby, retrying every ${LEADER_RETRY_MS}ms`
    );
    startLeaderRetry();
  }

  poll(); // immediate first run (no-op unless leader)
  timer = setInterval(poll, intervalMs);
  logInfo(`[indexer] Polling every ${intervalMs}ms from ledger ${getCheckpoint()}`);
}

/**
 * Stop the background polling loop and await any in-flight poll.
 * Prevents new polls from starting.
 */
async function stopPoller() {
  stopping = true;
  stopped = true;
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  releaseLeadership();
  if (inFlight) {
    try {
      await inFlight;
    } catch {
      // in-flight errors are already handled inside runPoll
    }
  }

  pollerState.running = false;
  pollerState.paused = false;
}

// Register a shutdown hook so the poller stops cleanly during deploys.
if (typeof process !== 'undefined' && typeof process.on === 'function') {
  const shutdown = () => {
    stopPoller().catch(() => {});
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}
module.exports = {
  startPoller,
  stopPoller,
  poll,
  // Operator-facing recovery primitives (see docs/indexer-recovery.md):
  //  - getPollerStatus()/getIndexerLag(): current lag and last processed ledger
  //  - pausePoller()/resumePoller(): quiesce the poller during maintenance
  //  - pollOnce(): single poll cycle with bounded RPC retry/backoff; never
  //    advances the checkpoint on failure or malformed payloads
  //  - reconcileLedgerRange({ repair: true }): idempotent repair of
  //    missing/duplicate/stale events for a bounded ledger range
  pollOnce,
  getPollerStatus,
  getIndexerLag,
  pausePoller,
  resumePoller,
  reconcileLedgerRange,
  fetchLedgerRange,
  parseEvent,
  TOPIC_MAP,
  extractSchemaVersion,
  loadCheckpoint,
  getCheckpoint,
  backoffDelay,
  persistEventsWithRetry,
  logMigrationState,
  fetchLedgerRange,
  reconcileLedgerRange,
  getPollerStatus,
  pausePoller,
  resumePoller,
};
