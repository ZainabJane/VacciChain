import { useTranslation } from 'react-i18next';
import CopyButton from './CopyButton';
import NFTCardSkeleton from './NFTCardSkeleton';
import { formatDate, formatNumber as formatCount } from '../i18n';
import { recordState } from '../utils/issuerRecord';

async function exportCertificate(record, locale, t) {
  const [{ jsPDF }, QRCode] = await Promise.all([
    import('jspdf'),
    import('qrcode'),
  ]);

  const verifyUrl = `${window.location.origin}/verify?wallet=${encodeURIComponent(record.patient ?? '')}&token=${encodeURIComponent(String(record.token_id ?? ''))}`;
  const qrDataUrl = await QRCode.toDataURL(verifyUrl, { width: 128, margin: 1 });

  const doc = new jsPDF();
  doc.setFontSize(20);
  doc.text('VacciChain Vaccination Certificate', 105, 20, { align: 'center' });

  const formattedDate = formatDate(record.date_administered, locale, t('nftCard.invalidDate', 'Date unavailable'));

  doc.setFontSize(12);
  doc.text(`Vaccine: ${record.vaccine_name ?? 'N/A'}`, 20, 45);
  doc.text(`Date Administered: ${formattedDate}`, 20, 57);
  doc.text(`Issuer: ${record.issuer ? record.issuer.slice(0, 8) + '…' + record.issuer.slice(-4) : 'N/A'}`, 20, 69);
  doc.text(`Wallet: ${record.patient ? record.patient.slice(0, 8) + '…' + record.patient.slice(-4) : 'N/A'}`, 20, 81);
  doc.text(`Token ID: #${record.token_id ?? 'N/A'}`, 20, 93);

  if (record.dose_number != null || record.dose_series != null) {
    doc.setFontSize(12);
    const doseText = record.dose_series != null
      ? `Dose: ${record.dose_number ?? 'N/A'}/${record.dose_series}`
      : `Dose: ${record.dose_number ?? 'N/A'}`;
    doc.text(doseText, 20, 105);
  }

  doc.addImage(qrDataUrl, 'PNG', 150, 40, 40, 40);
  doc.setFontSize(8);
  doc.text('Scan to verify on-chain', 155, 84);

  const safeName = (record.vaccine_name ?? 'vaccination').replace(/\s+/g, '_');
  const datePart = record.date_administered ?? 'unknown';
  doc.save(`VacciChain_${safeName}_${datePart}.pdf`);
}

export default function NFTCard({ record, patientWallet, onClick, loading = false }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;

  if (loading) return <NFTCardSkeleton count={1} />;

  const state = recordState(record);
  const formattedDate = formatDate(
    record.date_administered,
    locale,
    t('nftCard.invalidDate', 'Date unavailable'),
  );

  return (
    <div
      data-testid="nft-card"
      aria-label={`Vaccination record: ${record.vaccine_name}`}
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onClick?.()}
      style={{
        background: '#1e293b',
        border: '1px solid #334155',
        borderRadius: 12,
        padding: '1.25rem',
        marginBottom: '1rem',
        cursor: 'pointer',
        transition: 'border-color 0.15s',
        width: '100%',
        boxSizing: 'border-box',
        minWidth: 0,
      }}
      onMouseEnter={(e) => (e.currentTarget.style.borderColor = '#38bdf8')}
      onMouseLeave={(e) => (e.currentTarget.style.borderColor = '#334155')}
    >
      <p><strong>{t('recordState.' + state)}</strong></p>
      {record.replaced_by != null && <p>{t('recordState.successor', { id: record.replaced_by })}</p>}
      {record.replaces != null && <p>{t('recordState.prior', { id: record.replaces })}</p>}
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
        <span style={{ fontSize: '1.1rem', fontWeight: 600, color: '#38bdf8', minWidth: 0, wordBreak: 'break-word' }}>
          💉 {record.vaccine_name}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          {record.dose_number == null && record.dose_series != null && (
            <span style={{ fontSize: '0.72rem', color: '#93c5fd' }}>{record.dose_series}-dose series</span>
          )}
          {record.dose_number != null && (
            <span
              role="img"
              aria-label={
                record.dose_series != null
                  ? t('nftCard.doseOfSeries', {
                      dose: formatCount(record.dose_number, locale),
                      series: formatCount(record.dose_series, locale),
                      defaultValue: 'Dose {{dose}} of {{series}}',
                    })
                  : t('nftCard.dose', {
                      dose: formatCount(record.dose_number, locale),
                      defaultValue: 'Dose {{dose}}',
                    })
              }
              style={{
                fontSize: '0.72rem',
                fontWeight: 600,
                padding: '0.15rem 0.5rem',
                borderRadius: 99,
                background: record.dose_series != null && record.dose_number >= record.dose_series
                  ? '#166534'
                  : '#1e3a5f',
                color: record.dose_series != null && record.dose_number >= record.dose_series
                  ? '#86efac'
                  : '#93c5fd',
                whiteSpace: 'nowrap',
              }}
            >
              {record.dose_series != null
                ? t('nftCard.doseCount', {
                    dose: formatCount(record.dose_number, locale),
                    series: formatCount(record.dose_series, locale),
                    defaultValue: '{{dose}}/{{series}} doses',
                  })
                : t('nftCard.dose', {
                    dose: formatCount(record.dose_number, locale),
                    defaultValue: 'Dose {{dose}}',
                  })}
            </span>
          )}
          <span style={{ fontSize: '0.75rem', color: '#94a3b8', display: 'inline-flex', alignItems: 'center' }} aria-label={t('nftCard.tokenId', { id: formatCount(record.token_id, locale), defaultValue: 'Token ID {{id}}' })}>
            #{formatCount(record.token_id, locale)}
            <CopyButton text={String(record.token_id)} label="token ID" />
          </span>
        </div>
      </div>
      <p style={{ color: 'var(--text-muted)', marginTop: '0.5rem', fontSize: '0.9rem' }}>
        {t('nftCard.date', { date: formattedDate, defaultValue: 'Date: {{date}}' })}
      </p>
      <p style={{ color: '#94a3b8', fontSize: '0.8rem', marginTop: '0.25rem' }}>
        Issuer: {record.issuer?.slice(0, 8)}…{record.issuer?.slice(-4)}
      </p>
      <button
        disabled={state !== 'active'}
        aria-label={`Export certificate for ${record.vaccine_name}`}
        onClick={(e) => { e.stopPropagation(); exportCertificate(record, locale, t); }}
        style={{
          marginTop: '0.75rem',
          padding: '0.35rem 0.85rem',
          fontSize: '0.8rem',
          background: 'transparent',
          border: '1px solid #38bdf8',
          borderRadius: 6,
          color: '#38bdf8',
          cursor: 'pointer',
        }}
      >
        📄 {t('exportCertificate', 'Export Certificate')}
      </button>
    </div>
  );
}
