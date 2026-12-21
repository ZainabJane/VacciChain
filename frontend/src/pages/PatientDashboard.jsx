import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../hooks/useFreighter';
import { useVaccination } from '../hooks/useVaccination';
import { useConsent } from '../hooks/useConsent';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import NFTCard from '../components/NFTCard';
import RoleBadge from '../components/RoleBadge';
import NFTCardSkeleton from '../components/NFTCardSkeleton';
import EmptyState from '../components/EmptyState';
import RecordDetailModal from '../components/RecordDetailModal';
import CopyButton from '../components/CopyButton';
import QRCodeModal from '../components/QRCodeModal';
import ConsentScreen from '../components/ConsentScreen';
import { useToast } from '../hooks/useToast';
import { pageContainer, section } from '../layout.js';

const styles = {
  header: { borderLeft: '4px solid #0ea5e9', paddingLeft: '0.75rem', marginBottom: '1.5rem' },
  btn: { padding: '0.6rem 1.5rem', background: '#0ea5e9', color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer' },
  secondaryBtn: { padding: '0.5rem 1.1rem', background: 'transparent', color: '#0ea5e9', border: '1px solid #0ea5e9', borderRadius: 8, cursor: 'pointer' },
  privacySection: { border: '1px solid #1e293b', borderRadius: 10, padding: '1rem 1.25rem', marginBottom: '1.5rem', background: '#0f172a' },
  privacyHeader: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem', marginBottom: '0.5rem' },
  privacyTitle: { color: '#e2e8f0', margin: 0, fontSize: '1.05rem' },
  statusRow: { color: '#94a3b8', fontSize: '0.9rem', margin: '0.25rem 0' },
  statusValue: { color: '#e2e8f0', fontWeight: 600 },
  scopeList: { margin: '0.25rem 0 0', paddingLeft: '1.25rem', color: '#94a3b8', fontSize: '0.9rem' },
  confirmation: { color: '#4ade80', fontSize: '0.9rem', marginTop: '0.5rem' },
  exportSection: { border: '1px solid #1e293b', borderRadius: 10, padding: '1rem 1.25rem', marginBottom: '1.5rem', background: '#0f172a' },
  exportHeader: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem' },
  exportTitle: { color: '#e2e8f0', margin: 0, fontSize: '1.05rem' },
  exportHint: { color: '#94a3b8', fontSize: '0.85rem', margin: '0.25rem 0 0' },
  exportConfirm: { marginTop: '0.75rem', padding: '0.75rem', border: '1px solid #334155', borderRadius: 8, background: '#020617' },
  exportConfirmText: { color: '#e2e8f0', fontSize: '0.9rem', margin: '0 0 0.75rem' },
  exportActions: { display: 'flex', flexWrap: 'wrap', gap: '0.5rem' },
  exportError: { color: '#f87171', fontSize: '0.9rem', marginTop: '0.5rem' },
  exportSuccess: { color: '#4ade80', fontSize: '0.9rem', marginTop: '0.5rem' },
};

// Documented schema for the portable patient export (JSON).
const EXPORT_SCHEMA_VERSION = '1.0';
const EXPORT_SCHEMA_DOC = {
  version: EXPORT_SCHEMA_VERSION,
  description: 'Portable copy of the connected patient\'s authorized vaccination records.',
  fields: {
    schemaVersion: 'string — version of this export schema',
    exportedAt: 'string — ISO 8601 timestamp of export generation',
    wallet: 'string — the connected patient wallet address the data belongs to',
    recordCount: 'number — number of records included in this export',
    partial: 'boolean — true when only a subset of records could be retrieved',
    records: 'array — vaccination records; each entry contains token_id, vaccine name, date administered, issuer, and status as returned by the records API',
  },
  privacy: 'Contains only data authorized for the connected wallet. No other patient data is included.',
};

export default function PatientDashboard() {
  const { t } = useTranslation();
  const { publicKey, connect, disconnect } = useAuth();
  const { records, loading, error, refetch, page = 1, totalPages = 1, total = records.length, setPage } = useVaccination(publicKey);
  const { consented, giveConsent, loading: consentLoading } = useConsent();
  const { showToast } = useToast();
  const [qrRecord, setQrRecord] = useState(null);
  const [showConsentSettings, setShowConsentSettings] = useState(false);
  const [consentConfirmation, setConsentConfirmation] = useState(null);
  const [showExportConfirm, setShowExportConfirm] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(null);
  const [exportMessage, setExportMessage] = useState(null);

  // Clear wallet-specific UI state whenever the active account changes or the
  // wallet disconnects, so the prior account's data is never shown.
  useEffect(() => {
    setQrRecord(null);
    setShowExportConfirm(false);
    setExporting(false);
    setExportError(null);
    setExportMessage(null);
  }, [publicKey]);

  const handleDeclineConsent = () => {
    setQrRecord(null);
    disconnect();
  };

  const handleRetry = () => {
    // Retry only refetches data; safe form state (e.g. open QR modal) is kept.
    refetch();
  };

  const handleExport = async () => {
    if (exporting) return;
    setExportError(null);
    setExportMessage(null);

    // Unavailable data: never export while a request is in flight or failed.
    if (loading) {
      setExportError(t('patient.exportUnavailable', 'Records are still loading. Please try again shortly.'));
      return;
    }
    if (error) {
      setExportError(t('patient.exportUnavailable', 'Records are currently unavailable. Please retry loading before exporting.'));
      return;
    }

    setExporting(true);
    try {
      const payload = {
        schemaVersion: EXPORT_SCHEMA_VERSION,
        schema: EXPORT_SCHEMA_DOC,
        exportedAt: new Date().toISOString(),
        wallet: publicKey,
        recordCount: records.length,
        partial: Boolean(totalPages > 1),
        records: records.map((r) => ({ ...r })),
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `patient-export-${publicKey.slice(0, 8)}-${Date.now()}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);

      if (records.length === 0) {
        setExportMessage(t('patient.exportEmpty', 'No records were found. An empty export was downloaded.'));
        showToast(t('patient.exportEmpty', 'No records were found. An empty export was downloaded.'), 'info');
      } else if (totalPages > 1) {
        setExportMessage(t('patient.exportPartial', 'Only the currently loaded page of records was exported.'));
        showToast(t('patient.exportPartial', 'Only the currently loaded page of records was exported.'), 'info');
      } else {
        setExportMessage(t('patient.exportSuccess', 'Your records have been exported.'));
        showToast(t('patient.exportSuccess', 'Your records have been exported.'), 'success');
      }
    } catch (err) {
      setExportError(t('patient.exportFailed', 'Export failed. Please try again.'));
      showToast(t('patient.exportFailed', 'Export failed. Please try again.'), 'error');
    } finally {
      setExporting(false);
      setShowExportConfirm(false);
    }
  };

  // Treat a pending request as loading even if stale records exist, so a
  // stalled request is never mistaken for empty data.
  const isInitialLoading = loading && records.length === 0;
  const isRefreshing = loading && records.length > 0;
  const hasError = !loading && Boolean(error);
  const isEmpty = !loading && !error && records.length === 0;
  const isPartial = !loading && !error && records.length > 0;

  const handleConsentUpdate = async (nextConsent) => {
    try {
      if (nextConsent === false) {
        await revokeConsent();
        setConsentConfirmation(t('consent.revokedConfirmation', 'Your consent has been revoked. Records are no longer shared.'));
      } else {
        await giveConsent(nextConsent);
        setConsentConfirmation(t('consent.updatedConfirmation', 'Your consent settings have been updated.'));
      }
    } finally {
      // Always re-render from the authoritative API state.
      if (refreshConsent) await refreshConsent();
      setShowConsentSettings(false);
    }
  };

  if (!publicKey) {
    return (
      <div style={{ ...pageContainer, marginTop: '2rem', marginBottom: '2rem' }}>
        <p style={{ color: '#94a3b8', marginBottom: '1rem' }}>Connect your wallet to view records.</p>
        <button style={styles.btn} onClick={connect} aria-label="Connect Freighter wallet to view vaccination records">Connect Wallet</button>
      </div>
    );
  }

  if (consented === false && !showConsentSettings) {
    return (
      <div style={{ ...pageContainer, marginTop: '2rem', marginBottom: '2rem' }}>
        <ConsentScreen
          onAccept={giveConsent}
          onDecline={handleDeclineConsent}
          loading={consentLoading}
        />
      </div>
    );
  }

  return (
    <div style={{ ...pageContainer, marginTop: '2rem', marginBottom: '2rem' }}>
      <div style={styles.header}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.75rem', marginBottom: '0.25rem' }}>
          <h2 style={{ color: '#e2e8f0', margin: 0 }}>{t('patient.title')}</h2>
          <RoleBadge role="patient" />
        </div>
        {total > 0 && (
          <span style={{ color: '#64748b', fontSize: '0.85rem' }}>
            {t('patient.recordCount', { count: total })}
          </span>
        )}
      </div>
      <p style={{ color: '#64748b', fontSize: '0.85rem', marginBottom: '1.5rem', wordBreak: 'break-all' }}>
        Wallet: {publicKey}
        <CopyButton text={publicKey} label="wallet address" />
      </p>

      {isInitialLoading && (
        <div role="status" aria-live="polite" aria-busy="true">
          <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
            Loading records…
          </span>
          <NFTCardSkeleton count={3} />
        </div>
      )}

      {hasError && (
        <div role="alert" style={{ textAlign: 'center', padding: '2rem 0' }}>
          <p style={{ color: '#f87171', marginBottom: '0.75rem' }}>⚠️ {error}</p>
          <button style={styles.btn} onClick={handleRetry}>Retry</button>
        </div>
      )}

      {!isInitialLoading && !hasError && (
        <section style={styles.exportSection} aria-labelledby="export-heading">
          <div style={styles.exportHeader}>
            <div>
              <h3 id="export-heading" style={styles.exportTitle}>
                {t('patient.exportTitle', 'Export your data')}
              </h3>
              <p style={styles.exportHint}>
                {t('patient.exportHint', 'Download a portable JSON copy of your authorized records, including its schema.')}
              </p>
            </div>
            <button
              style={styles.secondaryBtn}
              onClick={() => { setExportError(null); setExportMessage(null); setShowExportConfirm(true); }}
              disabled={exporting || loading}
              aria-label={t('patient.exportButtonLabel', 'Export patient data')}
            >
              {exporting ? t('patient.exporting', 'Exporting…') : t('patient.exportButton', 'Export data')}
            </button>
          </div>

          {showExportConfirm && (
            <div style={styles.exportConfirm} role="dialog" aria-label={t('patient.exportConfirmTitle', 'Confirm data export')}>
              <p style={styles.exportConfirmText}>
                {t('patient.exportConfirmText', 'This will download a copy of your vaccination records to your device. Continue?')}
              </p>
              <div style={styles.exportActions}>
                <button style={styles.btn} onClick={handleExport} disabled={exporting}>
                  {exporting ? t('patient.exporting', 'Exporting…') : t('patient.exportConfirm', 'Confirm export')}
                </button>
                <button style={styles.secondaryBtn} onClick={() => setShowExportConfirm(false)} disabled={exporting}>
                  {t('common.cancel', 'Cancel')}
                </button>
              </div>
            </div>
          )}

          {exportError && (
            <p role="alert" style={styles.exportError}>{exportError}</p>
          )}
          {exportMessage && (
            <p role="status" style={styles.exportSuccess}>{exportMessage}</p>
          )}
        </section>
      )}

      {isEmpty && (
        <EmptyState
          title={t('patient.emptyTitle', 'No vaccination records yet')}
          description={t('patient.emptyDescription', 'Your records will appear here once they are issued. You can still export an empty copy.')}
        />
      )}

      {!loading && !error && records.map((r) => (
        <NFTCard
          key={r.token_id}
          record={r}
          patientWallet={publicKey}
          onShowQR={setQrRecord}
          disabled={isNetworkMismatch}
        />
      ))}

      {total > 0 && totalPages > 1 && (
        <nav aria-label="Vaccination records pagination" style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem' }}>
          <button style={styles.btn} onClick={() => setPage(page - 1)} disabled={loading || page <= 1}>Previous</button>
          <span aria-live="polite" style={{ color: '#94a3b8' }}>Page {page} of {totalPages}</span>
          <button style={styles.btn} onClick={() => setPage(page + 1)} disabled={loading || page >= totalPages}>Next</button>
        </nav>
      )}

      {qrRecord && (
        <QRCodeModal
          url={`${window.location.origin}/verify?wallet=${encodeURIComponent(publicKey)}&token=${encodeURIComponent(qrRecord.token_id)}`}
          onClose={() => setQrRecord(null)}
        />
      )}
    </div>
  );
}
