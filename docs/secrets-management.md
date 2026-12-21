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

## Secret Rotation

### AWS Secrets Manager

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

## Terraform State Credentials

Terraform backend configuration and state credentials follow the same rules as application secrets:

- **No credentials in Terraform files**: Never hardcode `access_key`, `secret_key`, `token`, or account/region values in `backend` blocks or `.tf` files.
- **Separate backend config files**: Use per-environment files such as `backend.staging.hcl` / `backend.prod.hcl` that contain only non-secret values (bucket, key, region, dynamodb table). These are passed with `terraform init -backend-config=...` and are not committed if they contain account-specific identifiers.
- **Credentials via environment or profile**: Provide state credentials through `AWS_PROFILE`, environment variables, or an assumed role — never through committed files.
- **Validate per environment**: Run `terraform init -backend-config=backend.<env>.hcl` and `terraform plan` for each environment to confirm the correct state bucket is targeted before applying.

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

## Security Best Practices

- **Never log secrets**: Ensure logging middleware redacts sensitive values
- **Minimal permissions**: Grant IAM/Vault roles only necessary permissions
- **Audit trails**: Enable CloudTrail (AWS) or audit logging (Vault)
- **Encryption in transit**: Use TLS for all secret retrieval
- **Encryption at rest**: Enable encryption for Secrets Manager and Vault storage
- **Access control**: Restrict who can view/modify secrets
- **Rotation schedule**: Rotate JWT_SECRET and keys quarterly
- **Time-bounded access**: Prefer short-lived SSO/Vault sessions over standing credentials
- **Break-glass discipline**: Log, alert on, and review every emergency access event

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

## Troubleshooting

**Secrets not loading:**
- Verify IAM/Vault permissions
- Check secret name and path match configuration
- Review container logs for auth errors

**Stale secrets after rotation:**
- Force container restart
- Verify new secret value in Secrets Manager/Vault
- Check container startup logs

## References

- [AWS Secrets Manager](https://docs.aws.amazon.com/secretsmanager/)
- [HashiCorp Vault](https://www.vaultproject.io/docs)
- [ECS Secrets Integration](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/specifying-sensitive-data.html)
- [Terraform Backend Configuration](https://developer.hashicorp.com/terraform/language/backend)
- [Terraform Partial Configuration](https://developer.hashicorp.com/terraform/language/backend#partial-configuration)
- [Production Access Review Runbook](./runbooks/production-access-review.md)
- [Alerting](./alerting.md)
- [AWS IAM Identity Center](https://docs.aws.amazon.com/singlesignon/latest/userguide/what-is.html)
