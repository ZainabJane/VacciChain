variable "name" { type = string }

variable "environment" {
  type    = string
  default = "dev"
}

variable "secret_names" {
  type    = list(string)
  default = [
    "JWT_SECRET",
    "ADMIN_SECRET_KEY",
    "SEP10_SERVER_KEY",
    "ISSUER_SECRET_KEY",
    "VACCINATIONS_CONTRACT_ID",
  ]
}

variable "recovery_window_in_days" {
  description = "Number of days before a deleted secret is permanently destroyed. Set to 0 for immediate deletion during emergency revocation drills."
  type        = number
  default     = 7

  validation {
    condition     = var.recovery_window_in_days >= 0 && var.recovery_window_in_days <= 30
    error_message = "recovery_window_in_days must be between 0 and 30."
  }
}

variable "rotation_enabled" {
  description = "Whether automatic rotation is enabled for rotatable secrets."
  type        = bool
  default     = true
}

variable "rotation_days" {
  description = "Rotation interval in days for rotatable secrets."
  type        = number
  default     = 30

  validation {
    condition     = var.rotation_days >= 1 && var.rotation_days <= 365
    error_message = "rotation_days must be between 1 and 365."
  }
}

variable "rotation_lambda_arn" {
  description = "ARN of the Lambda function used to rotate secrets. Required when rotation_enabled is true."
  type        = string
  default     = null
}

variable "rotatable_secret_names" {
  description = "Subset of secret_names that support automatic rotation (e.g. API, JWT, SEP-10, Stellar admin/issuer credentials)."
  type        = list(string)
variable "environment" {
  type        = string
  description = "Deployment environment (e.g. staging, production). Used for tagging and parity reporting."
  default     = "production"
}

variable "required_secret_names" {
  type        = list(string)
  description = "Secret names that must exist in every environment. Compared by the environment parity check; do not override per environment unless the difference is documented in the parity allowlist."
  default = [
    "JWT_SECRET",
    "ADMIN_SECRET_KEY",
    "SEP10_SERVER_KEY",
    "ISSUER_SECRET_KEY",
  ]
}

variable "tags" {
  description = "Additional tags applied to all secrets."
  type        = map(string)
  default     = {}
}

locals {
  rotatable = toset([for s in var.secret_names : s if contains(var.rotatable_secret_names, s)])
    "VACCINATIONS_CONTRACT_ID",
  ]
}

variable "environment_specific_secret_names" {
  type        = list(string)
  description = "Additional secret names that exist only in this environment. Any entry here must be documented in the environment parity allowlist (infra/parity/allowlist.yaml) so the parity check does not flag it as drift."
  default     = []
}

locals {
  all_secret_names = distinct(concat(var.secret_names, var.required_secret_names, var.environment_specific_secret_names))
}

variable "kms_key_arn" {
  description = "ARN of the customer-managed KMS key used to encrypt all secrets in this module. Key ownership: the platform security team owns the key policy and rotation schedule; the application team is granted decrypt-only access. Required for production; if unset, the AWS-managed key aws/secretsmanager is used (not permitted in production)."
  type        = string
  default     = null

  validation {
    condition     = var.kms_key_arn == null || can(regex("^arn:aws[a-z-]*:kms:[a-z0-9-]+:[0-9]{12}:key/[0-9a-f-]+$", var.kms_key_arn))
    error_message = "kms_key_arn must be a valid KMS key ARN (arn:aws:kms:<region>:<account>:key/<id>)."
  }
}

variable "require_customer_managed_key" {
  description = "When true (production), refuse to create secrets without a customer-managed KMS key. Encryption at rest must be configured with a key whose ownership is documented."
variable "enable_managed_signing" {
  description = "When true, provision a KMS signing key and drop long-lived signing secrets from the default secret list."
  type        = bool
  default     = false
}

# Encryption configuration and key ownership:
# - Every secret in this module is encrypted at rest by AWS Secrets Manager.
# - When kms_key_arn is provided, the secret is encrypted with that customer-managed
#   KMS key; otherwise the AWS-managed key aws/secretsmanager is used.
# - Key ownership: platform security team owns the KMS key policy and rotation;
#   application roles receive kms:Decrypt only. See docs/security/encryption.md.
resource "aws_secretsmanager_secret" "this" {
  for_each                = toset(local.all_secret_names)
variable "managed_signing_key_administrators" {
  description = "IAM principal ARNs allowed to administer the KMS signing key."
  type        = list(string)
  default     = []
}

variable "managed_signing_key_users" {
  description = "IAM principal ARNs allowed to sign with the KMS signing key (no key export)."
  type        = list(string)
  default     = []
}

locals {
  long_lived_signing_secrets = ["ADMIN_SECRET_KEY", "ISSUER_SECRET_KEY"]

  effective_secret_names = var.enable_managed_signing ? [
    for s in var.secret_names : s if !contains(local.long_lived_signing_secrets, s)
  ] : var.secret_names
}

resource "aws_secretsmanager_secret" "this" {
  for_each                = toset(local.effective_secret_names)
  name                    = "${var.name}/${each.key}"
  recovery_window_in_days = var.recovery_window_in_days
  tags = merge(
    { Name = "${var.name}-${each.key}" },
    var.tags,
  )
}

resource "aws_secretsmanager_secret_rotation" "this" {
  for_each            = var.rotation_enabled ? local.rotatable : toset([])
  secret_id           = aws_secretsmanager_secret.this[each.key].id
  rotation_lambda_arn = var.rotation_lambda_arn

  rotation_rules {
    automatically_after_days = var.rotation_days
  recovery_window_in_days = 7
  tags = {
    Name        = "${var.name}-${each.key}"
    Environment = var.environment
  kms_key_id              = var.kms_key_arn
  recovery_window_in_days = 7
  tags = {
    Name       = "${var.name}-${each.key}"
    Encryption = var.kms_key_arn == null ? "aws-managed" : "customer-managed"
  }

  lifecycle {
    precondition {
      condition     = !var.require_customer_managed_key || var.kms_key_arn != null
      error_message = "Encryption at rest requires a customer-managed KMS key in production: set kms_key_arn when require_customer_managed_key is true."
    }
  }
  tags                    = { Name = "${var.name}-${each.key}" }
}

data "aws_caller_identity" "current" {}

data "aws_region" "current" {}

resource "aws_kms_key" "signing" {
  count = var.enable_managed_signing ? 1 : 0

  description              = "${var.name} managed signing key (non-exportable, rotation enabled)"
  key_usage                = "SIGN_VERIFY"
  customer_master_key_spec = "ECC_NIST_P256"
  deletion_window_in_days  = 30
  enable_key_rotation      = true
  is_enabled               = true

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat(
      [
        {
          Sid    = "EnableRootAccountAdministration"
          Effect = "Allow"
          Principal = {
            AWS = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:root"
          }
          Action   = "kms:*"
          Resource = "*"
        },
        {
          Sid    = "DenyKeyExport"
          Effect = "Deny"
          Principal = {
            AWS = "*"
          }
          Action = [
            "kms:ExportKeyMaterial",
            "kms:GetKeyMaterial",
          ]
          Resource = "*"
        },
      ],
      length(var.managed_signing_key_administrators) > 0 ? [
        {
          Sid    = "AllowKeyAdministration"
          Effect = "Allow"
          Principal = {
            AWS = var.managed_signing_key_administrators
          }
          Action = [
            "kms:Create*",
            "kms:Describe*",
            "kms:Enable*",
            "kms:List*",
            "kms:Put*",
            "kms:Update*",
            "kms:Revoke*",
            "kms:Disable*",
            "kms:Get*",
            "kms:Delete*",
            "kms:TagResource",
            "kms:UntagResource",
            "kms:ScheduleKeyDeletion",
            "kms:CancelKeyDeletion",
          ]
          Resource = "*"
        },
      ] : [],
      length(var.managed_signing_key_users) > 0 ? [
        {
          Sid    = "AllowSigningOnly"
          Effect = "Allow"
          Principal = {
            AWS = var.managed_signing_key_users
          }
          Action = [
            "kms:Sign",
            "kms:Verify",
            "kms:GetPublicKey",
            "kms:DescribeKey",
          ]
          Resource = "*"
        },
      ] : [],
    )
  })

  tags = {
    Name = "${var.name}-signing"
  }
}

resource "aws_kms_alias" "signing" {
  count         = var.enable_managed_signing ? 1 : 0
  name          = "alias/${var.name}-signing"
  target_key_id = aws_kms_key.signing[0].key_id
# Secrets each role is allowed to read. Keep these lists explicit so that
# infrastructure tests can assert least-privilege access and reject wildcards.
variable "backend_secret_names" {
  type    = list(string)
  default = ["JWT_SECRET", "ADMIN_SECRET_KEY", "SEP10_SERVER_KEY", "ISSUER_SECRET_KEY"]
}

variable "analytics_secret_names" {
  type    = list(string)
  default = ["VACCINATIONS_CONTRACT_ID"]
}

variable "deployment_secret_names" {
  type    = list(string)
  default = ["JWT_SECRET", "ADMIN_SECRET_KEY", "SEP10_SERVER_KEY", "ISSUER_SECRET_KEY", "VACCINATIONS_CONTRACT_ID"]
}

locals {
  role_secret_names = {
    backend    = toset(var.backend_secret_names)
    analytics  = toset(var.analytics_secret_names)
    deployment = toset(var.deployment_secret_names)
  }

  # Union of all role-scoped secrets, used to create the underlying resources.
  all_secret_names = toset(concat(
    var.secret_names,
    var.backend_secret_names,
    var.analytics_secret_names,
    var.deployment_secret_names,
  ))
}

resource "aws_secretsmanager_secret" "this" {
  for_each                = local.all_secret_names
  name                    = "${var.name}/${var.environment}/${each.key}"
  recovery_window_in_days = 7
  tags = {
    Name        = "${var.name}-${var.environment}-${each.key}"
    Environment = var.environment
  }
}

output "secret_arns" {
  description = "ARNs of the managed secrets. Secret values are never exposed in outputs."
  value       = { for k, v in aws_secretsmanager_secret.this : k => v.arn }
}

output "secret_names" {
  description = "Names of the managed secrets (metadata only, no values)."
  value       = { for k, v in aws_secretsmanager_secret.this : k => v.name }
}

output "rotation_enabled_secrets" {
  description = "Secret names that have automatic rotation configured."
  value       = [for k, v in aws_secretsmanager_secret_rotation.this : k]
output "required_secret_names" {
  description = "Required secret names for this environment, consumed by the environment parity check."
  value       = sort(var.required_secret_names)
}

output "environment_specific_secret_names" {
  description = "Environment-specific secret names; must be documented in the parity allowlist."
  value       = sort(var.environment_specific_secret_names)
}

output "secret_names" {
  description = "All secret names provisioned in this environment."
  value       = sort(local.all_secret_names)
output "kms_key_arn" {
  description = "KMS key ARN used to encrypt the secrets in this module (null means AWS-managed aws/secretsmanager)."
  value       = var.kms_key_arn
}

output "encryption_configured" {
  description = "True when every secret in this module is encrypted with a customer-managed KMS key."
  value       = var.kms_key_arn != null
output "signing_key_arn" {
  description = "ARN of the managed KMS signing key, or null when managed signing is disabled."
  value       = var.enable_managed_signing ? aws_kms_key.signing[0].arn : null
}

output "signing_key_alias" {
  description = "Alias of the managed KMS signing key, or null when managed signing is disabled."
  value       = var.enable_managed_signing ? aws_kms_alias.signing[0].name : null
output "backend_secret_arns" {
  value = { for k in local.role_secret_names.backend : k => aws_secretsmanager_secret.this[k].arn }
}

output "analytics_secret_arns" {
  value = { for k in local.role_secret_names.analytics : k => aws_secretsmanager_secret.this[k].arn }
}

output "deployment_secret_arns" {
  value = { for k in local.role_secret_names.deployment : k => aws_secretsmanager_secret.this[k].arn }
}

output "role_secret_arns" {
  value = {
    backend    = { for k in local.role_secret_names.backend : k => aws_secretsmanager_secret.this[k].arn }
    analytics  = { for k in local.role_secret_names.analytics : k => aws_secretsmanager_secret.this[k].arn }
    deployment = { for k in local.role_secret_names.deployment : k => aws_secretsmanager_secret.this[k].arn }
  }
}

output "environment" {
  value = var.environment
}