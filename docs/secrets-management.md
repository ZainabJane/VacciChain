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

## Secret Rotation
=======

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

## Security Best Practices

- **Never log secrets**: Ensure logging middleware redacts sensitive values
- **Minimal permissions**: Grant IAM/Vault roles only necessary permissions
- **Audit trails**: Enable CloudTrail (AWS) or audit logging (Vault)
- **Encryption in transit**: Use TLS for all secret retrieval
- **Encryption at rest**: Enable encryption for Secrets Manager and Vault storage
- **Access control**: Restrict who can view/modify secrets
- **Rotation schedule**: Rotate JWT_SECRET and keys quarterly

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
