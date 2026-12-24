import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../hooks/useFreighter';
import { useVaccination } from '../hooks/useVaccination';
import { useConsent } from '../hooks/useConsent';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { apiFetch } from '../api';
import NFTCard from '../components/NFTCard';
import RoleBadge from '../components/RoleBadge';
import NFTCardSkeleton from '../components/NFTCardSkeleton';
import EmptyState from '../components/EmptyState';
import CopyButton from '../components/CopyButton';
import RecordDetailModal from '../components/RecordDetailModal';

import QRCodeModal from '../components/QRCodeModal';
import ConsentScreen from '../components/ConsentScreen';
import DemoBanner from '../components/DemoBanner';
import { useToast } from '../hooks/useToast';
import { pageContainer, section } from '../layout.js';

// Statuses that must never be presented as an active vaccination record.
const INACTIVE_STATUSES = new Set(['revoked', 'corrected', 'missing', 'superseded', 'invalid']);

const STATUS_LABELS = {
  active: 'Active',
  valid: 'Active',
  verified: 'Active',
  revoked: 'Revoked',
  corrected: 'Corrected',
  missing: 'Missing',
  superseded: 'Superseded',
  invalid: 'Invalid',
};

function normalizeStatus(record) {
  const raw = String(record?.status ?? record?.record_status ?? '').trim().toLowerCase();
  if (!raw) return 'active';
  return raw;
}

function isActiveStatus(status) {
  return !INACTIVE_STATUSES.has(status);
}

function toTimestamp(value) {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  const time = date.getTime();
  return Number.isNaN(time) ? null : time;
}

function formatEventDate(value) {
  const time = toTimestamp(value);
  if (time === null) return 'Date unavailable';
  try {
    return new Date(time).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  } catch {
    return new Date(time).toISOString().slice(0, 10);
  }
}

// Build a chronological list of vaccination and revocation events. Ordering is
// stable: events are sorted by timestamp (missing dates last), then by a
// deterministic tie-breaker so repeated renders never reshuffle entries.
function buildTimeline(records) {
  const events = [];
  (records || []).forEach((record, index) => {
    const tokenId = record?.token_id ?? record?.id ?? `record-${index}`;
    const issuer = record?.issuer ?? record?.issuer_name ?? record?.provider ?? 'Unknown issuer';
    const status = normalizeStatus(record);
    const vaccine = record?.vaccine_name ?? record?.vaccine ?? record?.name ?? 'Vaccination record';
    const issuedAt = record?.issued_at ?? record?.date ?? record?.vaccination_date ?? record?.created_at ?? null;

    events.push({
      key: `vaccination-${tokenId}`,
      type: 'vaccination',
      tokenId,
      vaccine,
      issuer,
      date: issuedAt,
      timestamp: toTimestamp(issuedAt),
      status,
      active: isActiveStatus(status),
      record,
    });

    const revokedAt = record?.revoked_at ?? record?.revocation_date ?? null;
    const isRevoked = status === 'revoked' || Boolean(revokedAt);
    if (isRevoked) {
      events.push({
        key: `revocation-${tokenId}`,
        type: 'revocation',
        tokenId,
        vaccine,
        issuer: record?.revoked_by ?? record?.revocation_issuer ?? issuer,
        date: revokedAt,
        timestamp: toTimestamp(revokedAt),
        status: 'revoked',
        active: false,
        record,
      });
    }
  });

  return events.sort((a, b) => {
    if (a.timestamp === null && b.timestamp === null) {
      return a.key.localeCompare(b.key);
    }
    if (a.timestamp === null) return 1;
    if (b.timestamp === null) return -1;
    if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
    return a.key.localeCompare(b.key);
  });
}
=======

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
  accessSection: { border: '1px solid #1e293b', borderRadius: 10, padding: '1rem 1.25rem', marginTop: '1.5rem', background: '#0f172a' },
  accessTitle: { color: '#e2e8f0', margin: '0 0 0.5rem', fontSize: '1.05rem' },
  accessNotice: { color: '#94a3b8', fontSize: '0.85rem', margin: '0 0 0.75rem', lineHeight: 1.5 },
  accessTable: { width: '100%', borderCollapse: 'collapse', fontSize: '0.9rem' },
  accessTh: { textAlign: 'left', color: '#94a3b8', fontWeight: 600, padding: '0.5rem 0.75rem 0.5rem 0', borderBottom: '1px solid #1e293b' },
  accessTd: { color: '#e2e8f0', padding: '0.5rem 0.75rem 0.5rem 0', borderBottom: '1px solid #1e293b', verticalAlign: 'top' },
  accessEmpty: { color: '#94a3b8', fontSize: '0.9rem', margin: '0.5rem 0 0' },
  accessError: { color: '#f87171', fontSize: '0.9rem', margin: '0.5rem 0 0' },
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
  timelineSection: { marginTop: '2rem' },
  timelineHeading: { color: '#e2e8f0', fontSize: '1.1rem', marginBottom: '0.75rem' },
  timelineList: { listStyle: 'none', margin: 0, padding: 0, borderLeft: '2px solid #1e293b' },
  timelineItem: { position: 'relative', padding: '0 0 1.25rem 1.25rem' },
  timelineDot: { position: 'absolute', left: -7, top: 4, width: 12, height: 12, borderRadius: '50%', background: '#0ea5e9' },
  timelineDotInactive: { position: 'absolute', left: -7, top: 4, width: 12, height: 12, borderRadius: '50%', background: '#f87171' },
  timelineCard: { border: '1px solid #1e293b', borderRadius: 10, padding: '0.75rem 1rem', background: '#0f172a' },
  timelineTitle: { color: '#e2e8f0', margin: '0 0 0.25rem', fontSize: '0.95rem', fontWeight: 600 },
  timelineMeta: { color: '#94a3b8', fontSize: '0.85rem', margin: '0.15rem 0' },
  timelineStatus: { display: 'inline-block', marginTop: '0.35rem', padding: '0.1rem 0.5rem', borderRadius: 999, fontSize: '0.75rem', fontWeight: 600 },
  statusActive: { background: '#14532d', color: '#4ade80' },
  statusInactive: { background: '#7f1d1d', color: '#fca5a5' },
};

export default function PatientDashboard() {
  const { t } = useTranslation();
  const { publicKey, connect, disconnect } = useAuth();
  const { records, loading, error, refetch, page = 1, totalPages = 1, total = records.length, setPage } = useVaccination(publicKey);
  const { consented, giveConsent, loading: consentLoading } = useConsent();
  const { showToast } = useToast();
  const { consented, giveConsent, revokeConsent, refreshConsent, loading: consentLoading } = useConsent();
  const [qrRecord, setQrRecord] = useState(null);
  const [showConsentSettings, setShowConsentSettings] = useState(false);
  const [consentConfirmation, setConsentConfirmation] = useState(null);
  const [accessEvents, setAccessEvents] = useState([]);
  const [accessLoading, setAccessLoading] = useState(false);
  const [accessError, setAccessError] = useState(null);
  const [showExportConfirm, setShowExportConfirm] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(null);
  const [exportMessage, setExportMessage] = useState(null);

  // Clear wallet-specific UI state whenever the active account changes or the
  // wallet disconnects, so the prior account's data is never shown.
  useEffect(() => {
    setQrRecord(null);
    setAccessEvents([]);
    setAccessError(null);
    setShowExportConfirm(false);
    setExporting(false);
    setExportError(null);
    setExportMessage(null);
  }, [publicKey]);

  const loadAccessHistory = useCallback(async () => {
    if (!publicKey) return;
    setAccessLoading(true);
    setAccessError(null);
    try {
      const data = await apiFetch(
        `/patients/${encodeURIComponent(publicKey)}/access-history`,
      );
      const events = Array.isArray(data) ? data : data?.events || [];
      setAccessEvents(events);
    } catch (err) {
      setAccessError(err?.message || t('accessHistory.loadError', 'Unable to load access history.'));
    } finally {
      setAccessLoading(false);
    }
  }, [publicKey, t]);

  useEffect(() => {
    loadAccessHistory();
  }, [loadAccessHistory]);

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
  const timelineEvents = buildTimeline(records);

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
      <DemoBanner />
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
      <p style={{ color: '#64748b', fontSize: '0.85rem', marginBottom: '1.5rem' }}>
        {t('patient.walletConnected', 'Wallet connected')}
      </p>

      <p>{t('recordState.help')}</p>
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
          url={`${window.location.origin}/verify?token=${encodeURIComponent(qrRecord.token_id)}`}
          onClose={() => setQrRecord(null)}
        />
      )}

      <section style={styles.accessSection} aria-labelledby="access-history-heading">
        <h3 id="access-history-heading" style={styles.accessTitle}>
          {t('accessHistory.title', 'Data access history')}
        </h3>
        <p style={styles.accessNotice} role="note">
          {t(
            'accessHistory.limitationNotice',
            'This history lists authorized access to off-chain record data where it is technically recorded. Public blockchain queries cannot be attributed to an individual verifier, so on-chain reads are not shown here.',
          )}
        </p>

        {accessLoading && (
          <p role="status" aria-live="polite" style={styles.accessEmpty}>
            {t('accessHistory.loading', 'Loading access history…')}
          </p>
        )}

        {!accessLoading && accessError && (
          <div role="alert">
            <p style={styles.accessError}>⚠️ {accessError}</p>
            <button style={styles.secondaryBtn} onClick={loadAccessHistory}>
              {t('accessHistory.retry', 'Retry')}
            </button>
          </div>
        )}

        {!accessLoading && !accessError && accessEvents.length === 0 && (
          <p style={styles.accessEmpty}>
            {t('accessHistory.empty', 'No recorded access to your off-chain record data yet.')}
          </p>
        )}

        {!accessLoading && !accessError && accessEvents.length > 0 && (
          <div style={{ overflowX: 'auto' }}>
            <table style={styles.accessTable}>
              <caption style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
                {t('accessHistory.tableCaption', 'Recorded access to your off-chain record data')}
              </caption>
              <thead>
                <tr>
                  <th scope="col" style={styles.accessTh}>{t('accessHistory.purpose', 'Purpose')}</th>
                  <th scope="col" style={styles.accessTh}>{t('accessHistory.actorCategory', 'Actor category')}</th>
                  <th scope="col" style={styles.accessTh}>{t('accessHistory.time', 'Time')}</th>
                  <th scope="col" style={styles.accessTh}>{t('accessHistory.source', 'Source')}</th>
                </tr>
              </thead>
              <tbody>
                {accessEvents.map((ev, idx) => (
                  <tr key={ev.id ?? `${ev.timestamp ?? ''}-${idx}`}>
                    <td style={styles.accessTd}>{ev.purpose || t('accessHistory.unknown', 'Unknown')}</td>
                    <td style={styles.accessTd}>{ev.actor_category || ev.actorCategory || t('accessHistory.unknown', 'Unknown')}</td>
                    <td style={styles.accessTd}>
                      {ev.timestamp ? new Date(ev.timestamp).toLocaleString() : t('accessHistory.unknown', 'Unknown')}
                    </td>
                    <td style={styles.accessTd}>{ev.source || t('accessHistory.unknown', 'Unknown')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {!loading && !error && timelineEvents.length > 0 && (
        <section style={styles.timelineSection} aria-labelledby="record-history-heading">
          <h3 id="record-history-heading" style={styles.timelineHeading}>
            {t('patient.historyTitle', 'Record history')}
          </h3>
          <ol style={styles.timelineList} aria-label={t('patient.historyLabel', 'Chronological vaccination and revocation events')}>
            {timelineEvents.map((event) => {
              const statusLabel = STATUS_LABELS[event.status] || event.status;
              const isActive = event.active;
              const eventLabel = event.type === 'revocation'
                ? t('patient.eventRevocation', 'Revocation')
                : t('patient.eventVaccination', 'Vaccination');
              return (
                <li key={event.key} style={styles.timelineItem}>
                  <span style={isActive ? styles.timelineDot : styles.timelineDotInactive} aria-hidden="true" />
                  <div style={styles.timelineCard}>
                    <p style={styles.timelineTitle}>
                      {eventLabel}: {event.vaccine}
                    </p>
                    <p style={styles.timelineMeta}>
                      {t('patient.eventIssuer', 'Issuer')}: {event.issuer}
                    </p>
                    <p style={styles.timelineMeta}>
                      {t('patient.eventDate', 'Date')}: {formatEventDate(event.date)}
                    </p>
                    <span
                      style={{ ...styles.timelineStatus, ...(isActive ? styles.statusActive : styles.statusInactive) }}
                      aria-label={`${t('patient.eventStatus', 'Current status')}: ${statusLabel}${isActive ? '' : ` (${t('patient.notActive', 'not active')})`}`}
                    >
                      {statusLabel}
                    </span>
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      )}
    </div>
  );
}
