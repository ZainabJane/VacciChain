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
        nativeToScVal("VacciChain Demo Hospital", { type: 'string' }),
        nativeToScVal("DEMO-LIC-001", { type: 'string' }),
        nativeToScVal("Global", { type: 'string' })
      ]
    );
    console.log(`✅ Demo Issuer authorized: ${issuerPubkey}`);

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
          nativeToScVal("Demo Vax-COVID19", { type: 'string' }),
          nativeToScVal(today, { type: 'string' }),
          new Address(issuerPubkey).toScVal()
        ]
      );
      console.log(`✅ Minted record for demo patient: ${patientPubkey}`);
    }

    console.log('🎉 Demo environment seeded successfully! (TESTNET DEMO DATA — resettable, not production records)');
    process.exit(0);
  } catch (error) {
    console.error('❌ Failed to seed demo environment:', error);
    process.exit(1);
  }
}

seedDemoEnvironment();