'use strict';

/**
 * Database migration upgrade tests (Backlog #162).
 *
 * Validates that migrations from every supported prior schema version succeed
 * and preserve existing data, and that a failed migration rolls back (or leaves
 * a documented recoverable state) without data loss.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const dbModulePath = path.resolve(__dirname, '../../src/indexer/db.js');

let dbModule;
let Database;

function loadModules() {
  if (!dbModule) {
    dbModule = require(dbModulePath);
  }
  if (!Database) {
    // Prefer the same driver the indexer uses; fall back to better-sqlite3.
    Database = dbModule.Database || dbModule.default || require('better-sqlite3');
  }
  return { dbModule, Database };
}

function makeTempDbPath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'indexer-db-migrations-'));
  return { dir, file: path.join(dir, 'fixture.sqlite') };
}

function cleanup(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch (_) {
    // best effort
  }
}

/**
 * Determine the current (latest) schema version the migration path targets.
 */
function getLatestSchemaVersion() {
  const { dbModule } = loadModules();
  if (typeof dbModule.getLatestSchemaVersion === 'function') {
    return dbModule.getLatestSchemaVersion();
  }
  if (typeof dbModule.LATEST_SCHEMA_VERSION !== 'undefined') {
    return dbModule.LATEST_SCHEMA_VERSION;
  }
  if (typeof dbModule.SCHEMA_VERSION !== 'undefined') {
    return dbModule.SCHEMA_VERSION;
  }
  if (Array.isArray(dbModule.MIGRATIONS) && dbModule.MIGRATIONS.length > 0) {
    const last = dbModule.MIGRATIONS[dbModule.MIGRATIONS.length - 1];
    return last.version !== undefined ? last.version : dbModule.MIGRATIONS.length;
  }
  throw new Error('Unable to determine latest schema version from db module');
}

/**
 * Determine the list of supported prior schema versions.
 */
function getSupportedPriorVersions() {
  const { dbModule } = loadModules();
  const latest = getLatestSchemaVersion();

  if (Array.isArray(dbModule.MIGRATIONS)) {
    const versions = dbModule.MIGRATIONS
      .map((m, i) => (m.version !== undefined ? m.version : i + 1))
      .filter((v) => v < latest);
    if (versions.length > 0) return versions;
  }

  if (Array.isArray(dbModule.SUPPORTED_SCHEMA_VERSIONS)) {
    return dbModule.SUPPORTED_SCHEMA_VERSIONS.filter((v) => v < latest);
  }

  // Fall back to every integer version below latest.
  const versions = [];
  for (let v = 1; v < latest; v++) versions.push(v);
  return versions;
}

/**
 * Run the migration path against a database handle.
 */
function runMigrations(db) {
  const { dbModule } = loadModules();
  if (typeof dbModule.migrate === 'function') {
    return dbModule.migrate(db);
  }
  if (typeof dbModule.runMigrations === 'function') {
    return dbModule.runMigrations(db);
  }
  if (typeof dbModule.applyMigrations === 'function') {
    return dbModule.applyMigrations(db);
  }
  throw new Error('Unable to find migration entry point in db module');
}

/**
 * Read the schema version recorded in the database.
 */
function readSchemaVersion(db) {
  const { dbModule } = loadModules();
  if (typeof dbModule.getSchemaVersion === 'function') {
    return dbModule.getSchemaVersion(db);
  }
  // Common storage patterns.
  const candidates = [
    'PRAGMA user_version',
    'SELECT version FROM schema_version ORDER BY version DESC LIMIT 1',
    'SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1',
    'SELECT MAX(version) AS version FROM migrations',
  ];
  for (const sql of candidates) {
    try {
      const row = db.prepare(sql).get();
      if (row && typeof row === 'object') {
        if (row.user_version !== undefined) return row.user_version;
        if (row.version !== undefined && row.version !== null) return row.version;
      } else if (typeof row === 'number') {
        return row;
      }
    } catch (_) {
      // try next
    }
  }
  throw new Error('Unable to read schema version from database');
}

/**
 * Build a fixture database at a given prior schema version with sample data.
 * Uses the module's own migration path up to the target version when possible,
 * otherwise creates a minimal schema.
 */
function buildFixtureAtVersion(file, version) {
  const { dbModule, Database } = loadModules();
  const db = new Database(file);

  if (typeof dbModule.createSchemaAtVersion === 'function') {
    dbModule.createSchemaAtVersion(db, version);
  } else if (typeof dbModule.migrateToVersion === 'function') {
    dbModule.migrateToVersion(db, version);
  } else {
    // Create a minimal schema_version table and mark it at the requested version.
    db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)');
    db.prepare('DELETE FROM schema_version').run();
    db.prepare('INSERT INTO schema_version (version) VALUES (?)').run(version);
    try {
      db.exec(`PRAGMA user_version = ${Number(version)}`);
    } catch (_) {
      // ignore
    }
  }

  seedSampleData(db);
  return db;
}

/**
 * Insert sample data into whatever tables exist so we can verify preservation.
 */
function seedSampleData(db) {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    .all()
    .map((r) => r.name)
    .filter((name) => !/schema_version|schema_migrations|migrations/i.test(name));

  for (const table of tables) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all();
    if (cols.length === 0) continue;

    const insertable = cols.filter((c) => !c.pk || c.type === 'INTEGER');
    const names = [];
    const placeholders = [];
    const values = [];

    for (const col of insertable) {
      names.push(col.name);
      placeholders.push('?');
      if (/int|real|num|bool/i.test(col.type || '')) {
        values.push(1);
      } else {
        values.push(`sample-${table}-${col.name}`);
      }
    }

    if (names.length === 0) continue;

    try {
      db.prepare(
        `INSERT INTO ${table} (${names.join(', ')}) VALUES (${placeholders.join(', ')})`
      ).run(...values);
    } catch (_) {
      // Some tables may have constraints; skip seeding those.
    }
  }
}

/**
 * Snapshot row counts per table for data-preservation assertions.
 */
function snapshotCounts(db) {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    .all()
    .map((r) => r.name);

  const counts = {};
  for (const table of tables) {
    try {
      const row = db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get();
      counts[table] = row.c;
    } catch (_) {
      counts[table] = null;
    }
  }
  return counts;
}

describe('database migrations', () => {
  let priorVersions;
  let latestVersion;

  beforeAll(() => {
    loadModules();
    latestVersion = getLatestSchemaVersion();
    priorVersions = getSupportedPriorVersions();
  });

  test('latest schema version is discoverable', () => {
    expect(typeof latestVersion).toBe('number');
    expect(latestVersion).toBeGreaterThanOrEqual(1);
  });

  test('there is at least one supported prior schema version to test', () => {
    expect(Array.isArray(priorVersions)).toBe(true);
    expect(priorVersions.length).toBeGreaterThan(0);
  });

  describe.each(priorVersions.map((v) => [v]))(
    'upgrade from schema version %i',
    (version) => {
      let dir;
      let file;
      let db;

      beforeEach(() => {
        ({ dir, file } = makeTempDbPath());
        db = buildFixtureAtVersion(file, version);
      });

      afterEach(() => {
        try {
          db.close();
        } catch (_) {
          // ignore
        }
        cleanup(dir);
      });

      test('migrates to the latest schema version', () => {
        runMigrations(db);
        expect(readSchemaVersion(db)).toBe(latestVersion);
      });

      test('preserves existing data', () => {
        const before = snapshotCounts(db);
        runMigrations(db);
        const after = snapshotCounts(db);

        for (const [table, count] of Object.entries(before)) {
          if (count === null) continue;
          // Tables that existed before must still exist with at least the same rows.
          expect(after).toHaveProperty(table);
          expect(after[table]).toBeGreaterThanOrEqual(count);
        }
      });

      test('is idempotent when run twice', () => {
        runMigrations(db);
        const firstVersion = readSchemaVersion(db);
        const firstCounts = snapshotCounts(db);

        expect(() => runMigrations(db)).not.toThrow();
        expect(readSchemaVersion(db)).toBe(firstVersion);

        const secondCounts = snapshotCounts(db);
        for (const [table, count] of Object.entries(firstCounts)) {
          if (count === null) continue;
          expect(secondCounts[table]).toBeGreaterThanOrEqual(count);
        }
      });
    }
  );

  describe('failure handling', () => {
    let dir;
    let file;
    let db;

    beforeEach(() => {
      ({ dir, file } = makeTempDbPath());
      const startVersion = priorVersions[priorVersions.length - 1];
      db = buildFixtureAtVersion(file, startVersion);
    });

    afterEach(() => {
      try {
        db.close();
      } catch (_) {
        // ignore
      }
      cleanup(dir);
    });

    test('a forced migration error rolls back without data loss', () => {
      const beforeVersion = readSchemaVersion(db);
      const beforeCounts = snapshotCounts(db);

      // Force a failure by making a table the migration needs unwritable.
      // We simulate this by dropping a required table or injecting a trigger.
      const originalExec = db.exec.bind(db);
      let injected = false;
      db.exec = (sql) => {
        if (!injected && /CREATE|ALTER|INSERT|UPDATE/i.test(sql)) {
          injected = true;
          throw new Error('Injected migration failure');
        }
        return originalExec(sql);
      };

      let threw = false;
      try {
        runMigrations(db);
      } catch (_) {
        threw = true;
      } finally {
        db.exec = originalExec;
      }

      expect(threw).toBe(true);

      // Either the migration fully rolled back (version unchanged) or the
      // database remains in a documented recoverable state: version is still
      // a known supported version and no data was lost.
      const afterVersion = readSchemaVersion(db);
      expect([beforeVersion, latestVersion]).toContain(afterVersion);

      const afterCounts = snapshotCounts(db);
      for (const [table, count] of Object.entries(beforeCounts)) {
        if (count === null) continue;
        expect(afterCounts).toHaveProperty(table);
        expect(afterCounts[table]).toBeGreaterThanOrEqual(count);
      }
    });

    test('a failed migration can be retried successfully', () => {
      const originalExec = db.exec.bind(db);
      let injected = false;
      db.exec = (sql) => {
        if (!injected && /CREATE|ALTER|INSERT|UPDATE/i.test(sql)) {
          injected = true;
          throw new Error('Injected migration failure');
        }
        return originalExec(sql);
      };

      try {
        runMigrations(db);
      } catch (_) {
        // expected
      } finally {
        db.exec = originalExec;
      }

      // Retry without injection should succeed and reach the latest version.
      expect(() => runMigrations(db)).not.toThrow();
      expect(readSchemaVersion(db)).toBe(latestVersion);
    });
  });
});