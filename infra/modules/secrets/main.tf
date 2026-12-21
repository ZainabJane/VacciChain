variable "name" { type = string }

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

variable "enable_managed_signing" {
  description = "When true, provision a KMS signing key and drop long-lived signing secrets from the default secret list."
  type        = bool
  default     = false
}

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
  recovery_window_in_days = 7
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
}

output "secret_arns" {
  value = { for k, v in aws_secretsmanager_secret.this : k => v.arn }
}

output "signing_key_arn" {
  description = "ARN of the managed KMS signing key, or null when managed signing is disabled."
  value       = var.enable_managed_signing ? aws_kms_key.signing[0].arn : null
}

output "signing_key_alias" {
  description = "Alias of the managed KMS signing key, or null when managed signing is disabled."
  value       = var.enable_managed_signing ? aws_kms_alias.signing[0].name : null
}