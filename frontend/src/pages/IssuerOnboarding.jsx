import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useFreighter';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

import { pageContainerNarrow } from '../layout.js';

const s = {
  field:  { display: 'flex', flexDirection: 'column', gap: '0.35rem', marginBottom: '1rem' },
  label:  { color: '#94a3b8', fontSize: '0.85rem' },
  required: { color: '#f87171', marginLeft: '0.25rem' },
  optional: { color: '#64748b', marginLeft: '0.25rem', fontSize: '0.8rem' },
  hint:   { color: '#64748b', fontSize: '0.8rem' },
  input:  { padding: '0.5rem 0.75rem', background: '#1e293b', border: '1px solid #334155', borderRadius: 6, color: '#e2e8f0', fontSize: '0.9rem' },
  inputInvalid: { borderColor: '#f87171' },
  btn:    { padding: '0.55rem 1.25rem', background: '#0ea5e9', color: '#fff', border: 'none', borderRadius: 6, cursor: 'pointer', fontSize: '0.9rem', marginTop: '0.5rem' },
  btnSecondary: { padding: '0.55rem 1.25rem', background: 'transparent', color: '#e2e8f0', border: '1px solid #334155', borderRadius: 6, cursor: 'pointer', fontSize: '0.9rem', marginTop: '0.5rem' },
  success:{ marginTop: '1rem', padding: '0.75rem 1rem', background: '#14532d', borderRadius: 8, color: '#86efac', fontSize: '0.9rem' },
  error:  { marginTop: '0.5rem', color: '#f87171', fontSize: '0.9rem' },
  fieldError: { color: '#f87171', fontSize: '0.8rem' },
  notice: { marginTop: '1rem', padding: '0.75rem 1rem', background: '#0f172a', border: '1px solid #334155', borderRadius: 8, color: '#94a3b8', fontSize: '0.85rem' },
  noticeTitle: { color: '#e2e8f0', fontSize: '0.85rem', fontWeight: 600, marginBottom: '0.35rem' },
  noticeList: { margin: 0, paddingLeft: '1.1rem', display: 'flex', flexDirection: 'column', gap: '0.2rem' },
  delivery: { marginTop: '0.75rem', padding: '0.6rem 0.85rem', background: '#1e293b', border: '1px solid #334155', borderRadius: 6, color: '#cbd5e1', fontSize: '0.85rem' },
  deliveryWarn: { marginTop: '0.75rem', padding: '0.6rem 0.85rem', background: '#3b2f0b', border: '1px solid #a16207', borderRadius: 6, color: '#fde68a', fontSize: '0.85rem' },
};

// Human-readable labels for notification states returned by the API. Only
// non-sensitive, applicant-facing wording is shown here.
const NOTIFICATION_STATUS_LABELS = {
  received: 'Application received',
  needs_changes: 'Changes requested',
  approved: 'Application approved',
  rejected: 'Application rejected',
};

function describeNotificationStatus(status) {
  if (!status) return null;
  const label = NOTIFICATION_STATUS_LABELS[status] || 'Application status updated';
  return label;
}
  card:   { marginTop: '2rem', padding: '1rem 1.25rem', background: '#0f172a', border: '1px solid #1e293b', borderRadius: 8 },
  cardTitle: { color: 'var(--text)', fontSize: '1rem', marginBottom: '0.5rem' },
  cardText: { color: '#94a3b8', fontSize: '0.85rem', marginBottom: '0.75rem' },
  list:   { margin: '0 0 0.75rem 1.1rem', padding: 0, color: '#cbd5e1', fontSize: '0.85rem', lineHeight: 1.6 },
  link:   { color: '#38bdf8', textDecoration: 'none', fontSize: '0.85rem' },
};

const SANDBOX_LIMITS = [
  { label: 'Requests per minute', value: '60' },
  { label: 'Requests per day', value: '5,000' },
  { label: 'Synthetic records', value: '500' },
  { label: 'Reset cooldown', value: '1 minute' },
];

const SANDBOX_SCENARIOS = [
  { key: 'success', text: 'Valid synthetic credential — returns a verified result.' },
  { key: 'no-record', text: 'Unknown credential identifier — returns a not-found result.' },
  { key: 'revoked', text: 'Synthetic credential marked revoked — returns a revoked result.' },
  { key: 'invalid', text: 'Malformed request payload — returns a validation error.' },
  { key: 'unavailable', text: 'Simulated upstream outage — returns a service-unavailable result.' },
];

export default function IssuerOnboarding() {
  useDocumentTitle('Apply as Issuer — VacciChain');
  const { publicKey, connect, apiFetch } = useAuth();
  const [form, setForm] = useState({ name: '', license_number: '', country: '' });
  const [fieldErrors, setFieldErrors] = useState({});
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(null);
  const [error, setError] = useState(null);
  const [notification, setNotification] = useState(null);
  const [resetting, setResetting] = useState(false);
  const [resetMessage, setResetMessage] = useState(null);
  const [resetError, setResetError] = useState(null);

  if (!publicKey) {
    return (
      <div style={{ ...pageContainerNarrow, marginTop: '2rem', marginBottom: '2rem' }}>
        <h2 style={{ color: 'var(--text)', marginBottom: '1rem' }}>Apply for Issuer Status</h2>
        <p style={{ color: '#94a3b8', marginBottom: '1rem' }}>
          Connect your wallet to submit an onboarding request.
        </p>
        <button style={s.btn} onClick={connect}>Connect Wallet</button>
      </div>
    );
  }

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm({ ...form, [name]: value });
    setFieldErrors((prev) => {
      if (!prev[name]) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
  };

  const validate = () => {
    const errors = {};
    if (!form.name.trim()) errors.name = 'Organization / provider name is required.';
    if (!form.license_number.trim()) errors.license_number = 'License number is required.';
    if (!form.country.trim()) errors.country = 'Country is required.';
    return errors;
  };

  const handleSandboxReset = async () => {
    if (resetting) return;
    setResetting(true);
    setResetMessage(null);
    setResetError(null);
    try {
      const res = await apiFetch('/v1/sandbox/reset', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Sandbox reset failed');
      setResetMessage(data.message || 'Sandbox data has been reset to its initial synthetic state.');
    } catch (err) {
      setResetError(err.message);
    } finally {
      setResetting(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;
    const errors = validate();
    setFieldErrors(errors);
    setError(null);
    setSuccess(null);
    setNotification(null);
    if (Object.keys(errors).length > 0) {
      const firstInvalid = Object.keys(errors)[0];
      const el = document.getElementById(firstInvalid);
      if (el) el.focus();
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch('/v1/onboarding/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, wallet: publicKey }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Submission failed');
      setSuccess(data.message);
      // The API may report whether the status notification was delivered. A
      // delivery failure never changes the application state; it is surfaced
      // here so the applicant knows an administrator will follow up.
      if (data.notification) {
        setNotification({
          status: data.notification.status || 'received',
          delivered: data.notification.delivered !== false,
        });
      } else {
        setNotification({ status: 'received', delivered: true });
      }
      setForm({ name: '', license_number: '', country: '' });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ ...pageContainerNarrow, marginTop: '2rem', marginBottom: '2rem' }}>
      <h2 style={{ color: 'var(--text)', marginBottom: '0.5rem' }}>Apply for Issuer Status</h2>
      <p style={{ color: '#94a3b8', marginBottom: '1.5rem', fontSize: '0.9rem' }}>
        Submit your details below. An admin will review your application and add you to the
        contract allowlist upon approval.
      </p>

      <div style={s.notice}>
        <div style={s.noticeTitle}>How we keep you informed</div>
        <ul style={s.noticeList}>
          <li>Status notifications are sent through our approved channel (the contact details on your application).</li>
          <li>You will be notified when your application is received, needs changes, is approved, or is rejected.</li>
          <li>Notifications contain only minimal details — never your license number or wallet address.</li>
          <li>If a notification cannot be delivered, your application is unaffected and an administrator is alerted.</li>
        </ul>
      </div>

      <form onSubmit={handleSubmit} noValidate>
        <div style={s.field}>
          <label style={s.label} htmlFor="name">
            Organization / Provider Name
            <span style={s.required} aria-hidden="true">*</span>
            <span style={s.optional}>(required)</span>
          </label>
          <input
            id="name" name="name" style={{ ...s.input, ...(fieldErrors.name ? s.inputInvalid : {}) }}
            required aria-required="true"
            aria-invalid={fieldErrors.name ? 'true' : 'false'}
            aria-describedby={fieldErrors.name ? 'name-error' : undefined}
            value={form.name} onChange={handleChange}
            placeholder="City General Hospital"
          />
          {fieldErrors.name && (
            <span id="name-error" style={s.fieldError} role="alert">{fieldErrors.name}</span>
          )}
        </div>
        <div style={s.field}>
          <label style={s.label} htmlFor="license_number">
            License Number
            <span style={s.required} aria-hidden="true">*</span>
            <span style={s.optional}>(required)</span>
          </label>
          <input
            id="license_number" name="license_number" style={{ ...s.input, ...(fieldErrors.license_number ? s.inputInvalid : {}) }}
            required aria-required="true"
            aria-invalid={fieldErrors.license_number ? 'true' : 'false'}
            aria-describedby={fieldErrors.license_number ? 'license_number-error' : undefined}
            value={form.license_number} onChange={handleChange}
            placeholder="MED-12345"
          />
          {fieldErrors.license_number && (
            <span id="license_number-error" style={s.fieldError} role="alert">{fieldErrors.license_number}</span>
          )}
        </div>
        <div style={s.field}>
          <label style={s.label} htmlFor="country">
            Country
            <span style={s.required} aria-hidden="true">*</span>
            <span style={s.optional}>(required)</span>
          </label>
          <input
            id="country" name="country" style={{ ...s.input, ...(fieldErrors.country ? s.inputInvalid : {}) }}
            required aria-required="true"
            aria-invalid={fieldErrors.country ? 'true' : 'false'}
            aria-describedby={fieldErrors.country ? 'country-error' : undefined}
            value={form.country} onChange={handleChange}
            placeholder="Nigeria"
          />
          {fieldErrors.country && (
            <span id="country-error" style={s.fieldError} role="alert">{fieldErrors.country}</span>
          )}
        </div>
        <div style={s.field}>
          <label style={s.label} htmlFor="wallet">
            Wallet Address
            <span style={s.optional}>(read-only)</span>
          </label>
          <input
            id="wallet" name="wallet" style={{ ...s.input, color: '#64748b' }}
            value={publicKey} readOnly aria-readonly="true"
            aria-describedby="wallet-hint"
          />
          <span id="wallet-hint" style={s.hint}>This address is used to identify your application.</span>
        </div>

        <button style={s.btn} type="submit" disabled={loading} aria-disabled={loading}>
          {loading ? 'Submitting…' : 'Submit Application'}
        </button>
      </form>

      {error   && <p style={s.error} role="alert">{error}</p>}
      {success && <div style={s.success} role="status" aria-live="polite">{success}</div>}
      {notification && (
        <div
          style={notification.delivered ? s.delivery : s.deliveryWarn}
          role="status"
          aria-live="polite"
        >
          {notification.delivered
            ? `Status notification sent: ${describeNotificationStatus(notification.status)}.`
            : 'We could not deliver your status notification. Your application is still being processed and an administrator has been alerted.'}
        </div>
      )}

      <section style={s.card} aria-labelledby="sandbox-heading">
        <h3 id="sandbox-heading" style={s.cardTitle}>Sandbox Environment</h3>
        <p style={s.cardText}>
          Evaluate the API with isolated synthetic records before requesting production credentials.
          No production data is ever exposed in the sandbox.
        </p>

        <h4 style={{ ...s.cardTitle, fontSize: '0.9rem' }}>Published limits</h4>
        <ul style={s.list}>
          {SANDBOX_LIMITS.map((limit) => (
            <li key={limit.label}>
              {limit.label}: <strong>{limit.value}</strong>
            </li>
          ))}
        </ul>

        <h4 style={{ ...s.cardTitle, fontSize: '0.9rem' }}>Test scenarios</h4>
        <ul style={s.list}>
          {SANDBOX_SCENARIOS.map((scenario) => (
            <li key={scenario.key}>
              <code>{scenario.key}</code> — {scenario.text}
            </li>
          ))}
        </ul>

        <button
          type="button"
          style={s.btnSecondary}
          onClick={handleSandboxReset}
          disabled={resetting}
          aria-disabled={resetting}
        >
          {resetting ? 'Resetting…' : 'Reset Sandbox Data'}
        </button>
        {resetError && <p style={s.error} role="alert">{resetError}</p>}
        {resetMessage && (
          <div style={s.success} role="status" aria-live="polite">{resetMessage}</div>
        )}
      </section>

      <section style={s.card} aria-labelledby="credentials-heading">
        <h3 id="credentials-heading" style={s.cardTitle}>Credential Self-Service</h3>
        <p style={s.cardText}>
          Review credential metadata and last-use information, or request a rotation or revocation.
          Secrets are shown only once at creation and can never be retrieved again.
        </p>
        <Link to="/issuer/credentials" style={s.link}>View credential status →</Link>
      </section>
    </div>
  );
}
