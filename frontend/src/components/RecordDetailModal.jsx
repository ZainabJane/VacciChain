import { useTranslation } from 'react-i18next';
import CopyButton from './CopyButton';
import Modal from './Modal';
import { formatDate } from '../i18n/formatters';

const STELLAR_EXPERT_BASE = 'https://stellar.expert/explorer/testnet/tx';

const row = { marginBottom: '1rem' };
const labelStyle = { fontSize: '0.75rem', color: '#64748b', marginBottom: '0.2rem' };
const valueStyle = { fontSize: '0.95rem', color: '#e2e8f0', wordBreak: 'break-all' };

const badgeBase = {
  display: 'inline-block',
  fontSize: '0.7rem',
  fontWeight: 600,
  padding: '0.15rem 0.5rem',
  borderRadius: 999,
  marginLeft: '0.5rem',
  verticalAlign: 'middle',
};

const VERIFIED_BADGE = { ...badgeBase, background: '#064e3b', color: '#6ee7b7' };
const UNVERIFIED_BADGE = { ...badgeBase, background: '#78350f', color: '#fcd34d' };
const STATUS_BADGES = {
  active: { ...badgeBase, background: '#064e3b', color: '#6ee7b7' },
  revoked: { ...badgeBase, background: '#7f1d1d', color: '#fca5a5' },
  corrected: { ...badgeBase, background: '#78350f', color: '#fcd34d' },
  missing: { ...badgeBase, background: '#334155', color: '#cbd5e1' },
};

function normalizeStatus(status) {
  const value = String(status || 'active').toLowerCase();
  return STATUS_BADGES[value] ? value : 'active';
}

function formatLocation(location) {
  if (!location) return null;
  if (typeof location === 'string') return location.trim() || null;
  const parts = [location.facility, location.city, location.region, location.country]
    .map((part) => (typeof part === 'string' ? part.trim() : ''))
    .filter(Boolean);
  return parts.length ? parts.join(', ') : null;
}

export default function RecordDetailModal({ record, onClose }) {
  const { t, i18n } = useTranslation();

  if (!record) return null;

  const explorerUrl = record.tx_hash ? `${STELLAR_EXPERT_BASE}/${record.tx_hash}` : null;
  const formattedDate = formatDate(record.date_administered, i18n.language, t('modal.invalidDate'));
  const status = normalizeStatus(record.status);
  const isActive = status === 'active';
  const issuerOrg = record.issuer_organization || record.issuer_name || null;
  const issuerOrgVerified = Boolean(record.issuer_organization_verified);
  const issuerLocation = formatLocation(record.issuer_location);
  const issuerLocationVerified = Boolean(record.issuer_location_verified);
  const history = Array.isArray(record.history) ? record.history : [];
=======

  return (
    <Modal
      isOpen={Boolean(record)}
      onClose={onClose}
      title={t('modal.title')}
      ariaLabel={t('modal.ariaLabel')}
      closeLabel={t('modal.close')}
    >
      <div style={row}>
        <p style={labelStyle}>{t('modal.status')}</p>
        <p style={valueStyle}>
          <span style={STATUS_BADGES[status]}>{t(`modal.statusValues.${status}`)}</span>
          {!isActive && (
            <span style={{ display: 'block', marginTop: '0.35rem', fontSize: '0.8rem', color: '#fca5a5' }}>
              {t('modal.inactiveNotice')}
            </span>
          )}
        </p>
      </div>

      <div style={row}>
        <p style={labelStyle}>{t('modal.vaccineName')}</p>
        <p style={valueStyle}>{record.vaccine_name}</p>
      </div>

      <div style={row}>
        <p style={labelStyle}>{t('modal.dateAdministered')}</p>
        <p style={valueStyle}>{formattedDate}</p>
      </div>

      <div style={row}>
        <p style={labelStyle}>{t('modal.tokenId')}</p>
        <p style={valueStyle}>
          #{record.token_id}
          <CopyButton text={String(record.token_id)} label={t('modal.tokenId')} />
        </p>
      </div>

      <div style={row}>
        <p style={labelStyle}>{t('modal.issuerOrganization')}</p>
        <p style={valueStyle}>
          {issuerOrg || t('modal.issuerOrganizationUnknown')}
          <span style={issuerOrgVerified ? VERIFIED_BADGE : UNVERIFIED_BADGE}>
            {issuerOrgVerified ? t('modal.verified') : t('modal.unverified')}
          </span>
        </p>
      </div>

      <div style={row}>
        <p style={labelStyle}>{t('modal.issuerLocation')}</p>
        <p style={valueStyle}>
          {issuerLocation || t('modal.issuerLocationUnknown')}
          <span style={issuerLocationVerified ? VERIFIED_BADGE : UNVERIFIED_BADGE}>
            {issuerLocationVerified ? t('modal.verified') : t('modal.unverified')}
          </span>
        </p>
      </div>

      <div style={row}>
        <p style={labelStyle}>{t('modal.issuerAddress')}</p>
        <p style={valueStyle}>
          {record.issuer}
          <CopyButton text={record.issuer} label={t('modal.issuerAddress')} />
        </p>
      </div>

      {record.tx_hash && (
        <div style={row}>
          <p style={labelStyle}>{t('modal.txHash')}</p>
          <p style={valueStyle}>
            {record.tx_hash}
            <CopyButton text={record.tx_hash} label={t('modal.txHash')} />
          </p>
        </div>
      )}

      {history.length > 0 && (
        <div style={row}>
          <p style={labelStyle}>{t('modal.history')}</p>
          <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {history.map((event, index) => {
              const eventStatus = normalizeStatus(event.status);
              const eventDate = formatDate(event.date, i18n.language, t('modal.invalidDate'));
              return (
                <li
                  key={`${event.tx_hash || event.date || 'event'}-${index}`}
                  style={{ padding: '0.5rem 0', borderBottom: '1px solid #1e293b' }}
                >
                  <span style={STATUS_BADGES[eventStatus]}>{t(`modal.statusValues.${eventStatus}`)}</span>
                  <span style={{ marginLeft: '0.5rem', fontSize: '0.85rem', color: '#e2e8f0' }}>{eventDate}</span>
                  {event.issuer && (
                    <span style={{ display: 'block', fontSize: '0.8rem', color: '#94a3b8', marginTop: '0.2rem' }}>
                      {t('modal.issuerLabel', { issuer: event.issuer })}
                    </span>
                  )}
                  {event.note && (
                    <span style={{ display: 'block', fontSize: '0.8rem', color: '#94a3b8', marginTop: '0.2rem' }}>
                      {event.note}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      )}

      <div style={{ marginTop: '1.5rem' }}>
        {explorerUrl ? (
          <a
            href={explorerUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{ display: 'inline-block', padding: '0.6rem 1.25rem', background: '#0ea5e9', color: '#fff', borderRadius: 8, textDecoration: 'none', fontSize: '0.9rem' }}
          >
            {t('modal.viewExplorer')}
          </a>
        ) : (
          <p style={{ color: '#475569', fontSize: '0.85rem' }}>{t('modal.noTxHash')}</p>
        )}
      </div>
    </Modal>
  );
}
