import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

const overlay = { position: 'fixed', inset: 0, zIndex: 1000, display: 'grid', placeItems: 'center', background: '#000a' };
const box = { background: '#1e293b', color: 'white', padding: '1rem', maxWidth: '90vw', maxHeight: '90vh', overflow: 'auto', overflowWrap: 'anywhere' };

const row = { display: 'flex', justifyContent: 'space-between', margin: '0.4rem 0', fontSize: '0.9rem' };
const btnRow = { display: 'flex', gap: '0.75rem', marginTop: '1.5rem' };
const btnConfirm = { flex: 1, padding: '0.7rem', background: '#0ea5e9', color: '#fff', border: 'none', borderRadius: 8, fontSize: '1rem', cursor: 'pointer' };
const btnCancel = { flex: 1, padding: '0.7rem', background: 'transparent', color: '#94a3b8', border: '1px solid #334155', borderRadius: 8, fontSize: '1rem', cursor: 'pointer' };
const mismatchBox = { marginTop: '1rem', padding: '0.75rem 1rem', background: '#451a03', border: '1px solid #b45309', borderRadius: 8, color: '#fcd34d', fontSize: '0.85rem' };
const demoBox = { marginTop: '1rem', padding: '0.75rem 1rem', background: '#1e1b4b', border: '1px solid #6366f1', borderRadius: 8, color: '#c7d2fe', fontSize: '0.85rem' };
const ackRow = { display: 'flex', alignItems: 'flex-start', gap: '0.5rem', marginTop: '0.75rem', fontSize: '0.85rem', color: '#e0e7ff' };

function getFocusableElements(root) {
  if (!root) return [];
  const selectors = 'a[href],button:not([disabled]),textarea, input, select, [tabindex]:not([tabindex="-1"])';
  return Array.from(root.querySelectorAll(selectors)).filter((el) => el.offsetParent !== null);
}

export default function ConfirmMintDialog({ record, onConfirm, onCancel, isSubmitting = false,
  networkMismatch, walletNetwork, configuredNetwork }) {
  const { t } = useTranslation();
  const overlayRef = useRef(null);
  const boxRef = useRef(null);
  const previousActive = useRef(null);
  const submittingRef = useRef(isSubmitting);
  const [demoAcknowledged, setDemoAcknowledged] = useState(false);
  const confirmDisabled = isSubmitting || (isDemo && !demoAcknowledged);

  useEffect(() => {
    submittingRef.current = isSubmitting;
  }, [isSubmitting]);

  const handleConfirm = () => {
    if (networkMismatch || submittingRef.current) return;
    submittingRef.current = true;
    onConfirm();
  };

  useEffect(() => {
    previousActive.current = document.activeElement;
    boxRef.current.querySelector("button:last-child")?.focus();
    const focusable = getFocusableElements(boxRef.current);
    if (!boxRef.current.contains(document.activeElement)) (focusable[0] || boxRef.current).focus();

    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (!submittingRef.current) onCancel();
        return;
      }
      if (e.key === 'Tab') {
        const nodes = getFocusableElements(boxRef.current);
        if (nodes.length === 0) {
          e.preventDefault();
          return;
        }
        const idx = nodes.indexOf(document.activeElement);
        if (e.shiftKey) {
          if (idx === 0 || document.activeElement === boxRef.current) {
            nodes[nodes.length - 1].focus();
            e.preventDefault();
          }
        } else {
          if (idx === nodes.length - 1) {
            nodes[0].focus();
            e.preventDefault();
          }
        }
      }
    };

    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      previousActive.current?.focus?.();
    };
  }, [onCancel]);

  return (
    <div ref={overlayRef} style={overlay} role="dialog" aria-modal="true" aria-labelledby="dialog-title" onClick={(e) => e.target === overlayRef.current && !isSubmitting && onCancel()}>
      <div style={box} ref={boxRef} tabIndex={-1}>
        <h3 id="dialog-title" style={{ marginBottom: '1rem', color: '#f1f5f9' }}>{t('issuer.confirmTitle', 'Confirm Vaccination Mint')}</h3>
        <p style={{ color: '#94a3b8', fontSize: '0.85rem', marginBottom: '1rem' }}>
          {t('issuer.canonical')}
        </p>
        {isDemo && (
          <div style={demoBox} role="note" aria-label="Demo environment notice">
            <strong>Demo / testnet only.</strong> This record is simulated test data, not a production healthcare record. Demo data may be reset or deleted without notice.
          </div>
        )}
        <div style={{ background: '#0f172a', borderRadius: 8, padding: '0.75rem 1rem' }}>
          <div style={row}><span style={{ color: '#64748b' }}>{t('issuer.patientAddress', 'Patient')}</span><span style={{ wordBreak: 'break-all', maxWidth: '60%', textAlign: 'right' }}>{record.patient_address}</span></div>
          <div style={row}><span style={{ color: '#64748b' }}>{t('issuer.vaccineName', 'Vaccine')}</span><span>{record.vaccine_name}</span></div>
          <div style={row}><span style={{ color: '#64748b' }}>{t('issuer.dateAdministered', 'Date')}</span><span>{record.date_administered}</span></div>
          <div style={row}><span>{t('issuer.dose')}</span><span>{record.dose_number ?? 1}</span></div>
          {record.dose_series != null && <div style={row}><span>{t('issuer.series')}</span><span>{record.dose_series}</span></div>}
        </div>
        {networkMismatch && (
          <div style={mismatchBox} role="alert">
            <strong>Network mismatch.</strong> Your wallet is on {walletNetwork || 'an unknown network'}, but this app is configured for {configuredNetwork || 'a different network'}. Switch your wallet to {configuredNetwork || 'the configured network'} and try again.
          </div>
        )}
        {isDemo && (
          <label style={ackRow}>
            <input
              type="checkbox"
              checked={demoAcknowledged}
              onChange={(e) => setDemoAcknowledged(e.target.checked)}
              disabled={isSubmitting}
            />
            <span>I understand this is simulated testnet demo data that can be reset.</span>
          </label>
        )}
        <div style={btnRow}>
          <button style={btnCancel} onClick={onCancel} disabled={isSubmitting}>{t('issuer.cancel', 'Cancel')}</button>
          <button
            style={{ ...btnConfirm, opacity: confirmDisabled ? 0.6 : 1, cursor: confirmDisabled ? 'not-allowed' : 'pointer' }}
            onClick={handleConfirm}
            disabled={isSubmitting || networkMismatch}
            aria-busy={isSubmitting}
          >
            {isSubmitting ? t('issuer.submitting', 'Minting…') : t('issuer.confirmMint', 'Confirm & Mint')}
          </button>
        </div>
      </div>
    </div>
  );
}
