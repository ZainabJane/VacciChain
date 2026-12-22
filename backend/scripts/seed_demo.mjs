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

async function seedDemoEnvironment() {
  assertTestnetOnly();
  assertIsolatedDemoCredentials();

  console.log('⚠️  DEMO ENVIRONMENT RESET — TESTNET ONLY ⚠️');
  console.log(`🌐 Network: ${STELLAR_NETWORK}`);
  console.log('🗑️  This will permanently clear all demo database records (vaccinations, users, audit_logs).');
  console.log('🧪 All records created here are resettable testnet demonstration data, NOT production healthcare records.');
  console.log('🔄 Starting Demo Environment Reset...');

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