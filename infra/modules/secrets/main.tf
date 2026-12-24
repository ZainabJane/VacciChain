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

resource "aws_secretsmanager_secret" "this" {
  for_each                = toset(local.all_secret_names)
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
}