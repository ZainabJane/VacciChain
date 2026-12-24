terraform {
  required_version = ">= 1.6"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 5.0" }
  }
  backend "s3" {
    bucket         = "vaccichain-tfstate"
    key            = "production/terraform.tfstate"
    region         = "us-east-1"
    encrypt        = true
    kms_key_id     = "alias/vaccichain-tfstate"
    dynamodb_table = "vaccichain-tfstate-lock"
  }
}

provider "aws" {
  region = var.aws_region

  allowed_account_ids = [var.aws_account_id]

  default_tags {
    tags = {
      Environment = var.environment
      Project     = "vaccichain"
      ManagedBy   = "terraform"
    }
  }
}

variable "aws_account_id" {
  description = "AWS account ID for the production environment. Must be a 12-digit number."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.aws_account_id))
    error_message = "aws_account_id must be a 12-digit AWS account ID."
  }
}

variable "aws_region" {
  description = "AWS region for the production environment."
  type        = string
  default     = "us-east-1"

  validation {
    condition     = can(regex("^[a-z]{2}-[a-z]+-[0-9]$", var.aws_region))
    error_message = "aws_region must be a valid AWS region identifier (e.g. us-east-1)."
  }
}

variable "state_bucket" {
  description = "S3 bucket holding Terraform remote state for the production environment."
  type        = string

  validation {
    condition     = can(regex("^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$", var.state_bucket))
    error_message = "state_bucket must be a valid S3 bucket name."
  }
}

variable "state_key" {
  description = "S3 object key for the production Terraform state file."
  type        = string
  default     = "production/terraform.tfstate"

  validation {
    condition     = can(regex("^production/.+\\.tfstate$", var.state_key))
    error_message = "state_key must live under the production/ prefix and end with .tfstate."
  }
}

variable "environment" {
  description = "Deployment environment name."
  type        = string
  default     = "production"

  validation {
    condition     = var.environment == "production"
    error_message = "environment must be \"production\" for this configuration."
  }
}

variable "aws_region"      { type = string; default = "us-east-1" }

# Secret rotation and emergency revocation (Backlog 196).
# Secrets are never embedded in Terraform state or outputs: only ARNs are
# referenced, and rotation/revocation is driven through the secrets module
# (AWS Secrets Manager rotation + version staging) rather than inline values.
variable "secret_rotation_days" {
  description = "Automatic rotation interval (days) for application secrets in production."
  type        = number
  default     = 30

  validation {
    condition     = var.secret_rotation_days >= 1 && var.secret_rotation_days <= 90
    error_message = "secret_rotation_days must be between 1 and 90 days."
  }
}

variable "secret_revocation_stage" {
  description = "Secrets Manager staging label applied to the previous version during emergency revocation."
  type        = string
  default     = "AWSPREVIOUS"

  validation {
    condition     = contains(["AWSPREVIOUS", "AWSCURRENT"], var.secret_revocation_stage)
    error_message = "secret_revocation_stage must be AWSPREVIOUS or AWSCURRENT."
  }
}

variable "emergency_revocation_enabled" {
  description = "When true, the secrets module immediately invalidates the previous secret version (emergency revocation drill)."
  type        = bool
  default     = false
}

# Persistence strategy for the event index (Backlog 052).
# Production uses a multi-writer PostgreSQL backend (RDS) instead of the
# single-writer SQLite index, so that concurrent backend tasks can write
# safely with row-level locking, automated backups, and Multi-AZ failover.
variable "event_index_engine" {
  type        = string
  default     = "postgres"
  description = "Event index persistence backend. Production must use a multi-writer database."
  validation {
    condition     = contains(["postgres"], var.event_index_engine)
    error_message = "Production event index must use the multi-writer 'postgres' backend."
  }
}

variable "event_index_instance_class" {
  type    = string
  default = "db.r6g.large"
}

variable "event_index_allocated_storage" {
  type    = number
  default = 100
}

variable "event_index_backup_retention_days" {
  type    = number
  default = 14
}

# Trust-proxy topology (Backlog 056).
# The backend sits behind a single ALB, so exactly one proxy hop is trusted.
# This must match the deployed load-balancer topology to prevent spoofed
# X-Forwarded-For headers from bypassing rate limits or corrupting audit logs.
variable "trust_proxy_hops" {
  type        = number
  default     = 1
  description = "Number of trusted reverse-proxy hops in front of the backend (ALB = 1)."
  validation {
    condition     = var.trust_proxy_hops >= 0 && var.trust_proxy_hops <= 2
    error_message = "trust_proxy_hops must be between 0 and 2 for the production topology."
  }
}

# Production access review and break-glass controls (Backlog 217).
# Human access to production AWS, databases, logs, and signing systems is
# granted only through time-bounded, MFA-protected IAM roles assumed via SSO.
# Break-glass roles are separate, heavily audited, and alert on every use.
variable "sso_instance_arn" {
  description = "ARN of the IAM Identity Center (SSO) instance used for production access."
  type        = string

  validation {
    condition     = can(regex("^arn:aws:sso:::instance/ssoins-[0-9a-f]{16}$", var.sso_instance_arn))
    error_message = "sso_instance_arn must be an IAM Identity Center instance ARN (arn:aws:sso:::instance/ssoins-...)."
  }
}

variable "access_review_owner_email" {
  description = "Owner responsible for periodic production access reviews."
  type        = string

  validation {
    condition     = can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", var.access_review_owner_email))
    error_message = "access_review_owner_email must be a valid email address."
  }
}

variable "access_review_interval_days" {
  description = "Maximum age (in days) of a production access grant before it must be reviewed."
  type        = number
  default     = 90

  validation {
    condition     = var.access_review_interval_days >= 1 && var.access_review_interval_days <= 90
    error_message = "access_review_interval_days must be between 1 and 90 days."
  }
}

variable "break_glass_max_session_hours" {
  description = "Maximum session duration (hours) for break-glass role assumptions."
  type        = number
  default     = 1

  validation {
    condition     = var.break_glass_max_session_hours >= 1 && var.break_glass_max_session_hours <= 4
    error_message = "break_glass_max_session_hours must be between 1 and 4 hours."
  }
}

variable "break_glass_alert_topic_arn" {
  description = "SNS topic ARN that receives alerts whenever a break-glass role is assumed."
  type        = string

  validation {
    condition     = can(regex("^arn:aws:sns:[a-z0-9-]+:[0-9]{12}:[A-Za-z0-9_-]+$", var.break_glass_alert_topic_arn))
    error_message = "break_glass_alert_topic_arn must be a valid SNS topic ARN."
  }
}

variable "break_glass_approver_arns" {
  description = "IAM principal ARNs allowed to approve break-glass access requests."
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for arn in var.break_glass_approver_arns : can(regex("^arn:aws:(iam|sts)::[0-9]{12}:.+$", arn))])
    error_message = "break_glass_approver_arns must contain valid IAM or STS principal ARNs."
  }
}

locals {
  env = "production"

  # Backend task count is gated on the multi-writer database being in place.
  backend_desired_count = 2

  backend_environment = {
    EVENT_INDEX_ENGINE = var.event_index_engine
    TRUST_PROXY_HOPS   = tostring(var.trust_proxy_hops)
  }

  # Time-bounded, MFA-protected production access roles (Backlog 217).
  # Each role is scoped to a single system and capped at the review interval.
  access_roles = {
    aws_operator = {
      description          = "Time-bounded production AWS operator access (MFA required)."
      max_session_duration = var.access_review_interval_days * 24 * 60 * 60
      managed_policy_arns  = ["arn:aws:iam::aws:policy/ReadOnlyAccess"]
    }
    database_operator = {
      description          = "Time-bounded production database access (MFA required)."
      max_session_duration = var.access_review_interval_days * 24 * 60 * 60
      managed_policy_arns  = []
    }
    log_reader = {
      description          = "Time-bounded production log access (MFA required)."
      max_session_duration = var.access_review_interval_days * 24 * 60 * 60
      managed_policy_arns  = ["arn:aws:iam::aws:policy/CloudWatchReadOnlyAccess"]
    }
    signing_operator = {
      description          = "Time-bounded production signing system access (MFA required)."
      max_session_duration = var.access_review_interval_days * 24 * 60 * 60
      managed_policy_arns  = []
    }
  }

  break_glass_role_name = "vaccichain-${local.env}-break-glass"
}

module "vpc" {
  source   = "../../modules/vpc"
  name     = "vaccichain-${local.env}"
  cidr     = "10.2.0.0/16"
  az_count = 2
}

module "secrets" {
  source = "../../modules/secrets"
  name   = "vaccichain-${local.env}"

  # Rotation and emergency revocation wiring (Backlog 196). Only ARNs flow
  # into the ECS task definitions; secret values stay in Secrets Manager.
  rotation_interval_days       = var.secret_rotation_days
  revocation_stage             = var.secret_revocation_stage
  emergency_revocation_enabled = var.emergency_revocation_enabled
  kms_key_id                   = "alias/vaccichain-${local.env}-secrets"
}

# Production access roles (Backlog 217).
# Roles are assumed through IAM Identity Center with MFA enforced by the
# permission set; the trust policy only allows the SSO instance to assume them.
resource "aws_iam_role" "access" {
  for_each = local.access_roles

  name                 = "vaccichain-${local.env}-${each.key}"
  description          = each.value.description
  max_session_duration = each.value.max_session_duration

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Federated = var.sso_instance_arn }
      Action    = "sts:AssumeRoleWithSAML"
      Condition = {
        Bool = { "aws:MultiFactorAuthPresent" = "true" }
      }
    }]
  })

  managed_policy_arns = each.value.managed_policy_arns

  tags = {
    Environment   = local.env
    AccessReview  = "required"
    ReviewOwner   = var.access_review_owner_email
    ReviewCadence = "${var.access_review_interval_days}d"
  }
}

# Break-glass role (Backlog 217).
# Deliberately separate from routine access, short-lived, and every assumption
# is logged to CloudTrail and alerted via SNS for post-incident review.
resource "aws_iam_role" "break_glass" {
  name                 = local.break_glass_role_name
  description          = "Emergency break-glass access to production. Every use is logged and alerted."
  max_session_duration = var.break_glass_max_session_hours * 60 * 60

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Federated = var.sso_instance_arn }
      Action    = "sts:AssumeRoleWithSAML"
      Condition = {
        Bool = { "aws:MultiFactorAuthPresent" = "true" }
      }
    }]
  })

  tags = {
    Environment  = local.env
    BreakGlass   = "true"
    AccessReview = "required"
    ReviewOwner  = var.access_review_owner_email
  }
}

resource "aws_iam_role_policy" "break_glass" {
  name = "break-glass-access"
  role = aws_iam_role.break_glass.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "BreakGlassReadWrite"
        Effect   = "Allow"
        Action   = ["*"]
        Resource = "*"
      }
    ]
  })
}

# Alert on every break-glass assumption so it can be reviewed after the incident.
resource "aws_cloudwatch_event_rule" "break_glass_assumed" {
  name        = "vaccichain-${local.env}-break-glass-assumed"
  description = "Fires whenever the production break-glass role is assumed."

  event_pattern = jsonencode({
    source      = ["aws.sts"]
    detail-type = ["AWS API Call via CloudTrail"]
    detail = {
      eventSource = ["sts.amazonaws.com"]
      eventName   = ["AssumeRole", "AssumeRoleWithSAML"]
      requestParameters = {
        roleArn = [aws_iam_role.break_glass.arn]
      }
    }
  })
}

resource "aws_cloudwatch_event_target" "break_glass_alert" {
  rule      = aws_cloudwatch_event_rule.break_glass_assumed.name
  target_id = "break-glass-sns"
  arn       = var.break_glass_alert_topic_arn
}

resource "aws_sns_topic_policy" "break_glass_alert" {
  arn = var.break_glass_alert_topic_arn

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "AllowBreakGlassEvents"
      Effect    = "Allow"
      Principal = { Service = "events.amazonaws.com" }
      Action    = "sns:Publish"
      Resource  = var.break_glass_alert_topic_arn
    }]
  })
}

# Multi-writer event index database with automated backups and Multi-AZ failover.
module "event_index_db" {
  source = "../../modules/rds"

  name                  = "vaccichain-${local.env}-event-index"
  engine                = "postgres"
  instance_class        = var.event_index_instance_class
  allocated_storage     = var.event_index_allocated_storage
  vpc_id                = module.vpc.vpc_id
  private_subnets       = module.vpc.private_subnets
  multi_az              = true
  backup_retention_days = var.event_index_backup_retention_days
  deletion_protection   = true
}

module "ecs" {
  source          = "../../modules/ecs"
  name            = "vaccichain-${local.env}"
  vpc_id          = module.vpc.vpc_id
  public_subnets  = module.vpc.public_subnets
  private_subnets = module.vpc.private_subnets
  backend_image   = var.backend_image
  frontend_image  = var.frontend_image
  analytics_image = var.analytics_image
  secret_arns     = module.secrets.secret_arns
  backend_cpu     = 1024
  backend_memory  = 2048
  desired_count   = local.backend_desired_count

  # Persistence and proxy configuration passed to the backend tasks.
  backend_environment = local.backend_environment
  # Rotated secret ARNs are resolved at task start, so rotation/revocation
  # takes effect on the next deployment without downtime (rolling update).
  backend_secret_arns = merge(
    module.secrets.secret_arns,
    { EVENT_INDEX_DATABASE_URL = module.event_index_db.connection_secret_arn }
  )
  # Force a rolling deployment when secret versions are rotated or revoked.
  backend_secret_version = module.secrets.secret_version_id

  # TLS termination on the public ALB.
  certificate_arn     = aws_acm_certificate_validation.app.certificate_arn
  https_listener_port = 443
  http_listener_port  = 80
  ssl_policy          = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  http_redirect       = true

  # Private service discovery for internal routing.
  service_discovery_namespace = "${local.env}.vaccichain.internal"

  # Environment-specific backend endpoints for the analytics service.
  backend_service_url   = local.backend_service_url
  analytics_service_url = local.analytics_service_url

  # Container health checks (Backlog 120)
  backend_health_check_path     = "/health"
  frontend_health_check_path    = "/health"
  analytics_health_check_path   = "/health"
  backend_health_check_grace_period   = 60
  frontend_health_check_grace_period  = 30
  analytics_health_check_grace_period = 60
  health_check_interval         = 30
  health_check_timeout          = 5
  health_check_retries          = 3
  health_check_start_period     = 15

  # Target group health checks
  target_group_health_check_path     = "/health"
  target_group_health_check_interval = 30
  target_group_health_check_timeout  = 5
  target_group_healthy_threshold     = 2
  target_group_unhealthy_threshold   = 3
  target_group_deregistration_delay  = 30

  depends_on = [terraform_data.provenance_verification]
}

output "alb_dns_name" { value = module.ecs.alb_dns_name }

output "event_index_endpoint" {
  value     = module.event_index_db.endpoint
  sensitive = true
}

output "trust_proxy_hops" { value = var.trust_proxy_hops }

# Only ARNs and rotation metadata are exported; no secret values.
output "secret_arns" {
  value     = module.secrets.secret_arns
  sensitive = true
}

output "secret_rotation_days" { value = var.secret_rotation_days }

output "emergency_revocation_enabled" { value = var.emergency_revocation_enabled }
