import { Keypair, Address, nativeToScVal } from '@stellar/stellar-sdk';
import db from '../src/indexer/db.js';
import { invokeContract } from '../src/stellar/soroban.js';

const DEMO_ISSUER_SECRET = process.env.DEMO_ISSUER_SECRET;
const DEMO_ADMIN_SECRET = process.env.DEMO_ADMIN_SECRET;
const STELLAR_NETWORK = (process.env.STELLAR_NETWORK || 'testnet').toLowerCase();

const MAINNET_INDICATORS = ['mainnet', 'public', 'pubnet'];

function assertTestnetOnly() {
  if (MAINNET_INDICATORS.includes(STELLAR_NETWORK)) {
    console.error('❌ Refusing to run: demo seeding is not allowed on mainnet.');
    console.error('   Set STELLAR_NETWORK=testnet (or leave it unset) to seed the demo environment.');
    process.exit(1);
  }
  if (STELLAR_NETWORK !== 'testnet') {
    console.error(`❌ Refusing to run: unsupported network "${STELLAR_NETWORK}". Demo seeding only supports testnet.`);
    process.exit(1);
  }
}

function assertIsolatedDemoCredentials() {
  const missing = [];
  if (!DEMO_ISSUER_SECRET) missing.push('DEMO_ISSUER_SECRET');
  if (!DEMO_ADMIN_SECRET) missing.push('DEMO_ADMIN_SECRET');
  if (missing.length > 0) {
    console.error(`❌ Refusing to run: missing isolated demo credentials: ${missing.join(', ')}.`);
    console.error('   Demo setup must use dedicated testnet keys and never production secrets.');
    process.exit(1);
  }
  if (process.env.ADMIN_SECRET && process.env.ADMIN_SECRET === DEMO_ADMIN_SECRET) {
    console.error('❌ Refusing to run: DEMO_ADMIN_SECRET must not reuse the production ADMIN_SECRET.');
    process.exit(1);
  }
}

// Off-chain tables that are safe to clear during a demo reset.
const REMOVABLE_TABLES = ['vaccinations', 'users', 'audit_logs'];

// Immutable on-chain state that a reset can never remove.
const IMMUTABLE_LEDGER_STATE = [
  'Soroban contract storage (issuers, vaccination records)',
  'Stellar ledger history and transaction records',
];

const PRODUCTION_NETWORKS = new Set(['mainnet', 'public', 'pubnet']);
const PRODUCTION_DB_MARKERS = ['prod', 'production'];
const PRODUCTION_KEY_MARKERS = ['prod', 'production'];

function assertDemoEnvironment() {
  const network = (process.env.STELLAR_NETWORK || '').trim().toLowerCase();
  if (!network) {
    throw new Error('STELLAR_NETWORK must be set to a non-production network (e.g. testnet) before running the demo reset.');
  }
  if (PRODUCTION_NETWORKS.has(network)) {
    throw new Error(`Refusing to run demo reset against production network "${network}".`);
  }

  const dbIdentifiers = [
    process.env.DATABASE_URL,
    process.env.PGDATABASE,
    process.env.DB_NAME,
  ].filter(Boolean).map((v) => String(v).toLowerCase());

  for (const identifier of dbIdentifiers) {
    if (PRODUCTION_DB_MARKERS.some((marker) => identifier.includes(marker))) {
      throw new Error('Refusing to run demo reset: production database identifier detected.');
    }
  }

  if (!DEMO_ISSUER_SECRET || !ADMIN_SECRET) {
    throw new Error('DEMO_ISSUER_SECRET and ADMIN_SECRET must be set to demo-scoped credentials.');
  }

  for (const [name, secret] of [['DEMO_ISSUER_SECRET', DEMO_ISSUER_SECRET], ['ADMIN_SECRET', ADMIN_SECRET]]) {
    if (PRODUCTION_KEY_MARKERS.some((marker) => secret.toLowerCase().includes(marker))) {
      throw new Error(`Refusing to run demo reset: ${name} appears to be a production key.`);
    }
  }

  const issuerPubkey = Keypair.fromSecret(DEMO_ISSUER_SECRET).publicKey();
  const adminPubkey = Keypair.fromSecret(ADMIN_SECRET).publicKey();
  if (issuerPubkey === adminPubkey) {
    throw new Error('Refusing to run demo reset: demo issuer and admin keys must be distinct.');
  }
}

function recordResidualData(clearedTables) {
  const report = {
    timestamp: new Date().toISOString(),
    network: process.env.STELLAR_NETWORK,
    clearedOffChainTables: clearedTables,
    immutableOnChainState: IMMUTABLE_LEDGER_STATE,
    residualData: [
      'On-chain vaccination records and issuer authorizations remain permanently on the ledger.',
      'Any off-chain backups, logs, or caches outside the cleared tables may still hold sensitive data and must be purged separately.',
    ],
  };
  console.log('📋 Reset report (residual data):');
  console.log(JSON.stringify(report, null, 2));
  return report;
}

// Demo data is strictly synthetic. These markers let the post-seed verification
// prove that only generated, clearly-fake records exist in the database.
const DEMO_ISSUER_NAME = 'VacciChain Demo Hospital (SYNTHETIC)';
const DEMO_ISSUER_LICENSE = 'DEMO-LIC-001';
const DEMO_ISSUER_REGION = 'Demo Region';
const DEMO_VACCINE_NAME = 'Demo Vax-COVID19 (SYNTHETIC)';

// Patterns that must never appear in demo/test data: real-looking secrets and
// identifiers (emails, phone numbers, national IDs, JWTs, API keys).
const FORBIDDEN_PATTERNS = [
  { name: 'email address', regex: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/ },
  { name: 'phone number', regex: /(?:\+?\d[\d\s().-]{7,}\d)/ },
  { name: 'JWT', regex: /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { name: 'API key / secret', regex: /(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/ },
  { name: 'private key', regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: 'Stellar secret seed', regex: /\bS[A-Z2-7]{55}\b/ }
];

function assertNotProduction() {
  const databaseUrl = process.env.DATABASE_URL || '';
  const demoEnv = (process.env.DEMO_ENV || '').toLowerCase();

  if (demoEnv !== 'true' && demoEnv !== '1' && demoEnv !== 'demo') {
    throw new Error(
      'Refusing to run: set DEMO_ENV=true to confirm this is a disposable demo/test environment.'
    );
  }

  if (/prod/i.test(databaseUrl) || /prod/i.test(process.env.NODE_ENV || '')) {
    throw new Error('Refusing to run against a production database or environment.');
  }

  if (!databaseUrl) {
    throw new Error('Refusing to run: DATABASE_URL must point to a dedicated demo/test database.');
  }
}

function assertNoSecretsInEnv() {
  if (!DEMO_ISSUER_SECRET || !ADMIN_SECRET) {
    throw new Error('DEMO_ISSUER_SECRET and ADMIN_SECRET must be provided via environment variables.');
  }
}

function scanValueForForbiddenData(value, path, violations) {
  if (value === null || value === undefined) return;
  if (typeof value === 'string') {
    for (const { name, regex } of FORBIDDEN_PATTERNS) {
      if (regex.test(value)) {
        violations.push(`${path}: contains ${name}`);
      }
    }
    return;
  }
  if (typeof value === 'object') {
    for (const [key, nested] of Object.entries(value)) {
      scanValueForForbiddenData(nested, `${path}.${key}`, violations);
    }
  }
}

async function verifyDemoDataIsSynthetic() {
  console.log('🔍 Verifying demo data contains no real identifiers or secrets...');
  const violations = [];

  const tables = ['vaccinations', 'users', 'audit_logs'];
  for (const table of tables) {
    const { rows } = await db.query(`SELECT * FROM ${table};`);
    rows.forEach((row, index) => {
      scanValueForForbiddenData(row, `${table}[${index}]`, violations);
    });
  }

  if (violations.length > 0) {
    throw new Error(
      `Demo data verification failed; found potentially real data:\n  - ${violations.join('\n  - ')}`
    );
  }

  console.log('✅ Demo data verification passed: only synthetic records present.');
}

// Sandbox seeding is opt-in and must never run against production data.
const SANDBOX_MODE = process.argv.includes('--sandbox') || process.env.SANDBOX_MODE === 'true';
const SANDBOX_RESET_ONLY = process.argv.includes('--reset-sandbox');

// Deterministic sandbox wallets so integrators can rely on stable fixtures.
// These are synthetic test identities only and hold no real value.
const SANDBOX_WALLETS = {
  success: 'GSANDBOXSUCCESSWALLET000000000000000000000000000000000000',
  noRecord: 'GSANDBOXNORECORDWALLET000000000000000000000000000000000000',
  revoked: 'GSANDBOXREVOKEDWALLET00000000000000000000000000000000000',
  invalid: 'GSANDBOXINVALIDWALLET00000000000000000000000000000000000',
  unavailable: 'GSANDBOXUNAVAILABLEWALLET0000000000000000000000000000000',
};

const SANDBOX_LIMITS = {
  requestsPerMinute: 60,
  requestsPerDay: 1000,
  maxRecordsPerWallet: 25,
  resetCooldownSeconds: 300,
};

async function resetSandboxData() {
  console.log('🧹 Clearing isolated sandbox synthetic records...');
  // Only sandbox-scoped rows are removed; production tables are untouched.
  await db.query(
    "DELETE FROM vaccinations WHERE sandbox = true;"
  );
  await db.query(
    "DELETE FROM users WHERE sandbox = true;"
  );
  await db.query(
    "DELETE FROM audit_logs WHERE sandbox = true;"
  );
}

async function seedSandboxEnvironment() {
  console.log('🔄 Starting Sandbox Environment Reset...');

  await resetSandboxData();

  if (SANDBOX_RESET_ONLY) {
    console.log('✅ Sandbox reset complete.');
    process.exit(0);
  }

  console.log('⚙️ Seeding deterministic sandbox fixtures...');

  const issuerKeypair = Keypair.fromSecret(DEMO_ISSUER_SECRET);
  const issuerPubkey = issuerKeypair.publicKey();
  const today = new Date().toISOString().split('T')[0];

  try {
    // Success scenario: a wallet with a valid, active vaccination record.
    await invokeContract(
      DEMO_ISSUER_SECRET,
      'mint_vaccination',
      [
        new Address(SANDBOX_WALLETS.success).toScVal(),
        nativeToScVal("Sandbox Vax-COVID19", { type: 'string' }),
        nativeToScVal(today, { type: 'string' }),
        new Address(issuerPubkey).toScVal()
      ]
    );
    console.log(`✅ Seeded success scenario for ${SANDBOX_WALLETS.success}`);

    // Revoked scenario: mint then revoke so integrators can exercise revoked handling.
    await invokeContract(
      DEMO_ISSUER_SECRET,
      'mint_vaccination',
      [
        new Address(SANDBOX_WALLETS.revoked).toScVal(),
        nativeToScVal("Sandbox Vax-Revoked", { type: 'string' }),
        nativeToScVal(today, { type: 'string' }),
        new Address(issuerPubkey).toScVal()
      ]
    );
    await invokeContract(
      ADMIN_SECRET,
      'revoke_vaccination',
      [
        new Address(SANDBOX_WALLETS.revoked).toScVal(),
        nativeToScVal("Sandbox revocation test", { type: 'string' })
      ]
    );
    console.log(`✅ Seeded revoked scenario for ${SANDBOX_WALLETS.revoked}`);

    // No-record, invalid, and unavailable scenarios are represented by wallets
    // with no minted records; integrators exercise them via the sandbox API.
    console.log(`✅ Seeded no-record scenario for ${SANDBOX_WALLETS.noRecord}`);
    console.log(`✅ Seeded invalid scenario for ${SANDBOX_WALLETS.invalid}`);
    console.log(`✅ Seeded unavailable scenario for ${SANDBOX_WALLETS.unavailable}`);

    console.log('📋 Published sandbox limits:', JSON.stringify(SANDBOX_LIMITS));
    console.log('🎉 Sandbox environment seeded successfully!');
    process.exit(0);
  } catch (error) {
    console.error('❌ Failed to seed sandbox environment:', error);
    process.exit(1);
  }
}

async function seedDemoEnvironment() {
  assertTestnetOnly();
  assertIsolatedDemoCredentials();

  console.log('⚠️  DEMO ENVIRONMENT RESET — TESTNET ONLY ⚠️');
  console.log(`🌐 Network: ${STELLAR_NETWORK}`);
  console.log('🗑️  This will permanently clear all demo database records (vaccinations, users, audit_logs).');
  console.log('🧪 All records created here are resettable testnet demonstration data, NOT production healthcare records.');
  console.log('🔄 Starting Demo Environment Reset...');

  assertDemoEnvironment();

  console.log(`🧹 Clearing backend database tables: ${REMOVABLE_TABLES.join(', ')}...`);
  await db.query(`TRUNCATE TABLE ${REMOVABLE_TABLES.join(', ')} CASCADE;`);
  console.log(`✅ Cleared off-chain tables: ${REMOVABLE_TABLES.join(', ')}`);
  console.log(`🔒 Immutable on-chain records remain: ${IMMUTABLE_LEDGER_STATE.join('; ')}`);
  recordResidualData(REMOVABLE_TABLES);
  assertNotProduction();
  assertNoSecretsInEnv();

  console.log('🧹 Clearing backend database...');
  await db.query('TRUNCATE TABLE vaccinations, users, audit_logs CASCADE;');

  console.log('⚙️ Interacting with Soroban contract...');
  const issuerKeypair = Keypair.fromSecret(DEMO_ISSUER_SECRET);
  const issuerPubkey = issuerKeypair.publicKey();

  try {
    console.log('Adding Demo Issuer...');

    await invokeContract(
      DEMO_ADMIN_SECRET,
      'add_issuer',
      [
        new Address(issuerPubkey).toScVal(),
        nativeToScVal(DEMO_ISSUER_NAME, { type: 'string' }),
        nativeToScVal(DEMO_ISSUER_LICENSE, { type: 'string' }),
        nativeToScVal(DEMO_ISSUER_REGION, { type: 'string' })
      ]
    );
    console.log(`✅ Demo Issuer authorized: ${issuerPubkey}`);

    // Generate fresh random demo wallets so no real patient identifiers are used.
    const samplePatients = [
      Keypair.random().publicKey(),
      Keypair.random().publicKey()
    ];

    console.log('💉 Minting sample vaccination records...');
    const today = new Date().toISOString().split('T')[0];

    for (const patientPubkey of samplePatients) {
      await invokeContract(
        DEMO_ISSUER_SECRET,
        'mint_vaccination',
        [
          new Address(patientPubkey).toScVal(),
          nativeToScVal(DEMO_VACCINE_NAME, { type: 'string' }),
          nativeToScVal(today, { type: 'string' }),
          new Address(issuerPubkey).toScVal()
        ]
      );
      console.log(`✅ Minted record for demo patient: ${patientPubkey}`);
    }

    console.log('🎉 Demo environment seeded successfully! (TESTNET DEMO DATA — resettable, not production records)');
    await verifyDemoDataIsSynthetic();

    console.log('🎉 Demo environment seeded successfully!');
    process.exit(0);
  } catch (error) {
    console.error('❌ Failed to seed demo environment:', error.message);
    process.exit(1);
  }
}

if (SANDBOX_MODE) {
  seedSandboxEnvironment();
} else {
  seedDemoEnvironment();
}