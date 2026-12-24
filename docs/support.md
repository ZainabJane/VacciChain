# VacciChain support and record corrections

Use the issuing clinic's verified contact details or your organisation's approved
private support channel. These are proposed first-response targets during local
business hours, subject to operator approval. They do not promise resolution.
If a target is missed, contact the escalation owner with the existing case number.

| Who needs help | First contact | Target | Escalation owner |
| --- | --- | --- | --- |
| Patient with an incorrect or missing record | Issuing clinic's records desk | Two business days | Original issuer, then deployment administrator for disputes |
| Issuer with a pending mint or access problem | Organisation's private service desk | One business day | Deployment administrator for access, network or duplicate risk |
| Integrator with a reproducible software fault | [GitHub issues](https://github.com/ZainabJane/VacciChain/issues/new) using synthetic data | Three business days | Repository maintainer for code, operator for deployment configuration |
| Suspected disclosure, account compromise or outage | Operator's private incident channel immediately | One working hour | On-call administrator and security or privacy lead |

Never send secret keys, seed phrases, JWTs, cookies, API tokens or unnecessary
medical data. Keep wallet addresses, patient IDs, QR codes, logs and screenshots
out of public tickets. Give only the affected service, approximate time,
environment, error category and synthetic steps. If you lack a private channel,
ask the clinic or operator for one before sharing details. Maintainers cannot
correct clinical data. See [troubleshooting](troubleshooting.md) for technical checks.

## Correcting an issued record

1. The patient contacts the original issuer privately. The issuer validates
   identity, consent and the correction against the source record. Open a
   restricted case referencing the network, contract and original token ID.
2. Request administrator review before issuing a replacement. Escalate disputed
   identity, uncertain mint outcomes or an unavailable issuer. Never retry a
   pending mint until the prior transaction has been reconciled.
3. On approval, the original issuer or an authorized administrator revokes the
   incorrect record through the approved operational workflow. Revocation is
   irreversible. Verify the result first. If replacement is delayed, show the
   prior record as revoked and keep the case open.
4. The authorized issuer reviews the [canonical values](issuer-input-and-analytics.md) and issues a separate
   record. A normal mint neither edits nor revokes the old record. Stop on a
   duplicate rejection and escalate without adjusting data to evade validation.
5. After confirmation, record both token IDs, transaction references, reviewer,
   reason and time in the restricted case. Notify the patient privately.
   Keep the history available to authorized reviewers only.

The shared card displays **Active** for an explicit active or non-revoked
record, **Revoked** for revocation alone, and **Superseded** for an explicit
superseded status or a supplied replacement link. Optional `replaced_by` and
`replaces` are token IDs from an authorized source. The current API does
not guarantee those links. Never infer replacement from matching names or dates.
A verifier scanning a particular token must use that record's result. An absent
token on a paginated response is unknown, even when the wallet has other active
records. Recheck stale results live before relying on them.
