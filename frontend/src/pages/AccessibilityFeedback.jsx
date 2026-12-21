import React, { useEffect, useId, useRef, useState } from 'react';

const CATEGORIES = [
  { value: 'keyboard', label: 'Keyboard navigation' },
  { value: 'screen-reader', label: 'Screen reader / assistive technology' },
  { value: 'contrast', label: 'Color contrast or visual clarity' },
  { value: 'captions', label: 'Captions or transcripts' },
  { value: 'forms', label: 'Form labels or error messages' },
  { value: 'other', label: 'Other accessibility barrier' },
];

const INITIAL_FORM = {
  category: '',
  description: '',
  pageUrl: '',
  contactEmail: '',
};

export default function AccessibilityFeedback() {
  const [form, setForm] = useState(INITIAL_FORM);
  const [errors, setErrors] = useState({});
  const [status, setStatus] = useState({ type: 'idle', message: '' });
  const [submitting, setSubmitting] = useState(false);

  const headingId = useId();
  const warningId = useId();
  const statusId = useId();
  const categoryId = useId();
  const categoryErrorId = useId();
  const descriptionId = useId();
  const descriptionErrorId = useId();
  const pageUrlId = useId();
  const contactEmailId = useId();

  const headingRef = useRef(null);
  const categoryRef = useRef(null);
  const descriptionRef = useRef(null);
  const pageUrlRef = useRef(null);
  const contactEmailRef = useRef(null);

  useEffect(() => {
    if (headingRef.current) {
      headingRef.current.focus();
    }
  }, []);

  function handleChange(event) {
    const { name, value } = event.target;
    setForm((prev) => ({ ...prev, [name]: value }));
    if (errors[name]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[name];
        return next;
      });
    }
  }

  function validate() {
    const nextErrors = {};
    if (!form.category) {
      nextErrors.category = 'Please select a category for your report.';
    }
    if (!form.description.trim()) {
      nextErrors.description = 'Please describe the accessibility barrier you encountered.';
    } else if (form.description.trim().length < 10) {
      nextErrors.description = 'Please provide a little more detail (at least 10 characters).';
    }
    if (form.contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.contactEmail.trim())) {
      nextErrors.contactEmail = 'Please enter a valid email address, or leave this field blank.';
    }
    return nextErrors;
  }

  function focusFirstError(nextErrors) {
    if (nextErrors.category && categoryRef.current) {
      categoryRef.current.focus();
    } else if (nextErrors.description && descriptionRef.current) {
      descriptionRef.current.focus();
    } else if (nextErrors.contactEmail && contactEmailRef.current) {
      contactEmailRef.current.focus();
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    const nextErrors = validate();
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      setStatus({
        type: 'error',
        message: 'Your report could not be submitted. Please review the highlighted fields.',
      });
      focusFirstError(nextErrors);
      return;
    }

    setSubmitting(true);
    setStatus({ type: 'pending', message: 'Submitting your accessibility report…' });

    try {
      const response = await fetch('/api/accessibility-feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: form.category,
          description: form.description.trim(),
          pageUrl: form.pageUrl.trim() || (typeof window !== 'undefined' ? window.location.href : ''),
          contactEmail: form.contactEmail.trim() || null,
        }),
      });

      if (!response.ok) {
        throw new Error(`Request failed with status ${response.status}`);
      }

      setForm(INITIAL_FORM);
      setErrors({});
      setStatus({
        type: 'success',
        message:
          'Thank you. Your accessibility report has been submitted and will be triaged by our support team.',
      });
      if (categoryRef.current) {
        categoryRef.current.focus();
      }
    } catch (error) {
      setStatus({
        type: 'error',
        message:
          'We could not submit your report right now. Please try again later or contact support directly.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  const statusRole = status.type === 'error' ? 'alert' : 'status';

  return (
    <main className="accessibility-feedback" aria-labelledby={headingId}>
      <h1 id={headingId} ref={headingRef} tabIndex={-1}>
        Report an accessibility barrier
      </h1>

      <p>
        We want everyone to be able to use this service. Use this form to tell us about any
        accessibility barrier you encounter so we can triage it and link it to a remediation issue.
      </p>

      <div
        id={warningId}
        role="note"
        className="accessibility-feedback__warning"
        aria-label="Important privacy warning"
      >
        <strong>Please do not include credentials or patient data.</strong>
        <p>
          Do not enter passwords, access tokens, API keys, personal health information, patient
          records, or any other sensitive data in this form. Describe the barrier you experienced
          only. Reports are reviewed by our support team and may be shared with engineering to
          track remediation.
        </p>
      </div>

      <form onSubmit={handleSubmit} noValidate aria-describedby={warningId}>
        <div className="accessibility-feedback__field">
          <label htmlFor={categoryId}>
            Category <span aria-hidden="true">*</span>
          </label>
          <select
            id={categoryId}
            name="category"
            ref={categoryRef}
            value={form.category}
            onChange={handleChange}
            required
            aria-required="true"
            aria-invalid={errors.category ? 'true' : undefined}
            aria-describedby={errors.category ? categoryErrorId : undefined}
          >
            <option value="">Select a category…</option>
            {CATEGORIES.map((category) => (
              <option key={category.value} value={category.value}>
                {category.label}
              </option>
            ))}
          </select>
          {errors.category && (
            <p id={categoryErrorId} className="accessibility-feedback__error" role="alert">
              {errors.category}
            </p>
          )}
        </div>

        <div className="accessibility-feedback__field">
          <label htmlFor={descriptionId}>
            Describe the barrier <span aria-hidden="true">*</span>
          </label>
          <textarea
            id={descriptionId}
            name="description"
            ref={descriptionRef}
            value={form.description}
            onChange={handleChange}
            rows={6}
            required
            aria-required="true"
            aria-invalid={errors.description ? 'true' : undefined}
            aria-describedby={errors.description ? descriptionErrorId : warningId}
          />
          {errors.description && (
            <p id={descriptionErrorId} className="accessibility-feedback__error" role="alert">
              {errors.description}
            </p>
          )}
        </div>

        <div className="accessibility-feedback__field">
          <label htmlFor={pageUrlId}>Page or feature where this occurred (optional)</label>
          <input
            id={pageUrlId}
            name="pageUrl"
            type="text"
            ref={pageUrlRef}
            value={form.pageUrl}
            onChange={handleChange}
            aria-describedby={warningId}
          />
        </div>

        <div className="accessibility-feedback__field">
          <label htmlFor={contactEmailId}>Contact email for follow-up (optional)</label>
          <input
            id={contactEmailId}
            name="contactEmail"
            type="email"
            ref={contactEmailRef}
            value={form.contactEmail}
            onChange={handleChange}
            aria-invalid={errors.contactEmail ? 'true' : undefined}
            aria-describedby={errors.contactEmail ? `${contactEmailId}-error` : undefined}
          />
          {errors.contactEmail && (
            <p id={`${contactEmailId}-error`} className="accessibility-feedback__error" role="alert">
              {errors.contactEmail}
            </p>
          )}
        </div>

        <div className="accessibility-feedback__actions">
          <button type="submit" disabled={submitting} aria-busy={submitting ? 'true' : undefined}>
            {submitting ? 'Submitting…' : 'Submit accessibility report'}
          </button>
        </div>
      </form>

      <div
        id={statusId}
        role={statusRole}
        aria-live={status.type === 'error' ? 'assertive' : 'polite'}
        aria-atomic="true"
        className={`accessibility-feedback__status accessibility-feedback__status--${status.type}`}
      >
        {status.message}
      </div>
    </main>
  );
}