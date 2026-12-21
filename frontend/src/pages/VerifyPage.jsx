import { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import VerificationBadge from '../components/VerificationBadge';
import NFTCard from '../components/NFTCard';
import CopyButton from '../components/CopyButton';
import { useToast } from '../hooks/useToast';
import { API_BASE_URL } from '../config';
import { pageContainerNarrow } from '../layout.js';

const STELLAR_ADDRESS_RE = /^G[A-Z2-7]{55}$/;

export function isValidStellarAddress(address) {
  return typeof address === 'string' && STELLAR_ADDRESS_RE.test(address);
}

// Sandbox scenarios integrators can exercise without production credentials.
const SANDBOX_SCENARIOS = [
  { id: 'success', label: 'Success (verified)', description: 'Returns a verified record with synthetic data.' },
  { id: 'no-record', label: 'No record', description: 'Returns a valid response with no matching record.' },
  { id: 'revoked', label: 'Revoked', description: 'Returns a record that has been revoked.' },
  { id: 'invalid', label: 'Invalid request', description: 'Returns a validation error for a malformed address.' },
  { id: 'unavailable', label: 'Service unavailable', description: 'Simulates an upstream outage (503).' },
];

const SANDBOX_LIMITS = [
  'Synthetic records only — no real patient data is ever returned.',
  'Rate limit: 60 requests per minute per sandbox key.',
  'Sandbox data resets automatically every 24 hours, or on demand.',
];

const SANDBOX_STORAGE_KEY = 'verify_sandbox_mode';
const SANDBOX_KEY_STORAGE = 'verify_sandbox_key';

function readSandboxFlag() {
  try {
    return window.localStorage.getItem(SANDBOX_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function readSandboxKey() {
  try {
    return window.localStorage.getItem(SANDBOX_KEY_STORAGE) || '';
  } catch {
    return '';
  }
}

// Redact anything that looks like a token/secret and strip record details from
// messages before they reach the console, toasts, or error UI.
const SENSITIVE_PATTERN = /(bearer\s+)?[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|token[=:]\s*\S+|api[_-]?key[=:]\s*\S+/gi;

function sanitizeMessage(message) {
  const fallback = 'Verification failed. Please try again.';
  if (typeof message !== 'string' || !message.trim()) return fallback;
  const redacted = message.replace(SENSITIVE_PATTERN, '[redacted]');
  // Only surface short, generic messages; drop anything that may embed record data.
  return redacted.length > 200 ? fallback : redacted;
}

function deriveStatus(result) {
  if (!result) return 'not-found';
  if (result.revoked) return 'revoked';
  if (result.vaccinated) return 'verified';
  return 'not-found';
}

const styles = {
  page: { margin: '2rem 0' },
  input: { padding: '0.6rem 0.75rem', background: 'var(--input-bg)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text)', fontSize: '1rem', width: '100%' },
  inputInvalid: { borderColor: '#f87171' },
  btn: { padding: '0.6rem 1.5rem', background: 'var(--btn-primary)', color: '#fff', border: 'none', borderRadius: 8, fontSize: '1rem', marginTop: '0.75rem' },
  fieldError: { color: '#f87171', marginTop: '0.5rem', fontSize: '0.9rem' },
};

// Only surface messages we control; never leak raw provider/network internals.
const GENERIC_ERROR = 'Verification failed. Please try again.';

function safeErrorMessage(e) {
  const msg = e && typeof e.message === 'string' ? e.message : '';
  // Allow short, human-readable messages that don't look like stack traces or JSON blobs.
  if (msg && msg.length <= 200 && !/[{}\n]/.test(msg) && !/stack|internal|provider|rpc|fetch/i.test(msg)) {
    return msg;
  }
  return GENERIC_ERROR;
}

export default function VerifyPage() {
  const { t } = useTranslation();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlWallet = (searchParams.get('wallet') || '').trim();
  const [wallet, setWallet] = useState(urlWallet);
  const [result, setResult] = useState(null);
  const [resultWallet, setResultWallet] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [lastAddress, setLastAddress] = useState('');
  const [sandboxMode, setSandboxMode] = useState(readSandboxFlag);
  const [sandboxKey, setSandboxKey] = useState(readSandboxKey);
  const [sandboxScenario, setSandboxScenario] = useState('success');
  const [sandboxResetMessage, setSandboxResetMessage] = useState(null);

  const verify = async (address) => {
    const trimmed = address.trim();
    setLastAddress(trimmed);
    setLoading(true);
    setResult(null);
    setResultWallet(null);
    setError(null);
    setLastAddress(trimmed);
    try {
      const headers = {};
      if (sandboxMode) {
        headers['X-Sandbox-Mode'] = 'true';
        if (sandboxKey.trim()) headers['X-Sandbox-Key'] = sandboxKey.trim();
      }
      const res = await fetch(`/v1/verify/${encodeURIComponent(trimmed)}`, { headers });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      if (requestId !== requestIdRef.current) return;
      setResult(data);
      setResultWallet(address);
    } catch (e) {
      if (requestId !== requestIdRef.current) return;
      const message = sanitizeMessage(e.message);
      setError(message);
      toast(message, 'error');
      announce(`Verification failed: ${message}`, 'error');
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  };

  const toggleSandboxMode = (enabled) => {
    setSandboxMode(enabled);
    try {
      window.localStorage.setItem(SANDBOX_STORAGE_KEY, enabled ? '1' : '0');
    } catch {
      // ignore storage failures
    }
    setSandboxResetMessage(null);
  };

  const handleSandboxKeyChange = (e) => {
    const value = e.target.value;
    setSandboxKey(value);
    try {
      window.localStorage.setItem(SANDBOX_KEY_STORAGE, value);
    } catch {
      // ignore storage failures
    }
  };

  const handleSandboxScenario = (scenarioId) => {
    setSandboxScenario(scenarioId);
    setSandboxResetMessage(null);
    // Invalid scenario intentionally exercises client-side validation.
    if (scenarioId === 'invalid') {
      setWallet('not-a-valid-address');
      setValidationError('Enter a valid Stellar public key (56 characters, starting with G).');
      setResult(null);
      setResultWallet(null);
      setError(null);
      return;
    }
    setValidationError(null);
    if (scenarioId === 'unavailable') {
      setResult(null);
      setResultWallet(null);
      setError('Service temporarily unavailable. Please try again.');
      return;
    }
    const sample = 'G' + 'A'.repeat(55);
    setWallet(sample);
    setSearchParams({ wallet: sample }, { replace: true });
  };

  const handleSandboxReset = async () => {
    setSandboxResetMessage(null);
    try {
      const headers = { 'X-Sandbox-Mode': 'true' };
      if (sandboxKey.trim()) headers['X-Sandbox-Key'] = sandboxKey.trim();
      const res = await fetch('/v1/sandbox/reset', { method: 'POST', headers });
      if (!res.ok) throw new Error('reset failed');
      setSandboxResetMessage('Sandbox data has been reset.');
      toast('Sandbox data reset', 'success');
    } catch {
      setSandboxResetMessage('Could not reset sandbox data. Please try again.');
      toast('Sandbox reset failed', 'error');
    }
  };

  const handleRetry = () => {
    if (lastAddress) verify(lastAddress);
  };

  useEffect(() => {
    setWallet(urlWallet);
    setValidationError(null);
    if (!urlWallet) {
      requestIdRef.current += 1;
      setResult(null);
      setResultWallet(null);
      setError(null);
      setLoading(false);
      return;
    }
    if (!isValidStellarAddress(urlWallet)) {
      requestIdRef.current += 1;
      setResult(null);
      setResultWallet(null);
      setError(null);
      setLoading(false);
      return;
    }
    verify(urlWallet);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlWallet]);

  const handleChange = (e) => {
    const value = e.target.value;
    setWallet(value);
    setValidationError(null);
    // Editing the input invalidates any displayed result.
    requestIdRef.current += 1;
    setResult(null);
    setResultWallet(null);
    setError(null);
    setLoading(false);
    const trimmed = value.trim();
    if (trimmed) {
      setSearchParams({ wallet: trimmed }, { replace: true });
    } else {
      setSearchParams({}, { replace: true });
    }
  };

  const handleVerify = (e) => {
    e.preventDefault();
    const trimmed = wallet.trim();
    if (!isValidStellarAddress(trimmed)) {
      setValidationError('Enter a valid Stellar public key (56 characters, starting with G).');
      requestIdRef.current += 1;
      setResult(null);
      setResultWallet(null);
      setError(null);
      setLoading(false);
      return;
    }
    setValidationError(null);
    if (trimmed !== urlWallet) {
      setSearchParams({ wallet: trimmed });
    } else {
      verify(trimmed);
    }
  };

  const showResult = result && resultWallet && resultWallet === urlWallet;

  return (
    <div className="page-container page-section content-medium" style={{ ...pageContainerNarrow, ...styles.page }}>
      <h2 style={{ marginBottom: '1.5rem', color: 'var(--text)' }}>Verify Vaccination Status</h2>

      <section
        aria-label="Sandbox mode"
        style={{ border: '1px solid var(--border)', borderRadius: 8, padding: '1rem', marginBottom: '1.5rem' }}
      >
        <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--text)', fontWeight: 600 }}>
          <input
            type="checkbox"
            checked={sandboxMode}
            onChange={(e) => toggleSandboxMode(e.target.checked)}
          />
          Sandbox mode (synthetic records, no production access)
        </label>
        {sandboxMode && (
          <div style={{ marginTop: '0.75rem' }}>
            <label htmlFor="sandbox-key" style={{ display: 'block', color: 'var(--text)', fontSize: '0.9rem', marginBottom: '0.25rem' }}>
              Sandbox API key (optional)
            </label>
            <input
              id="sandbox-key"
              type="password"
              autoComplete="off"
              value={sandboxKey}
              onChange={handleSandboxKeyChange}
              placeholder="sandbox key"
              style={styles.input}
            />
            <p style={{ color: 'var(--text)', fontSize: '0.85rem', marginTop: '0.75rem', marginBottom: '0.25rem' }}>
              Published limits:
            </p>
            <ul style={{ color: 'var(--text)', fontSize: '0.85rem', margin: '0 0 0.75rem 1.25rem' }}>
              {SANDBOX_LIMITS.map((limit) => <li key={limit}>{limit}</li>)}
            </ul>
            <p style={{ color: 'var(--text)', fontSize: '0.85rem', marginBottom: '0.25rem' }}>
              Test scenarios:
            </p>
            <div role="group" aria-label="Sandbox scenarios" style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
              {SANDBOX_SCENARIOS.map((scenario) => (
                <button
                  key={scenario.id}
                  type="button"
                  onClick={() => handleSandboxScenario(scenario.id)}
                  aria-pressed={sandboxScenario === scenario.id}
                  title={scenario.description}
                  style={{
                    padding: '0.4rem 0.75rem',
                    borderRadius: 8,
                    border: '1px solid var(--border)',
                    background: sandboxScenario === scenario.id ? 'var(--btn-primary)' : 'transparent',
                    color: sandboxScenario === scenario.id ? '#fff' : 'var(--text)',
                    cursor: 'pointer',
                  }}
                >
                  {scenario.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={handleSandboxReset}
              style={{ ...styles.btn, marginTop: '0.75rem' }}
            >
              Reset sandbox data
            </button>
            {sandboxResetMessage && (
              <p role="status" style={{ color: 'var(--text)', fontSize: '0.85rem', marginTop: '0.5rem' }}>
                {sandboxResetMessage}
              </p>
            )}
          </div>
        )}
      </section>

      <form onSubmit={handleVerify} noValidate>
        <label htmlFor="wallet-input" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0,0,0,0)' }}>
          Stellar wallet address
        </label>
        <input
          id="wallet-input"
          style={validationError ? { ...styles.input, ...styles.inputInvalid } : styles.input}
          placeholder={t('verify.placeholder')}
          value={wallet}
          onChange={handleChange}
          aria-label="Stellar wallet address to verify"
          aria-invalid={validationError ? 'true' : 'false'}
          aria-describedby={validationError ? 'wallet-input-error' : undefined}
          required
        />
        <button style={styles.btn} type="submit" disabled={loading} aria-disabled={loading}>
          {loading ? 'Checking…' : 'Verify'}
        </button>
        {validationError && (
          <p id="wallet-input-error" role="alert" style={styles.fieldError}>
            {validationError}
          </p>
        )}
      </form>

      <div aria-live="polite" aria-atomic="true">
        {loading && (
          <p style={{ color: 'var(--text)', marginTop: '1rem' }} role="status">
            Checking vaccination status…
          </p>
        )}
        {error && (
          <div style={{ marginTop: '1rem' }} role="alert">
            <p style={{ color: '#f87171' }}>Error: {error}</p>
            <button
              type="button"
              style={styles.btn}
              onClick={handleRetry}
              disabled={loading || !lastAddress}
            >
              Retry
            </button>
          </div>
        )}
      </div>

      {!loading && !error && result && (
        <div style={{ marginTop: '1.5rem' }} aria-live="polite">
          <VerificationBadge
            status={deriveStatus(result)}
            vaccinated={result.vaccinated}
            recordCount={result.record_count}
          />
          <p style={{ color: '#64748b', fontSize: '0.85rem', marginTop: '1rem', wordBreak: 'break-all', display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.25rem' }}>
            Wallet: {resultWallet}
            <CopyButton text={resultWallet} label="wallet address" />
          </p>
          <div style={{ marginTop: '1rem' }}>
            {result.records?.map((r) => <NFTCard key={r.token_id} record={r} patientWallet={result.wallet} />)}
          </div>
        </div>
      )}
    </div>
  );
}
