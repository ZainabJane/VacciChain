# Security Policy

## Reporting a Vulnerability

Please report security vulnerabilities **privately**. Do not open a public issue, pull request, or discussion for a suspected vulnerability.

- **Preferred channel:** GitHub Private Vulnerability Reporting — open the repository's **Security** tab and select **Report a vulnerability**. This creates a private advisory visible only to you and the maintainers.
- **Fallback channel:** email the security contact listed in the repository metadata (see [Security contact](#security-contact) below). Use a subject line beginning with `[SECURITY]`.

When reporting, please include only what is needed to understand and reproduce the issue:

- A short description of the vulnerability and its potential impact.
- The affected component, version, or commit.
- Minimal reproduction steps or a proof-of-concept that demonstrates the issue.
- Any suggested remediation, if you have one.

**Do not include** real patient data, protected health information (PHI), production credentials, or live customer data in your report. Use synthetic or redacted examples. If you believe you have encountered exposed PHI, stop and report that fact only — do not copy, download, or forward the data.

## Security Contact

The security contact is published in the repository metadata (the `security` field of `package.json` / repository settings) and is monitored by the maintainers. Reports sent through GitHub Private Vulnerability Reporting or the published contact address are acknowledged within the timelines below.

## Scope

**In scope:**

- This repository's source code, build and release configuration, and CI/CD workflows.
- Deployed services and APIs operated by this project.
- Authentication, authorization, session handling, and access-control logic.
- Handling of sensitive data (including any PHI) by this project's systems.

**Out of scope:**

- Vulnerabilities in third-party dependencies or services that are already publicly disclosed and have an available fix (report those upstream; we will track them).
- Social engineering, physical attacks, or denial-of-service via volumetric traffic.
- Findings that require access to a compromised account, device, or network.
- Automated scanner output without a demonstrated, reproducible impact.
- Missing security headers or best-practice hardening with no demonstrated exploit path (these are welcome as regular issues).

## Triage and Response Timelines

We aim to meet the following targets. Timelines are measured from the time a report is received.

| Stage | Target |
| --- | --- |
| Acknowledgment of report | 2 business days |
| Initial triage and severity assessment | 5 business days |
| Remediation plan shared with reporter | 10 business days |
| Fix for critical/high severity | 30 days |
| Fix for medium severity | 90 days |
| Fix for low severity | Next scheduled release, or 180 days |

Severity is assessed using CVSS v3.1 (or v4.0 where available) plus project-specific impact, including any exposure of patient data. We will tell you the assigned severity and the reasoning behind it.

If a report is out of scope or we cannot reproduce it, we will explain why and close the report with that rationale.

## Coordinated Disclosure

We follow coordinated disclosure:

- We ask that you give us the timelines above to remediate before any public disclosure.
- We will keep you informed of progress and coordinate a disclosure date with you.
- We will credit you in the advisory and release notes unless you prefer to remain anonymous.
- If we cannot meet a timeline, we will tell you and agree on a revised disclosure date.
- If a vulnerability is being actively exploited or patient data is at risk, we may disclose earlier to protect users; we will notify you first where possible.

Please do not disclose the vulnerability publicly, including on social media or in a public issue, before the coordinated disclosure date.

## Safe Harbor

We consider security research conducted in good faith under this policy to be authorized. We will not pursue legal action or ask law enforcement to investigate researchers who:

- Follow this policy and the timelines above.
- Avoid privacy violations, data destruction, and service disruption.
- Do not access, modify, or exfiltrate data beyond what is necessary to demonstrate the vulnerability.
- Do not use real patient data or production credentials.

## Triage Runbook (Maintainers)

Use this runbook when a report arrives. The goal is to triage quickly **without collecting sensitive patient data or unnecessary exploit details**.

1. **Acknowledge within 2 business days.** Thank the reporter, confirm receipt, and share this policy. Do not ask for additional data yet.
2. **Open a private advisory** (GitHub Security Advisory) or a private tracking issue restricted to maintainers. Record the report ID, date received, and reporter contact preference.
3. **Ask only for what is necessary.** Request the minimum needed to reproduce and assess impact:
   - Affected component/version and a short description of impact.
   - Minimal reproduction steps using synthetic data.
   - **Do not request** patient data, PHI, production credentials, full database dumps, or complete exploit chains. If a reporter volunteers sensitive data, do not store it in the advisory or issue tracker — note that it was received and ask them to delete it.
   - If reproduction requires sensitive data, work with the reporter to build a synthetic or redacted case instead.
4. **Assess severity** using CVSS plus project impact. Note whether any patient data could be affected, without collecting that data.
5. **Assign an owner and remediation target** per the timelines table. Update the advisory with the plan and share it with the reporter within 10 business days.
6. **Remediate and verify.** Develop the fix in a private branch or fork, add a regression test using synthetic data, and verify the fix against the reporter's reproduction.
7. **Coordinate disclosure.** Agree a disclosure date with the reporter, publish the advisory and release notes, and credit the reporter (unless anonymous).
8. **Close out.** Record lessons learned, file follow-up hardening issues, and confirm no sensitive data was retained in the advisory or tracker.

### Simulated Report Walkthrough

To validate this process, maintainers run a simulated report at least once per release cycle:

1. A maintainer submits a synthetic report through GitHub Private Vulnerability Reporting describing a hypothetical access-control flaw, using only synthetic data.
2. The on-call maintainer acknowledges within 2 business days and triages within 5 business days.
3. During triage, confirm that **no patient data and no exploit details beyond a minimal reproduction were requested**.
4. Record the simulated report's timestamps and outcome in the security log, and note any gaps in this runbook.

## Questions

For questions about this policy that are not vulnerability reports, open a regular issue or contact the maintainers through the repository's published contact channels.