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
  recovery_window_in_days = 7
  tags = {
    Name        = "${var.name}-${each.key}"
    Environment = var.environment
  }
}

output "secret_arns" {
  value = { for k, v in aws_secretsmanager_secret.this : k => v.arn }
}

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