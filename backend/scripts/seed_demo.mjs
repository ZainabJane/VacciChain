import { Keypair, Address, nativeToScVal } from '@stellar/stellar-sdk';
import db from '../src/indexer/db.js';
import { invokeContract } from '../src/stellar/soroban.js';

const DEMO_ISSUER_SECRET = process.env.DEMO_ISSUER_SECRET;
const ADMIN_SECRET = process.env.ADMIN_SECRET;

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
  console.log('🔄 Starting Demo Environment Reset...');

  console.log('🧹 Clearing backend database...');
  await db.query('TRUNCATE TABLE vaccinations, users, audit_logs CASCADE;');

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

if (SANDBOX_MODE) {
  seedSandboxEnvironment();
} else {
  seedDemoEnvironment();
}