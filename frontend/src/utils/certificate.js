/** Trusted origins allowed to host the public verification page. */
const DEFAULT_TRUSTED_ORIGINS = ['https://verify.vaccichain.example'];

function getTrustedOrigins() {
  const configured = (import.meta.env?.VITE_VERIFY_ORIGINS ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  const candidates = configured.length > 0 ? configured : DEFAULT_TRUSTED_ORIGINS;
  const origins = new Set();
  for (const candidate of candidates) {
    try {
      const url = new URL(candidate);
      if (url.protocol === 'https:' || url.protocol === 'http:') origins.add(url.origin);
    } catch {
      // Ignore malformed configured origins.
    }
  }
  return origins;
}

/** Resolve a trusted origin, falling back to the current page only if it is allowlisted. */
function resolveTrustedOrigin(origin) {
  const trusted = getTrustedOrigins();
  const candidate = origin ?? (typeof window !== 'undefined' ? window.location.origin : undefined);
  if (!candidate) return null;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return trusted.has(url.origin) ? url.origin : null;
  } catch {
    return null;
  }
}

/** Link to the public verification page for a patient's record. */
export function buildVerifyUrl(wallet, tokenId, origin) {
  if (!wallet || tokenId == null) return null;
  const trustedOrigin = resolveTrustedOrigin(origin);
  if (!trustedOrigin) return null;
  const token = String(tokenId).trim();
  if (!/^\d+$/.test(token)) return null;
  const walletAddress = String(wallet).trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(walletAddress)) return null;
  const url = new URL('/verify', trustedOrigin);
  url.searchParams.set('wallet', walletAddress);
  url.searchParams.set('token', token);
  return url.toString();
}

const shorten = (address) => (address ? `${address.slice(0, 8)}...${address.slice(-4)}` : 'N/A');

/** Explicit allowlist of record fields that may appear on a certificate. */
const CERTIFICATE_FIELDS = Object.freeze([
  'vaccine_name',
  'date_administered',
  'issuer',
  'patient',
  'token_id',
  'dose_number',
  'dose_series',
]);

/** Copy only allowlisted fields, dropping anything else (secrets, notes, metadata). */
function pickCertificateFields(record) {
  const source = record && typeof record === 'object' ? record : {};
  const picked = {};
  for (const field of CERTIFICATE_FIELDS) {
    const value = source[field];
    if (value == null) continue;
    if (typeof value === 'string' || typeof value === 'number') picked[field] = value;
  }
  return picked;
}

/** Allowlisted certificate content: nothing else from the record reaches the PDF. */
export function getCertificateData(record, patientWallet) {
  const fields = pickCertificateFields(record);
  const patient = fields.patient ?? patientWallet;
  const lines = [
    `Vaccine: ${fields.vaccine_name ?? 'N/A'}`,
    `Date Administered: ${fields.date_administered ?? 'N/A'}`,
    `Issuer: ${shorten(fields.issuer)}`,
    `Patient Wallet: ${shorten(patient)}`,
    `Token ID: ${fields.token_id != null ? `#${fields.token_id}` : 'N/A'}`,
  ];
  if (fields.dose_number != null) {
    lines.push(`Dose: ${fields.dose_number}${fields.dose_series != null ? ` of ${fields.dose_series}` : ''}`);
  } else if (fields.dose_series != null) {
    lines.push(`Doses in series: ${fields.dose_series}`);
  }
  const safe = (value) => String(value ?? 'record').replace(/[^a-zA-Z0-9-]+/g, '_');
  return {
    fields,
    lines,
    verifyUrl: buildVerifyUrl(patient, fields.token_id),
    filename: `VacciChain_${safe(fields.vaccine_name)}_${safe(fields.date_administered)}.pdf`,
  };
}

export async function exportCertificate(record, patientWallet) {
  const [{ jsPDF }, QRCode] = await Promise.all([import('jspdf'), import('qrcode')]);
  const { lines, verifyUrl, filename } = getCertificateData(record, patientWallet);

  const doc = new jsPDF();
  doc.setFontSize(20);
  doc.text('VacciChain Vaccination Certificate', 105, 20, { align: 'center' });
  doc.setFontSize(12);
  lines.forEach((line, i) => doc.text(line, 20, 45 + i * 12, { maxWidth: 120 }));

  if (verifyUrl) {
    const toDataURL = QRCode.toDataURL ?? QRCode.default.toDataURL;
    doc.addImage(await toDataURL(verifyUrl, { width: 256, margin: 1 }), 'PNG', 150, 40, 40, 40);
    doc.setFontSize(8);
    doc.text('Scan to verify on-chain', 155, 84);
  }
  doc.save(filename);
}

/** Exposed for tests: the allowlisted fields and trusted origins used by the export. */
export const __certificateInternals = Object.freeze({
  CERTIFICATE_FIELDS,
  getTrustedOrigins,
  resolveTrustedOrigin,
});
