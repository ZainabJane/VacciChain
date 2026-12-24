import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../hooks/useFreighter';
import { useVaccination } from '../hooks/useVaccination';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import ConfirmMintDialog from '../components/ConfirmMintDialog';
import CopyButton from '../components/CopyButton';
import RoleBadge from '../components/RoleBadge';
import { prepareRecord } from '../utils/issuerRecord';
import { countEvent } from '../utils/productAnalytics';
import { pageContainerNarrow } from '../layout.js';

const styles = {
  form: { display: 'flex', flexDirection: 'column', gap: '1rem' },
  input: { padding: '0.6rem 0.75rem', background: '#1e293b', border: '1px solid #334155', borderRadius: 8, color: '#e2e8f0', fontSize: '1rem', width: '100%', boxSizing: 'border-box' },
  inputError: { padding: '0.6rem 0.75rem', background: '#1e293b', border: '1px solid #f87171', borderRadius: 8, color: '#e2e8f0', fontSize: '1rem', width: '100%', boxSizing: 'border-box' },
  btn: { padding: '0.7rem', background: '#0ea5e9', color: '#fff', border: 'none', borderRadius: 8, fontSize: '1rem', width: '100%', touchAction: 'manipulation' },
  btnDisabled: { padding: '0.7rem', background: '#334155', color: '#64748b', border: 'none', borderRadius: 8, fontSize: '1rem', cursor: 'not-allowed', width: '100%' },
  label: { color: '#94a3b8', fontSize: '0.85rem', marginBottom: '0.25rem' },
  fieldError: { color: '#f87171', fontSize: '0.78rem', marginTop: '0.25rem' },
  statusBadge: { display: 'inline-flex', alignItems: 'center', gap: '0.5rem', padding: '0.5rem 0.75rem', borderRadius: 6, fontSize: '0.85rem', marginBottom: '1rem' },
  authorized: { background: '#065f46', color: '#10b981', border: '1px solid #10b981' },
  unauthorized: { background: '#7f1d1d', color: '#f87171', border: '1px solid #f87171' },
  warning: { background: '#78350f', color: '#f59e0b', padding: '0.75rem', borderRadius: 8, marginBottom: '1rem', fontSize: '0.9rem' },
  demoBanner: { background: '#1e3a5f', color: '#bae6fd', border: '1px solid #0ea5e9', padding: '0.75rem', borderRadius: 8, marginBottom: '1rem', fontSize: '0.9rem' },
};

const today = () => new Date().toISOString().split('T')[0];
const FORM_KEY = 'issuer_form_draft';
const EMPTY_FORM = { patient_address: '', vaccine_name: '', date_administered: '', dose_number: '', dose_series: '' };
const DRAFT_FIELDS = ['vaccine_name', 'date_administered'];

const readDraft = () => {
  try {
    const saved = sessionStorage.getItem(FORM_KEY);
    if (!saved) return EMPTY_FORM;
    const parsed = JSON.parse(saved);
    const draft = { ...EMPTY_FORM };
    for (const key of DRAFT_FIELDS) {
      if (typeof parsed?.[key] === 'string') draft[key] = parsed[key];
    }
    return draft;
  } catch {
    return EMPTY_FORM;
  }
};

const writeDraft = (form) => {
  try {
    const draft = {};
    for (const key of DRAFT_FIELDS) draft[key] = form[key] ?? '';
    sessionStorage.setItem(FORM_KEY, JSON.stringify(draft));
  } catch {
    // Persistence is best-effort; ignore storage failures.
  }
};

const clearDraft = () => {
  try {
    sessionStorage.removeItem(FORM_KEY);
  } catch {
    // ignore storage failures
  }
};

const EXPLORER_BASE = {
  testnet: 'https://stellar.expert/explorer/testnet',
  mainnet: 'https://stellar.expert/explorer/public',
};

const TX_HASH_RE = /^[0-9a-fA-F]{64}$/;

const getExplorerUrl = (network, transactionHash) => {
  if (!transactionHash || !TX_HASH_RE.test(transactionHash)) return null;
  const base = EXPLORER_BASE[network];
  if (!base) return null;
  return `${base}/tx/${transactionHash}`;
};

const SUPPORT_URL = 'https://github.com/ZainabJane/VacciChain/blob/main/docs/support.md';

export default function IssuerDashboard() {
  const { t } = useTranslation();
  const { publicKey, role, connect, networkMismatch, expectedNetwork, walletNetwork } = useAuth();
  const { issueVaccination, checkIssuerStatus, loading, degraded, degradedReason } = useVaccination();
  const mismatch = Boolean(networkMismatch);
  const { issueVaccination, checkIssuerStatus, loading } = useVaccination();
  const busy = loading || isSubmitting;

  useDocumentTitle('Issue Vaccination — VacciChain');

  const [form, setForm] = useState(readDraft);
  const [touched, setTouched] = useState({});
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(null);
  const [mintResult, setMintResult] = useState(null);
  const [txState, setTxState] = useState(null); // 'pending' | 'confirmed' | 'failed' | 'expired'
  const [txError, setTxError] = useState(null);
  const [txHash, setTxHash] = useState(null);
  const [txPending, setTxPending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [pendingMint, setPendingMint] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionLock, setSubmissionLock] = useState(false);
  const [isAuthorized, setIsAuthorized] = useState(null);
  const [authStatus, setAuthStatus] = useState('idle');
  const [authError, setAuthError] = useState(null);
  const [unconfirmedResult, setUnconfirmedResult] = useState(null);
  const [lastSubmitted, setLastSubmitted] = useState(null);
  const [submissionCount, setSubmissionCount] = useState(0);
  const [lastError, setLastError] = useState(null);
  const [lastAction, setLastAction] = useState(null);

  const { errors, record } = prepareRecord(form, today());
  const isValid = Object.keys(errors).length === 0;

  useEffect(() => {
    writeDraft(form);
  }, [form]);

  const loadAuthorization = useCallback(async () => {
    setAuthStatus('loading');
    setAuthError(null);
    setIsAuthorized(null);
    try {
      const authorized = await checkIssuerStatus();
      setIsAuthorized(Boolean(authorized));
      setAuthStatus('success');
    } catch (err) {
      setIsAuthorized(null);
      setAuthError(err?.message || t('issuer.authCheckFailed', 'Unable to verify issuer authorization.'));
      setAuthStatus('error');
    }
  }, [checkIssuerStatus, t]);

  // Reset all wallet-scoped state whenever the active account changes or
  // disconnects, so the prior account's data is never shown.
  useEffect(() => {
    setForm(readDraft());
    setTouched({});
    setError(null);
    setSuccess(null);
    setMintResult(null);
    setUnconfirmedResult(null);
    setTxState(null);
    setTxError(null);
    setConfirming(false);
    setPendingMint(null);
    setTxState(null);
    setTxError(null);
    setTxHash(null);
    setTxPending(false);
    setLastError(null);
    setConfirming(false);
    setLastSubmitted(null);
    setSubmissionLock(false);
    setSubmissionCount(0);
    setIsAuthorized(null);
    setAuthError(null);
    setAuthStatus('idle');
  }, [publicKey]);

  useEffect(() => {
    if (publicKey && role === 'issuer') {
      loadAuthorization();
    }
  }, [publicKey, role, loadAuthorization]);

  if (!publicKey) {
    return (
      <div style={{ ...pageContainerNarrow, marginTop: '2rem', marginBottom: '2rem' }}>
        <p style={{ color: '#94a3b8', marginBottom: '1rem' }}>Connect your issuer wallet.</p>
        <button style={styles.btn} onClick={connect} aria-label="Connect issuer wallet">Connect Wallet</button>
      </div>
    );
  }

  if (role !== 'issuer') {
    return (
      <div style={{ ...pageContainerNarrow, marginTop: '2rem', marginBottom: '2rem' }}>
        <p role="alert" data-testid="access-denied" style={{ color: '#f87171' }}>{t('issuer.accessDenied')}</p>
      </div>
    );
  }

  if (authStatus === 'loading' || authStatus === 'idle') {
    return (
      <div style={{ ...pageContainerNarrow, marginTop: '2rem', marginBottom: '2rem' }}>
        <p role="status">Checking authorization status...</p>
      </div>
    );
  }

  if (authStatus === 'error') {
    return (
      <div style={{ ...pageContainerNarrow, marginTop: '2rem', marginBottom: '2rem' }}>
        <p role="alert">{authError}</p>
        <button onClick={loadAuthorization}>Retry</button>
      </div>
    );
  }

  if (isAuthorized === false) {
    return (
      <div style={{ ...pageContainerNarrow, marginTop: '2rem', marginBottom: '2rem' }}>
        <div style={styles.warning} role="alert" data-testid="not-authorized">
          {t('issuer.notAuthorized', 'This wallet is not authorized to issue vaccinations.')}
        </div>
      </div>
    );
  }

  const handleSubmit = (e) => {
    e.preventDefault();
    if (isSubmitting || loading || !isAuthorized || degraded) return;
    if (!isValid) {
      setTouched(Object.fromEntries(Object.keys(errors).map(key => [key, true])));
      return;
    }
    countEvent('issuer.review');
    setPendingMint(record);
    if (busy || submissionLock || !isAuthorized) return;
    if (isAuthorized === false) return;
    if (mismatch) {
      const message = t('issuer.networkMismatch', 'Wallet network mismatch. Expected {{expected}} but wallet is on {{actual}}.', {
        expected: expectedNetwork || 'unknown',
        actual: walletNetwork || 'unknown',
      });
      setError(message);
      setLastError(message);
      setLastAction('network-mismatch');
      return;
    }
    if (errors.dose_number || errors.dose_series) return;
    if (!isValid) {
      setTouched({ patient_address: true, vaccine_name: true, date_administered: true });
      setLastAction('invalid');
      return;
    }
    const payload = {
      patient_address: form.patient_address.trim(),
      vaccine_name: form.vaccine_name.trim(),
      date_administered: form.date_administered,
    };
    if (
      lastSubmitted &&
      lastSubmitted.patient_address === payload.patient_address &&
      lastSubmitted.vaccine_name === payload.vaccine_name &&
      lastSubmitted.date_administered === payload.date_administered
    ) {
      const message = t('issuer.duplicateSubmission', 'This vaccination has already been submitted.');
      setError(message);
      setLastError(message);
      setLastAction('duplicate');
      return;
    }
    setLastAction('confirm');
    setPendingMint(payload);
    setConfirming(true);
  };

  const handleConfirmMint = async () => {
    if (isSubmitting || !pendingMint || degraded || !isAuthorized || networkMismatch) return;
    countEvent('issuer.submit');
    if (busy || submissionLock || !pendingMint) return;
    if (isAuthorized === false) {
      setConfirming(false);
      setPendingMint(null);
      return;
    }
    if (mismatch) {
      const message = t('issuer.networkMismatch', 'Wallet network mismatch. Expected {{expected}} but wallet is on {{actual}}.', {
        expected: expectedNetwork || 'unknown',
        actual: walletNetwork || 'unknown',
      });
      setError(message);
      setLastError(message);
      setLastAction('network-mismatch');
      setConfirming(false);
      setPendingMint(null);
      return;
    }
    setLastAction('submit');
    setSubmissionLock(true);
    setSubmissionCount((c) => c + 1);
    setIsSubmitting(true);
    setTxPending(true);
    setTxState('pending');
    setError(null);
    setMintResult(null);
    setUnconfirmedResult(null);
    setTxState(null);
    setTxError(null);
    try {
      const result = await issueVaccination(pendingMint);
      if (!result || result.status === 'failed') {
        countEvent('issuer.failed');
        setError(t('issuer.mintFailed', 'Mint failed. Please try again.'));
        return;
      }
      // Only present a success state when the backend has verified the
      // transaction on-chain. Anything else is surfaced as unconfirmed so the
      // issuer never assumes the mint succeeded.
      const verified = result.verified === true || result.status === 'confirmed';
      if (verified) {
        countEvent('issuer.confirmed');
        setTouched({});
      if (result) {
        setLastSubmitted(pendingMint);
        setMintResult(result);
        setTxHash(result.transactionHash || null);
        setTxState('confirmed');
        setTxError(null);
        setForm(EMPTY_FORM);
        clearDraft();
      } else {
        countEvent('issuer.unconfirmed');
        setUnconfirmedResult(result);
        setTxState('pending');
      }
    } catch (err) {
      countEvent('issuer.failed');
      setError(err?.message || t('issuer.mintFailed', 'Mint failed. Please try again.'));
      const message = err?.message || '';
      const normalized = /reject|denied|cancel/i.test(message)
        ? t('issuer.rejected', 'Transaction was rejected in your wallet.')
        : message || t('issuer.mintFailed', 'Mint failed. Please try again.');
      setError(normalized);
      setLastError(normalized);
      setTxState('failed');
      setTxError(message || null);
    } finally {
      setTxPending(false);
      setIsSubmitting(false);
      setSubmissionLock(false);
      setConfirming(false);
      setPendingMint(null);
    }
  };

  const handleRetry = () => {
    setTxState(null);
    setTxError(null);
    setUnconfirmedResult(null);
    if (pendingMint) {
      setConfirming(true);
    }
  };

  const handleCancelMint = () => {
    countEvent('issuer.cancel');
    if (submissionLock) return;
    setConfirming(false);
    setPendingMint(null);
  };

  return (
      <div style={{ ...pageContainerNarrow, marginTop: '2rem', marginBottom: '2rem' }}>
  const handleRetry = () => {
    setTxState(null);
    setTxError(null);
    setError(null);
    setTxHash(null);
    setTxPending(false);
    setLastError(null);
  };

  const fields = [
    { key: 'patient_address', label: t('issuer.patientAddress'), placeholder: 'G...', type: 'text' },
    { key: 'vaccine_name', label: t('issuer.vaccineName'), placeholder: t('issuer.vaccineNamePlaceholder'), type: 'text' },
    { key: 'date_administered', label: t('issuer.dateAdministered'), placeholder: '', type: 'date' },
  ];

  return (
    <RoleGuard requiredRole="issuer">
      <div
        style={{ ...pageContainerNarrow, marginTop: '2rem', marginBottom: '2rem' }}
        data-submission-count={submissionCount}
        data-last-error={lastError || ''}
      >
        <div style={{ borderLeft: '4px solid #22c55e', paddingLeft: '0.75rem', marginBottom: '1.5rem' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.75rem' }}>
            <h2 style={{ color: '#e2e8f0', margin: 0 }}>Issue Vaccination NFT</h2>
            <RoleBadge role="issuer" />
          </div>
        </div>
        {degraded && (
          <div style={styles.warning} role="alert" data-testid="degraded-banner">
            <strong>{t('issuer.degraded.title', 'Blockchain connectivity degraded')}</strong>
            <p style={{ margin: '0.25rem 0 0' }}>
              {degradedReason || t('issuer.degraded.body', 'Stellar RPC or Horizon cannot be reached. Issuing new vaccinations is unavailable until connectivity is restored.')}
            </p>
          </div>
        )}
        {isAuthorized === null ? (
          <p style={{ color: '#94a3b8' }}>Checking authorization status...</p>
        ) : (
          <>
            {mismatch && (
              <div style={styles.warning} role="alert" data-testid="network-mismatch">
                {t('issuer.networkMismatch', 'Wallet network mismatch. Expected {{expected}} but wallet is on {{actual}}.', {
                  expected: expectedNetwork || 'unknown',
                  actual: walletNetwork || 'unknown',
                })}
              </div>
            )}
            <p>{t('issuer.correction')} <a href={SUPPORT_URL}>{t('issuer.support')}</a></p>
            <form style={styles.form} onSubmit={handleSubmit} noValidate>
        {[
          { key: 'patient_address', label: t('issuer.patientAddress'), placeholder: 'G...' },
          { key: 'vaccine_name', label: t('issuer.vaccineName'), placeholder: t('issuer.vaccineNamePlaceholder') },
          { key: 'date_administered', label: t('issuer.dateAdministered'), type: 'date' },
          { key: 'dose_number', label: t('issuer.dose'), optional: true },
          { key: 'dose_series', label: t('issuer.series'), optional: true },
        ].map(({ key, label, placeholder, optional, type }) => (
          <div key={key}>
            <label htmlFor={key} style={styles.label}>
              {label} {!optional && <span aria-hidden="true">*</span>}
            </label>
            <input
              id={key}
              type={type || 'text'}
              max={type === 'date' ? today() : undefined}
              style={touched[key] && errors[key] ? styles.inputError : styles.input}
              placeholder={placeholder}
              value={form[key]}
              onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
              onBlur={() => setTouched((prev) => ({ ...prev, [key]: true }))}
              required={!optional}
              aria-required={!optional}
              inputMode={optional ? 'numeric' : undefined}
              aria-invalid={Boolean(touched[key] && errors[key])}
              aria-describedby={touched[key] && errors[key] ? `${key}-error` : undefined}
            />
            {touched[key] && errors[key] && (
              <p id={`${key}-error`} style={styles.fieldError} role="alert">
                {t('issuer.validation.' + errors[key])}
              </p>
            )}
          </div>
        ))}
        <button
          style={isAuthorized && !isSubmitting && !degraded ? styles.btn : styles.btnDisabled}
          type="submit"
          disabled={loading || isSubmitting || !isAuthorized || degraded}
          aria-disabled={loading || isSubmitting || !isAuthorized || degraded}
        >
          {degraded
            ? t('issuer.degraded.actionUnavailable', 'Issuing unavailable — blockchain unreachable')
            : loading || isSubmitting
              ? 'Minting…'
              : t('issuer.review')}
        </button>
      </form>
      {confirming && pendingMint && (
        <ConfirmMintDialog
          record={pendingMint}
          isSubmitting={isSubmitting}
          networkMismatch={networkMismatch}
          walletNetwork={walletNetwork}
          configuredNetwork={expectedNetwork}
          onConfirm={handleConfirmMint}
          onCancel={handleCancelMint}
        />
          style={isAuthorized && !busy && !mismatch ? styles.btn : styles.btnDisabled}
          type="submit"
          disabled={busy || !isAuthorized || mismatch}
          aria-disabled={busy || !isAuthorized || mismatch}
          data-testid="submit-mint"
        >
          {busy ? 'Minting…' : 'Issue Vaccination NFT'}
        </button>
      </form>
      <ConfirmMintDialog
        open={confirming}
        values={pendingMint}
        submitting={isSubmitting}
        onConfirm={handleConfirmMint}
        onCancel={handleCancelMint}
      />
      {(busy || txPending) && (
        <p role="status" data-testid="tx-pending" style={{ marginTop: '0.75rem', color: '#94a3b8', fontSize: '0.85rem' }}>
          {t('issuer.submitting', 'Submitting transaction…')}
        </p>
      )}
      <div aria-live="polite" aria-atomic="true">
        {error && (
          <div role="alert" data-testid="mint-error" style={{ marginTop: '1rem', padding: '0.75rem 1rem', background: '#7f1d1d', borderRadius: 8, color: '#f87171' }}>
            {error}
          </div>
        )}
        {mintResult && (
          <div data-testid="mint-result" style={{ marginTop: '1rem', padding: '0.75rem 1rem', background: '#0f172a', borderRadius: 8, color: '#4ade80' }}>
            <p>✅ {t('issuer.lifecycle.confirmed')}</p>
            <p style={{ fontSize: '0.85rem', color: '#94a3b8', marginTop: '0.25rem', display: 'flex', alignItems: 'center' }}>
              Token ID: {mintResult.tokenId}
              <CopyButton text={String(mintResult.tokenId)} label="token ID" />
            </p>
            <p style={{ fontSize: '0.8rem', color: '#bae6fd', marginTop: '0.25rem' }}>
              Demo testnet record — simulated data, subject to reset.
            </p>
            {(() => {
              const explorerUrl = getExplorerUrl(mintResult.network, txHash || mintResult.transactionHash);
              return explorerUrl ? (
                <a
                  href={explorerUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ fontSize: '0.85rem', color: '#0ea5e9' }}
                >
                  {t('issuer.lifecycle.viewExplorer')} ↗
                </a>
              ) : null;
            })()}
          </div>
        )}
        {unconfirmedResult && (
          <div
            role="alert"
            data-testid="unconfirmed-result"
            style={{ marginTop: '1rem', padding: '0.75rem 1rem', background: '#78350f', borderRadius: 8, color: '#fde68a' }}
          >
            <p>⚠️ {t('issuer.lifecycle.unconfirmed', 'Unconfirmed — do not assume success')}</p>
            <p style={{ fontSize: '0.85rem', marginTop: '0.25rem' }}>
              {t(
                'issuer.lifecycle.unconfirmedBody',
                'The transaction could not be verified on-chain yet. It may still be pending or may have failed. Do not treat this vaccination as issued until verification succeeds.',
              )}
            </p>
            {unconfirmedResult.transactionHash && (
              <p style={{ fontSize: '0.85rem', marginTop: '0.25rem' }}>
                Transaction: {unconfirmedResult.transactionHash}
              </p>
            )}
            <button type="button" style={{ ...styles.btn, marginTop: '0.5rem' }} onClick={handleRetry}>
              {t('issuer.lifecycle.retry', 'Retry')}
            </button>
          </div>
        )}
        {txState === 'failed' && (
          <div data-testid="tx-failed" style={{ marginTop: '1rem', padding: '0.75rem 1rem', background: '#7f1d1d', borderRadius: 8, color: '#fecaca' }}>
            <p>⚠️ {t('issuer.lifecycle.failed')}</p>
            {txError && <p style={{ fontSize: '0.85rem', marginTop: '0.25rem' }}>{txError}</p>}
            <button type="button" style={{ ...styles.btn, marginTop: '0.5rem' }} onClick={handleRetry}>
              {t('issuer.lifecycle.retry')}
            </button>
          </div>
        )}
        {txState === 'expired' && (
          <div data-testid="tx-expired" style={{ marginTop: '1rem', padding: '0.75rem 1rem', background: '#78350f', borderRadius: 8, color: '#fde68a' }}>
            <p>⏱️ {t('issuer.lifecycle.expired')}</p>
            {txError && <p style={{ fontSize: '0.85rem', marginTop: '0.25rem' }}>{txError}</p>}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.5rem' }}>
              <button type="button" style={styles.btn} onClick={handleRetry}>
                {t('issuer.lifecycle.retry')}
              </button>
              <a
                href={SUPPORT_URL}
                target="_blank"
                rel="noopener noreferrer"
                style={{ ...styles.btn, display: 'inline-block', textAlign: 'center', textDecoration: 'none', background: '#334155' }}
              >
                {t('issuer.lifecycle.contactSupport')}
              </a>
            </div>
          </div>
        )}

      </div>
          </>
        )}
      </div>
  );
}
