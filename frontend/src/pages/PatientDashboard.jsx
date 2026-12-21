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
  const [qrRecord, setQrRecord] = useState(null);
  const [showConsentSettings, setShowConsentSettings] = useState(false);
  const [consentConfirmation, setConsentConfirmation] = useState(null);

  // Clear wallet-specific UI state whenever the active account changes or the
  // wallet disconnects, so the prior account's data is never shown.
  useEffect(() => {
    setQrRecord(null);
  }, [publicKey]);

  const handleDeclineConsent = () => {
    setQrRecord(null);
    disconnect();
  };

  const handleRetry = () => {
    // Retry only refetches data; safe form state (e.g. open QR modal) is kept.
    refetch();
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
