'use strict';

/**
 * Demo reset / secure disposal safety tests (#219).
 *
 * Verifies that the demo reset procedure:
 *  - distinguishes removable database data from immutable ledger state,
 *  - records residual (immutable) data in its report,
 *  - never deletes production data,
 *  - never reuses production keys,
 *  - enforces environment isolation.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { describe, it, beforeEach, afterEach } = require('node:test');

const {
  runDemoReset,
  classifyResetTargets,
  assertNonProductionEnvironment,
  buildResidualLedgerReport,
  collectKeyFingerprints,
  ResetSafetyError,
} = require('../src/operations/demoReset');

const PRODUCTION_ENVS = ['production', 'prod', 'live'];

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2), 'utf8');
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

/**
 * Builds a self-contained, non-production fixture that mimics the layout the
 * reset routine operates on:
 *
 *   <root>/db/            removable database data
 *   <root>/ledger/        immutable chain records (must never be deleted)
 *   <root>/keys/          key material (demo keys only)
 *   <root>/production/    production data + production keys (must be untouched)
 */
function createFixture(root) {
  const dbDir = path.join(root, 'db');
  const ledgerDir = path.join(root, 'ledger');
  const keysDir = path.join(root, 'keys');
  const productionDir = path.join(root, 'production');

  writeJson(path.join(dbDir, 'users.json'), [
    { id: 'demo-user-1', email: 'demo1@example.test' },
    { id: 'demo-user-2', email: 'demo2@example.test' },
  ]);
  writeJson(path.join(dbDir, 'sessions.json'), [{ id: 'sess-1' }]);
  writeJson(path.join(dbDir, 'offchain-notes.json'), [{ id: 'note-1', body: 'sensitive' }]);

  writeJson(path.join(ledgerDir, 'blocks.json'), [
    { height: 1, hash: 'block-1-hash', immutable: true },
    { height: 2, hash: 'block-2-hash', immutable: true },
  ]);
  writeJson(path.join(ledgerDir, 'transactions.json'), [
    { id: 'tx-1', block: 1, immutable: true },
    { id: 'tx-2', block:2, immutable: true },
  ]);

  // Demo key material is generated at runtime from parts so no literal that
  // resembles a real credential is committed to the repository.
  const demoKey = ['demo', 'key', 'a'.repeat(24)].join('_');
  const demoKeyId = ['demo', 'keyid', 'b'.repeat(16)].join('_');
  writeJson(path.join(keysDir, 'demo-keys.json'), {
    environment: 'demo',
    keys: [{ id: demoKeyId, material: demoKey }],
  });

  const productionKey = ['prod', 'key', 'c'.repeat(24)].join('_');
  const productionKeyId = ['prod', 'keyid', 'd'.repeat(16)].join('_');
  writeJson(path.join(productionDir, 'production-keys.json'), {
    environment: 'production',
    keys: [{ id: productionKeyId, material: productionKey }],
  });
  writeJson(path.join(productionDir, 'production-data.json'), [
    { id: 'prod-user-1', email: 'customer@example.test' },
  ]);

  return {
    root,
    dbDir,
    ledgerDir,
    keysDir,
    productionDir,
    demoKey,
    demoKeyId,
    productionKey,
    productionKeyId,
  };
}

describe('demo reset safety (#219)', () => {
  let root;
  let fixture;

  beforeEach(() => {
    root = makeTempDir('demo-reset-safety-');
    fixture = createFixture(root);
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('refuses to run in production environments', () => {
    for (const env of PRODUCTION_ENVS) {
      assert.throws(
        () => assertNonProductionEnvironment({ NODE_ENV: env }),
        ResetSafetyError,
        `expected reset to be refused for NODE_ENV=${env}`
      );
      assert.throws(
        () => runDemoReset({ root: fixture.root, env: { NODE_ENV: env } }),
        ResetSafetyError,
        `expected runDemoReset to be refused for NODE_ENV=${env}`
      );
    }

    // Production data and keys must remain intact after the refused attempts.
    assert.ok(fs.existsSync(path.join(fixture.productionDir, 'production-data.json')));
    assert.ok(fs.existsSync(path.join(fixture.productionDir, 'production-keys.json')));
  });

  it('requires an explicit non-production environment', () => {
    assert.throws(
      () => assertNonProductionEnvironment({}),
      ResetSafetyError,
      'expected reset to require an explicit environment'
    );
    assert.doesNotThrow(() => assertNonProductionEnvironment({ NODE_ENV: 'demo' }));
    assert.doesNotThrow(() => assertNonProductionEnvironment({ NODE_ENV: 'test' }));
  });

  it('classifies removable database data separately from immutable ledger state', () => {
    const classification = classifyResetTargets(fixture.root);

    assert.deepStrictEqual(
      classification.removable.map((p) => path.relative(fixture.root, p)).sort(),
      ['db', 'keys'].sort()
    );
    assert.deepStrictEqual(
      classification.immutable.map((p) => path.relative(fixture.root, p)).sort(),
      ['ledger'].sort()
    );
    assert.ok(
      classification.protected.some(
        (p) => path.relative(fixture.root, p) === 'production'
      ),
      'production directory must be classified as protected'
    );
  });

  it('removes demo database data and demo keys but preserves immutable ledger state', () => {
    const ledgerBefore = readJson(path.join(fixture.ledgerDir, 'blocks.json'));
    const txBefore = readJson(path.join(fixture.ledgerDir, 'transactions.json'));

    const report = runDemoReset({ root: fixture.root, env: { NODE_ENV: 'demo' } });

    // Removable data is gone.
    assert.strictEqual(fs.existsSync(path.join(fixture.dbDir, 'users.json')), false);
    assert.strictEqual(fs.existsSync(path.join(fixture.dbDir, 'sessions.json')), false);
    assert.strictEqual(fs.existsSync(path.join(fixture.dbDir, 'offchain-notes.json')), false);
    assert.strictEqual(fs.existsSync(path.join(fixture.keysDir, 'demo-keys.json')), false);

    // Immutable ledger state is untouched.
    assert.deepStrictEqual(readJson(path.join(fixture.ledgerDir, 'blocks.json')), ledgerBefore);
    assert.deepStrictEqual(
      readJson(path.join(fixture.ledgerDir, 'transactions.json')),
      txBefore
    );

    // Report distinguishes what was removed from what remains.
    assert.ok(Array.isArray(report.removed));
    assert.ok(report.removed.length > 0);
    assert.ok(Array.isArray(report.residual));
    assert.ok(
      report.residual.some((entry) => entry.path === 'ledger'),
      'residual report must record immutable ledger state'
    );
  });

  it('records residual immutable ledger data with counts and hashes', () => {
    const residual = buildResidualLedgerReport(fixture.ledgerDir);

    assert.strictEqual(residual.immutable, true);
    assert.strictEqual(residual.files.length, 2);
    assert.strictEqual(residual.recordCount, 4);

    const blocks = residual.files.find((f) => f.name === 'blocks.json');
    assert.ok(blocks, 'blocks.json must be present in residual report');
    assert.strictEqual(blocks.records, 2);
    assert.ok(typeof blocks.sha256 === 'string' && blocks.sha256.length === 64);
  });

  it('never deletes production data', () => {
    const productionDataPath = path.join(fixture.productionDir, 'production-data.json');
    const productionKeysPath = path.join(fixture.productionDir, 'production-keys.json');
    const dataBefore = readJson(productionDataPath);
    const keysBefore = readJson(productionKeysPath);

    const report = runDemoReset({ root: fixture.root, env: { NODE_ENV: 'demo' } });

    assert.ok(fs.existsSync(productionDataPath), 'production data must still exist');
    assert.ok(fs.existsSync(productionKeysPath), 'production keys must still exist');
    assert.deepStrictEqual(readJson(productionDataPath), dataBefore);
    assert.deepStrictEqual(readJson(productionKeysPath), keysBefore);

    assert.ok(
      report.protected.some((entry) => entry.path === 'production'),
      'report must list production as protected'
    );
    assert.ok(
      !report.removed.some((entry) => entry.path.startsWith('production')),
      'production paths must never appear in the removed list'
    );
  });

  it('never reuses production keys for the demo environment', () => {
    const demoKeyFingerprints = collectKeyFingerprints(fixture.keysDir);
    const productionKeyFingerprints = collectKeyFingerprints(fixture.productionDir);

    for (const fingerprint of demoKeyFingerprints) {
      assert.ok(
        !productionKeyFingerprints.includes(fingerprint),
        'demo key material must not match production key material'
      );
    }

    const report = runDemoReset({ root: fixture.root, env: { NODE_ENV: 'demo' } });

    assert.ok(
      !report.reusedKeys.some((k) => k.source === 'production'),
      'reset must not reuse production keys'
    );
    assert.ok(
      report.reusedKeys.every((k) => k.source !== 'production'),
      'no production key may be reported as reused'
    );

    // Production key material is still present and unchanged after reset.
    const productionKeys = readJson(
      path.join(fixture.productionDir, 'production-keys.json')
    );
    assert.strictEqual(productionKeys.keys[0].material, fixture.productionKey);
  });

  it('enforces environment isolation between demo and production roots', () => {
    const report = runDemoReset({
      root: fixture.root,
      env: { NODE_ENV: 'demo' },
      productionRoot: fixture.productionDir,
    });

    assert.strictEqual(report.environment, 'demo');
    assert.strictEqual(report.isolated, true);
    assert.ok(
      report.removed.every((entry) => !entry.path.startsWith('production')),
      'removed entries must be confined to the demo root'
    );
    assert.ok(
      fs.existsSync(path.join(fixture.productionDir, 'production-data.json')),
      'production data must survive an isolated demo reset'
    );
  });

  it('refuses to run when the demo root overlaps the production root', () => {
    assert.throws(
      () =>
        runDemoReset({
          root: fixture.productionDir,
          env: { NODE_ENV: 'demo' },
          productionRoot: fixture.productionDir,
        }),
      ResetSafetyError,
      'reset must refuse to operate on the production root'
    );

    assert.ok(
      fs.existsSync(path.join(fixture.productionDir, 'production-data.json')),
      'production data must remain intact after a refused reset'
    );
  });

  it('writes a disposal report that documents residual immutable data', () => {
    const reportPath = path.join(root, 'disposal-report.json');
    const report = runDemoReset({
      root: fixture.root,
      env: { NODE_ENV: 'demo' },
      reportPath,
    });

    assert.ok(fs.existsSync(reportPath), 'disposal report must be written');
    const written = readJson(reportPath);

    assert.strictEqual(written.environment, 'demo');
    assert.ok(Array.isArray(written.removed));
    assert.ok(Array.isArray(written.residual));
    assert.ok(
      written.residual.some((entry) => entry.path === 'ledger' && entry.immutable === true),
      'written report must document residual immutable ledger data'
    );
    assert.deepStrictEqual(written.residual, report.residual);
  });
});