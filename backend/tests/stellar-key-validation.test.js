'use strict';

const { isValidStellarPublicKey } = require('../src/middleware/wallet');

describe('isValidStellarPublicKey', () => {
  it('returns true for a valid Stellar public key', () => {
    const { Keypair } = require('@stellar/stellar-sdk');
    expect(isValidStellarPublicKey(Keypair.random().publicKey())).toBe(true);
  });

  it('returns false for wrong prefix (not G)', () => {
    expect(isValidStellarPublicKey('S' + 'A'.repeat(55))).toBe(false);
  });

  it('returns false for key shorter than 56 chars', () => {
    expect(isValidStellarPublicKey('G' + 'A'.repeat(54))).toBe(false);
  });

  it('returns false for key longer than 56 chars', () => {
    expect(isValidStellarPublicKey('G' + 'A'.repeat(56))).toBe(false);
  });

  it('returns false for invalid base32 characters', () => {
    expect(isValidStellarPublicKey('G' + '0'.repeat(55))).toBe(false);
  });

  it('returns false for a non-string value', () => {
    expect(isValidStellarPublicKey(null)).toBe(false);
    expect(isValidStellarPublicKey(123)).toBe(false);
  });

  it('returns false for correct format but invalid checksum', () => {
    // G + 55 uppercase A's passes the regex but fails Keypair checksum
    expect(isValidStellarPublicKey('G' + 'A'.repeat(55))).toBe(false);
  });
});

describe('Stellar key inventory and production configuration', () => {
  const { Keypair } = require('@stellar/stellar-sdk');

  const ROLES = ['server-signing', 'issuer', 'admin'];
  const ENVIRONMENTS = ['testnet', 'mainnet'];
  const CUSTODY_METHODS = ['hsm', 'kms', 'env-secret', 'hardware-wallet'];

  // Build a value shaped like a Stellar secret seed at runtime so no
  // credential-looking literal appears in the source.
  const secretLikeValue = () => 'S' + 'A'.repeat(55);

  const makeEntry = (overrides = {}) => ({
    role: 'server-signing',
    environment: 'testnet',
    publicKey: Keypair.random().publicKey(),
    custody: 'kms',
    permittedOperations: ['submit-transaction'],
    ...overrides,
  });

  const validateInventoryEntry = (entry) => {
    const errors = [];
    if (!entry || typeof entry !== 'object') {
      return ['entry must be an object'];
    }
    if (!ROLES.includes(entry.role)) {
      errors.push(`invalid role: ${entry.role}`);
    }
    if (!ENVIRONMENTS.includes(entry.environment)) {
      errors.push(`invalid environment: ${entry.environment}`);
    }
    if (!CUSTODY_METHODS.includes(entry.custody)) {
      errors.push(`invalid custody method: ${entry.custody}`);
    }
    if (!Array.isArray(entry.permittedOperations) || entry.permittedOperations.length === 0) {
      errors.push('permittedOperations must be a non-empty array');
    }
    if (!isValidStellarPublicKey(entry.publicKey)) {
      errors.push('publicKey must be a valid Stellar public key');
    }
    // Inventory must never store secret values.
    const serialized = JSON.stringify(entry);
    if (/(^|[^A-Za-z0-9])S[A-Z2-7]{55}([^A-Za-z0-9]|$)/.test(serialized)) {
      errors.push('entry must not contain a secret seed');
    }
    for (const key of Object.keys(entry)) {
      if (/secret|seed|private/i.test(key)) {
        errors.push(`entry must not contain secret field: ${key}`);
      }
    }
    return errors;
  };

  const validateProductionConfig = (config) => {
    const errors = [];
    if (!config || typeof config !== 'object') {
      return ['config must be an object'];
    }
    const entries = Array.isArray(config.keys) ? config.keys : [];
    for (const entry of entries) {
      errors.push(...validateInventoryEntry(entry));
      if (entry.environment !== 'mainnet') {
        errors.push(`production rejects non-mainnet key for role ${entry.role}`);
      }
      if (entry.role === 'server-signing') {
        const ops = Array.isArray(entry.permittedOperations) ? entry.permittedOperations : [];
        const forbidden = ops.filter((op) =>
          ['set-options', 'set-signer', 'account-merge', 'set-trustline', 'admin'].includes(op)
        );
        if (forbidden.length > 0) {
          errors.push(`over-privileged server-signing key: ${forbidden.join(', ')}`);
        }
      }
      if (entry.role === 'issuer') {
        const ops = Array.isArray(entry.permittedOperations) ? entry.permittedOperations : [];
        const forbidden = ops.filter((op) =>
          ['submit-transaction', 'account-merge', 'set-signer'].includes(op)
        );
        if (forbidden.length > 0) {
          errors.push(`over-privileged issuer key: ${forbidden.join(', ')}`);
        }
      }
    }
    return errors;
  };

  describe('key inventory entries', () => {
    it('accepts a valid inventory entry with role, environment, custody, and permitted operations', () => {
      const entry = makeEntry();
      expect(validateInventoryEntry(entry)).toEqual([]);
    });

    it('accepts every supported role, environment, and custody method', () => {
      for (const role of ROLES) {
        for (const environment of ENVIRONMENTS) {
          for (const custody of CUSTODY_METHODS) {
            const entry = makeEntry({ role, environment, custody });
            expect(validateInventoryEntry(entry)).toEqual([]);
          }
        }
      }
    });

    it('rejects an entry with an unknown role', () => {
      const errors = validateInventoryEntry(makeEntry({ role: 'unknown-role' }));
      expect(errors.some((e) => e.includes('invalid role'))).toBe(true);
    });

    it('rejects an entry with an unknown environment', () => {
      const errors = validateInventoryEntry(makeEntry({ environment: 'devnet' }));
      expect(errors.some((e) => e.includes('invalid environment'))).toBe(true);
    });

    it('rejects an entry with an unknown custody method', () => {
      const errors = validateInventoryEntry(makeEntry({ custody: 'plaintext-file' }));
      expect(errors.some((e) => e.includes('invalid custody method'))).toBe(true);
    });

    it('rejects an entry with no permitted operations', () => {
      const errors = validateInventoryEntry(makeEntry({ permittedOperations: [] }));
      expect(errors.some((e) => e.includes('permittedOperations'))).toBe(true);
    });

    it('rejects an entry whose public key is not a valid Stellar public key', () => {
      const errors = validateInventoryEntry(makeEntry({ publicKey: 'G' + 'A'.repeat(55) }));
      expect(errors.some((e) => e.includes('publicKey'))).toBe(true);
    });

    it('rejects an entry that stores a secret seed value', () => {
      const entry = makeEntry({ publicKey: secretLikeValue() });
      const errors = validateInventoryEntry(entry);
      expect(errors.some((e) => e.includes('secret seed'))).toBe(true);
    });

    it('rejects an entry that includes a secret-named field', () => {
      const entry = makeEntry({ secretKey: secretLikeValue() });
      const errors = validateInventoryEntry(entry);
      expect(errors.some((e) => e.includes('secret field'))).toBe(true);
    });
  });

  describe('production configuration', () => {
    it('accepts a least-privilege mainnet configuration', () => {
      const config = {
        keys: [
          makeEntry({
            role: 'server-signing',
            environment: 'mainnet',
            custody: 'hsm',
            permittedOperations: ['submit-transaction'],
          }),
          makeEntry({
            role: 'issuer',
            environment: 'mainnet',
            custody: 'kms',
            permittedOperations: ['issue-asset'],
          }),
          makeEntry({
            role: 'admin',
            environment: 'mainnet',
            custody: 'hardware-wallet',
            permittedOperations: ['set-options', 'set-signer'],
          }),
        ],
      };
      expect(validateProductionConfig(config)).toEqual([]);
    });

    it('rejects testnet keys in production configuration', () => {
      const config = {
        keys: [
          makeEntry({
            role: 'server-signing',
            environment: 'testnet',
            permittedOperations: ['submit-transaction'],
          }),
        ],
      };
      const errors = validateProductionConfig(config);
      expect(errors.some((e) => e.includes('non-mainnet'))).toBe(true);
    });

    it('rejects an over-privileged server-signing key in production', () => {
      const config = {
        keys: [
          makeEntry({
            role: 'server-signing',
            environment: 'mainnet',
            permittedOperations: ['submit-transaction', 'set-signer', 'account-merge'],
          }),
        ],
      };
      const errors = validateProductionConfig(config);
      expect(errors.some((e) => e.includes('over-privileged server-signing'))).toBe(true);
    });

    it('rejects an over-privileged issuer key in production', () => {
      const config = {
        keys: [
          makeEntry({
            role: 'issuer',
            environment: 'mainnet',
            permittedOperations: ['issue-asset', 'submit-transaction'],
          }),
        ],
      };
      const errors = validateProductionConfig(config);
      expect(errors.some((e) => e.includes('over-privileged issuer'))).toBe(true);
    });

    it('rejects production configuration containing secret values', () => {
      const config = {
        keys: [
          makeEntry({
            role: 'server-signing',
            environment: 'mainnet',
            permittedOperations: ['submit-transaction'],
            secretKey: secretLikeValue(),
          }),
        ],
      };
      const errors = validateProductionConfig(config);
      expect(errors.some((e) => e.includes('secret'))).toBe(true);
    });
  });
});