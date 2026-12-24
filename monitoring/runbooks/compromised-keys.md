# Compromised Keys Runbook

**Severity:** Critical (P0/P1) · **Owner:** Security On-Call + Platform On-Call · **Last reviewed:** 2025-01-15

This runbook covers suspected or confirmed compromise of cryptographic key material: JWT signing keys, API keys, service-to-service credentials, database passwords, and third-party provider secrets. It applies to both production and staging environments.

Related documentation:
- [JWT key rotation procedure](../../docs/jwt-key-rotation.md)
- [Secrets management policy](../../docs/secrets-management.md)

---

## 1. Detection

### 1.1 Automated signals

| Signal | Source | Threshold / Condition |
| --- | --- | --- |
| Secret scanner alert (committed credential) | CI secret scanning / `gitleaks` | Any finding in a non-archived repo |
| Anomalous JWT signature failures | API gateway metrics | > 50 `invalid_signature` responses / 5 min |
| Token issued from unexpected issuer/`kid` | Auth service logs | `kid` not in active key set |
| Unusual API key usage pattern | Rate limiter / WAF | Spike from new ASN, geo, or user agent |
| Provider breach notification | Third-party vendor email | Any notification of leaked credentials |
| Cloud provider credential exposure alert | Cloud audit / GuardDuty-equivalent | Any alert |
| Failed secret rotation job | Rotation cron | 2 consecutive failures |

### 1.2 Manual reports

- A developer reports a secret pasted into a ticket, chat, or log.
- A customer or researcher reports a leaked credential (bug bounty, support ticket).
- A departing team member had access to shared credentials.
- A laptop or CI runner is reported lost or compromised.

### 1.3 Triage checklist (first 10 minutes)

1. **Confirm the report is real.** Reproduce the signal; rule out benign causes (e.g. a scheduled rotation, a test key in a sandbox).
2. **Identify the key type and scope.** Which secret? Which environment? Which services consume it? Which principals can use it?
3. **Open an incident channel** (`#inc-<id>`) and assign an Incident Commander (IC).
4. **Start the evidence log** (see §5) *before* making changes.
5. **Declare severity:**
   - **P0** — production signing key, production DB credential, or any key with write access to customer data.
   - **P1** — production read-only key, staging key with production-like data, third-party key with billing scope.
   - **P2** — development/sandbox key, or a key already revoked and unused.

---

## 2. Mitigation

> **Order matters.** Preserve evidence (§5) *before* revoking, because revocation destroys the ability to correlate attacker activity with the key.

### 2.1 Contain — revoke or rotate immediately

Follow [docs/secrets-management.md](../../docs/secrets-management.md) for the canonical rotation procedure per secret type. Summary:

| Key type | Immediate action | Reference |
| --- | --- | --- |
| JWT signing key | Add new key to JWKS, switch signing to new `kid`, then remove old key from JWKS after max token TTL | [jwt-key-rotation.md](../../docs/jwt-key-rotation.md) |
| API key (internal) | Revoke in secrets manager; issue replacement; redeploy consumers | secrets-management.md §4 |
| API key (third-party) | Rotate in provider console; update secrets manager; redeploy | secrets-management.md §5 |
| Database password | Rotate via managed rotation; force connection pool recycle | secrets-management.md §6 |
| Service-to-service mTLS cert | Revoke via CA; issue new cert; roll pods | secrets-management.md §7 |
| Cloud IAM access key | Deactivate, then delete; issue replacement with least privilege | secrets-management.md §8 |

**JWT-specific notes:**
- Do **not** delete the old key from JWKS until `max(token_ttl)` has elapsed, or you will invalidate legitimate sessions and cause a self-inflicted outage. See [jwt-key-rotation.md](../../docs/jwt-key-rotation.md) §"Grace period".
- If the key is confirmed used by an attacker, shorten the grace period and force re-authentication by bumping the token `iat` floor (see §2.3).

### 2.2 Contain — block attacker use

- Add offending source IPs/ASNs to the WAF deny list.
- If the key was used to mint tokens, invalidate all sessions issued after the suspected compromise time (session store flush or `iat` floor bump).
- Revoke OAuth refresh tokens for affected principals.
- If a cloud credential was used, review CloudTrail/audit logs for actions taken and revert unauthorized changes.

### 2.3 Verify containment

- Confirm the old credential returns `401`/`403` from every consumer.
- Confirm no new successful authentications with the old key in the last 15 minutes.
- Confirm the new key is live and healthy (canary request succeeds).
- Confirm rotation job completed and secrets manager shows the new version as `AWSCURRENT` (or equivalent).

---

## 3. Rollback

Rollback here means **reverting a rotation that caused an outage**, not restoring a compromised key. A compromised key is *never* restored.

### 3.1 When to roll back

- Rotation caused a service outage (consumers not picking up the new secret).
- New key is misconfigured (wrong algorithm, wrong audience, wrong scope).
- Rotation broke a third-party integration due to provider-side propagation delay.

### 3.2 Rollback procedure

1. **Do not re-enable the compromised key.** If the old key is compromised, rollback is not an option — fix forward instead.
2. If the *new* key is faulty and the *old* key was **not** compromised (e.g. proactive rotation):
   - Re-add the previous key version as `AWSCURRENT` in the secrets manager.
   - Redeploy consumers to pick up the previous version.
   - Verify health; then re-attempt rotation with the fix.
3. If the old key *was* compromised, fix forward:
   - Correct the new key configuration.
   - Redeploy.
   - Escalate to §4 if the fix-forward window exceeds the SLA.

### 3.3 Rollback verification

- All consumers report healthy.
- Auth success rate returns to baseline.
- No `invalid_signature` or `invalid_credential` spikes.

---

## 4. Escalation

| Trigger | Escalate to | Channel | SLA |
| --- | --- | --- | --- |
| P0 declared | Security Lead + Platform Lead + CTO | `#inc-<id>` + page | Immediate |
| Customer data accessed with compromised key | Security Lead + Legal + DPO | `#inc-<id>` + page | Immediate |
| Third-party provider key compromised | Vendor management + Security Lead | `#inc-<id>` | 15 min |
| Rotation not completed within 30 min (P0) or 2 h (P1) | Platform Lead | `#inc-<id>` | Per severity |
| Evidence of ongoing attacker activity | Security Lead + IR retainer | `#inc-<id>` + phone | Immediate |
| Regulatory notification required (GDPR, etc.) | Legal + DPO | `#inc-<id>` | Per legal guidance |

**Escalation contacts:** see `monitoring/runbooks/oncall-contacts.md` (or the on-call schedule in the incident tool).

**External escalation:** if the compromise involves a third-party provider, notify the provider's security contact per their disclosure policy and record the ticket ID in the incident log.

---

## 5. Evidence preservation

Preserve evidence **before** revocation where operationally safe. If revocation must happen first (active attacker), capture what you can in parallel and note the gap in the incident log.

### 5.1 What to capture

- **Secret metadata** (not the secret value): key ID, `kid`, creation date, last-used timestamp, version history, which services referenced it.
- **Access logs:** all requests authenticated with the key in the last 30 days (gateway, auth service, cloud audit logs).
- **Usage anomalies:** source IPs, geos, user agents, request patterns.
- **Rotation history:** who rotated, when, from where.
- **CI/CD logs:** commits and pipeline runs that touched the secret.
- **Chat/ticket reports:** screenshots or exports of the original report.
- **Timeline:** every action taken during the incident, with timestamps and actor.

### 5.2 Where to store

- Create an incident evidence folder in the restricted incident store (access: IC, Security Lead, Legal).
- Export logs to immutable storage (WORM bucket or equivalent) with a hash manifest.
- **Never** paste secret values into the incident channel, tickets, or evidence folder. Reference by key ID only.

### 5.3 Retention

- Retain evidence for the period defined in [docs/secrets-management.md](../../docs/secrets-management.md) §"Audit retention" (minimum 1 year, or longer if legal hold applies).
- Record the retention decision and legal-hold status in the incident record.

---

## 6. Post-incident

1. **Close the incident** only after containment is verified (§2.3) and evidence is secured (§5).
2. **Write a post-incident review** within 5 business days: timeline, root cause, impact, what worked, what didn't, follow-up actions with owners and due dates.
3. **Update this runbook** if any step was unclear, missing, or wrong.
4. **Rotate any other secrets** that shared a blast radius with the compromised key (same repo, same CI runner, same host).
5. **Verify secret scanning** is enabled on all repos that could have leaked the key.

---

## 7. Quick reference card

```
1. TRIAGE      → confirm, scope, declare severity, open #inc-<id>, start evidence log
2. PRESERVE    → capture logs/metadata to immutable store (before revoke if safe)
3. CONTAIN     → revoke/rotate per secrets-management.md; block attacker IPs
4. VERIFY      → old key rejected everywhere; new key healthy
5. ROLLBACK?   → only if new key faulty AND old key not compromised; else fix forward
6. ESCALATE    → per §4 table
7. CLOSE       → post-incident review within 5 days; update runbook
```

**Never:** restore a compromised key · paste secret values into chat/tickets · delete old JWKS entry before token TTL elapses.