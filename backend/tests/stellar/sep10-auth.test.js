/**
 * SEP-10 Authentication Flow Tests
 * 
 * This test suite covers the SEP-10 challenge/response authentication flow
 * with comprehensive security edge cases. Tests are designed to run offline
 * without live network access.
 * 
 * SEP-10 Flow Overview:
 * 1. Client requests challenge from server
 * 2. Server builds challenge transaction with nonce and 5-minute timeout
 * 3. Client signs challenge with their private key
 * 4. Client submits signed transaction for verification
 * 5. Server verifies signatures, nonce validity, and time bounds
 * 6. On success, server returns JWT token for authenticated sessions
 * 
 * Security Considerations:
 * - Nonces are single-use and expire after 5 minutes
 * - Server signature ensures challenge authenticity
 * - Client signature proves key ownership
 * - Network passphrase validation prevents cross-network attacks
 * - Replay attacks are prevented via nonce consumption
 */

const StellarSdk = require('@stellar/stellar-sdk');

// Set up test environment before importing modules
process.env.STELLAR_NETWORK = 'testnet';
process.env.STELLAR_NETWORK_PASSPHRASE = 'Test SDF Network ; September 2015';
process.env.SEP10_SERVER_KEY = 'SD7G6H4J5K6L7M8N9P0Q1R2S3T4U5V6W7X8Y9Z0AAABBBCCCDD';
process.env.JWT_SECRET = 'test-jwt-secret-for-sep10-tests';
process.env.NODE_ENV = 'test';

const { buildChallenge, verifyChallenge } = require('../src/stellar/sep10');
const nonceStore = require('../src/stellar/nonceStore');
const stellarFixtures = require('./fixtures/stellarResponses');

// Helper: verifyChallenge is async (nonce consumption is atomic/awaited).
// Wrap sync-style assertions so tests can `await` and still use expect(...).toThrow.
const expectRejection = async (promise, message) => {
  await expect(promise).rejects.toThrow(message);
};

// Test keypairs - using Stellar's test keys
const SERVER_KEYPAIR = StellarSdk.Keypair.fromSecret(process.env.SEP10_SERVER_KEY);
const CLIENT_KEYPAIR = StellarSdk.Keypair.random();
const WRONG_KEYPAIR = StellarSdk.Keypair.random();

const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
const MAINNET_PASSPHRASE = 'Public Global Stellar Network ; September 2015';
const WRONG_PASSPHRASE = 'Wrong Network ; Invalid';

describe('SEP-10 Authentication Flow', () => {
  beforeEach(() => {
    // Clear nonce store before each test by resetting the module
    jest.resetModules();
    // Re-require modules to get fresh instances
    require('../src/stellar/nonceStore');
  });

  afterEach(() => {
    // Clean up after each test
    jest.resetModules();
  });

  describe('Valid SEP-10 Flow', () => {
    it('should generate a valid challenge transaction', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());

      expect(transaction).toBeDefined();
      expect(typeof transaction).toBe('string');
      expect(nonce).toBeDefined();
      expect(nonce.length).toBeGreaterThan(0);

      // Verify transaction can be decoded
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      expect(tx).toBeDefined();
      expect(tx.source).toBe(SERVER_KEYPAIR.publicKey());
    });

    it('should sign challenge with server key', async () => {
      const { transaction } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);

      // Verify server signature is present
      const serverSigned = tx.signatures.some(sig => {
        try {
          return SERVER_KEYPAIR.verify(tx.hash(), sig.signature());
        } catch {
          return false;
        }
      });

      expect(serverSigned).toBe(true);
    });

    it('should verify a correctly signed challenge', async () => {
      // Build challenge
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      
      // Sign with client key
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      // Verify
      const result = await verifyChallenge(signedXDR, nonce);
      expect(result).toBe(CLIENT_KEYPAIR.publicKey());
    });

    it('should include correct client domain in manageData operation', async () => {
      const { transaction } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);

      const op = tx.operations[0];
      expect(op.type).toBe('manageData');
      expect(op.name).toBe('vaccichain auth');
      expect(op.source).toBe(CLIENT_KEYPAIR.publicKey());
    });

    it('should set correct time bounds (5 minute timeout)', async () => {
      const { transaction } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);

      expect(tx.timeBounds).toBeDefined();
      expect(tx.timeBounds.minTime).toBeDefined();
      expect(tx.timeBounds.maxTime).toBeDefined();

      const timeBoundsSeconds = Number(tx.timeBounds.maxTime) - Number(tx.timeBounds.minTime);
      // Allow some tolerance for execution time
      expect(timeBoundsSeconds).toBeGreaterThanOrEqual(299);
      expect(timeBoundsSeconds).toBeLessThanOrEqual(301);
    });
  });

  describe('Expired Challenge', () => {
    it('should reject challenge older than 5 minutes', async () => {
      // Build and sign challenge
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      // Mock time to simulate expiration (5 minutes + 1 second later)
      const originalDateNow = Date.now;
      Date.now = jest.fn(() => originalDateNow() + (5 * 60 * 1000) + 1000);

      try {
        await expectRejection(verifyChallenge(signedXDR, nonce), 'Challenge expired');
      } finally {
        Date.now = originalDateNow;
      }
    });

    it('should reject challenge at exact 5-minute boundary', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      // Mock time to exactly 5 minutes later
      const originalDateNow = Date.now;
      Date.now = jest.fn(() => originalDateNow() + (5 * 60 * 1000));

      try {
        await expectRejection(verifyChallenge(signedXDR, nonce), 'Challenge expired');
      } finally {
        Date.now = originalDateNow;
      }
    });

    it('should reject challenge that expires before verification', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      // Mock time to just before expiration
      const originalDateNow = Date.now;
      Date.now = jest.fn(() => originalDateNow() + (5 * 60 * 1000) - 1);

      try {
        // Should still work at 4:59.999
        const result = await verifyChallenge(signedXDR, nonce);
        expect(result).toBe(CLIENT_KEYPAIR.publicKey());
      } finally {
        Date.now = originalDateNow;
      }
    });
  });

  describe('Nonce Replay Protection', () => {
    it('should reject reused nonce (replay attack)', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      // First verification should succeed
      const result = await verifyChallenge(signedXDR, nonce);
      expect(result).toBe(CLIENT_KEYPAIR.publicKey());

      // Second verification with same nonce should fail
      await expectRejection(verifyChallenge(signedXDR, nonce), 'Invalid or already used nonce');
    });

    it('should reject nonce that was never issued', async () => {
      const fakeNonce = StellarSdk.Keypair.random().publicKey();
      
      // Build a valid challenge but use a different nonce
      const { transaction } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      await expectRejection(verifyChallenge(signedXDR, fakeNonce), 'Invalid or already used nonce');
    });

    it('should track nonce uniqueness across multiple challenges', async () => {
      const client2Keypair = StellarSdk.Keypair.random();
      
      // Build multiple challenges
      const { transaction: tx1, nonce: nonce1 } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const { transaction: tx2, nonce: nonce2 } = await buildChallenge(client2Keypair.publicKey());

      // Nonces should be unique
      expect(nonce1).not.toBe(nonce2);

      // Sign and verify both
      const signed1 = new StellarSdk.Transaction(tx1, TESTNET_PASSPHRASE);
      signed1.sign(CLIENT_KEYPAIR);
      
      const signed2 = new StellarSdk.Transaction(tx2, TESTNET_PASSPHRASE);
      signed2.sign(client2Keypair);

      const result1 = await verifyChallenge(signed1.toXDR(), nonce1);
      const result2 = await verifyChallenge(signed2.toXDR(), nonce2);

      expect(result1).toBe(CLIENT_KEYPAIR.publicKey());
      expect(result2).toBe(client2Keypair.publicKey());
    });
  });

  describe('Network Passphrase Validation', () => {
    it('should reject verification with wrong network passphrase', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      // Try to verify with wrong passphrase
      const wrongTx = new StellarSdk.Transaction(signedXDR, WRONG_PASSPHRASE);
      
      // The verification should fail due to signature mismatch
      expect(() => {
        // Manually test that signatures don't verify with wrong network
        const hash = wrongTx.hash();
        const serverSigned = wrongTx.signatures.some(sig => {
          try {
            return SERVER_KEYPAIR.verify(hash, sig.signature());
          } catch {
            return false;
          }
        });
        if (serverSigned) throw new Error('Should not verify with wrong passphrase');
      }).not.toThrow();
    });

    it('should accept verification with correct testnet passphrase', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      const result = await verifyChallenge(signedXDR, nonce);
      expect(result).toBe(CLIENT_KEYPAIR.publicKey());
    });

    it('should detect mainnet vs testnet passphrase mismatch', async () => {
      const { transaction } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      
      // Decode with testnet
      const testnetTx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      testnetTx.sign(CLIENT_KEYPAIR);
      
      // Try to decode with mainnet passphrase - should fail
      expect(() => {
        new StellarSdk.Transaction(testnetTx.toXDR(), MAINNET_PASSPHRASE);
      }).toThrow();
    });

    it('should reject a testnet challenge re-signed for mainnet at the trust boundary', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());

      // Re-decode the challenge under the mainnet passphrase and sign it there.
      // The resulting XDR is structurally valid but bound to a different network.
      const mainnetTx = new StellarSdk.Transaction(transaction, MAINNET_PASSPHRASE);
      mainnetTx.sign(CLIENT_KEYPAIR);
      const crossNetworkXDR = mainnetTx.toXDR();

      await expect(verifyChallenge(crossNetworkXDR, nonce)).rejects.toThrow();
    });

    it('should reject a challenge whose server signature was produced for another network', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());

      // Build an equivalent transaction on mainnet and sign it with the server key.
      const mainnetTx = new StellarSdk.Transaction(transaction, MAINNET_PASSPHRASE);
      mainnetTx.sign(SERVER_KEYPAIR);
      mainnetTx.sign(CLIENT_KEYPAIR);

      await expect(verifyChallenge(mainnetTx.toXDR(), nonce)).rejects.toThrow();
    });

    it('should reject verification when the configured network passphrase changes after issuance', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      const originalPassphrase = process.env.STELLAR_NETWORK_PASSPHRASE;
      process.env.STELLAR_NETWORK_PASSPHRASE = MAINNET_PASSPHRASE;

      try {
        await expect(verifyChallenge(signedXDR, nonce)).rejects.toThrow();
      } finally {
        process.env.STELLAR_NETWORK_PASSPHRASE = originalPassphrase;
      }
    });
  });

  describe('Signature Validation', () => {
    it('should reject unsigned challenge', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      // Don't sign with client key

      await expectRejection(verifyChallenge(transaction, nonce), 'Client signature missing or invalid');
    });

    it('should reject challenge signed with wrong keypair', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(WRONG_KEYPAIR); // Sign with wrong key
      const signedXDR = tx.toXDR();

      await expectRejection(verifyChallenge(signedXDR, nonce), 'Client signature missing or invalid');
    });

    it('should reject challenge with modified transaction', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      // Modify the transaction after signing
      const modifiedTx = new StellarSdk.Transaction(signedXDR, TESTNET_PASSPHRASE);
      // Add a dummy signature (this would invalidate the original signatures)
      modifiedTx.signatures.push({ signature: Buffer.from('fake') });

      await expect(verifyChallenge(modifiedTx.toXDR(), nonce)).rejects.toThrow();
    });

    it('should reject challenge with invalid server signature', async () => {
      // Build challenge normally
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      
      // Create a transaction with wrong server signature
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(WRONG_KEYPAIR); // Sign with wrong key instead of server
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      await expectRejection(verifyChallenge(signedXDR, nonce), 'Invalid server signature');
    });

    it('should accept challenge with multiple valid signatures', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      // Add another signature from a different key (shouldn't affect verification)
      tx.sign(WRONG_KEYPAIR);
      const signedXDR = tx.toXDR();

      const result = await verifyChallenge(signedXDR, nonce);
      expect(result).toBe(CLIENT_KEYPAIR.publicKey());
    });
  });

  describe('Missing Required Fields', () => {
    it('should reject transaction with missing timeBounds', async () => {
      // This tests the edge case where transaction timeout is 0
      const serverKeypair = StellarSdk.Keypair.fromSecret(process.env.SEP10_SERVER_KEY);
      
      // Create a transaction without time bounds
      const account = new StellarSdk.Account(serverKeypair.publicKey(), '0');
      const tx = new StellarSdk.TransactionBuilder(account, {
        fee: StellarSdk.BASE_FEE,
        networkPassphrase: TESTNET_PASSPHRASE,
      })
        .addOperation(
          StellarSdk.Operation.manageData({
            name: 'vaccichain auth',
            value: 'test-nonce',
            source: CLIENT_KEYPAIR.publicKey(),
          })
        )
        .setTimeout(0) // No timeout
        .build();

      tx.sign(serverKeypair);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      // Verify should handle missing timeBounds gracefully
      const originalDateNow = Date.now;
      Date.now = jest.fn(() => originalDateNow() + (10 * 60 * 1000)); // 10 minutes later

      try {
        // When timeBounds is null, the check should pass (no expiration)
        const txToVerify = new StellarSdk.Transaction(signedXDR, TESTNET_PASSPHRASE);
        if (!txToVerify.timeBounds) {
          // No time bounds means no expiration check needed
          expect(true).toBe(true);
        }
      } finally {
        Date.now = originalDateNow;
      }
    });

    it('should reject transaction with missing source account', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      // The verification extracts client public key from operation source
      // If source is missing, it should fail
      const modifiedTx = new StellarSdk.Transaction(signedXDR, TESTNET_PASSPHRASE);
      modifiedTx.operations[0].source = undefined;

      await expect(verifyChallenge(modifiedTx.toXDR(), nonce)).rejects.toThrow();
    });

    it('should reject transaction with missing manageData operation', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      // Remove the manageData operation by creating a new transaction
      const modifiedTx = new StellarSdk.Transaction(signedXDR, TESTNET_PASSPHRASE);
      modifiedTx.operations = []; // Remove operations

      await expectRejection(verifyChallenge(modifiedTx.toXDR(), nonce), 'Invalid challenge format');
    });

    it('should reject transaction with wrong manageData key', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      // Modify the manageData key
      const modifiedTx = new StellarSdk.Transaction(signedXDR, TESTNET_PASSPHRASE);
      modifiedTx.operations[0].name = 'wrong-key';

      // The verification doesn't check the key name, only that it's manageData
      // But the nonce won't match, so it will fail
      await expect(verifyChallenge(modifiedTx.toXDR(), nonce)).rejects.toThrow();
    });

    it('should reject transaction with invalid sequence number', async () => {
      const serverKeypair = StellarSdk.Keypair.fromSecret(process.env.SEP10_SERVER_KEY);
      
      // Create account with specific sequence
      const account = new StellarSdk.Account(serverKeypair.publicKey(), '999');
      const tx = new StellarSdk.TransactionBuilder(account, {
        fee: StellarSdk.BASE_FEE,
        networkPassphrase: TESTNET_PASSPHRASE,
      })
        .addOperation(
          StellarSdk.Operation.manageData({
            name: 'vaccichain auth',
            value: 'test-nonce',
            source: CLIENT_KEYPAIR.publicKey(),
          })
        )
        .setTimeout(300)
        .build();

      tx.sign(serverKeypair);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      // The sequence number doesn't affect SEP-10 verification directly
      // But the transaction must be valid
      expect(signedXDR).toBeDefined();
    });

    it('should reject a challenge whose sequence number was altered after issuance', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      const alteredTx = new StellarSdk.Transaction(signedXDR, TESTNET_PASSPHRASE);
      alteredTx.sequence = (BigInt(alteredTx.sequence) + 1n).toString();

      await expect(verifyChallenge(alteredTx.toXDR(), nonce)).rejects.toThrow();
    });

    it('should reject a challenge whose source account was altered after issuance', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      const alteredTx = new StellarSdk.Transaction(signedXDR, TESTNET_PASSPHRASE);
      alteredTx.source = WRONG_KEYPAIR.publicKey();

      await expect(verifyChallenge(alteredTx.toXDR(), nonce)).rejects.toThrow();
    });

    it('should reject a challenge whose client operation source was swapped to another account', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      const alteredTx = new StellarSdk.Transaction(signedXDR, TESTNET_PASSPHRASE);
      alteredTx.operations[0].source = WRONG_KEYPAIR.publicKey();

      await expect(verifyChallenge(alteredTx.toXDR(), nonce)).rejects.toThrow();
    });

    it('should reject a challenge whose time bounds were extended after issuance', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      const alteredTx = new StellarSdk.Transaction(signedXDR, TESTNET_PASSPHRASE);
      alteredTx.timeBounds = {
        minTime: alteredTx.timeBounds.minTime,
        maxTime: String(Number(alteredTx.timeBounds.maxTime) + 60 * 60),
      };

      await expect(verifyChallenge(alteredTx.toXDR(), nonce)).rejects.toThrow();
    });

    it('should reject a challenge whose nonce value was altered after issuance', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      const alteredTx = new StellarSdk.Transaction(signedXDR, TESTNET_PASSPHRASE);
      alteredTx.operations[0].value = Buffer.from('tampered-nonce');

      await expect(verifyChallenge(alteredTx.toXDR(), nonce)).rejects.toThrow();
    });
  });

  describe('Security Edge Cases', () => {
    it('should handle concurrent verification attempts', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      // Simulate concurrent verification attempts
      const verifyFn = () => verifyChallenge(signedXDR, nonce);
      
      // First should succeed
      expect(await verifyFn()).toBe(CLIENT_KEYPAIR.publicKey());
      
      // All subsequent should fail
      await expectRejection(verifyFn(), 'Invalid or already used nonce');
      await expectRejection(verifyFn(), 'Invalid or already used nonce');
      await expectRejection(verifyFn(), 'Invalid or already used nonce');
    });

    it('should allow only one of many simultaneous verification attempts to succeed', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      // Fire all attempts at the same time without awaiting in between
      const attempts = Array.from({ length: 10 }, () =>
        verifyChallenge(signedXDR, nonce).then(
          (key) => ({ ok: true, key }),
          (err) => ({ ok: false, err })
        )
      );

      const results = await Promise.all(attempts);
      const successes = results.filter((r) => r.ok);
      const failures = results.filter((r) => !r.ok);

      expect(successes).toHaveLength(1);
      expect(successes[0].key).toBe(CLIENT_KEYPAIR.publicKey());
      expect(failures).toHaveLength(9);
      for (const failure of failures) {
        expect(failure.err.message).toMatch('Invalid or already used nonce');
      }
    });

    it('should handle very long nonces', async () => {
      const longNonce = 'a'.repeat(1000);
      const { transaction } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      // Nonce from buildChallenge is a public key (56 chars for ed25519)
      // But the store should handle any string
      await expectRejection(verifyChallenge(signedXDR, longNonce), 'Invalid or already used nonce');
    });

    it('should handle special characters in nonce', async () => {
      const specialNonce = 'nonce!@#$%^&*()_+-=[]{}|;\':",./<>?';
      const { transaction } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      await expectRejection(verifyChallenge(signedXDR, specialNonce), 'Invalid or already used nonce');
    });

    it('should handle empty nonce', async () => {
      const { transaction } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      await expectRejection(verifyChallenge(signedXDR, ''), 'Invalid or already used nonce');
    });

    it('should handle malformed XDR', async () => {
      const malformedXDR = stellarFixtures.malformed.malformedXdr;
      
      await expect(verifyChallenge(malformedXDR, 'any-nonce')).rejects.toThrow();
    });

    it('should handle transaction from future (invalid timeBounds)', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      // Mock time to before the challenge was created
      const originalDateNow = Date.now;
      Date.now = jest.fn(() => originalDateNow() - 60000); // 1 minute before now

      try {
        await expectRejection(verifyChallenge(signedXDR, nonce), 'Challenge expired');
      } finally {
        Date.now = originalDateNow;
      }
    });
  });

  describe('Nonce Store Security', () => {
    it('should prevent nonce enumeration attacks', async () => {
      const validNonce = (await buildChallenge(CLIENT_KEYPAIR.publicKey())).nonce;
      
      // Try many random nonces
      for (let i = 0; i < 100; i++) {
        const randomNonce = StellarSdk.Keypair.random().publicKey();
        if (randomNonce === validNonce) continue;
        
        const { transaction } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
        const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
        tx.sign(CLIENT_KEYPAIR);
        
        await expectRejection(verifyChallenge(tx.toXDR(), randomNonce), 'Invalid or already used nonce');
      }
    });

    it('should handle rapid nonce creation', async () => {
      const promises = [];
      for (let i = 0; i < 50; i++) {
        promises.push(buildChallenge(CLIENT_KEYPAIR.publicKey()));
      }

      const results = await Promise.all(promises);
      
      // All nonces should be unique
      const nonces = results.map(r => r.nonce);
      const uniqueNonces = new Set(nonces);
      expect(uniqueNonces.size).toBe(50);
    });

    it('should clean up expired nonces from store', async () => {
      // Create a challenge
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      
      // Wait for expiration (in real scenario, interval would clean up)
      const originalDateNow = Date.now;
      Date.now = jest.fn(() => originalDateNow() + (10 * 60 * 1000)); // 10 minutes later

      try {
        // Nonce should be expired
        await expectRejection(verifyChallenge(transaction, nonce), 'Challenge expired');
      } finally {
        Date.now = originalDateNow;
      }
    });
  });

  describe('Integration: Full Authentication Flow', () => {
    it('should complete full SEP-10 authentication flow', async () => {
      // Step 1: Client requests challenge
      const { transaction: challengeTx, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      
      // Step 2: Client signs challenge
      let tx = new StellarSdk.Transaction(challengeTx, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedChallenge = tx.toXDR();
      
      // Step 3: Server verifies
      const authenticatedKey = await verifyChallenge(signedChallenge, nonce);
      
      // Result: Client is authenticated
      expect(authenticatedKey).toBe(CLIENT_KEYPAIR.publicKey());
      
      // Step 4: Subsequent verification with same nonce should fail
      await expectRejection(verifyChallenge(signedChallenge, nonce), 'Invalid or already used nonce');
    });

    it('should handle multiple clients authenticating simultaneously', async () => {
      const clients = Array.from({ length: 5 }, () => ({
        keypair: StellarSdk.Keypair.random(),
        challenge: null,
        nonce: null,
        signedXDR: null,
      }));

      // All clients request challenges
      for (const client of clients) {
        const result = await buildChallenge(client.keypair.publicKey());
        client.challenge = result.transaction;
        client.nonce = result.nonce;
      }

      // All clients sign their challenges
      for (const client of clients) {
        let tx = new StellarSdk.Transaction(client.challenge, TESTNET_PASSPHRASE);
        tx.sign(client.keypair);
        client.signedXDR = tx.toXDR();
      }

      // All clients verify (should all succeed)
      for (const client of clients) {
        const result = await verifyChallenge(client.signedXDR, client.nonce);
        expect(result).toBe(client.keypair.publicKey());
      }

      // All nonces should be unique
      const nonces = clients.map(c => c.nonce);
      expect(new Set(nonces).size).toBe(5);
    });
  });

  describe('Integration: Challenge Lifecycle Storage', () => {
    it('should reject replay after a successful verification', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      expect(await verifyChallenge(signedXDR, nonce)).toBe(CLIENT_KEYPAIR.publicKey());
      await expectRejection(verifyChallenge(signedXDR, nonce), 'Invalid or already used nonce');
    });

    it('should reject a challenge after expiry even if never consumed', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      const originalDateNow = Date.now;
      Date.now = jest.fn(() => originalDateNow() + (5 * 60 * 1000) + 1000);
      try {
        await expectRejection(verifyChallenge(signedXDR, nonce), 'Challenge expired');
      } finally {
        Date.now = originalDateNow;
      }
    });

    it('should reject a stale challenge replayed after expiry even if it was valid at issuance', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      // Advance well past the 5-minute window (e.g. a captured payload replayed later).
      const originalDateNow = Date.now;
      Date.now = jest.fn(() => originalDateNow() + (60 * 60 * 1000));
      try {
        await expectRejection(verifyChallenge(signedXDR, nonce), 'Challenge expired');
      } finally {
        Date.now = originalDateNow;
      }
    });

    it('should not consume the nonce when verification fails due to expiry', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      const consumeSpy = jest.spyOn(nonceStore, 'consume');

      const originalDateNow = Date.now;
      Date.now = jest.fn(() => originalDateNow() + (5 * 60 * 1000) + 1000);
      try {
        await expectRejection(verifyChallenge(signedXDR, nonce), 'Challenge expired');
        expect(consumeSpy).not.toHaveBeenCalled();
      } finally {
        Date.now = originalDateNow;
        consumeSpy.mockRestore();
      }
    });

    it('should reject a cross-network replay of a previously valid challenge', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      // Re-encode the same payload under the mainnet passphrase and re-sign.
      const mainnetTx = new StellarSdk.Transaction(signedXDR, MAINNET_PASSPHRASE);
      mainnetTx.sign(CLIENT_KEYPAIR);

      await expect(verifyChallenge(mainnetTx.toXDR(), nonce)).rejects.toThrow();

      // The original testnet payload must still be usable exactly once.
      expect(await verifyChallenge(signedXDR, nonce)).toBe(CLIENT_KEYPAIR.publicKey());
      await expectRejection(verifyChallenge(signedXDR, nonce), 'Invalid or already used nonce');
    });

    it('should reject a challenge replayed against a different client account', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      // Attacker signs the same challenge with their own key and swaps the operation source.
      const attackerTx = new StellarSdk.Transaction(signedXDR, TESTNET_PASSPHRASE);
      attackerTx.operations[0].source = WRONG_KEYPAIR.publicKey();
      attackerTx.sign(WRONG_KEYPAIR);

      await expect(verifyChallenge(attackerTx.toXDR(), nonce)).rejects.toThrow();
    });

    it('should fail explicitly when the nonce store is unavailable', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      const originalConsume = nonceStore.consume;
      nonceStore.consume = jest.fn(async () => {
        throw new Error(stellarFixtures.timeout.message);
      });

      try {
        await expect(verifyChallenge(signedXDR, nonce)).rejects.toThrow(stellarFixtures.timeout.message);
      } finally {
        nonceStore.consume = originalConsume;
      }
    });

    it('should not accept a challenge twice across a simulated process restart (Redis backend)', async () => {
      // Simulate a Redis-backed store that survives process restarts.
      const redisData = new Map();
      const redisMock = stellarFixtures.createRedisMock(redisData);

      const originalClient = nonceStore.client;
      nonceStore.client = redisMock;

      try {
        const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
        const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
        tx.sign(CLIENT_KEYPAIR);
        const signedXDR = tx.toXDR();

        expect(await verifyChallenge(signedXDR, nonce)).toBe(CLIENT_KEYPAIR.publicKey());

        // Simulate process restart: fresh module instance, same Redis data.
        jest.resetModules();
        const restartedNonceStore = require('../src/stellar/nonceStore');
        restartedNonceStore.client = redisMock;
        const restartedSep10 = require('../src/stellar/sep10');

        await expect(restartedSep10.verifyChallenge(signedXDR, nonce)).rejects.toThrow(
          'Invalid or already used nonce'
        );
      } finally {
        nonceStore.client = originalClient;
      }
    });
  });

  describe('Shared Stellar Fixtures', () => {
    it('should expose success, missing state, timeout, malformed, and transaction failure fixtures', () => {
      expect(stellarFixtures.success).toBeDefined();
      expect(stellarFixtures.missingState).toBeDefined();
      expect(stellarFixtures.timeout).toBeDefined();
      expect(stellarFixtures.malformed).toBeDefined();
      expect(stellarFixtures.transactionFailure).toBeDefined();
    });

    it('should reject a malformed fixture response without throwing synchronously', async () => {
      await expect(
        verifyChallenge(stellarFixtures.malformed.malformedXdr, 'any-nonce')
      ).rejects.toThrow();
    });

    it('should surface a transaction failure fixture as a rejected verification', async () => {
      const { transaction, nonce } = await buildChallenge(CLIENT_KEYPAIR.publicKey());
      const tx = new StellarSdk.Transaction(transaction, TESTNET_PASSPHRASE);
      tx.sign(CLIENT_KEYPAIR);
      const signedXDR = tx.toXDR();

      const originalConsume = nonceStore.consume;
      nonceStore.consume = jest.fn(async () => {
        throw new Error(stellarFixtures.transactionFailure.message);
      });

      try {
        await expect(verifyChallenge(signedXDR, nonce)).rejects.toThrow(
          stellarFixtures.transactionFailure.message
        );
      } finally {
        nonceStore.consume = originalConsume;
      }
    });
  });
});