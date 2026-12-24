import { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import VerificationBadge from '../components/VerificationBadge';
import NFTCard from '../components/NFTCard';
import CopyButton from '../components/CopyButton';
import { useToast } from '../hooks/useToast';
import { recordState } from '../utils/issuerRecord';
import { pageContainerNarrow } from '../layout.js';

// Issuer metadata governance: only fields flagged as verified by the backend's
// trusted source are presented as verified organization data. Anything else is
// shown as unverified display text so patients/verifiers can tell them apart.
function normalizeIssuerMetadata(record) {
  const issuer = record?.issuer || record?.issuer_metadata || {};
  const verified = issuer.verified === true || issuer.verification_status === 'verified';
  const orgName = typeof issuer.organization_name === 'string' ? issuer.organization_name.trim() : '';
  const location = typeof issuer.location === 'string' ? issuer.location.trim() : '';
  const displayName = typeof issuer.display_name === 'string' ? issuer.display_name.trim() : '';
  const source = typeof issuer.source === 'string' ? issuer.source.trim() : '';
  return {
    verified,
    orgName: orgName || null,
    location: location || null,
    displayName: displayName || null,
    source: source || null,
  };
}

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
  if (result.status === 'superseded') return 'revoked';
  if (result.status === 'revoked' || result.revoked) return 'revoked';
  if (Array.isArray(result.records) && result.records.length && result.records.every(r => ['revoked', 'superseded'].includes(recordState(r)))) return 'revoked';
  if (result.status === 'valid' || result.verified || result.vaccinated) return 'verified';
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

// Freshness metadata returned by the verification API. `live` means the result
// was confirmed against Stellar RPC/Horizon during this request; `cached` and
// `stale` mean the blockchain could not be reached and the data may be outdated.
const DATA_SOURCE_COPY = {
  live: 'Live verification: confirmed against the Stellar network just now.',
  cached: 'Cached data: the Stellar network could not be reached, so this result may be outdated.',
  stale: 'Stale data: the Stellar network could not be reached and this result may be outdated.',
};

function normalizeDataSource(data) {
  if (data?.freshness?.degraded) return 'stale';
  if (data?.freshness?.dataSource) return data.freshness.dataSource.toLowerCase();
  const source = data && typeof data.data_source === 'string' ? data.data_source.toLowerCase() : '';
  if (source === 'live' || source === 'cached' || source === 'stale') return source;
  // Fall back to the explicit freshness flag when data_source is absent.
  if (data && data.fresh === true) return 'live';
  if (data && data.fresh === false) return 'stale';
  return 'live';
}

function formatTimestamp(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString();
}

const bannerStyles = {
  base: { marginTop: '1rem', padding: '0.75rem 1rem', borderRadius: 8, border: '1px solid', fontSize: '0.9rem' },
  degraded: { background: 'rgba(245, 158, 11, 0.12)', borderColor: '#f59e0b', color: 'var(--text)' },
  unavailable: { background: 'rgba(248, 113, 113, 0.12)', borderColor: '#f87171', color: 'var(--text)' },
  live: { background: 'rgba(34, 197, 94, 0.12)', borderColor: '#22c55e', color: 'var(--text)' },
};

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
  const [unavailable, setUnavailable] = useState(false);
  const [lastAddress, setLastAddress] = useState('');
  const [sandboxMode, setSandboxMode] = useState(readSandboxFlag);
  const [sandboxKey, setSandboxKey] = useState(readSandboxKey);
  const [sandboxScenario, setSandboxScenario] = useState('success');
  const [sandboxResetMessage, setSandboxResetMessage] = useState(null);
  const [validationError, setValidationError] = useState(null);
  const requestIdRef = useRef(0);
  const announce = (message, level) => {
    if (typeof window !== 'undefined' && window.console) {
      window.console[level === 'error' ? 'error' : 'info'](message);
    }
  };

  const requestIdRef = useRef(0);
  const [validationError, setValidationError] = useState(null);
  const verify = async (address) => {
    const requestId = ++requestIdRef.current;
    const trimmed = address.trim();
    const requestId = (requestIdRef.current += 1);
    const requestId = ++requestIdRef.current;
    setLastAddress(trimmed);
    setLoading(true);
    setResult(null);
    setResultWallet(null);
    setError(null);
    setUnavailable(false);
    setLastAddress(trimmed);
    try {
      const res = await fetch(`/v1/verify/${trimmed}`);
      const data = await res.json().catch(() => ({}));
      if (res.status === 503 || data.degraded === true || data.status === 'unavailable') {
        if (requestId !== requestIdRef.current) return;
        setUnavailable(true);
        const message = 'Verification is temporarily unavailable because the Stellar network cannot be reached. Please try again shortly.';
        toast(message, 'error');
        return;
      }
      const headers = {};
      if (sandboxMode) {
        headers['X-Sandbox-Mode'] = 'true';
        if (sandboxKey.trim()) headers['X-Sandbox-Key'] = sandboxKey.trim();
      }
      const res = await fetch(`/v1/verify/${encodeURIComponent(trimmed)}`, { headers });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      if (requestId !== requestIdRef.current) return;
      if (data.records != null && !Array.isArray(data.records)) throw new Error(GENERIC_ERROR);
      setResult(data);
      setResultWallet(address);
    try {
      // Send only the public wallet address needed for verification; no extra
      // identifiers, cookies, or metadata are attached to the request.
      const res = await fetch(`/v1/verify/${encodeURIComponent(trimmed)}`, {
        credentials: 'omit',
        headers: { Accept: 'application/json' },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      if (requestId !== requestIdRef.current) return;
      // Keep only the fields required to render the verification outcome.
      setResult({
        vaccinated: Boolean(data.vaccinated),
        revoked: Boolean(data.revoked),
        record_count: typeof data.record_count === 'number' ? data.record_count : undefined,
        records: Array.isArray(data.records)
          ? data.records.map((r) => ({
              token_id: r.token_id,
              vaccine_name: r.vaccine_name,
              date_administered: r.date_administered,
              revoked: Boolean(r.revoked),
            }))
          : undefined,
      });
      setResultWallet(trimmed);
    } catch (e) {
      if (requestId !== requestIdRef.current) return;
      const message = sanitizeMessage(e.message);
      setError(message);
      toast(message, 'error');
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
      setUnavailable(false);
      setLoading(false);
      return;
    }
    if (!isValidStellarAddress(urlWallet)) {
      requestIdRef.current += 1;
      setResult(null);
      setResultWallet(null);
      setError(null);
      setUnavailable(false);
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
    setUnavailable(false);
    setLoading(false);
    // Do not mirror the wallet address into the URL while typing; the address
    // is only placed in the query string once the user submits a valid key.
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
      setUnavailable(false);
      setLoading(false);
      return;
    }
    setValidationError(null);
    if (trimmed !== urlWallet) {
      setSearchParams({ wallet: trimmed }, { replace: true });
    } else {
      verify(trimmed);
    }
  };

  const token = searchParams.get('token');
  const selected = result?.records?.find(r => r.token_id != null && String(r.token_id) === token);
  const showResult = result && resultWallet && resultWallet === urlWallet;
  const dataSource = result ? normalizeDataSource(result) : null;
  const isDegraded = dataSource === 'cached' || dataSource === 'stale';
  const lastVerifiedAt = result ? formatTimestamp(result.last_verified_at || result.lastVerifiedAt) : null;

  return (
    <div className="page-container page-section content-medium" style={{ ...pageContainerNarrow, ...styles.page }}>
      <h2 style={{ marginBottom: '1.5rem', color: 'var(--text)' }}>Verify Vaccination Status</h2>
      {showDemoNotice && (
        <div
          role="note"
          aria-label="Demo environment notice"
          style={{
            marginBottom: '1.25rem',
            padding: '0.75rem 1rem',
            border: '1px solid #f59e0b',
            borderRadius: 8,
            background: 'rgba(245, 158, 11, 0.12)',
            color: 'var(--text)',
            fontSize: '0.9rem',
            lineHeight: 1.4,
          }}
        >
          <strong>Demo / Testnet environment.</strong> These verification results are simulated
          test-network records, not production healthcare records. Demo data can be reset at any
          time and must not be used for real vaccination decisions.
        </div>
      )}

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
        {unavailable && (
          <div style={{ ...bannerStyles.base, ...bannerStyles.unavailable, marginTop: '1rem' }} role="alert">
            <p style={{ margin: 0 }}>
              Verification is temporarily unavailable: the Stellar network (RPC/Horizon) cannot be reached, so
              vaccination status cannot be verified right now. No result is shown until live verification succeeds.
            </p>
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

      {!loading && !error && !unavailable && showResult && (
        <div style={{ marginTop: '1.5rem' }} aria-live="polite">
          {isDegraded && (
            <div style={{ ...bannerStyles.base, ...bannerStyles.degraded }} role="status">
              <p style={{ margin: 0 }}>{DATA_SOURCE_COPY[dataSource]}</p>
              {lastVerifiedAt && (
                <p style={{ margin: '0.25rem 0 0', fontSize: '0.85rem' }}>
                  Last verified: {lastVerifiedAt}
                </p>
              )}
            </div>
          )}
          {dataSource === 'live' && (
            <div style={{ ...bannerStyles.base, ...bannerStyles.live }} role="status">
              <p style={{ margin: 0 }}>{DATA_SOURCE_COPY.live}</p>
            </div>
          )}
          {token !== null ? (
            <p role="status">{t('recordState.' + (selected ? recordState(selected) : 'unknown'))}</p>
          ) : result.status === 'superseded' ? (
            <p role="status">{t('recordState.superseded')}</p>
          ) : (
            <VerificationBadge
              status={deriveStatus(result)}
              recordCount={result.record_count ?? result.records?.length}
              freshness={result.freshness}
            />
          )}
          <p style={{ color: '#64748b', fontSize: '0.85rem', marginTop: '1rem', wordBreak: 'break-all', display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.25rem' }}>
            Wallet: {resultWallet}
            <CopyButton text={resultWallet} label="wallet address" />
          </p>
          <div style={{ marginTop: '1rem' }}>
            {(token === null ? result.records : selected ? [selected] : [])?.map((r) => <NFTCard key={r.token_id} record={r} patientWallet={result.wallet} />)}
            {result.records?.map((r) => {
              const issuerMeta = normalizeIssuerMetadata(r);
              return (
                <div key={r.token_id}>
                  <NFTCard record={r} patientWallet={result.wallet} />
                  {(issuerMeta.orgName || issuerMeta.location || issuerMeta.displayName) && (
                    <section
                      aria-label={t('verify.issuerMetadata.label', 'Issuer organization and location')}
                      style={{ marginTop: '0.5rem', fontSize: '0.9rem', color: 'var(--text)' }}
                    >
                      {issuerMeta.verified ? (
                        <div>
                          <span
                            role="status"
                            aria-label={t('verify.issuerMetadata.verifiedLabel', 'Verified organization data')}
                            style={{ color: '#16a34a', fontWeight: 600 }}
                          >
                            {t('verify.issuerMetadata.verified', 'Verified')}
                          </span>
                          {issuerMeta.orgName && (
                            <p style={{ margin: '0.25rem 0 0' }}>
                              {t('verify.issuerMetadata.organization', 'Organization')}: {issuerMeta.orgName}
                            </p>
                          )}
                          {issuerMeta.location && (
                            <p style={{ margin: '0.25rem 0 0' }}>
                              {t('verify.issuerMetadata.location', 'Location')}: {issuerMeta.location}
                            </p>
                          )}
                          {issuerMeta.source && (
                            <p style={{ margin: '0.25rem 0 0', color: '#64748b' }}>
                              {t('verify.issuerMetadata.source', 'Source')}: {issuerMeta.source}
                            </p>
                          )}
                        </div>
                      ) : (
                        <div>
                          <span
                            role="status"
                            aria-label={t('verify.issuerMetadata.unverifiedLabel', 'Unverified display text')}
                            style={{ color: '#b45309', fontWeight: 600 }}
                          >
                            {t('verify.issuerMetadata.unverified', 'Unverified display text')}
                          </span>
                          {issuerMeta.displayName && (
                            <p style={{ margin: '0.25rem 0 0' }}>
                              {t('verify.issuerMetadata.displayName', 'Display name')}: {issuerMeta.displayName}
                            </p>
                          )}
                          {issuerMeta.orgName && (
                            <p style={{ margin: '0.25rem 0 0' }}>
                              {t('verify.issuerMetadata.organization', 'Organization')}: {issuerMeta.orgName}
                            </p>
                          )}
                          {issuerMeta.location && (
                            <p style={{ margin: '0.25rem 0 0' }}>
                              {t('verify.issuerMetadata.location', 'Location')}: {issuerMeta.location}
                            </p>
                          )}
                        </div>
                      )}
                    </section>
                  )}
                </div>
              );
            })}
            {result.records?.map((r) => <NFTCard key={r.token_id} record={r} patientWallet={resultWallet} />)}
          </div>
        </div>
      )}
    </div>
  );
}
