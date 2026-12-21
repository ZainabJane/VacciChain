# Product Personas and Supported Use Cases

This document is the canonical reference for the people who use the platform, the tasks they need to complete, the constraints they operate under, and the accessibility needs that must be met. Feature and privacy decisions should cite the personas and use cases defined here.

> **Status:** Active · **Owner:** Product · **Backlog item:** #221
> **Related:** [Roadmap](./roadmap.md) · [User guides](./guides/README.md)

## How to use this document

- **Feature proposals** must name the persona(s) and use case(s) they serve, and the validated user problem they address (see [Feature-to-problem mapping](#feature-to-problem-mapping)).
- **Privacy reviews** must check the data each persona can see and the minimum data needed for their task.
- **Design and accessibility reviews** must check the accessibility needs listed for each persona.
- If a feature does not map to a validated user problem below, it is not ready for the roadmap.

## Persona summary

| Persona | Primary goal | Key constraint | Critical accessibility need |
| --- | --- | --- | --- |
| [Patient](#patient) | Own and share verifiable health records | Low digital confidence, limited device access | Plain language, large touch targets, screen reader support |
| [Issuer](#issuer) | Issue accurate, trustworthy credentials | Strict data-quality and legal obligations | Keyboard-first workflows, clear error recovery |
| [Administrator](#administrator) | Operate the platform safely and compliantly | Least-privilege access, audit requirements | Dense data views with accessible tables and filters |
| [Verifier](#verifier) | Confirm a credential is valid and current | Time pressure, unreliable connectivity | Fast, unambiguous results; offline fallback |

---

## Patient

**Who they are:** A person who holds health-related credentials (for example vaccination records, test results, or care summaries) issued by a clinic, lab, or public health authority. They may be managing records for themselves or for dependants.

**Primary tasks**
1. Receive and store a credential from an issuer.
2. Review what a credential contains and who issued it.
3. Share a credential with a verifier (in person or remotely), including selective disclosure where supported.
4. Revoke or stop sharing a credential.
5. Get help when something goes wrong (lost device, wrong details, expired credential).

**Constraints**
- May have low digital confidence and limited experience with wallet or credential apps.
- May use a shared or older device, or rely on a caregiver or family member for help.
- May have limited connectivity or data allowance.
- Health data is sensitive; they expect clear control over what is shared and with whom.
- May be under time pressure (for example at a clinic entrance or border).

**Accessibility needs**
- Plain-language labels and instructions; avoid jargon such as "verifiable credential" in primary flows.
- Large touch targets and high-contrast defaults.
- Full screen reader and keyboard support; no reliance on colour alone to convey status.
- Support for text scaling and reduced-motion settings.
- Alternative assisted paths (for example in-person or caregiver-assisted sharing) when the digital path is not usable.

**Privacy expectations**
- See exactly which fields will be shared before confirming.
- Share the minimum data needed for the verifier's task.
- Clear indication of who has received a credential and how to revoke access.

---

## Issuer

**Who they are:** A staff member at a clinic, laboratory, or public health authority who creates and signs credentials on behalf of the organisation.

**Primary tasks**
1. Create a credential for a patient from verified source data.
2. Correct or reissue a credential when details are wrong.
3. Revoke a credential that is no longer valid.
4. Confirm that a credential was delivered and, where permitted, that it was used.
5. Produce audit records for their organisation.

**Constraints**
- Must only issue credentials backed by verified source data.
- Subject to legal, regulatory, and record-keeping obligations.
- Works in high-volume environments with limited time per patient.
- May have restricted network access or work on managed devices.
- Cannot see patient data beyond what their role permits.

**Accessibility needs**
- Keyboard-first workflows for high-volume entry.
- Clear, specific error messages with a path to recovery; never lose entered data on error.
- Accessible form controls with programmatic labels and error associations.
- Sufficient timeouts and session handling that does not interrupt long tasks unexpectedly.

**Privacy expectations**
- Access limited to the minimum patient data needed to issue a credential.
- Every issue, correction, and revocation is logged and attributable.

---

## Administrator

**Who they are:** An operator responsible for configuring and running the platform: managing issuer and verifier registrations, roles, policies, and monitoring.

**Primary tasks**
1. Onboard and offboard issuers and verifiers.
2. Manage roles and permissions using least privilege.
3. Configure and review privacy and retention policies.
4. Monitor system health, errors, and security events.
5. Investigate incidents and produce compliance reports.

**Constraints**
- Must operate under least-privilege access and separation of duties.
- Actions must be auditable and attributable.
- Must not access patient credential contents unless explicitly authorised for a specific incident.
- Balances operational uptime against strict privacy and compliance requirements.

**Accessibility needs**
- Accessible data tables with proper headers, sortable controls, and keyboard navigation.
- Filters and search that work without a mouse.
- Status and alert information conveyed by text as well as colour.
- Consistent, predictable layouts across admin screens.

**Privacy expectations**
- Administrative views show metadata and aggregates by default, not credential contents.
- Any access to sensitive data requires a recorded justification.

---

## Verifier

**Who they are:** A person or system checking that a credential is genuine, current, and meets a stated requirement — for example a receptionist, event steward, or an automated gate.

**Primary tasks**
1. Scan or receive a credential from a patient.
2. Confirm authenticity and validity (signature, expiry, revocation status).
3. Check that the credential satisfies the requirement at hand.
4. Record the outcome where required, using the minimum data necessary.
5. Handle failures (invalid, expired, revoked, unreadable) with a clear next step.

**Constraints**
- Often working under time pressure with a queue of people.
- May have unreliable or no connectivity at the point of verification.
- Must not retain more personal data than the check requires.
- May be a non-specialist using the tool occasionally.

**Accessibility needs**
- Fast, unambiguous pass/fail results with large, high-contrast indicators and accompanying text.
- Works on small screens and in bright outdoor conditions.
- Clear offline behaviour: what can be checked locally and what cannot.
- Accessible error states that tell the verifier what to do next.

**Privacy expectations**
- See only the fields needed to make the verification decision.
- No persistent storage of credential contents by default.

---

## Supported use cases

| ID | Use case | Personas | Validated user problem |
| --- | --- | --- | --- |
| UC-1 | Receive and store a credential | Patient, Issuer | Patients lose paper records and cannot prove status when needed. |
| UC-2 | Review credential contents and issuer | Patient | Patients cannot easily see what a record says or who issued it. |
| UC-3 | Share a credential (full or selective) | Patient, Verifier | Sharing currently exposes more personal data than the check requires. |
| UC-4 | Verify a credential at point of need | Verifier, Patient | Verifiers cannot quickly confirm authenticity or currency. |
| UC-5 | Revoke or stop sharing | Patient, Issuer | Patients and issuers lack a reliable way to invalidate a credential. |
| UC-6 | Correct or reissue a credential | Issuer, Patient | Errors in records are slow and opaque to fix. |
| UC-7 | Onboard and manage issuers/verifiers | Administrator | Access and roles are managed ad hoc without auditability. |
| UC-8 | Audit and report | Administrator, Issuer | Compliance reporting requires manual, error-prone work. |

---

## Feature-to-problem mapping

Each active roadmap feature must map to at least one validated user problem above. Update this table whenever the roadmap changes.

| Roadmap feature | Personas | Use case(s) | Validated user problem |
| --- | --- | --- | --- |
| Credential wallet | Patient | UC-1, UC-2 | Patients lose paper records and cannot prove status when needed. |
| Selective disclosure | Patient, Verifier | UC-3 | Sharing exposes more personal data than the check requires. |
| Verifier scanner | Verifier | UC-4 | Verifiers cannot quickly confirm authenticity or currency. |
| Revocation list | Patient, Issuer, Verifier | UC-5 | No reliable way to invalidate a credential. |
| Issuer console | Issuer | UC-1, UC-6 | Errors in records are slow and opaque to fix. |
| Admin console | Administrator | UC-7, UC-8 | Access and roles are managed ad hoc without auditability. |
| Audit and reporting | Administrator, Issuer | UC-8 | Compliance reporting requires manual, error-prone work. |

> If a roadmap feature is missing from this table, add its mapping before it proceeds to design.

---

## Validation notes

Personas and use cases are validated through:

- Interviews and usability sessions with patients, issuers, administrators, and verifiers.
- Support and incident data showing recurring user problems.
- Accessibility reviews against the needs listed above.

Record the date and source of each validation alongside the relevant use case when it is updated.

## Change log

| Date | Change | Author |
| --- | --- | --- |
| — | Initial persona and use-case reference created (backlog #221). | Product |