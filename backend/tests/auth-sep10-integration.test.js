'use strict';

const request = require('supertest');
const StellarSdk = require('@stellar/stellar-sdk');

// ── Keypairs ──────────────────────────────────────────────────────────────────
const clientKeypair = StellarSdk.Keypair.random();
const serverKeypair = StellarSdk.Keypair.random();
const VALID_PUBLIC_KEY = clientKeypair.publicKey();
const NETWORK_PASSPHRASE = 'Test SDF Network ; September 2015';

// ── Mocks (declared before any require of app/routes) ────────────────────────

jest.mock('../src/stellar/sep10', () => {
  class NonceStoreUnavailableError extends Error {
    constructor(message = 'Nonce store unavailable') {
      super(message);
      this.name = 'NonceStoreUnavailableError';
      this.code = 'NONCE_STORE_UNAVAILABLE';
    }
  }
  return {
    buildChallenge: jest.fn(),
    verifyChallenge: jest.fn(),
    NonceStoreUnavailableError,
    NETWORK_PASSPHRASE: 'Test SDF Network ; September 2015',
  };
});

jest.mock('../src/jwtKeys', () => ({
  getSigningKey: () => ({ secret: 'test-jwt-secret', kid: 'test-kid' }),
}));

// ── Imports (after mocks are registered) ─────────────────────────────────────
const app = require('../src/app');
const sep10 = require('../src/stellar/sep10');

// ── Helpers ───────────────────────────────────────────────────────────────────
const MOCK_NONCE = 'dGVzdG5vbmNlMTIzNDU2Nzg5MDEyMzQ1Njc4OTAxMjM0NTY3ODkwMTI=';

function buildSignedChallenge() {
  const account = new StellarSdk.Account(serverKeypair.publicKey(), '-1');
  const tx = new StellarSdk.TransactionBuilder(account, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(
      StellarSdk.Operation.manageData({
        name: 'localhost auth',
        value: MOCK_NONCE,
        source: VALID_PUBLIC_KEY,
      })
    )
    .setTimeout(300)
    .build();
  tx.sign(serverKeypair);
  tx.sign(clientKeypair);
  return tx.toXDR();
}

const SIGNED_TX = buildSignedChallenge();

beforeEach(() => {
  jest.clearAllMocks();
});

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('POST /v1/auth/sep10', () => {
  it('returns a challenge transaction for a valid public key', async () => {
    sep10.buildChallenge.mockResolvedValue({
      transaction: SIGNED_TX,
      nonce: MOCK_NONCE,
      network_passphrase: NETWORK_PASSPHRASE,
    });

    const res = await request(app)
      .post('/v1/auth/sep10')
      .send({ public_key: VALID_PUBLIC_KEY });

    expect(res.status).toBe(200);
    expect(typeof res.body.transaction).toBe('string');
    expect(res.body.nonce).toBe(MOCK_NONCE);
    expect(sep10.buildChallenge).toHaveBeenCalledWith(VALID_PUBLIC_KEY);
  });

  it('returns 400 when public_key is missing', async () => {
    const res = await request(app).post('/v1/auth/sep10').send({});
    expect(res.status).toBe(400);
  });

  it('returns 400 when public_key is not a valid Stellar key', async () => {
    const res = await request(app)
      .post('/v1/auth/sep10')
      .send({ public_key: 'not-a-stellar-key' });
    expect(res.status).toBe(400);
  });
});

describe('POST /v1/auth/verify', () => {
  it('returns a JWT for a valid signed transaction', async () => {
    sep10.verifyChallenge.mockReturnValue(VALID_PUBLIC_KEY);

    const res = await request(app)
      .post('/v1/auth/verify')
      .send({ transaction: SIGNED_TX, nonce: MOCK_NONCE });

    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.wallet).toBe(VALID_PUBLIC_KEY);
  });

  it('returns 401 when the signature is invalid', async () => {
    sep10.verifyChallenge.mockImplementation(() => {
      throw new Error('Client signature missing or invalid');
    });

    const res = await request(app)
      .post('/v1/auth/verify')
      .send({ transaction: SIGNED_TX, nonce: MOCK_NONCE });

    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/signature/i);
  });

  it('returns 401 when the challenge has expired', async () => {
    sep10.verifyChallenge.mockImplementation(() => {
      throw new Error('Challenge transaction has expired');
    });

    const res = await request(app)
      .post('/v1/auth/verify')
      .send({ transaction: SIGNED_TX, nonce: MOCK_NONCE });

    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/expired/i);
  });

  it('returns 401 when the same nonce is replayed', async () => {
    sep10.verifyChallenge
      .mockReturnValueOnce(VALID_PUBLIC_KEY)
      .mockImplementationOnce(() => {
        throw new Error('Challenge nonce has already been used');
      });

    const first = await request(app)
      .post('/v1/auth/verify')
      .send({ transaction: SIGNED_TX, nonce: MOCK_NONCE });

    expect(first.status).toBe(200);
    expect(typeof first.body.token).toBe('string');

    const replay = await request(app)
      .post('/v1/auth/verify')
      .send({ transaction: SIGNED_TX, nonce: MOCK_NONCE });

    expect(replay.status).toBe(401);
    expect(replay.body.token).toBeUndefined();
    expect(replay.body.error).toMatch(/already been used|replay/i);
  });

  it('returns 503 (fail closed) when the nonce store is unavailable', async () => {
    sep10.verifyChallenge.mockImplementation(() => {
      throw new sep10.NonceStoreUnavailableError();
    });

    const res = await request(app)
      .post('/v1/auth/verify')
      .send({ transaction: SIGNED_TX, nonce: MOCK_NONCE });

    expect(res.status).toBe(503);
    expect(res.body.token).toBeUndefined();
    expect(res.body.error).toMatch(/unavailable/i);
  });
});

// ── Realistic replay / concurrency scenarios ──────────────────────────────────

describe('SEP-10 replay and concurrency scenarios', () => {
  const OTHER_NETWORK_PASSPHRASE = 'Public Global Stellar Network ; September 2015';

  function buildChallengeWith({
    signer = clientKeypair,
    networkPassphrase = NETWORK_PASSPHRASE,
    nonce = MOCK_NONCE,
    timeout = 300,
    mutate,
  } = {}) {
    const account = new StellarSdk.Account(serverKeypair.publicKey(), '-1');
    const builder = new StellarSdk.TransactionBuilder(account, {
      fee: StellarSdk.BASE_FEE,
      networkPassphrase,
    }).addOperation(
      StellarSdk.Operation.manageData({
        name: 'localhost auth',
        value: nonce,
        source: VALID_PUBLIC_KEY,
      })
    );

    const tx = builder.setTimeout(timeout).build();
    tx.sign(serverKeypair);
    if (signer) tx.sign(signer);
    if (mutate) mutate(tx);
    return tx.toXDR();
  }

  it('rejects an expired challenge transaction', async () => {
    const expiredTx = buildChallengeWith({ timeout: 0 });
    sep10.verifyChallenge.mockImplementation(() => {
      throw new Error('Challenge transaction has expired');
    });

    const res = await request(app)
      .post('/v1/auth/verify')
      .send({ transaction: expiredTx, nonce: MOCK_NONCE });

    expect(res.status).toBe(401);
    expect(res.body.token).toBeUndefined();
    expect(res.body.error).toMatch(/expired/i);
  });

  it('rejects a challenge signed by the wrong signer', async () => {
    const wrongSigner = StellarSdk.Keypair.random();
    const wrongSignerTx = buildChallengeWith({ signer: wrongSigner });
    sep10.verifyChallenge.mockImplementation(() => {
      throw new Error('Client signature missing or invalid');
    });

    const res = await request(app)
      .post('/v1/auth/verify')
      .send({ transaction: wrongSignerTx, nonce: MOCK_NONCE });

    expect(res.status).toBe(401);
    expect(res.body.token).toBeUndefined();
    expect(res.body.error).toMatch(/signature/i);
  });

  it('rejects a challenge signed for the wrong network passphrase', async () => {
    const wrongNetworkTx = buildChallengeWith({
      networkPassphrase: OTHER_NETWORK_PASSPHRASE,
    });
    sep10.verifyChallenge.mockImplementation(() => {
      throw new Error('Challenge network passphrase mismatch');
    });

    const res = await request(app)
      .post('/v1/auth/verify')
      .send({ transaction: wrongNetworkTx, nonce: MOCK_NONCE });

    expect(res.status).toBe(401);
    expect(res.body.token).toBeUndefined();
    expect(res.body.error).toMatch(/network/i);
  });

  it('rejects an altered challenge transaction', async () => {
    const alteredTx = buildChallengeWith({
      mutate: (tx) => {
        tx.operations[0].value = Buffer.from('tampered-nonce-value');
      },
    });
    sep10.verifyChallenge.mockImplementation(() => {
      throw new Error('Challenge transaction hash mismatch');
    });

    const res = await request(app)
      .post('/v1/auth/verify')
      .send({ transaction: alteredTx, nonce: MOCK_NONCE });

    expect(res.status).toBe(401);
    expect(res.body.token).toBeUndefined();
    expect(res.body.error).toMatch(/mismatch|invalid|altered/i);
  });

  it('rejects a replayed transaction after a successful verification', async () => {
    const usedNonces = new Set();
    sep10.verifyChallenge.mockImplementation((tx, nonce) => {
      if (usedNonces.has(nonce)) {
        throw new Error('Challenge nonce has already been used');
      }
      usedNonces.add(nonce);
      return VALID_PUBLIC_KEY;
    });

    const first = await request(app)
      .post('/v1/auth/verify')
      .send({ transaction: SIGNED_TX, nonce: MOCK_NONCE });
    expect(first.status).toBe(200);
    expect(typeof first.body.token).toBe('string');

    const replay = await request(app)
      .post('/v1/auth/verify')
      .send({ transaction: SIGNED_TX, nonce: MOCK_NONCE });
    expect(replay.status).toBe(401);
    expect(replay.body.token).toBeUndefined();
    expect(replay.body.error).toMatch(/already been used|replay/i);
  });

  it('allows at most one session when concurrent verify requests race on one challenge', async () => {
    // Simulate an atomic single-use nonce store: the first caller to claim the
    // nonce wins; every other concurrent caller observes it as already used.
    const usedNonces = new Set();
    sep10.verifyChallenge.mockImplementation(async (tx, nonce) => {
      await new Promise((resolve) => setImmediate(resolve));
      if (usedNonces.has(nonce)) {
        throw new Error('Challenge nonce has already been used');
      }
      usedNonces.add(nonce);
      return VALID_PUBLIC_KEY;
    });

    const CONCURRENCY = 5;
    const responses = await Promise.all(
      Array.from({ length: CONCURRENCY }, () =>
        request(app)
          .post('/v1/auth/verify')
          .send({ transaction: SIGNED_TX, nonce: MOCK_NONCE })
      )
    );

    const successes = responses.filter((r) => r.status === 200);
    const rejections = responses.filter((r) => r.status === 401);

    expect(successes).toHaveLength(1);
    expect(rejections).toHaveLength(CONCURRENCY - 1);
    expect(typeof successes[0].body.token).toBe('string');
    expect(successes[0].body.wallet).toBe(VALID_PUBLIC_KEY);
    for (const rejected of rejections) {
      expect(rejected.body.token).toBeUndefined();
      expect(rejected.body.error).toMatch(/already been used|replay/i);
    }
  });
});
