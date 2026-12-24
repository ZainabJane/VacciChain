# Secrets Management for Production

This document outlines how VacciChain manages secrets in production environments.

## Overview

Secrets (Stellar keys, JWT secret, API credentials) must never be stored in flat files, environment variables visible in `docker inspect`, or baked into container images. VacciChain supports multiple secrets management backends.

This also applies to Terraform: AWS account IDs, region, state bucket names, and environment-specific values are supplied explicitly per environment (see `docs/terraform-backend.md`). Terraform state credentials (e.g. `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`) are **never** written into `.tf` files, committed `.tfvars` files, or backend configuration blocks. Backend configuration is passed at init time via a separate, uncommitted file (e.g. `-backend-config=backend.staging.hcl`) or environment variables, and those files are excluded via `.gitignore`.

## Supported Backends

### AWS Secrets Manager (Recommended)

**Setup:**

1. Create secrets in AWS Secrets Manager:
   ```bash
   aws secretsmanager create-secret \
     --name vaccichain/prod/stellar \
     --secret-string '{
       "STELLAR_NETWORK": "mainnet",
       "HORIZON_URL": "https://horizon.stellar.org",
       "SOROBAN_RPC_URL": "https://soroban-rpc.stellar.org",
       "STELLAR_NETWORK_PASSPHRASE": "Public Global Stellar Network ; September 2015",
       "VACCINATIONS_CONTRACT_ID": "C...",
       "ADMIN_SECRET_KEY": "S...",
       "ADMIN_PUBLIC_KEY": "G...",
       "SEP10_SERVER_KEY": "S...",
       "ISSUER_SECRET_KEY": "S...",
       "JWT_SECRET": "..."
     }'
   ```

2. Grant IAM permissions to ECS task role:
   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Action": [
           "secretsmanager:GetSecretValue",
           "secretsmanager:DescribeSecret"
         ],
         "Resource": "arn:aws:secretsmanager:*:*:secret:vaccichain/*"
       }
     ]
   }
   ```

3. Update ECS task definition to use `secretsManagerSecrets`:
   ```json
   {
     "name": "backend",
     "secrets": [
       {
         "name": "STELLAR_NETWORK",
         "valueFrom": "arn:aws:secretsmanager:region:account:secret:vaccichain/prod/stellar:STELLAR_NETWORK::"
       }
     ]
   }
   ```

### HashiCorp Vault

**Setup:**

1. Store secrets in Vault:
   ```bash
   vault kv put secret/vaccichain/prod \
     STELLAR_NETWORK=mainnet \
     HORIZON_URL=https://horizon.stellar.org \
     ...
   ```

2. Configure Vault agent in container:
   ```hcl
   vault {
     address = "https://vault.example.com:8200"
     retry {
       num_retries = 5
     }
   }

   auto_auth {
     method {
       type = "kubernetes"
       config = {
         role = "vaccichain"
       }
     }
   }

   template {
     source = "/etc/vault/templates/.env.tpl"
     destination = "/app/.env"
     command = "kill -HUP $MAINPID"
   }
   ```

### Environment Variables (Development Only)

For local development, use `.env` files (never commit to git):

```bash
cp .env.example .env
# Edit .env with local values
```

## Key custody and rotation

Every secret in VacciChain has a named owner, a single authoritative storage location, a rotation cadence, a compromise response, and a verification step. The full runbooks — including role separation, emergency rotation procedures, and the record of the non-production exercise — live in [`docs/key-custody-runbook.md`](key-custody-runbook.md). This section is the summary; the runbook is authoritative.

### Role separation

No single person may both create and approve a rotation. The runbook defines three roles:

- **Key owner** — accountable for the key's lifecycle, schedules rotations, and initiates emergency rotation.
- **Custodian** — holds write access to the secret store (AWS Secrets Manager / Vault) and performs the rotation.
- **Approver** — reviews and approves the change (second pair of eyes) and confirms the verification step passed.

In production, the custodian and approver must be different people. Break-glass access for a single operator requires a recorded incident ticket and post-hoc review.

### Key inventory (summary)

| Key | Owner | Storage | Rotation cadence | Compromise response | Verification |
| --- | --- | --- | --- | --- | --- |
| `JWT_SECRET` | Backend lead | AWS Secrets Manager / Vault (`vaccichain/<env>/stellar`) | Quarterly, or immediately on suspicion | Rotate immediately; all sessions invalidated (users re-authenticate) | Old tokens rejected with 401; new login succeeds |
| `SEP10_SERVER_KEY` | Auth service owner | AWS Secrets Manager / Vault | Quarterly, or on suspicion | Rotate; republish `SEP-10` `SIGNING_KEY` in `stellar.toml`; re-verify challenge/response | `GET /.well-known/stellar.toml` shows new key; SEP-10 challenge verifies |
| `ISSUER_SECRET_KEY` | Token/issuer owner | AWS Secrets Manager / Vault, restricted to issuer role | Annually, or on suspicion | Rotate; update issuer account on-chain; notify holders; freeze if needed | Issuer public key matches on-chain account; test issuance succeeds |
| `ADMIN_SECRET_KEY` | Platform admin owner | AWS Secrets Manager / Vault, break-glass only | Quarterly, or on suspicion | Rotate; transfer contract admin role on-chain; revoke old key | Contract admin matches new public key; admin-only call succeeds |
| Cloud secrets (AWS access keys, RDS creds, Terraform state creds) | Platform/DevOps owner | AWS Secrets Manager / IAM roles (no long-lived keys where avoidable) | 90 days, or immediately on suspicion | Disable old credential, issue new, audit CloudTrail for misuse | Old credential denied; new credential works; CloudTrail shows no unexpected use |

Exact values are never written in this document, in tickets, or in chat — only key names and locations.

### Emergency rotation

On suspected compromise, follow the "Emergency rotation" procedure in the runbook: the key owner declares the incident, the custodian rotates the key out-of-band, the approver confirms the verification step, and the incident is recorded. Do not wait for the scheduled cadence.

### Non-production exercise

The runbook must be exercised end-to-end in a non-production environment (staging) at least once per quarter and after any material change to the secret store. The exercise uses placeholder values only — no production secret values are copied into staging, logs, or the exercise record. The exercise record (date, participants, roles, steps completed, issues found) is kept in the runbook.
## Stellar Key Inventory

Stellar keys are separated by **role** and **environment**. No key is reused across roles or across testnet/mainnet, so a compromise of one key has a bounded blast radius. This inventory records metadata only — **never** store secret values (the `S...` seed) in this document, in tickets, or in chat.

| Key role | Environment | Public key reference | Custody method | Permitted operations |
| --- | --- | --- | --- | --- |
| `ADMIN` (contract admin) | mainnet | `ADMIN_PUBLIC_KEY` in `vaccichain/prod/stellar` | AWS Secrets Manager, KMS-encrypted, break-glass IAM role, manual approval | Contract upgrade/initialize, set admin, pause/unpause. **Not** used by the running backend. |
| `ADMIN` (contract admin) | testnet | `ADMIN_PUBLIC_KEY` in `vaccichain/testnet/stellar` | AWS Secrets Manager (testnet account), developer role | Same as mainnet, testnet contract only. |
| `ISSUER` (asset issuer) | mainnet | `ISSUER_PUBLIC_KEY` in `vaccichain/prod/stellar` | AWS Secrets Manager, offline signing workstation | Issue/burn the vaccination credential asset, set issuer flags. **Not** a contract signer. |
| `ISSUER` (asset issuer) | testnet | `ISSUER_PUBLIC_KEY` in `vaccichain/testnet/stellar` | AWS Secrets Manager (testnet account), developer role | Same as mainnet, testnet asset only. |
| `SEP10_SERVER` (server signing) | mainnet | `SEP10_SERVER_PUBLIC_KEY` in `vaccichain/prod/stellar` | AWS Secrets Manager, ECS task role (read-only), rotated quarterly | Sign SEP-10 challenge transactions and server-side transaction envelopes only. |
| `SEP10_SERVER` (server signing) | testnet | `SEP10_SERVER_PUBLIC_KEY` in `vaccichain/testnet/stellar` | AWS Secrets Manager (testnet account), ECS task role | Same as mainnet, testnet only. |
| `BACKEND_SIGNER` (Soroban tx submitter) | mainnet | `BACKEND_SIGNER_PUBLIC_KEY` in `vaccichain/prod/stellar` | AWS Secrets Manager, ECS task role (read-only), rotated quarterly | Submit vaccination-record transactions to the contract. No admin/issuer rights. |
| `BACKEND_SIGNER` (Soroban tx submitter) | testnet | `BACKEND_SIGNER_PUBLIC_KEY` in `vaccichain/testnet/stellar` | AWS Secrets Manager (testnet account), ECS task role | Same as mainnet, testnet only. |

Custody rules:

- **Mainnet admin and issuer keys** are never mounted into application containers. They are held in a separate AWS account/secret path and used only from a controlled signing workstation or a manual break-glass procedure.
- **Server keys** (`SEP10_SERVER`, `BACKEND_SIGNER`) are the only Stellar keys readable by the production ECS task role, and only from the `vaccichain/prod/stellar` secret.
- **Testnet keys** live under `vaccichain/testnet/*` and are never referenced by production task definitions or production Terraform.
- Every key has a distinct public key per environment; the same public key must never appear in both the testnet and mainnet inventories.

## Production Key Validation

Production configuration is validated at startup (and in CI before deploy) so that misconfigured keys fail fast instead of silently weakening security:

1. **Reject testnet keys in production.** When `STELLAR_NETWORK=mainnet` (or `NODE_ENV=production`), startup fails if:
   - `STELLAR_NETWORK_PASSPHRASE` is not the mainnet passphrase (`Public Global Stellar Network ; September 2015`), or `HORIZON_URL` / `SOROBAN_RPC_URL` point at testnet hosts (`horizon-testnet.stellar.org`, `soroban-testnet.stellar.org`);
   - any configured public key matches a key recorded in the testnet inventory (see the table above) or is a known testnet-only key;
   - a secret is sourced from a `vaccichain/testnet/*` path.
2. **Reject unnecessary signer privileges.** For each production key, the validator checks the on-chain account/contract configuration and refuses to start (or fails the deploy check) if:
   - `SEP10_SERVER` or `BACKEND_SIGNER` holds the contract admin role, issuer rights, or any account signer weight beyond submitting its own transactions;
   - `ISSUER` is registered as a contract signer or holds admin rights;
   - `ADMIN` is configured as a runtime signer for the backend service;
   - any account has more than one active signer for the same role, or a signer weight that allows unilateral admin actions without the expected threshold.
3. **Reject shared keys.** The same public key must not be used for two different roles, and no key may be shared between testnet and mainnet.
4. **Fail closed.** Validation errors are fatal in production; they are logged with the key role and public key only — never the secret value.
## Authentication Key Storage and Rotation

The independent backend authentication assessment (Backlog #186) reviewed SEP-10 verification, JWT issuance, key storage, role mapping, and session lifecycle. The following controls are required for the authentication-related secrets listed below.

### Key inventory and classification

| Secret | Purpose | Storage requirement | Rotation cadence |
| --- | --- | --- | --- |
| `JWT_SECRET` | Signs and verifies session JWTs | Secrets Manager / Vault only; injected at runtime | Quarterly, and immediately on suspected exposure |
| `SEP10_SERVER_KEY` | Signs SEP-10 challenge transactions | Secrets Manager / Vault only; never in image or `.env` | Quarterly, coordinated with client challenge validation |
| `ISSUER_SECRET_KEY` | Signs vaccination credentials | Secrets Manager / Vault only; restricted to issuer role | Quarterly, or per issuer policy |
| `ADMIN_SECRET_KEY` | Contract administration | Secrets Manager / Vault only; break-glass access | Quarterly, or after any admin session |
| `ADMIN_PUBLIC_KEY`, `VACCINATIONS_CONTRACT_ID` | Non-secret identifiers | May be plain config | N/A |

### Required operational controls

- **No flat-file or image storage**: Authentication keys must not be baked into container images, committed to git, or written to `.env` files outside local development. In development, use throwaway keys generated per developer.
- **Least-privilege access**: Only the backend task role (or Vault role) may read `JWT_SECRET`, `SEP10_SERVER_KEY`, `ISSUER_SECRET_KEY`, and `ADMIN_SECRET_KEY`. Human access is read-only and audited.
- **Single active signing key**: Rotate one authentication key at a time. For `JWT_SECRET`, deploy the new value and allow existing sessions to expire (or force re-authentication) rather than accepting both keys indefinitely.
- **SEP-10 key rotation**: Publish the new `SEP10_SERVER_KEY` public key in the SEP-10 `SIGNING_KEY` response before switching the signing key, and keep the previous key valid only for the overlap window required by clients.
- **Issuer/admin key rotation**: Update the on-chain signer/administrator before retiring the old key; never leave an old admin key authorized after rotation.
- **Session invalidation**: Rotating `JWT_SECRET` invalidates all sessions. Confirm that clients re-authenticate via SEP-10 and that role mapping is re-evaluated from the token's `sub`/role claims, not cached.
- **Audit logging**: Log key reads and rotation events (without secret values) to CloudTrail or Vault audit devices.

### Verification after rotation

```bash
# Confirm the running container does not expose auth secrets in its environment
docker exec vaccichain-backend env | grep -E 'JWT_SECRET|SEP10_SERVER_KEY|ISSUER_SECRET_KEY|ADMIN_SECRET_KEY'

# Confirm no auth keys are present in the image or repo
grep -rE 'JWT_SECRET|SEP10_SERVER_KEY|ISSUER_SECRET_KEY|ADMIN_SECRET_KEY' --include='*.tf' --include='*.tfvars' --include='Dockerfile*' .

# Confirm SEP-10 challenge is signed by the new key
curl -s "$API_URL/auth/sep10/challenge?account=$ACCOUNT" | jq -r '.transaction' | base64 -d | grep -o 'SIGNING_KEY.*'

# Confirm old JWTs are rejected after JWT_SECRET rotation
curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $OLD_TOKEN" "$API_URL/auth/me"
```

The first two commands should return no secret values; the last two should show the new signing key and a `401` for the retired token.

## Secret Rotation
=======

All secrets must be rotatable without undocumented downtime. The table below lists every secret class, the environments it exists in, and the rotation procedure.

| Secret | Environments | Rotation method | Downtime |
| --- | --- | --- | --- |
| API credentials (third-party API keys) | staging, prod | Dual-key overlap: issue new key, deploy, revoke old key | None |
| `JWT_SECRET` | staging, prod | Dual-secret overlap (see below) | None |
| SEP-10 server key (`SEP10_SERVER_KEY`) | staging, prod | Dual-key overlap with `SEP10_SERVER_KEY_NEXT` | None |
| Stellar admin key (`ADMIN_SECRET_KEY`) | staging, prod | On-chain key rotation (see below) | None |
| Stellar issuer key (`ISSUER_SECRET_KEY`) | staging, prod | On-chain issuer rotation (see below) | None |
| Cloud credentials (AWS IAM access keys, ECS task role) | staging, prod | Create new access key, deploy, deactivate old key | None |
| Terraform state credentials | staging, prod | New access key via profile/role, re-run `terraform init` | None |

### AWS Secrets Manager
=======

1. Update secret value:
   ```bash
   aws secretsmanager update-secret \
     --secret-id vaccichain/prod/stellar \
     --secret-string '{...new values...}'
   ```

2. Restart containers to pick up new values:
   ```bash
   # ECS
   aws ecs update-service \
     --cluster vaccichain-prod \
     --service backend \
     --force-new-deployment

   # Docker Compose
   docker-compose up -d --force-recreate
   ```

### Vault

1. Update secret:
   ```bash
   vault kv put secret/vaccichain/prod KEY=new_value
   ```

2. Vault agent automatically reloads and restarts the application via the `command` hook.

### JWT Secret Rotation (Zero Downtime)

`JWT_SECRET` signs session tokens. Rotating it naively invalidates every active session. Use a dual-secret overlap window:

1. Generate a new secret and set it as `JWT_SECRET_NEXT` alongside the existing `JWT_SECRET`.
2. Deploy. The backend signs new tokens with `JWT_SECRET_NEXT` and verifies tokens against both `JWT_SECRET` and `JWT_SECRET_NEXT`.
3. Wait for the maximum token lifetime (default 24h) to elapse so all old tokens expire.
4. Promote: set `JWT_SECRET` to the new value, remove `JWT_SECRET_NEXT`, and deploy again.
5. Confirm old tokens are rejected (see Verification).

### SEP-10 Server Key Rotation (Zero Downtime)

SEP-10 challenges are signed by the server key and verified by clients against the key published in `stellar.toml`.

1. Generate a new keypair. Add the new public key to `SIGNING_KEY` in `stellar.toml` (multiple keys are allowed) and publish it.
2. Set `SEP10_SERVER_KEY_NEXT` to the new secret key and deploy. The server signs new challenges with the new key and accepts challenges signed by either key.
3. Wait for the challenge TTL (default 15 minutes) plus a safety margin.
4. Promote `SEP10_SERVER_KEY` to the new value, remove `SEP10_SERVER_KEY_NEXT`, and deploy.
5. Remove the old public key from `stellar.toml` after all clients have refreshed.

### Stellar Admin Key Rotation

The admin key controls contract administration (`VACCINATIONS_CONTRACT_ID`).

1. Generate a new admin keypair. Store the secret in Secrets Manager/Vault under a new version.
2. From the current admin account, invoke the contract's `set_admin` (or equivalent admin-transfer entrypoint) with the new public key. Verify on-chain that the admin changed.
3. Update `ADMIN_SECRET_KEY` / `ADMIN_PUBLIC_KEY` in the secret store and deploy.
4. Verify the backend can still submit admin transactions.
5. Fund and then drain/merge the old admin account so it holds no balance and cannot be used.

### Stellar Issuer Key Rotation

The issuer key signs vaccination credential assets.

1. Generate a new issuer keypair and store it in the secret store.
2. Publish the new issuer public key in `stellar.toml` (`CURRENCIES[].issuer`) alongside the old one.
3. Deploy with `ISSUER_SECRET_KEY` set to the new key. New credentials are issued under the new issuer.
4. Keep the old issuer key available for verification of previously issued credentials until they expire or are re-issued.
5. Once no outstanding credentials reference the old issuer, remove the old key from `stellar.toml` and delete it from the secret store.

### Cloud Credential Rotation (AWS)

1. Create a second access key for the IAM user/role:
   ```bash
   aws iam create-access-key --user-name vaccichain-deploy
   ```
2. Update the secret store / CI secret with the new key pair and deploy or re-run the pipeline.
3. Verify the new key works (e.g. `aws sts get-caller-identity` from the deployed task).
4. Deactivate the old key, monitor for errors for 24h, then delete it:
   ```bash
   aws iam update-access-key --user-name vaccichain-deploy --access-key-id <old> --status Inactive
   aws iam delete-access-key --user-name vaccichain-deploy --access-key-id <old>
   ```
5. For ECS task roles, prefer rotating the role's permissions rather than long-lived keys; task roles issue short-lived credentials automatically.

### Terraform State Credentials

Terraform backend configuration and state credentials follow the same rules as application secrets:

- **No credentials in Terraform files**: Never hardcode `access_key`, `secret_key`, `token`, or account/region values in `backend` blocks or `.tf` files.
- **Separate backend config files**: Use per-environment files such as `backend.staging.hcl` / `backend.prod.hcl` that contain only non-secret values (bucket, key, region, dynamodb table). These are passed with `terraform init -backend-config=...` and are not committed if they contain account-specific identifiers.
- **Credentials via environment or profile**: Provide state credentials through `AWS_PROFILE`, environment variables, or an assumed role — never through committed files.
- **Validate per environment**: Run `terraform init -backend-config=backend.<env>.hcl` and `terraform plan` for each environment to confirm the correct state bucket is targeted before applying.
- **Rotation**: Rotate the state access key using the AWS procedure above, then re-run `terraform init -reconfigure -backend-config=backend.<env>.hcl` in each environment to confirm the new credentials work.

## Rotation Drill

Run this drill quarterly (and before any production rotation) in **staging** first, then repeat in **prod** during a maintenance window. The drill proves that old keys are invalidated and that no secret leaks into logs or artifacts.

### Drill procedure

1. **Record baseline.** Snapshot the current secret versions and the set of active keys:
   ```bash
   aws secretsmanager list-secret-version-ids --secret-id vaccichain/staging/stellar
   ```
2. **Rotate one secret class at a time** using the procedures above (API, JWT, SEP-10, admin, issuer, cloud). After each rotation, confirm the service is healthy:
   ```bash
   curl -fsS https://staging.vaccichain.example/healthz
   ```
3. **Verify old-key invalidation.**
   - JWT: a token minted before rotation must be rejected once the overlap window ends (`401`).
   - SEP-10: a challenge signed by the old server key must be rejected after promotion.
   - Admin/issuer: an on-chain call signed by the old key must fail (`tx_bad_auth`).
   - Cloud: the deactivated access key must fail `aws sts get-caller-identity`.
4. **Scan logs and artifacts for leaked secrets.** Run the checks in the Verification section against logs, container images, build artifacts, and CI output. Any match is a drill failure and must be treated as an incident.
5. **Record results** in the drill log (date, operator, secret classes rotated, invalidation evidence, scan output). Do not paste secret values into the log.

### Drill acceptance criteria

- Every secret class in the rotation table was rotated at least once.
- Old keys were demonstrably rejected after rotation.
- Log/artifact scans returned no secret material.
- No undocumented downtime occurred; any downtime is documented in the drill log.

## Compromise Runbook (Emergency Revocation)

Use this runbook when a secret is suspected or confirmed compromised. Act immediately; do not wait for a maintenance window.

### Immediate steps (first 15 minutes)

1. **Declare an incident** in the incident channel and page the security on-call.
2. **Identify the secret class and affected environments** using the table below.
3. **Revoke the compromised secret immediately** (do not use the zero-downtime overlap — revoke first, restore service after):
   - **API credentials**: revoke the key in the third-party provider console, then issue a replacement.
   - **`JWT_SECRET`**: set a brand-new `JWT_SECRET` with no overlap and deploy. All sessions are invalidated — this is intended.
   - **SEP-10 server key**: remove the compromised public key from `stellar.toml`, set a new `SEP10_SERVER_KEY`, and deploy.
   - **Stellar admin key**: immediately transfer contract admin to a new key (`set_admin`), then drain the compromised account.
   - **Stellar issuer key**: stop issuance, publish a new issuer in `stellar.toml`, rotate `ISSUER_SECRET_KEY`, and mark credentials issued by the compromised key for re-issuance.
   - **Cloud credentials**: deactivate and delete the access key (`aws iam update-access-key --status Inactive` then `delete-access-key`), revoke any sessions (`aws iam put-user-policy` deny or `aws sts` revocation), and review CloudTrail for misuse.
4. **Rotate dependent secrets** that may have been exposed alongside the compromised one (e.g. rotate the whole `vaccichain/<env>/stellar` secret bundle).
5. **Preserve evidence**: export relevant CloudTrail/Vault audit logs and application logs to a restricted bucket before they rotate out.

### Affected environments

| Secret class | Staging | Production | Shared across envs? |
| --- | --- | --- | --- |
| API credentials | Yes | Yes | No — separate keys per env |
| `JWT_SECRET` | Yes | Yes | No |
| SEP-10 server key | Yes | Yes | No |
| Stellar admin key | Yes | Yes | No — separate contract per env |
| Stellar issuer key | Yes | Yes | No |
| Cloud credentials | Yes | Yes | No — separate IAM users/roles |
| Terraform state credentials | Yes | Yes | No — separate state buckets |

If a secret is found to be shared across environments, treat **all** environments as compromised and rotate in every environment.

### Follow-up (within 24 hours)

- Confirm old credentials are rejected everywhere (repeat the invalidation checks from the Rotation Drill).
- Scan logs and artifacts for the compromised value and purge any matches.
- Write a post-incident review covering detection, blast radius, and any process gaps.
- Update this runbook if the response revealed missing steps.

## Production Access Governance

Human access to production AWS accounts, databases, logs, and signing systems is limited, time-bounded, and auditable. The operational procedures for granting, reviewing, and revoking access live in the [Production Access Review Runbook](./runbooks/production-access-review.md).

### Time-Bounded Roles

All human production access is granted through short-lived, role-based sessions — never long-lived IAM users, static database passwords, or shared credentials.

| System | Access Mechanism | Default Session | Max Session |
| --- | --- | --- | --- |
| AWS (console/CLI) | IAM Identity Center (SSO) permission sets assumed via `aws sso login` | 1 hour | 8 hours |
| Production databases | IAM database authentication or Vault dynamic credentials | 1 hour | 4 hours |
| Production logs (CloudWatch, log archives) | SSO permission set scoped to log read actions | 1 hour | 8 hours |
| Signing systems (Stellar admin/issuer keys, KMS signing) | KMS key policy + SSO role, or Vault transit role | 15 minutes | 1 hour |

- Permission sets are least-privilege and scoped per environment (`vaccichain-prod-readonly`, `vaccichain-prod-operator`, `vaccichain-prod-breakglass`).
- Standing access to signing systems is not granted; signing operations require an approved, time-boxed role assumption.
- Access requests are recorded in the ticketing system with a business justification and an expiry.

### Strong Authentication

- All production access requires SSO with **MFA enforced** (hardware security key or authenticator app; SMS is not permitted).
- Root accounts have no access keys and are protected by hardware MFA; root use is itself a break-glass event.
- Session policies deny access when MFA is absent (`aws:MultiFactorAuthPresent` must be `true`).
- Database and Vault logins are federated through the same SSO identity provider; local production accounts are disabled.

### Periodic Access Review

- **Monthly**: Review all IAM Identity Center assignments, permission sets, and Vault roles against the current on-call and team roster; remove stale or excessive grants.
- **Quarterly**: Full access recertification signed off by the security owner, including review of KMS key policies, database roles, and any break-glass usage from the prior quarter.
- **On change**: Any team departure or role change triggers immediate revocation within one business day.
- Review evidence (who reviewed, what was removed, date) is attached to the runbook ticket and retained for audit.

## Break-Glass Controls

Break-glass access is an emergency-only path for when normal SSO, MFA, or role assumption is unavailable (e.g. identity provider outage, lost MFA device, or a production incident requiring immediate privileged action).

### Activation

1. Declare the incident and notify the on-call lead in the incident channel.
2. Assume the `vaccichain-prod-breakglass` role (or retrieve the sealed break-glass credential from the offline vault) using the documented procedure in the [Production Access Review Runbook](./runbooks/production-access-review.md).
3. State the reason and expected duration in the incident channel before performing any action.
4. Break-glass sessions are capped at **1 hour** and expire automatically; extensions require a second approver.

### Logging and Alerting

- Every break-glass assumption emits a CloudTrail event and a structured audit log entry (`event: breakglass.assumed`) including actor, reason, and ticket ID.
- An alert is sent immediately to the security on-call channel and the security owner via the alerting pipeline (see `docs/alerting.md`). Alerts fire on role assumption, root login, MFA device changes, and failed break-glass attempts.
- All actions performed during the session are captured in CloudTrail and correlated to the incident ticket.

### Post-Incident Review

- Within **2 business days** of any break-glass use, the incident owner completes a post-incident review documenting: why normal access failed, what actions were taken, whether the access was necessary, and follow-up items.
- The review is recorded in the runbook ticket and reviewed at the next monthly access review.
- Break-glass credentials are rotated immediately after use, and any MFA device or SSO issue that triggered the event is remediated before the review is closed.

## Encryption at Rest

Every sensitive persistence layer must be encrypted at rest with a customer-managed KMS key (CMK) in production. The table below is the authoritative inventory; infrastructure tests (`infra/tests/encryption_at_rest_test.py`) fail the build if any production resource deviates from it.

| Persistence layer | Resource | Encryption | KMS key (alias) | Key owner | Rotation | Access policy |
| --- | --- | --- | --- | --- | --- | --- |
| Database volumes (EFS) | `aws_efs_file_system.backend_data` | EFS encryption at rest | `alias/vaccichain-<env>-efs` | Platform/Security team (Infra on-call) | Automatic, 365 days | ECS task role: `kms:Decrypt`, `kms:GenerateDataKey`; EFS service principal via key policy; no wildcard principals |
| Database (RDS) | `aws_db_instance.postgres` | Storage encryption (`storage_encrypted = true`) | `alias/vaccichain-<env>-rds` | Platform/Security team (Infra on-call) | Automatic, 365 days | RDS service principal via key policy; app role decrypt-only; DBA break-glass role for key administration |
| Backups (S3) | `aws_s3_bucket.backups` + `aws_db_instance.postgres` automated backups | SSE-KMS (`aws:kms`) with bucket key enabled | `alias/vaccichain-<env>-backups` | Platform/Security team (Infra on-call) | Automatic, 365 days | Backup writer role: `kms:GenerateDataKey`, `kms:Decrypt`; restore role: `kms:Decrypt`; bucket policy denies `s3:PutObject` without `x-amz-server-side-encryption: aws:kms` |
| Audit logs | `aws_cloudwatch_log_group.audit` (and S3 archive `aws_s3_bucket.audit_logs`) | CloudWatch Logs KMS encryption; S3 SSE-KMS | `alias/vaccichain-<env>-audit` | Security team (Security lead) | Automatic, 365 days | CloudWatch Logs service principal via key policy; auditors: `kms:Decrypt` read-only; application roles: write-only (`logs:PutLogEvents`), no decrypt |
| Secrets-bearing storage | AWS Secrets Manager secrets `vaccichain/<env>/*` | Secrets Manager encryption with CMK | `alias/vaccichain-<env>-secrets` | Security team (Security lead) | Automatic, 365 days (secret values rotated quarterly, see above) | ECS task role: `secretsmanager:GetSecretValue` + `kms:Decrypt` scoped to `vaccichain/<env>/*`; key policy denies decrypt to all other principals |

**Key ownership and lifecycle rules:**

- **One CMK per layer per environment.** Staging and production never share a key; production keys live in the production account only.
- **Key administrators** are limited to the owning team's break-glass role. Application roles are key *users* only and never hold `kms:PutKeyPolicy`, `kms:ScheduleKeyDeletion`, or `kms:CreateGrant`.
- **Key policies** must not grant `kms:*` to `Principal: "*"` and must not grant access to the account root without a `kms:ViaService` condition.
- **Deletion protection** (`deletion_window_in_days = 30` and `enable_key_rotation = true`) is mandatory in production.
- **Rotation**: automatic annual KMS rotation for all CMKs; secret values (JWT_SECRET, Stellar keys) rotate quarterly per the rotation section above.
- **Verification**: `terraform plan` for production must show `storage_encrypted = true`, `kms_key_id` set on EFS/RDS/S3/Logs/Secrets, and `aws:kms` server-side encryption on every bucket. The infrastructure test suite asserts these properties and rejects any unencrypted production storage or backup resource.

## Long-Lived Signing Secrets in Application Tasks (#198)

### Threat and Feasibility Review

High-impact on-chain operations (admin contract calls, SEP-10 server signing, token issuance) currently rely on long-lived Stellar secret keys (`ADMIN_SECRET_KEY`, `SEP10_SERVER_KEY`, `ISSUER_SECRET_KEY`) injected into ECS tasks via `secretsManagerSecrets` or Vault templates. This has several weaknesses:

- **Exposure surface**: Any process with access to the task environment (debug endpoints, crash dumps, dependency compromise, SSRF into metadata) can read the raw secret key. The key is materialized in memory for the lifetime of the task.
- **Exportable material**: A single `GetSecretValue` call yields the full key, which can be copied and used indefinitely from anywhere.
- **Weak attribution**: Signing requests are indistinguishable from any other holder of the key; there is no per-request authorization record tying a signature to a task, role, or operator.
- **Rotation blast radius**: Rotating a key requires updating the secret, restarting tasks, and re-registering the new public key on-chain, with a window where old and new keys coexist.

Alternatives evaluated:

| Option | Key export | Per-request authorization | Feasibility on Stellar/Soroban |
| --- | --- | --- | --- |
| Current: long-lived secrets in task env | Full key exportable | None beyond IAM/Vault read | Works today; highest risk |
| AWS KMS asymmetric signing (ECC_SECG_P256K1 / ED25519 where supported) | Key never leaves KMS; `Sign` API only | IAM policy + CloudTrail per `Sign` call | Stellar uses Ed25519; KMS Ed25519 support is region/feature-gated, so signing must be abstracted behind a signer interface and validated per region before rollout |
| Hardware-backed custody (HSM / CloudHSM / external custody provider) | Non-exportable key in HSM | HSM audit logs + mTLS/policy | Viable for issuer/admin keys; higher cost and operational overhead; Ed25519 support varies by HSM |
| Short-lived signing access (STS-scoped credentials, Vault transit/short TTL leases, ephemeral session keys) | Key material or lease expires quickly | Lease issuance is auditable; per-call logs depend on backend | Vault Transit supports Ed25519 signing without exposing key material; short-lived leases bound to task identity are practical today |

### Chosen Approach

1. **Signing service abstraction**: Introduce a `Signer` interface in the backend with implementations for (a) AWS KMS asymmetric signing, (b) Vault Transit (`transit/sign/<key>`), and (c) a local dev-only key signer. Application tasks call the signer; they never receive raw secret keys for high-impact operations.
2. **Default for production**: Use **Vault Transit or AWS KMS managed signing** for `ADMIN_SECRET_KEY`, `SEP10_SERVER_KEY`, and `ISSUER_SECRET_KEY`. Where the managed backend does not yet support Ed25519 in the target region, fall back to **hardware-backed custody** (CloudHSM or an external custody provider) rather than re-injecting raw keys into tasks.
3. **Short-lived access**: Tasks authenticate to the signing backend with their workload identity (ECS task role / Kubernetes service account) and receive short-lived credentials or leases (≤ 1 hour). No long-lived signing key is stored in Secrets Manager for these operations.
4. **Key export limits**: Managed keys are created with `KeyUsage=SIGN_VERIFY` and `KeySpec` matching Ed25519; IAM/Vault policies grant only `kms:Sign` / `transit:sign` — never `kms:GetPublicKey` export paths, `kms:ScheduleKeyDeletion`, or raw secret reads. Key material is non-exportable by construction.
5. **IAM scoping**: Signing permissions are scoped to the specific key ARN/path and to the task role, with `Condition` blocks restricting use to the expected account, region, and (where supported) `kms:ViaService`/`aws:SourceVpce`. Separate keys per environment and per purpose (admin, SEP-10, issuer) so a compromise is bounded.
6. **Rotation**: Managed keys support automatic rotation where the backend allows it; otherwise rotate on a quarterly schedule by creating a new key version, registering the new public key on-chain, switching the signer alias, and retiring the old version after the on-chain transition completes. Short-lived leases expire automatically.
7. **Auditable signing authorization**: Every signing request is recorded with the requesting task identity, key alias/ARN, operation, payload hash, timestamp, and decision (allow/deny). AWS KMS emits CloudTrail `Sign` events; Vault Transit emits audit device entries; the backend additionally writes a structured `signing_audit` log entry correlated by request ID. These records are retained per the audit retention policy and are queryable for incident review.

### Migration Notes

- Remove `ADMIN_SECRET_KEY`, `SEP10_SERVER_KEY`, and `ISSUER_SECRET_KEY` from the `vaccichain/prod/stellar` secret once the signer abstraction is deployed and the managed keys are registered on-chain.
- Keep `JWT_SECRET` and non-signing API credentials in Secrets Manager/Vault as before; they are symmetric secrets and are out of scope for managed signing.
- Validate Ed25519 support in the chosen KMS region during staging rollout; if unavailable, use Vault Transit or HSM custody for that environment.

## Security Best Practices
=======

- **Never log secrets**: Ensure logging middleware redacts sensitive values
- **Minimal permissions**: Grant IAM/Vault roles only necessary permissions
- **Audit trails**: Enable CloudTrail (AWS) or audit logging (Vault)
- **Encryption in transit**: Use TLS for all secret retrieval
- **Encryption at rest**: Enable customer-managed KMS encryption for database volumes, backups, audit logs, and Secrets Manager/Vault storage (see [Encryption at Rest](#encryption-at-rest))
- **Access control**: Restrict who can view/modify secrets
- **Rotation schedule**: Rotate JWT_SECRET and keys quarterly; rotate cloud credentials every 90 days; run the rotation drill quarterly
- **Rotation schedule**: Rotate JWT_SECRET and keys quarterly; prefer managed signing keys with automatic rotation where supported
- **No long-lived signing keys in tasks**: High-impact on-chain signing must go through the managed signer (KMS/Vault Transit/HSM), not task-injected secret keys
- **Auditable signing**: Ensure every signing authorization is logged with task identity, key alias, payload hash, and decision
- **Rotation schedule**: Rotate `JWT_SECRET`, `SEP10_SERVER_KEY`, `ISSUER_SECRET_KEY`, and `ADMIN_SECRET_KEY` quarterly, and immediately on suspected exposure (see [Authentication Key Storage and Rotation](#authentication-key-storage-and-rotation))

## Verification

To verify secrets are not exposed:

```bash
# Check no secrets in docker inspect
docker inspect vaccichain-backend | grep -i secret

# Check no secrets in environment
docker exec vaccichain-backend env | grep -E 'SECRET|KEY'

# Check no secrets in logs
docker logs vaccichain-backend | grep -E 'SECRET|KEY'

# Check no state credentials or hardcoded backend values in Terraform files
grep -rE 'access_key|secret_key|token|bucket\s*=' --include='*.tf' --include='*.tfvars' .
```

All should return empty results (the Terraform check should only match non-secret backend config files that are intentionally uncommitted).

For rotation drills and incident response, also scan build artifacts and CI output:

```bash
# Scan container images for embedded secret values
docker save vaccichain-backend | strings | grep -E 'S[A-Z2-7]{55}|SECRET|JWT_SECRET'

# Scan CI logs and artifacts for secret-shaped values (Stellar secret keys, JWTs)
grep -rE 'S[A-Z2-7]{55}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.' ./artifacts ./ci-logs
```

Any match must be treated as a leak: revoke the secret using the Compromise Runbook and purge the artifact.
## Secret Scanning in CI

Secret scanning runs on every push and pull request across all branches, and on every release artifact and container image. The pipeline fails closed: a detected secret blocks the merge or release until it is removed or explicitly triaged.

### What Is Scanned

- **Source history**: full git history on push/PR (not just the diff), so secrets removed in a later commit are still caught.
- **Build outputs**: compiled bundles, generated reports, coverage files, and any other artifacts uploaded by the build job.
- **Container layers**: every layer of the built image, including intermediate layers, not only the final filesystem.
- **Release artifacts**: tarballs, SBOMs, and checksum manifests attached to a release.

### Handling False Positives

1. Confirm the match is not a real credential before doing anything else.
2. Add an inline allowlist comment on the matching line, or an entry in the scanner's baseline/allowlist file, with a short justification and the issue or PR that approved it.
3. Prefer narrowing the rule (e.g. matching a specific path or pattern) over disabling the detector globally.
4. Never allowlist a file or directory wholesale, and never commit a real secret to "test" the scanner — use a placeholder such as `test-api-key` or build the value from parts at runtime.
5. Allowlist entries are reviewed like code; remove them once the false positive no longer applies.

### Redaction Requirements

- Scanner output, CI logs, and PR comments must **never** print the matched secret value. Report only the rule name, file path, line number, and a masked fingerprint (e.g. first 4 characters plus a hash).
- Do not paste raw scanner output into issues, chat, or incident tickets. If a value must be referenced, use its fingerprint.
- Artifact and container scan reports are uploaded as CI artifacts with restricted access; they must be redacted before upload.
- Local verification commands (see above) should be run with output redirected to a file you delete afterwards, not pasted into shared channels.

### Revocation and Rotation After a Leak

A secret that has been pushed, built into an image, or attached to a release must be treated as compromised even if the commit was later amended or force-pushed.

1. **Revoke first, rotate second**: disable or delete the credential at its source (Stellar key, JWT secret, AWS access key, Vault token) before cleaning up history.
2. **Rotate** to a new value using the rotation steps above and redeploy so running containers pick it up.
3. **Purge the exposure**: remove the secret from the branch, rebuild and republish affected images and release artifacts, and invalidate any cached layers or artifacts that contain it.
4. **Rewrite history only if required** by policy or a public repository; coordinate with all contributors, since rewriting shared branches is disruptive.
5. **Audit usage**: review CloudTrail/Vault audit logs and application logs for use of the revoked credential during the exposure window.
6. **Record the incident**: note the fingerprint (never the value), the affected branches/artifacts, and the rotation timestamp.

## Troubleshooting
=======

**Secrets not loading:**
- Verify IAM/Vault permissions
- Check secret name and path match configuration
- Review container logs for auth errors

**Stale secrets after rotation:**
- Force container restart
- Verify new secret value in Secrets Manager/Vault
- Check container startup logs

**Old key still accepted after rotation:**
- Confirm the overlap window has fully elapsed (JWT max lifetime / SEP-10 challenge TTL)
- Verify `*_NEXT` variables were removed on promotion
- For Stellar keys, confirm the on-chain admin/issuer change and `stellar.toml` update propagated

## References

- [AWS Secrets Manager](https://docs.aws.amazon.com/secretsmanager/)
- [HashiCorp Vault](https://www.vaultproject.io/docs)
- [ECS Secrets Integration](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/specifying-sensitive-data.html)
- [Terraform Backend Configuration](https://developer.hashicorp.com/terraform/language/backend)
- [Terraform Partial Configuration](https://developer.hashicorp.com/terraform/language/backend#partial-configuration)
- [SEP-10: Stellar Authentication](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0010.md)
- [AWS IAM Access Key Rotation](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_credentials_access-keys.html#Using_RotateAccessKey)
- [AWS KMS Asymmetric Signing](https://docs.aws.amazon.com/kms/latest/developerguide/asymmetric-key-specs.html)
- [Vault Transit Secrets Engine](https://developer.hashicorp.com/vault/docs/secrets/transit)
- [AWS CloudHSM](https://docs.aws.amazon.com/cloudhsm/)
- [SEP-10 Stellar Authentication](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0010.md)
