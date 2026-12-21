// Tracks every contract transaction the app attempts to submit so E2E tests can
// assert that denied or invalid actions never reach the chain.
export const contractTransactions = []

export function resetContractTransactions() {
  contractTransactions.length = 0
}

// Per-test scenario overrides. Tests can mutate these (or call the helpers
// below) to simulate rejection, duplicate submission and wallet/network
// mismatch without re-registering handlers.
export const mockScenario = {
  // 'issuer' | 'patient' | 'none'
  role: 'issuer',
  // When true, the issue endpoint rejects the submission.
  rejectIssue: false,
  // When true, the issue endpoint responds as a duplicate submission.
  duplicateIssue: false,
  // When true, the wallet/network reported by the client does not match.
  walletNetworkMismatch: false,
  // Expected network the mock backend is running on.
  expectedNetwork: 'TESTNET',
  // Delay (ms) before the issue endpoint responds.
  issueDelayMs: 0,
}

export function resetMockScenario() {
  mockScenario.role = 'issuer'
  mockScenario.rejectIssue = false
  mockScenario.duplicateIssue = false
  mockScenario.walletNetworkMismatch = false
  mockScenario.expectedNetwork = 'TESTNET'
  mockScenario.issueDelayMs = 0
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export const handlers = [
  // Authentication
  http.post('/v1/auth/sep10', async ({ request }) => {
    const { public_key } = await request.json();
    return HttpResponse.json({
      transaction: 'AAAAAgAAAAB...', // Mock XDR
      nonce: 'mock-nonce-' + Math.random().toString(36).substring(7)
    });
  }),

  http.post('/v1/auth/verify', async ({ request }) => {
    const { transaction, nonce } = await request.json();
    return HttpResponse.json({
      token: 'mock-jwt-token',
      publicKey: 'GA...',
      role: mockScenario.role === 'none' ? 'patient' : mockScenario.role
    });
  }),

  // Vaccination Records
  http.get('/v1/vaccination/:wallet', ({ params, url }) => {
    const { wallet } = params;
    const page = Number(url.searchParams.get('page') || '1');
    const limit = Number(url.searchParams.get('limit') || '10');
    const records = Array.from({ length: 24 }, (_, index) => ({
      token_id: String(index + 1),
      vaccine_name: 'MMR',
      date_administered: `2026-01-${String(index + 1).padStart(2, '0')}`,
      issuer_address: 'GISS...',
    }));
    const total = records.length;
    const start = (page - 1) * limit;
    const data = records.slice(start, start + limit);

    return HttpResponse.json({
      wallet,
      data,
      total,
      page,
      limit,
    });
  }),

  http.post('/v1/vaccination/issue', async ({ request }) => {
    const payload = await request.json();

    if (mockScenario.issueDelayMs > 0) {
      await sleep(mockScenario.issueDelayMs);
    }

    // Wallet / network mismatch: the client reports a network that does not
    // match the one the backend expects. No contract transaction is created.
    if (
      mockScenario.walletNetworkMismatch ||
      (payload?.network && payload.network !== mockScenario.expectedNetwork)
    ) {
      return HttpResponse.json(
        {
          success: false,
          code: 'WALLET_NETWORK_MISMATCH',
          error: `Wallet network does not match expected network ${mockScenario.expectedNetwork}`,
        },
        { status: 409 }
      );
    }

    // Role check: only issuers may mint. Denied actions must not create a
    // contract transaction.
    if (mockScenario.role !== 'issuer') {
      return HttpResponse.json(
        {
          success: false,
          code: 'FORBIDDEN',
          error: 'Only issuers can mint vaccination records',
        },
        { status: 403 }
      );
    }

    // Duplicate submission: the same payload was already submitted.
    if (mockScenario.duplicateIssue) {
      return HttpResponse.json(
        {
          success: false,
          code: 'DUPLICATE_SUBMISSION',
          error: 'This vaccination record has already been issued',
        },
        { status: 409 }
      );
    }

    // Explicit rejection from the issuer wallet / contract.
    if (mockScenario.rejectIssue) {
      return HttpResponse.json(
        {
          success: false,
          code: 'TRANSACTION_REJECTED',
          error: 'Transaction was rejected by the wallet',
        },
        { status: 422 }
      );
    }

    const transactionHash = 'hash-' + Math.random().toString(36).substring(7);
    const tokenId = 'token-' + Math.floor(Math.random() * 1000);

    // Record the successful contract transaction so tests can assert on it.
    contractTransactions.push({
      type: 'issue',
      payload,
      tokenId,
      transactionHash,
      timestamp: Date.now(),
    });

    return HttpResponse.json({
      success: true,
      tokenId,
      transactionHash
    });
  }),

  // Verification
  http.get('/v1/verify/:wallet', ({ params }) => {
    const { wallet } = params;
    return HttpResponse.json({
      wallet,
      vaccinated: true,
      record_count: 1,
      records: [{ vaccine: 'MMR', date: '2026-01-01' }]
    });
  }),

  // Patient Registration
  http.post('/v1/patient/register', async ({ request }) => {
    const { publicKey } = await request.json();
    return HttpResponse.json({ success: true, wallet: publicKey || 'GB...' });
  }),

  // Consent
  http.get('/v1/patient/consent/:wallet', ({ params }) => {
    return HttpResponse.json({ wallet: params.wallet, consented: false });
  }),

  http.post('/v1/patient/consent', async ({ request }) => {
    const { wallet } = await request.json();
    return HttpResponse.json({ success: true, wallet });
  }),

  // Admin / API Keys
  http.get('/v1/admin/api-keys', () => {
    return HttpResponse.json([
      { 
        id: '1', 
        label: 'Default School District', 
        created_at: new Date().toISOString(), 
        revoked: false 
      }
    ]);
  }),

  http.post('/v1/admin/api-keys', async ({ request }) => {
    const { label } = await request.json();
    return HttpResponse.json({
      id: 'key-' + Math.random().toString(36).substring(7),
      label: label || 'New Key',
      key: 'sk_' + Math.random().toString(36).substring(7) + Math.random().toString(36).substring(7),
      created_at: new Date().toISOString(),
      revoked: false
    });
  }),

  http.delete('/v1/admin/api-keys/:id', () => {
    return HttpResponse.json({ revoked: true });
  }),

  // Wallet / network status used by the mint journey to detect mismatches.
  http.get('/v1/wallet/network', () => {
    return HttpResponse.json({
      network: mockScenario.expectedNetwork,
      mismatch: mockScenario.walletNetworkMismatch,
    });
  }),

  // Health check
  http.get('/health', () => {
    return HttpResponse.json({ status: 'ok' });
  }),

  // Events
  http.get('/v1/events', () => {
    return HttpResponse.json({
      events: [],
      count: 0
    });
  }),
];
