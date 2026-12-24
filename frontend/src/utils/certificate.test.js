import { exportCertificate, getCertificateData, buildVerifyUrl, ALLOWED_EXPORT_FIELDS } from './certificate';

const mockDoc = { setFontSize: jest.fn(), text: jest.fn(), addImage: jest.fn(), save: jest.fn() };
const mockToDataURL = jest.fn().mockResolvedValue('data:image/png;base64,x');
jest.mock('jspdf', () => ({ jsPDF: jest.fn(() => mockDoc) }));
jest.mock('qrcode', () => ({ toDataURL: (...args) => mockToDataURL(...args) }));

const record = {
  token_id: 7n, patient: 'GPATIENT1234567890', issuer: 'GISSUER1234567890',
  vaccine_name: 'MMR', date_administered: '2024-01-15', dose_number: 1, dose_series: 2,
};

beforeEach(() => jest.clearAllMocks());

it('targets the patient record, not the issuer', async () => {
  await exportCertificate(record);
  expect(mockToDataURL.mock.calls[0][0]).toBe('http://localhost/verify?wallet=GPATIENT1234567890&token=7');
  expect(mockDoc.text.mock.calls.map(([t]) => t)).toContain('Dose: 1 of 2');
  expect(mockDoc.save).toHaveBeenCalledWith('VacciChain_MMR_2024-01-15.pdf');
});

it('does not export credentials or hidden state', async () => {
  await exportCertificate({ ...record, token: 'secret-jwt', api_key: 'secret-key', notes: 'secret-note' });
  expect(JSON.stringify([mockDoc.text.mock.calls, mockToDataURL.mock.calls])).not.toContain('secret');
});

it('handles legacy records and falls back to the known wallet', async () => {
  await exportCertificate({ token_id: 1, vaccine_name: 'Flu' });
  expect(mockDoc.addImage).not.toHaveBeenCalled();
  const { lines, verifyUrl } = getCertificateData({ token_id: 1 }, 'GWALLET');
  expect(lines.join()).not.toMatch(/undefined|null|Dose/);
  expect(verifyUrl).toContain('wallet=GWALLET&token=1');
});

it('exports only allowlisted fields and drops hidden or unexpected ones', async () => {
  const noisy = {
    ...record,
    issuer_wallet: 'GISSUER1234567890',
    internal_id: 'internal-123',
    metadata: { secret: 'hidden-metadata' },
    signature: 'sig-value',
    private_key: 'pk-value',
    email: 'patient@example.com',
    phone: '+15550000000',
    extra: 'unexpected-field',
  };
  const { lines, verifyUrl } = getCertificateData(noisy);
  const exported = JSON.stringify({ lines, verifyUrl });
  expect(exported).not.toMatch(/internal-123|hidden-metadata|sig-value|pk-value|patient@example\.com|15550000000|unexpected-field/);
  expect(exported).not.toContain('GISSUER1234567890');
  expect(ALLOWED_EXPORT_FIELDS).toEqual(
    expect.arrayContaining(['token_id', 'patient', 'vaccine_name', 'date_administered', 'dose_number', 'dose_series']),
  );
  expect(ALLOWED_EXPORT_FIELDS).not.toEqual(
    expect.arrayContaining(['token', 'api_key', 'notes', 'private_key', 'signature', 'metadata']),
  );

  await exportCertificate(noisy);
  const pdfContent = JSON.stringify([mockDoc.text.mock.calls, mockDoc.addImage.mock.calls, mockToDataURL.mock.calls]);
  expect(pdfContent).not.toMatch(/internal-123|hidden-metadata|sig-value|pk-value|patient@example\.com|15550000000|unexpected-field/);
});

it('uses only trusted verification URL origins', () => {
  const url = new URL(buildVerifyUrl('GPATIENT1234567890', 7));
  expect(['http://localhost', 'https://localhost']).toContain(url.origin);
  expect(url.pathname).toBe('/verify');
  expect(url.searchParams.get('wallet')).toBe('GPATIENT1234567890');
  expect(url.searchParams.get('token')).toBe('7');
});

it('rejects or sanitizes user-controlled hosts and malformed QR targets', async () => {
  const hostile = {
    ...record,
    verify_url: 'https://evil.example.com/verify?wallet=GPATIENT1234567890&token=7',
    verifyUrl: 'javascript:alert(1)',
    origin: 'https://attacker.test',
    host: 'evil.example.com',
  };
  const { verifyUrl } = getCertificateData(hostile);
  const parsed = new URL(verifyUrl);
  expect(parsed.origin).toBe('http://localhost');
  expect(verifyUrl).not.toMatch(/evil\.example\.com|attacker\.test|javascript:/i);

  await exportCertificate(hostile);
  const qrTarget = mockToDataURL.mock.calls[0][0];
  const qrUrl = new URL(qrTarget);
  expect(qrUrl.origin).toBe('http://localhost');
  expect(qrTarget).not.toMatch(/evil\.example\.com|attacker\.test|javascript:/i);

  // Malformed wallet/token inputs must not produce a broken or off-origin QR target
  const malformed = getCertificateData({ token_id: 'not-a-number', patient: 'bad wallet&host=evil.example.com' });
  const malformedUrl = new URL(malformed.verifyUrl);
  expect(malformedUrl.origin).toBe('http://localhost');
  expect(malformedUrl.searchParams.get('host')).toBeNull();
  expect(malformed.verifyUrl).not.toContain('evil.example.com');
});
