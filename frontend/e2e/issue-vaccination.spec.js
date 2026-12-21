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

const ISSUER_KEY    = 'GISSUER0000000000000000000000000000000000000000000000000001';
const PATIENT_KEY   = 'GPATIENT000000000000000000000000000000000000000000000000001';
const MOCK_TOKEN_ID = 'TOKEN-E2E-001';
const VACCINE_NAME  = 'COVID-19 Pfizer';
const DATE_ADM      = '2026-01-15';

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

  // Issuer authorization status check (called by checkIssuerStatus)
  await context.route('**/v1/vaccination/issuer/status**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ authorized: true }),
    })
  );

  let issueRequestCount = 0;
  await context.route('**/v1/vaccination/issue', (route) => {
    issueRequestCount += 1;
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

  // ── 3. Navigate to issuer dashboard ─────────────────────────────────────
  await page.goto('/issuer');

  // Before connecting, the page shows a connect button
  const connectBtn = page.getByRole('button', { name: /connect.*wallet/i });
  await expect(connectBtn).toBeVisible();

  // ── 4. Connect issuer wallet ─────────────────────────────────────────────
  await connectBtn.click();

  // After connect + SEP-10, the form becomes visible (role=issuer, authorized)
  const form = page.getByRole('form');
  await expect(form).toBeVisible({ timeout: 10_000 });

  // ── 5. Fill the vaccination form ─────────────────────────────────────────
  await page.getByLabel('Patient Stellar Address').fill(PATIENT_KEY);
  await page.getByLabel('Vaccine Name').fill(VACCINE_NAME);
  await page.getByLabel('Date Administered').fill(DATE_ADM);

  // ── 6. Submit opens the confirmation dialog ──────────────────────────────
  await page.getByRole('button', { name: /issue vaccination nft/i }).click();

  // The confirmation dialog must show the normalized record details
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(PATIENT_KEY);
  await expect(dialog).toContainText(VACCINE_NAME);
  await expect(dialog).toContainText(DATE_ADM);

  // No request should be sent before confirming
  expect(issueRequestCount).toBe(0);

  // ── 7. Confirm the mint ──────────────────────────────────────────────────
  await page.getByRole('button', { name: /confirm.*mint/i }).click();

  // ── 8. Verify success toast ───────────────────────────────────────────────
  // Toast renders as role="alert" with green background; text from useVaccination:
  // "Vaccination NFT minted! Token ID: ..."
  const toast = page.getByRole('alert').filter({ hasText: /vaccination nft minted/i });
  await expect(toast).toBeVisible({ timeout: 8_000 });

  // Exactly one submission should have been sent (single-submission guard)
  expect(issueRequestCount).toBe(1);

  // ── 9. Switch to patient wallet and navigate to patient dashboard ─────────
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

  await context.route('**/v1/vaccination/issuer/status**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ authorized: true }),
    })
  );

  let issueRequestCount = 0;
  await context.route('**/v1/vaccination/issue', (route) => {
    issueRequestCount += 1;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ tokenId: MOCK_TOKEN_ID }),
    });
  });

  // ── 3. Navigate and connect ──────────────────────────────────────────────
  await page.goto('/issuer');
  await page.getByRole('button', { name: /connect.*wallet/i }).click();

  const form = page.getByRole('form');
  await expect(form).toBeVisible({ timeout: 10_000 });

  // ── 4. Fill the form ─────────────────────────────────────────────────────
  await page.getByLabel('Patient Stellar Address').fill(PATIENT_KEY);
  await page.getByLabel('Vaccine Name').fill(VACCINE_NAME);
  await page.getByLabel('Date Administered').fill(DATE_ADM);

  // ── 5. Open the dialog and cancel ────────────────────────────────────────
  await page.getByRole('button', { name: /issue vaccination nft/i }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();

  await page.getByRole('button', { name: /cancel/i }).click();
  await expect(dialog).toBeHidden();

  // No request should have been sent
  expect(issueRequestCount).toBe(0);
});
