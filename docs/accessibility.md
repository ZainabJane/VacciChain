# Accessibility Audit — WCAG AA Contrast

**Date:** 2026-05-28  
**Standard:** WCAG 2.1 AA — 4.5:1 normal text, 3:1 large text (18pt+ or 14pt+ bold) and interactive elements  
**Scope:** `frontend/src` — all pages and components (dark-mode only design)

---

## Summary

| Result | Count |
|--------|-------|
| Failures found | 3 |
| Failures fixed | 3 |
| Remaining failures | 0 |

---

## Full Audit Results

All ratios computed using the WCAG relative luminance formula.

| Foreground | Background | Ratio | Type | Location | Result |
|------------|------------|-------|------|----------|--------|
| `#e2e8f0` | `#0f172a` | 14.48:1 | Normal | Body text / page background | ✅ PASS |
| `#38bdf8` | `#0f172a` | 8.33:1 | Normal | Links / page background | ✅ PASS |
| `#38bdf8` | `#1e293b` | 6.83:1 | Normal | Nav brand, NFTCard vaccine name / card background | ✅ PASS |
| `#38bdf8` | `#0f172a` | 8.33:1 | Large | Landing page title / page background | ✅ PASS |
| `#94a3b8` | `#0f172a` | 6.96:1 | Normal | Landing subtitle / page background | ✅ PASS |
| `#94a3b8` | `#1e293b` | 5.71:1 | Normal | Form labels, secondary text / card background | ✅ PASS |
| `#ffffff` | `#0ea5e9` | 2.77:1 | Normal | Button text / button background | ❌ **FAIL** |
| `#ffffff` | `#475569` | 7.58:1 | Normal | Disconnect button text / button background | ✅ PASS |
| `#4ade80` | `#0f172a` | 10.25:1 | Normal | Connected wallet status / page background | ✅ PASS |
| `#4ade80` | `#14532d` | 5.23:1 | Normal | Vaccinated badge text / badge background | ✅ PASS |
| `#f87171` | `#0f172a` | 6.45:1 | Normal | Error messages / page background | ✅ PASS |
| `#f87171` | `#450a0a` | 5.84:1 | Normal | Unvaccinated badge text / badge background | ✅ PASS |
| `#64748b` | `#1e293b` | 3.07:1 | Normal | NFTCard token ID + issuer / card background | ❌ **FAIL** |
| `#64748b` | `#0f172a` | 3.75:1 | Normal | Wallet address / page background | ❌ **FAIL** |
| `#e2e8f0` | `#1e293b` | 11.87:1 | Normal | Input text / input background | ✅ PASS |

---

## Failures and Fixes

### 1. Button text on button background

| | Before | After |
|-|--------|-------|
| Foreground | `#ffffff` | `#ffffff` |
| Background | `#0ea5e9` (sky-500) | `#0369a1` (sky-700) |
| Ratio | 2.77:1 ❌ | 5.93:1 ✅ |

**Files changed:** `Landing.jsx`, `PatientDashboard.jsx`, `IssuerDashboard.jsx`, `VerifyPage.jsx`

---

### 2. NFTCard token ID and issuer text

| | Before | After |
|-|--------|-------|
| Foreground | `#64748b` (slate-500) | `#94a3b8` (slate-400) |
| Background | `#1e293b` | `#1e293b` |
| Ratio | 3.07:1 ❌ | 5.71:1 ✅ |

**File changed:** `NFTCard.jsx`

---

### 3. Wallet address text in Patient Dashboard

| | Before | After |
|-|--------|-------|
| Foreground | `#64748b` (slate-500) | `#94a3b8` (slate-400) |
| Background | `#0f172a` | `#0f172a` |
| Ratio | 3.75:1 ❌ | 6.96:1 ✅ |

**File changed:** `PatientDashboard.jsx`

---

## Forms — Labels, Errors, and Required Fields

Issuer and onboarding forms communicate field purpose, constraints, and validation status accessibly.

### Labels and error association

- Every form control has a programmatic label: inputs are associated with a `<label htmlFor>` matching the control's `id`, or an `aria-label` where a visible label is not rendered.
- Validation errors are associated with the invalid field via `aria-describedby` pointing at the error message element, and the field is marked `aria-invalid="true"` while invalid.
- Error messages are rendered in a live region (`role="alert"` / `aria-live="assertive"`) so screen readers announce them when validation fails.
- Field purpose and constraints (e.g., format hints) are exposed through `aria-describedby` alongside the error message.

### Required and optional fields

- Required fields are marked with `required` / `aria-required="true"` and a visible required indicator.
- Optional fields are explicitly labeled as optional so the distinction is clear to all users.
- The required/optional distinction is conveyed in text, not by color or asterisk alone.

### Verification

- Run an accessibility checker (e.g., axe DevTools, Lighthouse accessibility audit, or `jest-axe` in tests) against the issuer and onboarding forms and confirm zero label/error-association violations.
- Manually verify with a screen reader that focusing an invalid field announces its label, constraint, and error message.
- Confirm required and optional fields are announced correctly.

---

## Reduced Motion

The app honors the user's `prefers-reduced-motion` setting. When reduced motion is requested, non-essential transitions and animations are disabled or reduced to near-instant.

### Covered areas

- **Navigation:** route/page transitions and nav hover/active animations are suppressed.
- **Skeletons:** loading skeleton shimmer/pulse animations are replaced with a static placeholder.
- **Notifications:** toast/notification enter/exit animations are reduced to instant appearance/disappearance.

### Verification

- Enable reduced motion at the OS level (macOS: System Settings → Accessibility → Display → Reduce motion; Windows: Settings → Accessibility → Visual effects → Animation effects off) or emulate it in DevTools (Rendering → Emulate CSS media feature `prefers-reduced-motion: reduce`).
- Navigate between pages and confirm no non-essential transitions play.
- Trigger loading states and confirm skeletons render statically without shimmer/pulse.
- Trigger a notification and confirm it appears/disappears without animation.
- Confirm all content remains fully usable and no information is conveyed by motion alone.

---

## Verification Status Cues (Color-Independent)

Record validity and revocation are never communicated by color alone. Every status
renders a textual label plus an icon, and exposes an accessible name that does not
depend on color.

| Status | Textual label | Icon | Accessible name | Colors |
|--------|---------------|------|-----------------|--------|
| Valid | `Valid` | ✓ (check) | "Status: Valid" | `#4ade80` on `#14532d` |
| Revoked | `Revoked` | ✕ (cross) | "Status: Revoked" | `#f87171` on `#450a0a` |
| Unknown / not found | `Not found` | ? (question) | "Status: Not found" | `#94a3b8` on `#1e293b` |

- The label text is always visible; the icon is decorative (`aria-hidden="true"`)
  and the accessible name is provided via `aria-label` on the status container.
- Color is a redundant enhancement only — removing it does not change meaning.

---

## Visual Review Checklist

Run this checklist for any change touching status, badge, or verification UI.

### Contrast

- [ ] Status label text meets 4.5:1 against its badge background.
- [ ] Status icons meet 3:1 against their background (non-text contrast).
- [ ] Focus indicators on status-related controls meet 3:1 against adjacent colors.
- [ ] Ratios re-verified with the WCAG relative luminance formula (see table above).

### Color-Vision Simulations

- [ ] Protanopia simulation: Valid vs. Revoked remain distinguishable by label and icon.
- [ ] Deuteranopia simulation: Valid vs. Revoked remain distinguishable by label and icon.
- [ ] Tritanopia simulation: Valid vs. Revoked remain distinguishable by label and icon.
- [ ] Achromatopsia (grayscale) simulation: all statuses remain distinguishable.
- [ ] No status relies on hue alone; text and iconography carry the meaning.

### Assistive Technology

- [ ] Screen reader announces the status label and accessible name.
- [ ] Status is not conveyed solely through `title` or hover-only affordances.

---

## Accessibility Feedback Channel

Users who encounter an accessibility barrier can report it through the in-app
feedback path without disclosing sensitive health records.

### How to report a barrier

1. Open the **Accessibility feedback** link in the footer (or the "Report an
   accessibility barrier" link on any page).
2. Select a **category** from the dropdown:
   - `Keyboard / focus` — focus order, traps, unreachable controls
   - `Screen reader` — missing labels, announcements, semantics
   - `Contrast / visual` — color contrast, color-only meaning, zoom/reflow
   - `Motion` — reduced-motion not honored, distracting animation
   - `Forms` — label/error association, required-field cues
   - `Other` — anything else
3. Describe the barrier: the page, the action attempted, and what happened
   versus what was expected.
4. Submit. A confirmation message is announced in a live region
   (`role="status"`), and a tracking reference is shown.

### Keyboard-accessible path

- The feedback link is reachable in the normal tab order and has a visible
  focus indicator meeting 3:1 contrast.
- The feedback form is fully operable by keyboard: every control is focusable,
  the category dropdown works with arrow keys, and the submit button is
  activated with Enter/Space.
- Focus moves to the first field when the form opens and returns to the
  triggering link when it closes.
- All fields have programmatic labels, and validation errors are associated via
  `aria-describedby` with `aria-invalid="true"` and announced in a live region.

### Do not include sensitive data

The feedback form displays a persistent warning:

> **Do not include credentials, passwords, wallet seed phrases/private keys, or
> patient data (names, dates of birth, diagnoses, vaccination records, or
> record identifiers).** Describe the barrier only — the page, the control, and
> the behavior. Reports are handled as support tickets and are not a secure
> channel for protected health information.

- The warning is visible text (not placeholder-only) and is referenced by the
  description field via `aria-describedby`.
- If a report appears to contain credentials or patient data, triage redacts it
  before the report is linked to a remediation issue.

### Categorization, triage, and remediation linking

1. **Categorize** — each report carries the category selected in the form plus
   the page/route and WCAG success criterion (if known).
2. **Triage** — reports are reviewed on a regular cadence and assigned a
   severity:
   - `Blocker` — a task cannot be completed with assistive technology
   - `Serious` — significant difficulty or workaround required
   - `Moderate` — barrier with an easy workaround
   - `Minor` — cosmetic or low-impact
3. **Link to remediation** — each accepted report is linked to a remediation
   issue (e.g., `Fixes #<issue>` in the remediation PR, and the report
   reference recorded in the issue body). The remediation issue inherits the
   `accessibility` label and the report's category.
4. **Close the loop** — when the remediation issue is closed, the report is
   marked resolved and the reporter (if contact details were provided) is
   notified.

---

## Notes

- The application uses a single dark theme. There is no light mode; light-mode contrast is not applicable.
- All interactive elements (buttons, links) meet the 3:1 minimum after fixes.
- Large text elements (h1, h2) all passed without changes.
- `VerificationBadge` colors (`#4ade80`/`#14532d` and `#f87171`/`#450a0a`) both pass without changes.
- Verification statuses are color-independent: each has a textual label, icon, and
  accessible name (see "Verification Status Cues" above).
