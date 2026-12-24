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
