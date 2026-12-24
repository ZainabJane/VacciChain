# VacciChain Infrastructure (Terraform)

Terraform modules for deploying VacciChain to AWS ECS Fargate.

## Structure

```
infra/
├── modules/
│   ├── vpc/      — VPC, subnets, NAT gateways
│   ├── ecs/      — ECS cluster, Fargate services, ALB, EFS
│   └── secrets/  — AWS Secrets Manager entries
└── envs/
    ├── staging/      — staging environment
    └── production/   — production environment
```

## Prerequisites

- [Terraform](https://developer.hashicorp.com/terraform/install) >= 1.6
- AWS credentials configured (`aws configure` or environment variables)
- An S3 bucket named `vaccichain-tfstate` for remote state (create once):
  ```bash
  aws s3api create-bucket --bucket vaccichain-tfstate --region us-east-1
  aws s3api put-bucket-versioning --bucket vaccichain-tfstate \
    --versioning-configuration Status=Enabled
  aws s3api put-bucket-encryption --bucket vaccichain-tfstate \
    --server-side-encryption-configuration \
    '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"aws:kms"}}]}'
  aws s3api put-public-access-block --bucket vaccichain-tfstate \
    --public-access-block-configuration \
    BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
  ```
- A DynamoDB table for state locking (create once):
  ```bash
  aws dynamodb create-table \
    --table-name vaccichain-tfstate-lock \
    --attribute-definitions AttributeName=LockID,AttributeType=S \
    --key-schema AttributeName=LockID,KeyType=HASH \
    --billing-mode PAY_PER_REQUEST
  ```

## Remote state backend

Each environment uses an S3 backend with encryption, versioning and DynamoDB
locking. The backend block in `envs/<env>/backend.tf` looks like:

```hcl
terraform {
  backend "s3" {
    bucket         = "vaccichain-tfstate"
    key            = "envs/<env>/terraform.tfstate"
    region         = "us-east-1"
    encrypt        = true
    kms_key_id     = "alias/vaccichain-tfstate"
    dynamodb_table = "vaccichain-tfstate-lock"
  }
}
```

- **Encryption** — state is encrypted at rest with SSE-KMS (`encrypt = true`).
- **Versioning** — every state write creates a new S3 object version, enabling
  rollback after corruption or accidental deletion.
- **Locking** — DynamoDB (`vaccichain-tfstate-lock`) prevents concurrent writes;
  `terraform plan`/`apply` acquire and release the lock automatically.

### Least-privilege IAM

The CI/CD role and human operators should be granted only the permissions the
backend needs. Example policy (scope `Resource` ARNs to the state bucket and
lock table):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:ListBucket", "s3:GetBucketVersioning"],
      "Resource": "arn:aws:s3:::vaccichain-tfstate"
    },
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::vaccichain-tfstate/envs/*"
    },
    {
      "Effect": "Allow",
      "Action": [
        "dynamodb:GetItem",
        "dynamodb:PutItem",
        "dynamodb:DeleteItem"
      ],
      "Resource": "arn:aws:dynamodb:us-east-1:*:table/vaccichain-tfstate-lock"
    },
    {
      "Effect": "Allow",
      "Action": ["kms:Encrypt", "kms:Decrypt", "kms:GenerateDataKey"],
      "Resource": "<kms-key-arn>"
    }
  ]
}
```

Do not grant `s3:*` or `dynamodb:*` on `*`; the state bucket must never be
public and should deny non-TLS access via a bucket policy.

## State recovery

If state is lost or corrupted, restore a previous S3 object version. This
procedure is exercised in the staging environment as part of the release
checklist.

1. **Stop concurrent runs.** Ensure no `terraform apply` is in flight, then
   clear any stale lock (only after confirming no run is active):
   ```bash
   terraform force-unlock <LOCK_ID>
   ```
2. **List available state versions:**
   ```bash
   aws s3api list-object-versions \
     --bucket vaccichain-tfstate \
     --prefix envs/staging/terraform.tfstate \
     --query 'Versions[].{VersionId:VersionId,LastModified:LastModified,IsLatest:IsLatest}' \
     --output table
   ```
3. **Restore a known-good version** (copy it back as the current object):
   ```bash
   aws s3api copy-object \
     --bucket vaccichain-tfstate \
     --key envs/staging/terraform.tfstate \
     --copy-source "vaccichain-tfstate/envs/staging/terraform.tfstate?versionId=<VERSION_ID>" \
     --server-side-encryption aws:kms
   ```
4. **Verify** the restored state matches reality before applying:
   ```bash
   cd infra/envs/staging
   terraform init -reconfigure
   terraform state list
   terraform plan   # expect no unexpected destroys
   ```
5. **Recover from total loss** (no usable version): re-import resources with
   `terraform import` or recreate the environment from scratch, then commit the
   recovered state via a normal `terraform apply`.

### Verifying lock table integrity

```bash
# Confirm the table exists and is ACTIVE
aws dynamodb describe-table --table-name vaccichain-tfstate-lock \
  --query 'Table.TableStatus'

# Inspect any outstanding locks (should be empty when idle)
aws dynamodb scan --table-name vaccichain-tfstate-lock \
  --query 'Items[].LockID'
```

## Deploy staging

```bash
cd infra/envs/staging
terraform init -backend-config=backend.hcl
terraform plan \
  -var="aws_account_id=<STAGING_ACCOUNT_ID>" \
  -var="aws_region=us-east-1" \
  -var="backend_image=<ECR_URI>/vaccichain-backend:latest" \
  -var="frontend_image=<ECR_URI>/vaccichain-frontend:latest" \
  -var="analytics_image=<ECR_URI>/vaccichain-analytics:latest"
terraform apply
```

Staging uses its own state bucket and account; a staging plan never
references production state.

## Deploy production

```bash
cd infra/envs/production
terraform init -backend-config=backend.hcl
terraform plan \
  -var="aws_account_id=<PRODUCTION_ACCOUNT_ID>" \
  -var="aws_region=us-east-1" \
  -var="backend_image=<ECR_URI>/vaccichain-backend:<TAG>" \
  -var="frontend_image=<ECR_URI>/vaccichain-frontend:<TAG>" \
  -var="analytics_image=<ECR_URI>/vaccichain-analytics:<TAG>"
terraform apply
```

## CI: format, validate, and plan review

Terraform changes are checked in CI before any deployment:

1. **Format** — `terraform fmt -check -recursive` runs over `infra/` and fails on
   any unformatted file.
2. **Validate** — `terraform init -backend=false` followed by `terraform validate`
   runs for every module (`modules/vpc`, `modules/ecs`, `modules/secrets`) and
   every environment (`envs/staging`, `envs/production`).
3. **Plan** — a `terraform plan` is generated for each environment and posted to
   the pull request as a reviewable artifact.

Plans run with **isolated, read-only credentials** (a dedicated CI IAM role with
no apply permissions) so a plan can never mutate infrastructure. The plan job
does not have access to the deployment role.

**Apply requires manual approval.** The apply job is gated behind a protected
GitHub Environment (`staging` / `production`) with required reviewers; it only
runs after a reviewer approves the plan, and it uses the separate deployment
role. Production additionally requires approval from a second reviewer.

## Secrets

After `terraform apply`, populate secrets in AWS Secrets Manager:

```bash
for SECRET in JWT_SECRET ADMIN_SECRET_KEY SEP10_SERVER_KEY ISSUER_SECRET_KEY VACCINATIONS_CONTRACT_ID; do
  aws secretsmanager put-secret-value \
    --secret-id "vaccichain-staging/${SECRET}" \
    --secret-string "<value>"
done
```

## Cost budgets and anomaly alerts

Every environment is bounded by an AWS Budgets monthly cost budget with
cost-allocation tags applied to all taggable resources. Budgets are defined in
`modules/budget` and instantiated per environment in `envs/<env>/budget.tf`.

### Per-environment budgets

| Environment | Monthly budget (USD) | Alert thresholds | Accountable owner |
| ----------- | -------------------- | ---------------- | ----------------- |
| `staging`   | 300                  | 50%, 80%, 100% forecast, 100% actual | Platform Engineering on-call (`platform-oncall@vaccichain.example`) |
| `production`| 1500                 | 50%, 80%, 100% forecast, 100% actual | Platform Engineering lead (`platform-lead@vaccichain.example`) |

Budgets cover all services that drive infrastructure spend: ECS Fargate task
hours and autoscaling, EFS storage and throughput, NAT gateway hours and data
processing, CloudWatch Logs ingestion/retention, and CloudWatch alarms and
dashboards.

### Cost allocation tags

All resources created by these modules carry the following tags (set via the
`default_tags` provider block and the `cost_tags` variable):

| Tag key       | Example value            | Purpose |
| ------------- | ------------------------ | ------- |
| `Project`     | `vaccichain`             | Groups all VacciChain spend |
| `Environment` | `staging` / `production` | Splits spend per environment |
| `Component`   | `ecs`, `efs`, `nat`, `logging`, `monitoring` | Attributes spend to a service boundary |
| `CostCenter`  | `platform-engineering`   | Maps spend to the owning team |
| `Owner`       | `platform-oncall`        | Identifies the accountable owner |

Activate these tags as cost allocation tags in the Billing console (once per
account) so they appear in Cost Explorer and budget filters.

### Alert routing

Budget and anomaly alerts publish to the SNS topic
`vaccichain-<env>-cost-alerts` (created in `modules/budget`), which fans out to:

- the accountable owner's email address (from `budget_alert_email`), and
- the `#vaccichain-cost-alerts` Slack channel via the SNS → Chatbot subscription.

Anomaly detection (AWS Cost Anomaly Detection) is configured per environment
with a `$50` (staging) / `$200` (production) daily impact threshold and routes
to the same topic.

### Review and escalation procedure

1. **Acknowledge** — the accountable owner acknowledges the SNS alert within
   one business day and records it in the cost review log.
2. **Triage** — use Cost Explorer filtered by `Environment` and `Component` to
   identify the driver (ECS scaling, EFS growth, NAT data transfer, log
   retention, or monitoring cardinality).
3. **Mitigate** — apply the standard remediation for the component (e.g. lower
   ECS `desired_count`/max capacity, tighten EFS lifecycle policy, review NAT
   traffic, shorten CloudWatch Logs retention). Any change to infrastructure
   goes through the normal plan/apply review flow.
4. **Escalate** — a 100% actual or forecast breach, or an anomaly alert,
   escalates to the platform lead and is reviewed in the next weekly platform
   sync; repeated breaches trigger a budget adjustment PR.
5. **Monthly review** — on the first business day of each month the platform
   team reviews actual vs. budgeted spend per environment, updates the budget
   values in `envs/<env>/budget.tf` if needed, and records the outcome in the
   cost review log.

## Tear down

```bash
terraform destroy
```
