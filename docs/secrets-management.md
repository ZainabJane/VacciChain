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
- **Encryption at rest**: Enable encryption for Secrets Manager and Vault storage
- **Access control**: Restrict who can view/modify secrets
- **Rotation schedule**: Rotate JWT_SECRET and keys quarterly; prefer managed signing keys with automatic rotation where supported
- **No long-lived signing keys in tasks**: High-impact on-chain signing must go through the managed signer (KMS/Vault Transit/HSM), not task-injected secret keys
- **Auditable signing**: Ensure every signing authorization is logged with task identity, key alias, payload hash, and decision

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
- [AWS KMS Asymmetric Signing](https://docs.aws.amazon.com/kms/latest/developerguide/asymmetric-key-specs.html)
- [Vault Transit Secrets Engine](https://developer.hashicorp.com/vault/docs/secrets/transit)
- [AWS CloudHSM](https://docs.aws.amazon.com/cloudhsm/)
