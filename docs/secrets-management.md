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
- [SEP-10 Stellar Authentication](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0010.md)
