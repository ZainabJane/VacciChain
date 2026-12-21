variable "name"        { type = string }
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

variable "kms_key_arn" {
  description = "Customer-managed KMS key used to encrypt all secrets in this module."
  type        = string
}

variable "recovery_window_in_days" {
  description = "Recovery window for deleted secrets. Must be >= 7 to satisfy policy checks."
  type        = number
  default     = 30

  validation {
    condition     = var.recovery_window_in_days >= 7 && var.recovery_window_in_days <= 30
    error_message = "recovery_window_in_days must be between 7 and 30 days so deleted secrets remain recoverable."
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
  default     = 90

  validation {
    condition     = var.rotation_days >= 30 && var.rotation_days <= 365
    error_message = "rotation_days must be between 30 and 365 to satisfy the secrets rotation policy."
  }
}

variable "rotation_lambda_arn" {
  description = "ARN of the rotation Lambda. Required when rotation_enabled is true."
  type        = string
  default     = null
}

variable "access_role_arns" {
  description = "IAM role ARNs (time-bounded, reviewed production access roles) allowed to read these secrets."
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for arn in var.access_role_arns : can(regex("^arn:aws:iam::[0-9]{12}:role/", arn))])
    error_message = "access_role_arns must contain valid IAM role ARNs (arn:aws:iam::<account>:role/<name>)."
  }
}

variable "tags" {
  description = "Additional tags applied to all resources."
  type        = map(string)
  default     = {}
}

locals {
  common_tags = merge(
    {
      Module      = "secrets"
      ManagedBy   = "terraform"
      Encrypted   = "kms"
      AccessModel = "scoped"
    },
    var.tags,
  )

  # Secrets that support automatic rotation via a Lambda rotation function.
  rotatable_secrets = toset([
    "JWT_SECRET",
    "ADMIN_SECRET_KEY",
    "SEP10_SERVER_KEY",
    "ISSUER_SECRET_KEY",
  ])
}

resource "aws_secretsmanager_secret" "this" {
  for_each                = toset(var.secret_names)
  name                    = "${var.name}/${each.key}"
  kms_key_id              = var.kms_key_arn
  recovery_window_in_days = var.recovery_window_in_days
  tags = merge(local.common_tags, {
    Name = "${var.name}-${each.key}"
  })
}

resource "aws_secretsmanager_secret_rotation" "this" {
  for_each            = var.rotation_enabled ? setintersection(toset(var.secret_names), local.rotatable_secrets) : toset([])
  secret_id           = aws_secretsmanager_secret.this[each.key].id
  rotation_lambda_arn = var.rotation_lambda_arn

  rotation_rules {
    automatically_after_days = var.rotation_days
  }
}

data "aws_iam_policy_document" "secret_access" {
  for_each = toset(var.secret_names)

  statement {
    sid     = "ScopedSecretRead"
    effect  = "Allow"
    actions = ["secretsmanager:GetSecretValue", "secretsmanager:DescribeSecret"]

    resources = [aws_secretsmanager_secret.this[each.key].arn]

    principals {
      type        = "AWS"
      identifiers = length(var.access_role_arns) > 0 ? var.access_role_arns : ["arn:aws:iam::000000000000:root"]
    }

    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["true"]
    }
  }

  statement {
    sid     = "DenyInsecureTransport"
    effect  = "Deny"
    actions = ["secretsmanager:*"]

    resources = [aws_secretsmanager_secret.this[each.key].arn]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_secretsmanager_secret_policy" "this" {
  for_each   = toset(var.secret_names)
  secret_arn = aws_secretsmanager_secret.this[each.key].arn
  policy     = data.aws_iam_policy_document.secret_access[each.key].json
}

output "secret_arns" {
  value = { for k, v in aws_secretsmanager_secret.this : k => v.arn }
}

output "secret_kms_key_arns" {
  value = { for k, v in aws_secretsmanager_secret.this : k => v.kms_key_id }
}

output "rotation_enabled_secrets" {
  value = [for k, _ in aws_secretsmanager_secret_rotation.this : k]
}