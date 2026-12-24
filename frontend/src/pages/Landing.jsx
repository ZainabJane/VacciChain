import { useTranslation } from 'react-i18next';
import { useAuth } from '../hooks/useFreighter';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { pageContainer } from '../layout.js';
import { isDemoMode } from '../config/demo.js';

const styles = {
  title: { fontSize: '3rem', fontWeight: 700, color: 'var(--accent)', marginBottom: '1rem' },
  sub: { color: 'var(--text-muted)', fontSize: '1.1rem', marginBottom: '2rem' },
  btn: { padding: '0.75rem 2rem', background: 'var(--btn-primary)', color: '#fff', border: 'none', borderRadius: 8, fontSize: '1rem' },
  info: { marginTop: '1rem', color: 'var(--text-muted)', fontSize: '0.9rem' },
  demoBanner: {
    margin: '0 auto 1.5rem',
    maxWidth: 640,
    padding: '0.75rem 1rem',
    border: '2px solid #f59e0b',
    borderRadius: 8,
    background: 'rgba(245, 158, 11, 0.12)',
    color: '#fbbf24',
    fontSize: '0.9rem',
    textAlign: 'left',
  },
};

export default function Landing() {
  const { t } = useTranslation();
  const { publicKey, connect, disconnect } = useAuth();
  const demo = isDemoMode();
  useDocumentTitle(demo ? 'VacciChain — Testnet Demo' : 'VacciChain — Home');

  return (
    <div style={{ ...pageContainer, textAlign: 'center' }}>
      {demo && (
        <div style={styles.demoBanner} role="alert" aria-label="Testnet demo environment notice">
          <strong>TESTNET DEMO — NOT PRODUCTION</strong>
          <div>
            This environment runs on the Stellar test network with isolated test credentials. All records are
            resettable demonstration data and may be wiped at any time. Do not enter real medical or patient data.
          </div>
        </div>
      )}
      <h1 style={styles.title}>💉 VacciChain</h1>
      <p style={styles.sub}>{t('landing.subtitle')}</p>
      {publicKey ? (
        <>
          <p style={{ color: '#4ade80', marginBottom: '1rem' }}>
            {t('landing.connected', { address: `${publicKey.slice(0, 8)}…${publicKey.slice(-4)}` })}
          </p>
          <button style={{ ...styles.btn, background: '#475569' }} onClick={disconnect} aria-label="Disconnect Freighter wallet">
            Disconnect
          </button>
        </>
      ) : (
        <button style={styles.btn} onClick={connect} aria-label="Connect Freighter wallet">
          Connect Freighter Wallet
        </button>
      )}
      <p style={styles.info}>{t('landing.requiresFreighter')}</p>
    </div>
  );
}
