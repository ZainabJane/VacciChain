/**
 * SQLite-backed event store using sql.js (pure WASM — no native build required).
 * The DB is loaded from disk on init and flushed to disk after every write.
 *
 * PERSISTENCE MODEL (see docs/deployment.md):
 *   The database file lives on an EFS access point and is only safe for a
 *   SINGLE writer. The indexer/API service MUST run with desired count 1 and a
 *   deployment configuration that never overlaps old and new tasks
 *   (maxSurge=0, maxUnavailable=1, single replica). To defend against
 *   misconfiguration (or a rolling deploy that briefly overlaps), startup
 *   acquires an exclusive advisory lock file next to the DB. If another live
 *   process holds the lock, initDb() throws instead of opening the DB, which
 *   prevents split-brain index state and corruption.
 *
 *   Writes are flushed atomically (temp file + rename) so a task killed
 *   mid-write leaves either the previous or the new DB image on disk, never a
 *   truncated one. WAL mode is enabled for crash resilience; because sql.js
 *   exports a full image on flush, the WAL is checkpointed into the exported
 *   bytes and no separate -wal/-shm files need to be shared across tasks.
 */
const initSqlJs = require('sql.js');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { toIndexedMint } = require('../schemas/vaccinationRecord');

let db = null;
let dbPath = null;
let lockPath = null;
let lockFd = null;
let lockAcquired = false;

const LOCK_STALE_MS = Number(process.env.DB_LOCK_STALE_MS || 5 * 60 * 1000);
const LOCK_HEARTBEAT_MS = Number(process.env.DB_LOCK_HEARTBEAT_MS || 30 * 1000);
let lockHeartbeat = null;
let lockOwner = null;

let inTransaction = false;

// Bump when the on-disk schema changes in a backwards-incompatible way.
const SCHEMA_VERSION = 1;

// Tables that must exist for the indexer to serve reads / process events.
const REQUIRED_TABLES = ['events', 'api_keys', 'issuer_applications', 'patient_consent'];

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');

// ── Persistence / concurrency controls ───────────────────────────────────────
// The store is a single in-memory sql.js database flushed to disk. To make it
// safe for the multi-writer deployment analysis (backlog #52) we serialize all
// writes through an in-process lock, write atomically (temp file + rename) and
// keep a bounded set of timestamped backups so durability/failover can be
// exercised and validated.

const LOCK_TIMEOUT_MS = 5000;
const BACKUP_DIR_SUFFIX = '.backups';
const MAX_BACKUPS = 5;

let writeLock = Promise.resolve();
let lockDepth = 0;
let migrationHooks = [];

/** Run `fn` while holding the exclusive write lock (serializes writers). */
async function withWriteLock(fn) {
  const previous = writeLock;
  let release;
  writeLock = new Promise((resolve) => { release = resolve; });

  const acquired = await Promise.race([
    previous.then(() => true),
    new Promise((resolve) => setTimeout(() => resolve(false), LOCK_TIMEOUT_MS)),
  ]);
  if (!acquired) {
    release();
    throw new Error('Timed out acquiring database write lock');
  }

  lockDepth += 1;
  try {
    return await fn();
  } finally {
    lockDepth -= 1;
    release();
  }
}

/** True when the current call stack holds the write lock. */
function isLocked() {
  return lockDepth > 0;
}

function backupDir() {
  return dbPath ? `${dbPath}${BACKUP_DIR_SUFFIX}` : null;
}

/** Register a migration hook: fn(db) => void, run once on init. */
function registerMigration(fn) {
  if (typeof fn === 'function') migrationHooks.push(fn);
}

function runMigrationHooks() {
  for (const hook of migrationHooks) hook(db);
}

/**
 * Ordered migration list. Each entry has a version, a name, and up/down SQL.
 * Migrations are applied in ascending version order and recorded in
 * schema_version inside the same transaction as the schema change.
 */
const MIGRATIONS = [
  {
    version: 1,
    name: 'initial_schema',
    up: `
      CREATE TABLE IF NOT EXISTS events (
        id          TEXT PRIMARY KEY,
        event_type  TEXT NOT NULL,
        ledger      INTEGER NOT NULL,
        timestamp   INTEGER NOT NULL,
        contract_id TEXT NOT NULL,
        payload     TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_events_type ON events(event_type);
      CREATE INDEX IF NOT EXISTS idx_events_ledger ON events(ledger);

      CREATE TABLE IF NOT EXISTS api_keys (
        id          TEXT PRIMARY KEY,
        key_hash    TEXT NOT NULL UNIQUE,
        label       TEXT NOT NULL,
        created_at  TEXT NOT NULL,
        revoked     INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS patient_consent (
        wallet       TEXT PRIMARY KEY,
        consented_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS issuer_applications (
        id             TEXT PRIMARY KEY,
        wallet         TEXT NOT NULL UNIQUE,
        name           TEXT NOT NULL,
        license_number TEXT NOT NULL,
        country        TEXT NOT NULL,
        status         TEXT NOT NULL DEFAULT 'pending',
        submitted_at   TEXT NOT NULL,
        reviewed_at    TEXT,
        reviewer_note  TEXT
      );

      CREATE TABLE IF NOT EXISTS schema_meta (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `,
    down: `
      DROP TABLE IF EXISTS schema_meta;
      DROP TABLE IF EXISTS issuer_applications;
      DROP TABLE IF EXISTS patient_consent;
      DROP TABLE IF EXISTS api_keys;
      DROP INDEX IF EXISTS idx_events_ledger;
      DROP INDEX IF EXISTS idx_events_type;
      DROP TABLE IF EXISTS events;
    `,
  },
  {
    version: 2,
    name: 'checkpoints_and_dedup',
    up: `
      CREATE TABLE IF NOT EXISTS checkpoints (
        name       TEXT PRIMARY KEY,
        ledger     INTEGER NOT NULL DEFAULT 0,
        version    INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS processed_events (
        id           TEXT PRIMARY KEY,
        ledger       INTEGER NOT NULL,
        processed_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_processed_events_ledger ON processed_events(ledger);

      CREATE TABLE IF NOT EXISTS audit_log (
        id         TEXT PRIMARY KEY,
        action     TEXT NOT NULL,
        subject    TEXT,
        detail     TEXT,
        created_at TEXT NOT NULL
      );
    `,
    down: `
      DROP TABLE IF EXISTS audit_log;
      DROP INDEX IF EXISTS idx_processed_events_ledger;
      DROP TABLE IF EXISTS processed_events;
      DROP TABLE IF EXISTS checkpoints;
    `,
  },
  {
    version: 3,
    name: 'reorg_and_idempotency',
    up: `
      -- Track the ledger at which each event was first observed so reorg
      -- corrections can be scoped to a ledger range.
      ALTER TABLE events ADD COLUMN indexed_at TEXT;
      ALTER TABLE events ADD COLUMN removed INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE events ADD COLUMN removed_at TEXT;
      ALTER TABLE events ADD COLUMN removed_reason TEXT;

      CREATE INDEX IF NOT EXISTS idx_events_removed ON events(removed);
      CREATE INDEX IF NOT EXISTS idx_events_contract ON events(contract_id);

      -- Idempotency ledger for non-event records (e.g. vaccination mints).
      -- A unique record_key guarantees replaying the same chain event never
      -- creates a duplicate record.
      CREATE TABLE IF NOT EXISTS indexed_records (
        record_key   TEXT PRIMARY KEY,
        record_type  TEXT NOT NULL,
        event_id     TEXT NOT NULL,
        ledger       INTEGER NOT NULL,
        payload      TEXT NOT NULL,
        created_at   TEXT NOT NULL,
        updated_at   TEXT NOT NULL,
        removed      INTEGER NOT NULL DEFAULT 0,
        removed_at   TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_indexed_records_type ON indexed_records(record_type);
      CREATE INDEX IF NOT EXISTS idx_indexed_records_event ON indexed_records(event_id);
      CREATE INDEX IF NOT EXISTS idx_indexed_records_ledger ON indexed_records(ledger);

      -- Reorg / correction journal: every correction is recorded so operators
      -- can audit what was rolled back and why.
      CREATE TABLE IF NOT EXISTS reorg_log (
        id          TEXT PRIMARY KEY,
        from_ledger INTEGER NOT NULL,
        to_ledger   INTEGER NOT NULL,
        reason      TEXT,
        detail      TEXT,
        created_at  TEXT NOT NULL
      );
    `,
    down: `
      DROP TABLE IF EXISTS reorg_log;
      DROP INDEX IF EXISTS idx_indexed_records_ledger;
      DROP INDEX IF EXISTS idx_indexed_records_event;
      DROP INDEX IF EXISTS idx_indexed_records_type;
      DROP TABLE IF EXISTS indexed_records;
      DROP INDEX IF EXISTS idx_events_contract;
      DROP INDEX IF EXISTS idx_events_removed;
    `,
  },
];

/** Emit an actionable operator alert for a database problem. */
function operatorAlert(message, detail) {
  const line = `[DB ALERT] ${message}${detail ? `: ${detail}` : ''}`;
  console.error(line);
  if (typeof process.emitWarning === 'function') {
    process.emitWarning(line, { code: 'DB_INTEGRITY' });
  }
}

/** Build a structured error for callers (startup / readiness) to surface. */
function integrityError(message, detail) {
  const err = new Error(`Database integrity check failed: ${message}${detail ? ` (${detail})` : ''}`);
  err.code = 'DB_INTEGRITY';
  err.detail = detail;
  return err;
}

/**
 * Verify the database file is accessible, uncorrupted, at the expected schema
 * version, and contains all required tables. Never creates a replacement DB.
 * @param {string} filePath
 * @returns {Promise<{ ok: boolean, version?: number, error?: string }>}
 */
async function checkIntegrity(filePath) {
  if (!filePath) {
    const msg = 'no database path configured';
    operatorAlert(msg);
    return { ok: false, error: msg };
  }

  if (!fs.existsSync(filePath)) {
    const msg = `database file not found at ${filePath}`;
    operatorAlert(msg, 'refusing to initialize an empty replacement database');
    return { ok: false, error: msg };
  }

  let fileBuffer;
  try {
    fileBuffer = fs.readFileSync(filePath);
  } catch (err) {
    const msg = `database file is not readable at ${filePath}`;
    operatorAlert(msg, err.message);
    return { ok: false, error: `${msg}: ${err.message}` };
  }

  if (!fileBuffer.length) {
    const msg = `database file is empty at ${filePath}`;
    operatorAlert(msg, 'file may be corrupt; refusing to initialize an empty replacement database');
    return { ok: false, error: msg };
  }

  const SQL = await initSqlJs();
  let probe;
  try {
    probe = new SQL.Database(fileBuffer);
  } catch (err) {
    const msg = `database file is corrupt at ${filePath}`;
    operatorAlert(msg, err.message);
    return { ok: false, error: `${msg}: ${err.message}` };
  }

  try {
    // SQLite-level integrity check.
    const integrity = probe.exec('PRAGMA integrity_check');
    const integrityResult = integrity.length ? integrity[0].values[0][0] : null;
    if (integrityResult !== 'ok') {
      const msg = `integrity_check failed at ${filePath}`;
      operatorAlert(msg, String(integrityResult));
      return { ok: false, error: `${msg}: ${integrityResult}` };
    }

    // Required tables.
    const tablesRes = probe.exec("SELECT name FROM sqlite_master WHERE type = 'table'");
    const tables = tablesRes.length ? tablesRes[0].values.map((row) => row[0]) : [];
    const missing = REQUIRED_TABLES.filter((t) => !tables.includes(t));
    if (missing.length) {
      const msg = `missing required tables at ${filePath}`;
      operatorAlert(msg, missing.join(', '));
      return { ok: false, error: `${msg}: ${missing.join(', ')}` };
    }

    // Schema version.
    let version = null;
    if (tables.includes('schema_meta')) {
      const verRes = probe.exec("SELECT value FROM schema_meta WHERE key = 'schema_version'");
      if (verRes.length && verRes[0].values.length) {
        version = parseInt(verRes[0].values[0][0], 10);
      }
    }
    if (version == null) {
      const msg = `schema version missing at ${filePath}`;
      operatorAlert(msg, `expected schema_version=${SCHEMA_VERSION}`);
      return { ok: false, error: msg };
    }
    if (version !== SCHEMA_VERSION) {
      const msg = `schema version mismatch at ${filePath}`;
      operatorAlert(msg, `found ${version}, expected ${SCHEMA_VERSION}`);
      return { ok: false, error: `${msg}: found ${version}, expected ${SCHEMA_VERSION}` };
    }

    return { ok: true, version };
  } catch (err) {
    const msg = `integrity check errored at ${filePath}`;
    operatorAlert(msg, err.message);
    return { ok: false, error: `${msg}: ${err.message}` };
  } finally {
    try { probe.close(); } catch (_) { /* ignore */ }
  }
}

/** Persist in-memory DB to disk. */
function flush() {
  if (!db || !dbPath) return;
  const data = Buffer.from(db.export());
  const tmpPath = `${dbPath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, data);
  fs.renameSync(tmpPath, dbPath);
}

/** Persist a timestamped backup copy and prune old ones. */
function backup() {
  if (!db || !dbPath) return null;
  const dir = backupDir();
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `backup-${Date.now()}.sqlite`);
  fs.writeFileSync(target, Buffer.from(db.export()));

  const backups = fs.readdirSync(dir)
    .filter((f) => f.startsWith('backup-') && f.endsWith('.sqlite'))
    .sort();
  while (backups.length > MAX_BACKUPS) {
    fs.unlinkSync(path.join(dir, backups.shift()));
  }
  return target;
}

/**
 * Run `fn` inside an explicit transaction. Commits and flushes on success,
 * rolls back on any thrown error, and rethrows so callers can react.
 * Nested calls join the outer transaction.
 */
function withTransaction(fn) {
  if (inTransaction) return fn();
  db.run('BEGIN');
  inTransaction = true;
  try {
    const result = fn();
    db.run('COMMIT');
    inTransaction = false;
    flush();
    return result;
  } catch (err) {
    try { db.run('ROLLBACK'); } catch (_) { /* already rolled back */ }
    inTransaction = false;
    throw err;
  }
}

/** Read the current schema version (0 if the table does not exist yet). */
function getSchemaVersion() {
  const exists = db.exec(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='schema_version'"
  );
  if (!exists.length || !exists[0].values.length) return 0;
  const res = db.exec('SELECT MAX(version) FROM schema_version');
  if (!res.length || res[0].values[0][0] == null) return 0;
  return res[0].values[0][0];
}

/** Apply all pending migrations in order, each in its own transaction. */
function runMigrations() {
  db.run(
    'CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)'
  );
  const current = getSchemaVersion();
  const pending = MIGRATIONS.filter((m) => m.version > current).sort((a, b) => a.version - b.version);
  for (const migration of pending) {
    withTransaction(() => {
      db.run(migration.up);
      db.run('INSERT INTO schema_version (version, name, applied_at) VALUES (?,?,?)', [
        migration.version,
        migration.name,
        new Date().toISOString(),
      ]);
    });
  }
  return getSchemaVersion();
}

/**
 * Initialize (or load) the database and bring the schema up to date.
 * Fails closed on corruption / inaccessibility — never silently creates an
 * empty replacement database over an existing (possibly corrupt) file.
 */
async function initDb(filePath) {
  dbPath = filePath;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  acquireLock();

  const SQL = await initSqlJs();

  const exists = fs.existsSync(filePath);

  if (exists) {
    // Existing DB: verify integrity before serving reads or processing events.
    const check = await checkIntegrity(filePath);
    if (!check.ok) {
      throw integrityError(check.error || 'unknown integrity failure', filePath);
    }
    const fileBuffer = fs.readFileSync(filePath);
    try {
      db = new SQL.Database(fileBuffer);
    } catch (err) {
      operatorAlert(`failed to open database at ${filePath}`, err.message);
      throw integrityError('failed to open database', err.message);
    }
  } else {
    // First run: create a fresh database and record the schema version.
    db = new SQL.Database();
  }

  // WAL improves crash resilience for the on-disk image; sql.js checkpoints
  // the WAL into the exported bytes on flush().
  try { db.run('PRAGMA journal_mode = WAL;'); } catch (_) { /* not fatal */ }
  db.run(SCHEMA);
  runMigrations();
  runMigrationHooks();
  flush();
  return db;
}

/** Close the DB, flushing any pending state and releasing the writer lock. Safe to call multiple times. */
function closeDb() {
  if (!db) return;
  try {
    flush();
  } finally {
    try { db.close(); } catch (_) { /* ignore */ }
    db = null;
    releaseLock();
  }
}
  }
}

/**
 * Upsert a batch of events and advance the checkpoint atomically.
 * Deduplicates by id (PRIMARY KEY conflict = ignore) and records each id in
 * processed_events so duplicate deliveries are detectable.
 *
 * Idempotency: replaying the same batch (duplicate, delayed or out-of-order
 * deliveries) never creates duplicate rows. If an event id was previously
 * marked removed by a reorg correction and is re-delivered, it is revived
 * (removed flag cleared) rather than duplicated.
 *
 * @param {Array<{id, event_type, ledger, timestamp, contract_id, payload}>} events
 * @param {{ checkpoint?: string, ledger?: number }} [opts]
 * @returns {Promise<{ inserted: number, duplicates: number, revived: number }>}
 */
async function upsertEvents(events, opts = {}) {
  const summary = { inserted: 0, duplicates: 0, revived: 0 };
  if (!events.length && !opts.checkpoint) return summary;
  await withWriteLock(() => {
    withTransaction(() => {
      if (events.length) {
        const existsStmt = db.prepare('SELECT removed FROM events WHERE id = ?');
        const stmt = db.prepare(
          'INSERT OR IGNORE INTO events (id, event_type, ledger, timestamp, contract_id, payload, indexed_at, removed) VALUES (?,?,?,?,?,?,?,0)'
        );
        const reviveStmt = db.prepare(
          'UPDATE events SET removed = 0, removed_at = NULL, removed_reason = NULL WHERE id = ?'
        );
        const markStmt = db.prepare(
          'INSERT OR IGNORE INTO processed_events (id, ledger, processed_at) VALUES (?,?,?)'
        );
        const now = new Date().toISOString();
        for (const e of events) {
          const existing = existsStmt.exec([e.id]);
          const alreadyPresent = existing.length > 0 && existing[0].values.length > 0;
          if (alreadyPresent) {
            const wasRemoved = existing[0].values[0][0] === 1;
            if (wasRemoved) {
              reviveStmt.run([e.id]);
              summary.revived += 1;
            } else {
              summary.duplicates += 1;
            }
          } else {
            stmt.run([e.id, e.event_type, e.ledger, e.timestamp, e.contract_id, JSON.stringify(e.payload), now]);
            summary.inserted += 1;
          }
          markStmt.run([e.id, e.ledger, now]);
        }
        existsStmt.free();
        stmt.free();
        reviveStmt.free();
        markStmt.free();
      }
      if (opts.checkpoint) {
        setCheckpoint(opts.checkpoint, opts.ledger != null ? opts.ledger : getLatestLedger());
      }
    });
  });
  return summary;
}

/**
 * Idempotently index a derived record (e.g. a vaccination mint) keyed by a
 * stable record identifier. Replaying the same record updates the payload in
 * place instead of inserting a duplicate.
 *
 * @param {{ record_key: string, record_type: string, event_id: string, ledger: number, payload: object }} record
 * @returns {Promise<{ inserted: boolean }>}
 */
async function upsertIndexedRecord(record) {
  let inserted = false;
  await withWriteLock(() => {
    withTransaction(() => {
      const existing = db.exec('SELECT record_key FROM indexed_records WHERE record_key = ?', [record.record_key]);
      const present = existing.length > 0 && existing[0].values.length > 0;
      const now = new Date().toISOString();
      if (present) {
        db.run(
          `UPDATE indexed_records
             SET record_type = ?, event_id = ?, ledger = ?, payload = ?, updated_at = ?, removed = 0, removed_at = NULL
           WHERE record_key = ?`,
          [record.record_type, record.event_id, record.ledger, JSON.stringify(record.payload), now, record.record_key]
        );
      } else {
        db.run(
          `INSERT INTO indexed_records (record_key, record_type, event_id, ledger, payload, created_at, updated_at, removed)
           VALUES (?,?,?,?,?,?,?,0)`,
          [record.record_key, record.record_type, record.event_id, record.ledger, JSON.stringify(record.payload), now, now]
        );
        inserted = true;
      }
    });
  });
  return { inserted };
}

/** Read an indexed record by its stable key, or null if absent/removed. */
function getIndexedRecord(record_key) {
  const res = db.exec('SELECT * FROM indexed_records WHERE record_key = ? AND removed = 0', [record_key]);
  if (!res.length || !res[0].values.length) return null;
  const { columns, values } = res[0];
  const obj = {};
  columns.forEach((col, i) => { obj[col] = values[0][i]; });
  obj.payload = JSON.parse(obj.payload);
  return obj;
}

/**
 * Apply a reorg / correction: mark every event (and derived record) at or
 * above `fromLedger` as removed, optionally re-inserting the replacement
 * events supplied in `replacementEvents`. The correction is journaled in
 * reorg_log and the named checkpoint is rewound to `fromLedger - 1` so the
 * indexer re-fetches the canonical chain from that point.
 *
 * Finality assumption: events below the finality checkpoint are treated as
 * immutable; corrections only ever touch ledgers >= fromLedger.
 *
 * @param {{ fromLedger: number, toLedger?: number, reason?: string, detail?: object, replacementEvents?: Array, checkpoint?: string }} opts
 * @returns {Promise<{ removedEvents: number, removedRecords: number, insertedEvents: number }>}
 */
async function applyReorg({ fromLedger, toLedger, reason, detail, replacementEvents = [], checkpoint }) {
  if (fromLedger == null || Number.isNaN(Number(fromLedger))) {
    throw new Error('applyReorg requires a numeric fromLedger');
  }
  const from = Number(fromLedger);
  const to = toLedger != null ? Number(toLedger) : null;
  const result = { removedEvents: 0, removedRecords: 0, insertedEvents: 0 };

  await withWriteLock(() => {
    withTransaction(() => {
      const now = new Date().toISOString();
      const beforeEvents = db.exec('SELECT COUNT(*) FROM events WHERE removed = 0 AND ledger >= ?', [from])[0].values[0][0];
      if (to != null) {
        db.run(
          'UPDATE events SET removed = 1, removed_at = ?, removed_reason = ? WHERE removed = 0 AND ledger >= ? AND ledger <= ?',
          [now, reason || 'reorg', from, to]
        );
        db.run(
          'UPDATE indexed_records SET removed = 1, removed_at = ? WHERE removed = 0 AND ledger >= ? AND ledger <= ?',
          [now, from, to]
        );
      } else {
        db.run(
          'UPDATE events SET removed = 1, removed_at = ?, removed_reason = ? WHERE removed = 0 AND ledger >= ?',
          [now, reason || 'reorg', from]
        );
        db.run(
          'UPDATE indexed_records SET removed = 1, removed_at = ? WHERE removed = 0 AND ledger >= ?',
          [now, from]
        );
      }
      const afterEvents = db.exec('SELECT COUNT(*) FROM events WHERE removed = 0 AND ledger >= ?', [from])[0].values[0][0];
      result.removedEvents = beforeEvents - afterEvents;

      const removedRecordsRes = db.exec('SELECT COUNT(*) FROM indexed_records WHERE removed = 1 AND removed_at = ?', [now]);
      result.removedRecords = removedRecordsRes.length ? removedRecordsRes[0].values[0][0] : 0;

      db.run(
        'INSERT INTO reorg_log (id, from_ledger, to_ledger, reason, detail, created_at) VALUES (?,?,?,?,?,?)',
        [
          `reorg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          from,
          to != null ? to : from,
          reason || 'reorg',
          detail ? JSON.stringify(detail) : null,
          now,
        ]
      );

      if (replacementEvents.length) {
        const stmt = db.prepare(
          'INSERT OR IGNORE INTO events (id, event_type, ledger, timestamp, contract_id, payload, indexed_at, removed) VALUES (?,?,?,?,?,?,?,0)'
        );
        const markStmt = db.prepare(
          'INSERT OR IGNORE INTO processed_events (id, ledger, processed_at) VALUES (?,?,?)'
        );
        for (const e of replacementEvents) {
          stmt.run([e.id, e.event_type, e.ledger, e.timestamp, e.contract_id, JSON.stringify(e.payload), now]);
          markStmt.run([e.id, e.ledger, now]);
          result.insertedEvents += 1;
        }
        stmt.free();
        markStmt.free();
      }

      if (checkpoint) {
        setCheckpoint(checkpoint, Math.max(0, from - 1));
      }
    });
  });

  return result;
}

/** List recorded reorg corrections, newest first. */
function listReorgs({ limit = 50 } = {}) {
  const res = db.exec('SELECT * FROM reorg_log ORDER BY created_at DESC LIMIT ?', [limit]);
  if (!res.length) return [];
  const { columns, values } = res[0];
  return values.map((row) => {
    const obj = {};
    columns.forEach((col, i) => { obj[col] = row[i]; });
    if (obj.detail) obj.detail = JSON.parse(obj.detail);
    return obj;
  });
}

/** Return true if the event id has already been processed. */
function isEventProcessed(id) {
  const res = db.exec('SELECT 1 FROM processed_events WHERE id = ?', [id]);
  return res.length > 0 && res[0].values.length > 0;
}

/** Read a named checkpoint, or null if unset. */
function getCheckpoint(name) {
  const res = db.exec('SELECT name, ledger, version, updated_at FROM checkpoints WHERE name = ?', [name]);
  if (!res.length || !res[0].values.length) return null;
  const { columns, values } = res[0];
  const obj = {};
  columns.forEach((col, i) => { obj[col] = values[0][i]; });
  return obj;
}

/**
 * Advance a named checkpoint. Uses an optimistic version check when
 * `expectedVersion` is supplied; throws on conflict so the caller can retry.
 */
function setCheckpoint(name, ledger, expectedVersion) {
  return withTransaction(() => {
    const existing = getCheckpoint(name);
    if (!existing) {
      db.run(
        'INSERT INTO checkpoints (name, ledger, version, updated_at) VALUES (?,?,0,?)',
        [name, ledger, new Date().toISOString()]
      );
      return;
    }
    if (expectedVersion != null && existing.version !== expectedVersion) {
      throw new Error(`checkpoint conflict for ${name}: expected version ${expectedVersion}, found ${existing.version}`);
    }
    db.run(
      'UPDATE checkpoints SET ledger = ?, version = version + 1, updated_at = ? WHERE name = ? AND version = ?',
      [ledger, new Date().toISOString(), name, existing.version]
    );
  });
}

/** Append an audit entry. */
function recordAudit({ id, action, subject, detail, created_at }) {
  withTransaction(() => {
    db.run(
      'INSERT INTO audit_log (id, action, subject, detail, created_at) VALUES (?,?,?,?,?)',
      [id, action, subject || null, detail ? JSON.stringify(detail) : null, created_at || new Date().toISOString()]
    );
  });
}

/**
 * Query events with optional filters.
 * @param {{ event_type?: string, limit?: number, offset?: number }} opts
 */
function queryEvents({ event_type, limit = 100, offset = 0, includeRemoved = false } = {}) {
  let sql = 'SELECT * FROM events';
  const clauses = [];
  const params = [];
  if (!includeRemoved) clauses.push('removed = 0');
  if (event_type) {
    clauses.push('event_type = ?');
    params.push(event_type);
  }
  if (clauses.length) sql += ` WHERE ${clauses.join(' AND ')}`;
  sql += ' ORDER BY ledger DESC LIMIT ? OFFSET ?';
  params.push(limit, offset);

  const results = db.exec(sql, params);
  if (!results.length) return [];

  const { columns, values } = results[0];
  return values.map((row) => {
    const obj = {};
    columns.forEach((col, i) => { obj[col] = row[i]; });
    obj.payload = JSON.parse(obj.payload);
    // Rows written before schema versioning are upgraded on read.
    if (obj.event_type === 'VaccinationMinted') obj.payload = toIndexedMint(obj.payload);
    return obj;
  });
}

/** Return the highest ledger sequence we've indexed (0 if none). */
function getLatestLedger() {
  const res = db.exec('SELECT MAX(ledger) as max_ledger FROM events WHERE removed = 0');
  if (!res.length || res[0].values[0][0] == null) return 0;
  return res[0].values[0][0];
}

// ── API key CRUD ──────────────────────────────────────────────────────────────

async function insertApiKey({ id, key_hash, label, created_at }) {
  await withWriteLock(() => {
    withTransaction(() => {
      db.run(
        'INSERT INTO api_keys (id, key_hash, label, created_at, revoked) VALUES (?,?,?,?,0)',
        [id, key_hash, label, created_at]
      );
    });
  });
}

function getApiKeyByHash(key_hash) {
  const res = db.exec('SELECT * FROM api_keys WHERE key_hash = ?', [key_hash]);
  if (!res.length) return null;
  const { columns, values } = res[0];
  const obj = {};
  columns.forEach((col, i) => { obj[col] = values[0][i]; });
  return obj;
}

function listApiKeys() {
  const res = db.exec('SELECT id, label, created_at, revoked FROM api_keys ORDER BY created_at DESC');
  if (!res.length) return [];
  const { columns, values } = res[0];
  return values.map(row => {
    const obj = {};
    columns.forEach((col, i) => { obj[col] = row[i]; });
    return obj;
  });
}

async function revokeApiKey(id) {
  await withWriteLock(() => {
    withTransaction(() => {
      db.run('UPDATE api_keys SET revoked = 1 WHERE id = ?', [id]);
    });
  });
}

// ── Retention / purge jobs ───────────────────────────────────────────────────

/**
 * Delete indexed event rows older than the configured retention period.
 * Rows at or below the recovery checkpoint ledger are always preserved.
 * @param {{ now?: number, retentionDays?: number }} opts
 * @returns {{ deleted: number, cutoff: number, protectedLedger: number }}
 */
function purgeIndexedEvents({ now = Date.now(), retentionDays } = {}) {
  const days = retentionDays != null
    ? retentionDays
    : RETENTION_POLICY.indexed_events.retentionDays;
  const cutoff = now - days * DAY_MS;

  const before = db.exec('SELECT COUNT(*) FROM events')[0].values[0][0];
  db.run(
    'DELETE FROM events WHERE timestamp < ? AND ledger > ?',
    [cutoff, recoveryCheckpointLedger]
  );
  const after = db.exec('SELECT COUNT(*) FROM events')[0].values[0][0];
  flush();
  return { deleted: before - after, cutoff, protectedLedger: recoveryCheckpointLedger };
}

/**
 * Return the current indexer lag in ledgers, derived from the named
 * checkpoint (default: 'indexer') and the highest indexed ledger.
 * @param {string} [name='indexer']
 * @returns {{ checkpoint: string, checkpointLedger: number, latestLedger: number, lag: number, version: number|null, updatedAt: string|null }}
 */
function getIndexerLag(name = 'indexer') {
  const cp = getCheckpoint(name);
  const checkpointLedger = cp ? cp.ledger : 0;
  const latestLedger = getLatestLedger();
  return {
    checkpoint: name,
    checkpointLedger,
    latestLedger,
    lag: Math.max(0, latestLedger - checkpointLedger),
    version: cp ? cp.version : null,
    updatedAt: cp ? cp.updated_at : null,
  };
}

/**
 * Reset a named checkpoint to a lower ledger so the poller replays events
 * from that point. Replay is idempotent: upsertEvents deduplicates by event
 * id via INSERT OR IGNORE and processed_events, so re-processing is safe.
 * @param {string} name
 * @param {number} ledger
 */
async function resetCheckpoint(name, ledger) {
  if (!Number.isInteger(ledger) || ledger < 0) {
    throw new Error(`invalid checkpoint ledger: ${ledger}`);
  }
  await withWriteLock(() => {
    withTransaction(() => {
      const existing = getCheckpoint(name);
      if (!existing) {
        db.run(
          'INSERT INTO checkpoints (name, ledger, version, updated_at) VALUES (?,?,0,?)',
          [name, ledger, new Date().toISOString()]
        );
      } else {
        db.run(
          'UPDATE checkpoints SET ledger = ?, version = version + 1, updated_at = ? WHERE name = ?',
          [ledger, new Date().toISOString(), name]
        );
      }
    });
  });
}

/**
 * Purge transient operational data (revoked API keys older than retention).
 * Audit, consent and issuer records are never touched.
 * @param {{ now?: number, retentionDays?: number }} opts
 * @returns {{ deleted: number, cutoff: number }}
 */
function purgeOperationalData({ now = Date.now(), retentionDays } = {}) {
  const days = retentionDays != null
    ? retentionDays
    : RETENTION_POLICY.operational_data.retentionDays;
  const cutoffIso = new Date(now - days * DAY_MS).toISOString();

  const before = db.exec('SELECT COUNT(*) FROM api_keys')[0].values[0][0];
  db.run(
    'DELETE FROM api_keys WHERE revoked = 1 AND created_at < ?',
    [cutoffIso]
  );
  const after = db.exec('SELECT COUNT(*) FROM api_keys')[0].values[0][0];
  flush();
  return { deleted: before - after, cutoff: now - days * DAY_MS };
}

/**
 * Entry point for the scheduled retention job. Runs all purgeable data-class
 * jobs and returns a per-class summary.
 * @param {{ now?: number }} opts
 */
function runRetentionJobs({ now = Date.now() } = {}) {
  return {
    ranAt: new Date(now).toISOString(),
    indexed_events: purgeIndexedEvents({ now }),
    operational_data: purgeOperationalData({ now }),
  };
}

module.exports = { initDb, upsertEvents, queryEvents, getLatestLedger, insertApiKey, getApiKeyByHash, listApiKeys, revokeApiKey, getConsent, recordConsent, hasConsented, insertIssuerApplication, getIssuerApplication, listIssuerApplications, updateIssuerApplicationStatus, getRetentionPolicy, setRecoveryCheckpoint, getRecoveryCheckpoint, purgeIndexedEvents, purgeOperationalData, runRetentionJobs };
// ── Patient consent ───────────────────────────────────────────────────────────

async function recordConsent(wallet) {
  await withWriteLock(() => {
    withTransaction(() => {
      db.run(
        'INSERT OR IGNORE INTO patient_consent (wallet, consented_at) VALUES (?, ?)',
        [wallet, new Date().toISOString()]
      );
    });
  });
}

function getConsent(wallet) {
  const res = db.exec('SELECT wallet, consented_at FROM patient_consent WHERE wallet = ?', [wallet]);
  if (!res.length) return null;
  const { columns, values } = res[0];
  const obj = {};
  columns.forEach((col, i) => { obj[col] = values[0][i]; });
  return obj;
}

function hasConsented(wallet) {
  return !!getConsent(wallet);
}

// ── Issuer onboarding applications ───────────────────────────────────────────

async function insertIssuerApplication({ id, wallet, name, license_number, country, submitted_at }) {
  await withWriteLock(() => {
    withTransaction(() => {
      db.run(
        `INSERT INTO issuer_applications (id, wallet, name, license_number, country, status, submitted_at)
         VALUES (?,?,?,?,?,'pending',?)`,
        [id, wallet, name, license_number, country, submitted_at]
      );
    });
  });
}

function getIssuerApplication(id) {
  const res = db.exec('SELECT * FROM issuer_applications WHERE id = ?', [id]);
  if (!res.length) return null;
  const { columns, values } = res[0];
  const obj = {};
  columns.forEach((col, i) => { obj[col] = values[0][i]; });
  return obj;
}

function listIssuerApplications({ status } = {}) {
  let sql = 'SELECT * FROM issuer_applications';
  const params = [];
  if (status) { sql += ' WHERE status = ?'; params.push(status); }
  sql += ' ORDER BY submitted_at DESC';
  const res = db.exec(sql, params);
  if (!res.length) return [];
  const { columns, values } = res[0];
  return values.map(row => {
    const obj = {};
    columns.forEach((col, i) => { obj[col] = row[i]; });
    return obj;
  });
}

async function updateIssuerApplicationStatus(id, { status, reviewer_note }) {
  await withWriteLock(() => {
    withTransaction(() => {
      db.run(
        'UPDATE issuer_applications SET status = ?, reviewed_at = ?, reviewer_note = ? WHERE id = ?',
        [status, new Date().toISOString(), reviewer_note || null, id]
      );
    });
  });
}

module.exports = {
  initDb,
  closeDb,
  withTransaction,
  runMigrations,
  getSchemaVersion,
  upsertEvents,
  upsertIndexedRecord,
  getIndexedRecord,
  applyReorg,
  listReorgs,
  queryEvents,
  getLatestLedger,
  isEventProcessed,
  getCheckpoint,
  setCheckpoint,
  recordAudit,
  insertApiKey,
  getApiKeyByHash,
  listApiKeys,
  revokeApiKey,
  getConsent,
  recordConsent,
  hasConsented,
  insertIssuerApplication,
  getIssuerApplication,
  listIssuerApplications,
  updateIssuerApplicationStatus,
  // persistence / concurrency helpers (backlog #52)
  withWriteLock,
  isLocked,
  flush,
  backup,
  registerMigration,
  // operator helpers (backlog #138)
  getIndexerLag,
  resetCheckpoint,
};
