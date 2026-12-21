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
  value = { for k, v in aws_secretsmanager_secret.this : k => v.arn }
}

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