import { Keypair, Address, nativeToScVal } from '@stellar/stellar-sdk';
import db from '../src/indexer/db.js';
import { invokeContract } from '../src/stellar/soroban.js';

const DEMO_ISSUER_SECRET = process.env.DEMO_ISSUER_SECRET;
const ADMIN_SECRET = process.env.ADMIN_SECRET;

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
      ADMIN_SECRET,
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

    console.log('🎉 Demo environment seeded successfully!');
    process.exit(0);
  } catch (error) {
    console.error('❌ Failed to seed demo environment:', error);
    process.exit(1);
  }
}

seedDemoEnvironment();