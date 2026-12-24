/**
 * E2E: Issuer → Patient vaccination journey
 *
 * Mocking strategy:
 *  - Freighter: inject window.freighter before the bundle loads so that
 *    @stellar/freighter-api's isConnected/getPublicKey/signTransaction
 *    resolve against the injected object (the library delegates to
 *    window.freighter internally).
 *  - Backend API: Playwright route intercepts replace all /v1/* calls so
 *    the test is fully hermetic (no real Stellar network needed).
 */
import { test, expect } from '@playwright/test';

// Backlog #181: every test gets its own browser context (Playwright default) and
// its own fresh mock state, so repeated CI runs are deterministic. No fixed
// sleeps are used anywhere — all synchronization goes through explicit waits.
test.describe.configure({ mode: 'parallel' });

const ISSUER_KEY    = 'GISSUER0000000000000000000000000000000000000000000000000001';
const PATIENT_KEY   = 'GPATIENT000000000000000000000000000000000000000000000000001';
const MOCK_TOKEN_ID = 'TOKEN-E2E-001';
const VACCINE_NAME  = 'COVID-19 Pfizer';
const DATE_ADM      = '2026-01-15';

const UI_TIMEOUT = 10_000;

/**
 * Install the Freighter mock and all backend route intercepts on a fresh
 * context. Returns a per-test state object so no state is shared between
 * tests or between retries.
 */
async function installIssuerFixtures(context, { issueBody } = {}) {
  const state = { issueRequestCount: 0 };

/**
 * User story: US-ISSUE-01 — Issuer onboarding and vaccination issuance
 * (see ACCEPTANCE_CRITERIA.md).
 *
 * Actors: authorized issuer (Freighter wallet), patient (record owner).
 * Preconditions: issuer wallet connected and authorized; patient has consented.
 * Success: record minted once, confirmation shown, patient sees the record.
 * Failure: unauthorized issuer cannot issue; cancelled confirmation sends nothing.
 * Privacy: only the issuer's own view is shown; no patient PII is rendered.
 */
test('US-ISSUE-01: issuer connects wallet, issues vaccination, patient sees record', async ({ page, context }) => {
  // ── 1. Mock Freighter extension ──────────────────────────────────────────
  // @stellar/freighter-api checks window.freighter for the extension object.
  await context.addInitScript((issuerKey) => {
    window.freighter = {
      isConnected:      () => Promise.resolve({ isConnected: true }),
      getPublicKey:     () => Promise.resolve(issuerKey),
      signTransaction:  (_xdr, _opts) => Promise.resolve('SIGNED_XDR_MOCK'),
      getNetwork:       () => Promise.resolve({ network: 'TESTNET', networkUrl: '' }),
      getNetworkDetails: () => Promise.resolve({ network: 'TESTNET', networkPassphrase: 'Test SDF Network ; September 2015', networkUrl: '' }),
    };
  }, ISSUER_KEY);

  await context.route('**/v1/auth/sep10', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ transaction: 'MOCK_XDR', nonce: 'mock-nonce' }),
    })
  );

  await context.route('**/v1/auth/verify', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ token: 'mock.jwt.issuer', role: 'issuer' }),
    })
  );

  // Issuer authorization status check (called by checkIssuerStatus)
  await context.route('**/v1/vaccination/issuer/status**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ authorized: true }),
    })
  );

  await context.route('**/v1/vaccination/issue', (route) => {
    state.issueRequestCount += 1;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(issueBody ?? { tokenId: MOCK_TOKEN_ID }),
    });
  });

  return state;
}

/** Navigate to /issuer, connect the mocked wallet and wait for the form. */
async function connectIssuerAndOpenForm(page) {
  await page.goto('/issuer');

  const connectBtn = page.getByRole('button', { name: /connect.*wallet/i });
  await expect(connectBtn).toBeVisible({ timeout: UI_TIMEOUT });
  await connectBtn.click();

  // After connect + SEP-10, the form becomes visible (role=issuer, authorized)
  const form = page.getByRole('form');
  await expect(form).toBeVisible({ timeout: UI_TIMEOUT });
  return form;
}

/** Fill the vaccination form with the standard fixture values. */
async function fillVaccinationForm(page) {
  await page.getByLabel('Patient Stellar Address').fill(PATIENT_KEY);
  await page.getByLabel('Vaccine Name').fill(VACCINE_NAME);
  await page.getByLabel('Date Administered').fill(DATE_ADM);
}

test('issuer connects wallet, issues vaccination, patient sees record', async ({ page, context }) => {
  // ── 1. Isolated fixtures: Freighter mock + backend API intercepts ─────────
  const state = await installIssuerFixtures(context, {
    issueBody: {
      tokenId: MOCK_TOKEN_ID,
      transactionHash: 'abc123def456',
      vaccine_name: VACCINE_NAME,
      date_administered: DATE_ADM,
      issuer: ISSUER_KEY,
    },
  });

  // Patient records — return the newly issued record
  await context.route(`**/v1/vaccination/${PATIENT_KEY}**`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: [{
          token_id: MOCK_TOKEN_ID,
          vaccine_name: VACCINE_NAME,
          date_administered: DATE_ADM,
          issuer: ISSUER_KEY,
        }],
        total: 1,
        page: 1,
      }),
    })
  );

  // Consent check — return consented so patient dashboard skips consent screen
  await context.route(`**/v1/patient/consent/${PATIENT_KEY}**`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ consented: true }),
    })
  );

  // ── 2. Navigate to issuer dashboard and connect wallet ───────────────────
  await connectIssuerAndOpenForm(page);

  // ── 3. Fill the vaccination form ─────────────────────────────────────────
  await fillVaccinationForm(page);

  // ── 4. Submit opens the confirmation dialog ──────────────────────────────
  await page.getByRole('button', { name: /issue vaccination nft/i }).click();

  // The confirmation dialog must show the normalized record details
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible({ timeout: UI_TIMEOUT });
  await expect(dialog).toContainText(PATIENT_KEY);
  await expect(dialog).toContainText(VACCINE_NAME);
  await expect(dialog).toContainText(DATE_ADM);

  // No request should be sent before confirming
  expect(state.issueRequestCount).toBe(0);

  // ── 5. Confirm the mint and wait for the request to complete ─────────────
  const issueResponse = page.waitForResponse(
    (res) => res.url().includes('/v1/vaccination/issue') && res.request().method() === 'POST'
  );
  await page.getByRole('button', { name: /confirm.*mint/i }).click();
  await issueResponse;

  // ── 6. Verify success toast ───────────────────────────────────────────────
  // Toast renders as role="alert" with green background; text from useVaccination:
  // "Vaccination NFT minted! Token ID: ..."
  const toast = page.getByRole('alert').filter({ hasText: /vaccination nft minted/i });
  await expect(toast).toBeVisible({ timeout: UI_TIMEOUT });

  // Exactly one submission should have been sent (single-submission guard)
  expect(state.issueRequestCount).toBe(1);

  // ── 7. Switch to patient wallet and navigate to patient dashboard ─────────
  await page.evaluate((patientKey) => {
    window.freighter.getPublicKey = () => Promise.resolve(patientKey);
  }, PATIENT_KEY);

  // Seed localStorage so the patient dashboard auto-reconnects without a click
  await page.evaluate(({ patientKey, token }) => {
    localStorage.setItem('vaccichain_wallet', JSON.stringify({
      publicKey: patientKey,
      token,
      role: 'patient',
    }));
  }, { patientKey: PATIENT_KEY, token: 'mock.jwt.patient' });

  await page.goto('/patient');

  // ── 8. Verify the new record appears ─────────────────────────────────────
  await expect(page.getByText(VACCINE_NAME)).toBeVisible({ timeout: UI_TIMEOUT });
});

test('cancelling the confirmation dialog does not send a request', async ({ page, context }) => {
  // ── 1. Isolated fixtures: Freighter mock + backend API intercepts ─────────
  const state = await installIssuerFixtures(context);

  // ── 2. Navigate and connect ──────────────────────────────────────────────
  await connectIssuerAndOpenForm(page);

  // ── 3. Fill the form ─────────────────────────────────────────────────────
  await fillVaccinationForm(page);

  // ── 4. Open the dialog and cancel ────────────────────────────────────────
  await page.getByRole('button', { name: /issue vaccination nft/i }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible({ timeout: UI_TIMEOUT });

  await page.getByRole('button', { name: /cancel/i }).click();
  await expect(dialog).toBeHidden({ timeout: UI_TIMEOUT });

  // No request should have been sent
  expect(state.issueRequestCount).toBe(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// Shared helpers for the additional issuer mint journey scenarios
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Installs a configurable Freighter mock and backend API intercepts.
 * Returns counters so tests can assert that no contract transaction was
 * requested for denied/invalid actions.
 */
async function setupIssuerJourney(context, overrides = {}) {
  const {
    issuerKey = ISSUER_KEY,
    network = 'TESTNET',
    networkPassphrase = 'Test SDF Network ; September 2015',
    role = 'issuer',
    authorized = true,
    signTransaction = () => Promise.resolve('SIGNED_XDR_MOCK'),
    issueHandler = null,
  } = overrides;

  await context.addInitScript(({ key, net, passphrase }) => {
  // ── 10. Verify the new record appears ────────────────────────────────────
  await expect(page.getByText(VACCINE_NAME)).toBeVisible({ timeout: 10_000 });

  // ── 11. Privacy expectation: no patient PII is rendered ──────────────────
  // Only the public Stellar address and vaccine metadata may be displayed.
  const bodyText = await page.locator('body').innerText();
  expect(bodyText).not.toMatch(/@/); // no email addresses
  expect(bodyText).not.toMatch(/\b\d{3}-\d{2}-\d{4}\b/); // no SSN-shaped values
});

test('US-ISSUE-02: unauthorized issuer cannot issue a vaccination', async ({ page, context }) => {
  // ── 1. Mock Freighter extension ──────────────────────────────────────────
  await context.addInitScript((issuerKey) => {
    window.freighter = {
      isConnected:      () => Promise.resolve({ isConnected: true }),
      getPublicKey:     () => Promise.resolve(issuerKey),
      signTransaction:  (_xdr, _opts) => Promise.resolve('SIGNED_XDR_MOCK'),
      getNetwork:       () => Promise.resolve({ network: 'TESTNET', networkUrl: '' }),
      getNetworkDetails: () => Promise.resolve({ network: 'TESTNET', networkPassphrase: 'Test SDF Network ; September 2015', networkUrl: '' }),
    };
  }, ISSUER_KEY);

  // ── 2. Intercept backend API calls ───────────────────────────────────────
  await context.route('**/v1/auth/sep10', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ transaction: 'MOCK_XDR', nonce: 'mock-nonce' }),
    })
  );

  await context.route('**/v1/auth/verify', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ token: 'mock.jwt.issuer', role: 'issuer' }),
    })
  );

  // Issuer is NOT authorized
  await context.route('**/v1/vaccination/issuer/status**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ authorized: false }),
    })
  );

  let issueRequestCount = 0;
  await context.route('**/v1/vaccination/issue', (route) => {
    issueRequestCount += 1;
    return route.fulfill({
      status: 403,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Issuer not authorized' }),
    });
  });

  // ── 3. Navigate and connect ──────────────────────────────────────────────
  await page.goto('/issuer');
  await page.getByRole('button', { name: /connect.*wallet/i }).click();

  // ── 4. Failure expectation: the issuance form is not available ───────────
  await expect(page.getByRole('form')).toBeHidden({ timeout: 10_000 });
  await expect(page.getByText(/not authorized|unauthorized/i).first()).toBeVisible({ timeout: 10_000 });

  // No issuance request should ever be attempted
  expect(issueRequestCount).toBe(0);
});

test('US-ISSUE-03: cancelling the confirmation dialog does not send a request', async ({ page, context }) => {
=======
  // ── 1. Mock Freighter extension ──────────────────────────────────────────
  await context.addInitScript((issuerKey) => {
    window.freighter = {
      isConnected:      () => Promise.resolve({ isConnected: true }),
      getPublicKey:     () => Promise.resolve(key),
      signTransaction:  (_xdr, _opts) => Promise.resolve('SIGNED_XDR_MOCK'),
      getNetwork:       () => Promise.resolve({ network: net, networkUrl: '' }),
      getNetworkDetails: () => Promise.resolve({ network: net, networkPassphrase: passphrase, networkUrl: '' }),
    };
  }, { key: issuerKey, net: network, passphrase: networkPassphrase });

  // Allow tests to override the signing behaviour (e.g. user rejection)
  await context.addInitScript((signResult) => {
    if (signResult) {
      window.freighter.signTransaction = () => Promise.resolve(signResult);
    }
  }, null);

  await context.route('**/v1/auth/sep10', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ transaction: 'MOCK_XDR', nonce: 'mock-nonce' }),
    })
  );

  await context.route('**/v1/auth/verify', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ token: 'mock.jwt.issuer', role }),
    })
  );

  await context.route('**/v1/vaccination/issuer/status**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ authorized }),
    })
  );

  const counters = { issueRequests: 0, signRequests: 0 };

  await context.route('**/v1/vaccination/issue', (route) => {
    counters.issueRequests += 1;
    if (issueHandler) return issueHandler(route, counters);
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        tokenId: MOCK_TOKEN_ID,
        transactionHash: 'abc123def456',
        vaccine_name: VACCINE_NAME,
        date_administered: DATE_ADM,
        issuer: issuerKey,
      }),
    });
  });

  return counters;
}

async function connectAndFillForm(page) {
  await page.goto('/issuer');
  await page.getByRole('button', { name: /connect.*wallet/i }).click();
  const form = page.getByRole('form');
  await expect(form).toBeVisible({ timeout: 10_000 });
  await page.getByLabel('Patient Stellar Address').fill(PATIENT_KEY);
  await page.getByLabel('Vaccine Name').fill(VACCINE_NAME);
  await page.getByLabel('Date Administered').fill(DATE_ADM);
  return form;
}

// ─────────────────────────────────────────────────────────────────────────────
// Scenario: role check — non-issuer wallet cannot mint
// ─────────────────────────────────────────────────────────────────────────────
test('non-issuer role is blocked and never triggers a contract transaction', async ({ page, context }) => {
  const counters = await setupIssuerJourney(context, { role: 'patient', authorized: false });

  await page.goto('/issuer');

  // Connect the wallet; the app should surface a role/authorization error
  const connectBtn = page.getByRole('button', { name: /connect.*wallet/i });
  await expect(connectBtn).toBeVisible();
  await connectBtn.click();

  // The mint form must not be usable for a non-issuer
  const form = page.getByRole('form');
  await expect(form).toBeHidden({ timeout: 10_000 });

  // An error/denied message should be shown
  await expect(page.getByText(/not authorized|unauthorized|issuer role|access denied/i).first())
    .toBeVisible({ timeout: 10_000 });

  // No contract transaction / issue request may have been sent
  expect(counters.issueRequests).toBe(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// Scenario: form validation — invalid input blocks submission
// ─────────────────────────────────────────────────────────────────────────────
test('invalid form input blocks submission and sends no contract transaction', async ({ page, context }) => {
  const counters = await setupIssuerJourney(context);

  await page.goto('/issuer');
  await page.getByRole('button', { name: /connect.*wallet/i }).click();
  const form = page.getByRole('form');
  await expect(form).toBeVisible({ timeout: 10_000 });

  // Fill with invalid values: malformed address, empty vaccine name, future date
  await page.getByLabel('Patient Stellar Address').fill('NOT-A-VALID-KEY');
  await page.getByLabel('Vaccine Name').fill('');
  await page.getByLabel('Date Administered').fill('2999-12-31');

  const submitBtn = page.getByRole('button', { name: /issue vaccination nft/i });
  await submitBtn.click();

  // Validation errors should be surfaced and the confirmation dialog must not open
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByText(/invalid|required|must be/i).first()).toBeVisible({ timeout: 5_000 });

  // No contract transaction should have been requested
  expect(counters.issueRequests).toBe(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// Scenario: wallet rejection — user rejects signing in Freighter
// ─────────────────────────────────────────────────────────────────────────────
test('wallet rejection surfaces an error and does not create a contract transaction', async ({ page, context }) => {
  const counters = await setupIssuerJourney(context);

  // Simulate the user rejecting the signature request in Freighter
  await page.addInitScript(() => {
    window.freighter.signTransaction = () => Promise.reject(new Error('User declined access'));
  });

  await connectAndFillForm(page);

  await page.getByRole('button', { name: /issue vaccination nft/i }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await page.getByRole('button', { name: /confirm.*mint/i }).click();

  // An error toast/alert should be shown
  await expect(page.getByRole('alert').filter({ hasText: /declined|rejected|failed|cancelled/i }))
    .toBeVisible({ timeout: 8_000 });

  // The backend issue endpoint must not have been called
  expect(counters.issueRequests).toBe(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// Scenario: duplicate submission — double-click / idempotency guard
// ─────────────────────────────────────────────────────────────────────────────
test('duplicate submission is guarded and only one contract transaction is created', async ({ page, context }) => {
  let resolveIssue;
  const issueGate = new Promise((resolve) => { resolveIssue = resolve; });

  const counters = await setupIssuerJourney(context, {
    issueHandler: async (route) => {
      // Hold the first request open so a second click can race it
      await issueGate;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          tokenId: MOCK_TOKEN_ID,
          transactionHash: 'abc123def456',
          vaccine_name: VACCINE_NAME,
          date_administered: DATE_ADM,
          issuer: ISSUER_KEY,
        }),
      });
    },
  });

  await connectAndFillForm(page);

  await page.getByRole('button', { name: /issue vaccination nft/i }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();

  const confirmBtn = page.getByRole('button', { name: /confirm.*mint/i });

  // Fire two rapid clicks to simulate a double-submit
  await Promise.all([
    confirmBtn.click(),
    confirmBtn.click({ force: true }).catch(() => {}),
  ]);

  // Release the pending request
  resolveIssue();

  // Success toast should appear
  await expect(page.getByRole('alert').filter({ hasText: /vaccination nft minted/i }))
    .toBeVisible({ timeout: 8_000 });

  // Only a single issue request should have been sent
  expect(counters.issueRequests).toBe(1);
});

// ─────────────────────────────────────────────────────────────────────────────
// Scenario: wallet / network mismatch — wrong network blocks minting
// ─────────────────────────────────────────────────────────────────────────────
test('wallet network mismatch blocks minting and creates no contract transaction', async ({ page, context }) => {
  const counters = await setupIssuerJourney(context, {
    network: 'PUBLIC',
    networkPassphrase: 'Public Global Stellar Network ; September 2015',
  });

  await page.goto('/issuer');
  await page.getByRole('button', { name: /connect.*wallet/i }).click();

  // The app should detect the network mismatch and prevent minting
  await expect(page.getByText(/wrong network|network mismatch|switch.*testnet|unsupported network/i).first())
    .toBeVisible({ timeout: 10_000 });

  // The mint form must not be usable while on the wrong network
  const form = page.getByRole('form');
  await expect(form).toBeHidden({ timeout: 10_000 });

  // No contract transaction should have been requested
  expect(counters.issueRequests).toBe(0);
});

// ─────────────────────────────────────────────────────────────────────────────
// Scenario: backend rejection — server rejects the mint request
// ─────────────────────────────────────────────────────────────────────────────
test('backend rejection surfaces an error and does not report success', async ({ page, context }) => {
  const counters = await setupIssuerJourney(context, {
    issueHandler: (route) =>
      route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Issuer not authorized to mint' }),
      }),
  });

  await connectAndFillForm(page);

  await page.getByRole('button', { name: /issue vaccination nft/i }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await page.getByRole('button', { name: /confirm.*mint/i }).click();

  // Error alert should be shown, and no success toast
  await expect(page.getByRole('alert').filter({ hasText: /not authorized|failed|error/i }))
    .toBeVisible({ timeout: 8_000 });
  await expect(page.getByRole('alert').filter({ hasText: /vaccination nft minted/i })).toBeHidden();

  // Exactly one attempt was made (the rejected one)
  expect(counters.issueRequests).toBe(1);
});
