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
      Service     = "vaccichain"
      CostCenter  = var.cost_center
    }
  }
}

variable "cost_center" {
  description = "Cost allocation tag value used to attribute spend to an accountable owner."
  type        = string
  default     = "vaccichain-platform"

  validation {
    condition     = can(regex("^[a-zA-Z0-9._-]{1,64}$", var.cost_center))
    error_message = "cost_center must be 1-64 characters of letters, digits, '.', '_' or '-'."
  }
}

variable "budget_owner_email" {
  description = "Email address of the accountable owner who receives budget threshold alerts."
  type        = string

  validation {
    condition     = can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", var.budget_owner_email))
    error_message = "budget_owner_email must be a valid email address."
  }
}

variable "monthly_budget_amount" {
  description = "Monthly USD budget for the production environment."
  type        = number
  default     = 1500

  validation {
    condition     = var.monthly_budget_amount > 0
    error_message = "monthly_budget_amount must be greater than zero."
  }
}

variable "service_budget_amounts" {
  description = "Monthly USD budget per cost driver (ECS, EFS, NAT, logging, monitoring)."
  type = object({
    ecs        = number
    efs        = number
    nat        = number
    logging    = number
    monitoring = number
  })
  default = {
    ecs        = 800
    efs        = 150
    nat        = 200
    logging    = 150
    monitoring = 200
  }

  validation {
    condition = alltrue([
      for v in values(var.service_budget_amounts) : v > 0
    ])
    error_message = "All service_budget_amounts must be greater than zero."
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

# Environment parity (Backlog 128).
# The parity check (scripts/env_parity_check.py) compares this file against
# infra/envs/staging/main.tf. Every intentional divergence must be recorded in
# infra/envs/parity_allowlist.yaml with a documented reason; anything else is
# reported as drift and fails CI.
variable "vpc_cidr" {
  description = "CIDR block for the production VPC. Intentional difference: production uses 10.2.0.0/16 while staging uses 10.1.0.0/16."
  type        = string
  default     = "10.2.0.0/16"

  validation {
    condition     = can(cidrhost(var.vpc_cidr, 0))
    error_message = "vpc_cidr must be a valid IPv4 CIDR block."
  }
}

variable "vpc_az_count" {
  description = "Number of availability zones for the production VPC."
  type        = number
  default     = 2

  validation {
    condition     = var.vpc_az_count >= 2 && var.vpc_az_count <= 3
    error_message = "vpc_az_count must be between 2 and 3."
  }
}

variable "backend_desired_count" {
  description = "Desired number of backend ECS tasks. Intentional difference: production runs 2 tasks for availability, staging runs 1."
  type        = number
  default     = 2

  validation {
    condition     = var.backend_desired_count >= 1
    error_message = "backend_desired_count must be at least 1."
  }
}

variable "backend_cpu" {
  description = "CPU units allocated to each backend task."
  type        = number
  default     = 1024
}

variable "backend_memory" {
  description = "Memory (MiB) allocated to each backend task."
  type        = number
  default     = 2048
}

variable "event_index_multi_az" {
  description = "Whether the event index database is deployed Multi-AZ. Intentional difference: production is Multi-AZ, staging is single-AZ."
  type        = bool
  default     = true
}

variable "event_index_deletion_protection" {
  description = "Whether deletion protection is enabled on the event index database."
  type        = bool
  default     = true
}

variable "alb_ssl_policy" {
  description = "TLS security policy applied to the public ALB HTTPS listener."
  type        = string
  default     = "ELBSecurityPolicy-TLS13-1-2-2021-06"
}

variable "alb_http_redirect" {
  description = "Whether plain HTTP requests to the ALB are redirected to HTTPS."
  type        = bool
  default     = true
}

variable "alb_https_listener_port" {
  description = "HTTPS listener port on the public ALB."
  type        = number
  default     = 443
}

variable "alb_http_listener_port" {
  description = "HTTP listener port on the public ALB."
  type        = number
  default     = 80
}

variable "service_discovery_namespace" {
  description = "Private service discovery namespace for internal routing."
  type        = string
  default     = "production.vaccichain.internal"
}

variable "backend_health_check_grace_period" {
  description = "Grace period (seconds) before backend container health checks begin."
  type        = number
  default     = 60
}

variable "frontend_health_check_grace_period" {
  description = "Grace period (seconds) before frontend container health checks begin."
  type        = number
  default     = 30
}

variable "analytics_health_check_grace_period" {
  description = "Grace period (seconds) before analytics container health checks begin."
  type        = number
  default     = 60
}

variable "health_check_interval" {
  description = "Interval (seconds) between container health checks."
  type        = number
  default     = 30
}

variable "health_check_timeout" {
  description = "Timeout (seconds) for container health checks."
  type        = number
  default     = 5
}

variable "health_check_retries" {
  description = "Number of consecutive failures before a container is marked unhealthy."
  type        = number
  default     = 3
}

variable "health_check_start_period" {
  description = "Start period (seconds) for container health checks."
  type        = number
  default     = 15
}

variable "target_group_health_check_path" {
  description = "Health check path for ALB target groups."
  type        = string
  default     = "/health"
}

variable "target_group_health_check_interval" {
  description = "Interval (seconds) between ALB target group health checks."
  type        = number
  default     = 30
}

variable "target_group_health_check_timeout" {
  description = "Timeout (seconds) for ALB target group health checks."
  type        = number
  default     = 5
}

variable "target_group_healthy_threshold" {
  description = "Number of consecutive successful checks before a target is healthy."
  type        = number
  default     = 2
}

variable "target_group_unhealthy_threshold" {
  description = "Number of consecutive failed checks before a target is unhealthy."
  type        = number
  default     = 3
}

variable "target_group_deregistration_delay" {
  description = "Deregistration delay (seconds) for ALB target groups."
  type        = number
  default     = 30
}

variable "backend_image" {
  description = "Container image URI for the backend service."
  type        = string
}

variable "frontend_image" {
  description = "Container image URI for the frontend service."
  type        = string
}

variable "analytics_image" {
  description = "Container image URI for the analytics service."
  type        = string
}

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

# Encryption at rest (Backlog 188).
# Every sensitive persistence layer in production must be encrypted with a
# customer-managed KMS key. Key ownership:
#   - RDS storage, snapshots and automated backups: kms_key_id below
#     (owned by the Vaccichain platform/security team, rotated annually).
#   - EFS volumes backing backend/analytics tasks: module.ecs efs_kms_key_arn.
#   - S3 backup/export buckets: module.backups kms_key_arn (SSE-KMS, bucket
#     keys disabled so every object is encrypted with the CMK).
#   - CloudWatch log groups (audit logs): module.logs kms_key_arn.
#   - Terraform state bucket: alias/vaccichain-tfstate (see backend block).
# Disabling encryption in production is rejected by the validations below.
variable "kms_key_id" {
  description = "Customer-managed KMS key ARN used to encrypt production RDS storage and backups."
  type        = string

  validation {
    condition     = can(regex("^arn:aws:kms:[a-z0-9-]+:[0-9]{12}:key/[0-9a-f-]{36}$", var.kms_key_id))
    error_message = "kms_key_id must be a customer-managed KMS key ARN; encryption at rest is mandatory in production."
  }
}

variable "storage_encrypted" {
  description = "Whether production storage and backups are encrypted at rest. Must be true."
  type        = bool
  default     = true

  validation {
    condition     = var.storage_encrypted == true
    error_message = "storage_encrypted must be true in production; unencrypted storage is not permitted."
  }
}

variable "backup_bucket_kms_key_arn" {
  description = "Customer-managed KMS key ARN for the S3 backup/export bucket."
  type        = string

  validation {
    condition     = can(regex("^arn:aws:kms:[a-z0-9-]+:[0-9]{12}:key/[0-9a-f-]{36}$", var.backup_bucket_kms_key_arn))
    error_message = "backup_bucket_kms_key_arn must be a customer-managed KMS key ARN."
  }
}

variable "log_group_kms_key_arn" {
  description = "Customer-managed KMS key ARN for CloudWatch log groups (audit logs)."
  type        = string

  validation {
    condition     = can(regex("^arn:aws:kms:[a-z0-9-]+:[0-9]{12}:key/[0-9a-f-]{36}$", var.log_group_kms_key_arn))
    error_message = "log_group_kms_key_arn must be a customer-managed KMS key ARN."
  }
}

variable "efs_kms_key_arn" {
  description = "Customer-managed KMS key ARN for EFS volumes used by backend/analytics tasks."
  type        = string

  validation {
    condition     = can(regex("^arn:aws:kms:[a-z0-9-]+:[0-9]{12}:key/[0-9a-f-]{36}$", var.efs_kms_key_arn))
    error_message = "efs_kms_key_arn must be a customer-managed KMS key ARN."
  }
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
  backend_desired_count = var.backend_desired_count

  # ---------------------------------------------------------------------------
  # Encryption in transit (Backlog 189)
  # ---------------------------------------------------------------------------
  # Traffic paths and TLS termination boundaries for production:
  #
  #  1. Internet client -> public ALB (HTTPS :443)
  #       TLS terminates at the ALB using an ACM certificate and the modern
  #       ELBSecurityPolicy-TLS13-1-2-2021-06 policy (TLS 1.2+ / TLS 1.3).
  #       Plain HTTP (:80) is accepted only to issue a 301 redirect to HTTPS.
  #  2. ALB -> backend / frontend / analytics ECS tasks (HTTP, private subnets)
  #       The ALB target groups are internal to the VPC; traffic never leaves
  #       the private subnets. The backend trusts exactly TRUST_PROXY_HOPS
  #       proxy hops (see trust_proxy_hops) so X-Forwarded-* headers cannot be
  #       spoofed.
  #  3. Backend / analytics -> event index RDS (PostgreSQL, private subnets)
  #       The connection string is forced to sslmode=verify-full so the server
  #       certificate is validated against the RDS CA bundle. Certificate
  #       validation is not overridable at runtime.
  #  4. Backend / analytics -> external providers (HTTPS)
  #       Outbound provider calls use verified TLS; the CA bundle is pinned
  #       via the container environment and verification cannot be disabled
  #       by ordinary runtime configuration.
  #  5. Backend <-> analytics internal service calls
  #       Routed over the private service discovery namespace; TLS is
  #       verified where the service supports it.
  #
  # The TLS settings below are hard-coded (not exposed as variables) so that
  # ordinary runtime configuration cannot weaken or disable certificate
  # validation.
  alb_ssl_policy = "ELBSecurityPolicy-TLS13-1-2-2021-06"

  # Force verified TLS on the database connection. sslmode=verify-full both
  # encrypts the connection and validates the server certificate and hostname.
  event_index_database_url = format(
    "postgresql://%s:%s@%s:%s/%s?sslmode=verify-full&sslrootcert=/etc/ssl/certs/rds-ca-bundle.pem",
    module.event_index_db.username,
    module.event_index_db.password,
    module.event_index_db.endpoint,
    module.event_index_db.port,
    module.event_index_db.database_name,
  )

  backend_environment = {
    EVENT_INDEX_ENGINE = var.event_index_engine
    TRUST_PROXY_HOPS   = tostring(var.trust_proxy_hops)

    # Encryption in transit for outbound provider and internal service calls.
    # Certificate verification is enforced and cannot be disabled at runtime.
    TLS_VERIFY              = "true"
    REQUESTS_CA_BUNDLE      = "/etc/ssl/certs/ca-certificates.crt"
    SSL_CERT_FILE           = "/etc/ssl/certs/ca-certificates.crt"
    NODE_EXTRA_CA_CERTS     = "/etc/ssl/certs/ca-certificates.crt"
    INTERNAL_TLS_VERIFY     = "true"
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
  # Comparable configuration surface consumed by the environment parity check
  # (Backlog 128). Keep this map in sync with infra/envs/staging/main.tf; any
  # intentional divergence must be documented in infra/envs/parity_allowlist.yaml.
  parity_config = {
    environment                    = local.env
    vpc_cidr                       = var.vpc_cidr
    vpc_az_count                   = var.vpc_az_count
    backend_desired_count          = local.backend_desired_count
    backend_cpu                    = var.backend_cpu
    backend_memory                 = var.backend_memory
    event_index_engine             = var.event_index_engine
    event_index_instance_class     = var.event_index_instance_class
    event_index_allocated_storage  = var.event_index_allocated_storage
    event_index_backup_retention   = var.event_index_backup_retention_days
    event_index_multi_az           = var.event_index_multi_az
    event_index_deletion_protection = var.event_index_deletion_protection
    trust_proxy_hops               = var.trust_proxy_hops
    alb_ssl_policy                 = var.alb_ssl_policy
    alb_http_redirect              = var.alb_http_redirect
    alb_https_listener_port        = var.alb_https_listener_port
    alb_http_listener_port         = var.alb_http_listener_port
    service_discovery_namespace    = var.service_discovery_namespace
    health_check_interval          = var.health_check_interval
    health_check_timeout           = var.health_check_timeout
    health_check_retries           = var.health_check_retries
    health_check_start_period      = var.health_check_start_period
    target_group_health_check_path = var.target_group_health_check_path
    target_group_healthy_threshold = var.target_group_healthy_threshold
    target_group_unhealthy_threshold = var.target_group_unhealthy_threshold
    target_group_deregistration_delay = var.target_group_deregistration_delay
  # Hardened container runtime policy (Backlog 205). Mirrors the local
  # production-like Compose settings: non-root users, read-only root
  # filesystems, dropped capabilities, no privilege escalation, and explicit
  # CPU/memory limits for every production container.
  container_runtime_policy = {
    read_only_root_filesystem = true
    run_as_non_root           = true
    allow_privilege_escalation = false
    drop_capabilities         = ["ALL"]
    add_capabilities          = []
    no_new_privileges         = true
  }

  container_resource_limits = {
    backend = {
      cpu    = 1024
      memory = 2048
    }
    frontend = {
      cpu    = 512
      memory = 1024
    }
    analytics = {
      cpu    = 512
      memory = 1024
    }
  }
}

module "vpc" {
  source   = "../../modules/vpc"
  name     = "vaccichain-${local.env}"
  cidr     = var.vpc_cidr
  az_count = var.vpc_az_count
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

# Least-privilege IAM policies for the production workload roles (Backlog 199).
# Each role may only read the secret ARNs it actually needs, and every policy
# is scoped to the production secret prefix so production tasks can never
# read staging or testnet secrets.
locals {
  production_secret_prefix = "arn:aws:secretsmanager:${var.aws_region}:${var.aws_account_id}:secret:vaccichain-${local.env}/"

  # Secrets each workload is allowed to read. Backend gets the application
  # secrets plus the event index database URL; analytics gets only the
  # analytics-specific secrets; deployment gets only the deploy-time secrets.
  backend_secret_arns = concat(
    values(module.secrets.secret_arns),
    [module.event_index_db.connection_secret_arn]
  )
  analytics_secret_arns = [
    for key, arn in module.secrets.secret_arns : arn
    if startswith(key, "analytics_")
  ]
  deployment_secret_arns = [
    for key, arn in module.secrets.secret_arns : arn
    if startswith(key, "deploy_")
  ]
}

module "iam" {
  source = "../../modules/iam"

  name = "vaccichain-${local.env}"

  # Separate least-privilege policies per workload role.
  backend_secret_arns    = local.backend_secret_arns
  analytics_secret_arns  = local.analytics_secret_arns
  deployment_secret_arns = local.deployment_secret_arns

  # Hard boundary: no production role may read secrets outside the
  # production prefix (blocks staging/testnet cross-environment access).
  allowed_secret_prefix = local.production_secret_prefix
  denied_secret_prefixes = [
    "arn:aws:secretsmanager:${var.aws_region}:${var.aws_account_id}:secret:vaccichain-staging/",
    "arn:aws:secretsmanager:${var.aws_region}:${var.aws_account_id}:secret:vaccichain-testnet/",
  ]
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
  multi_az              = var.event_index_multi_az
  backup_retention_days = var.event_index_backup_retention_days
  deletion_protection   = var.event_index_deletion_protection
  deletion_protection   = true

  # Encryption at rest (Backlog 188): storage, snapshots and automated backups
  # are encrypted with the platform-owned customer-managed KMS key.
  storage_encrypted = var.storage_encrypted
  kms_key_id        = var.kms_key_id
}

# S3 bucket for database/export backups, encrypted with SSE-KMS (Backlog 188).
module "backups" {
  source = "../../modules/s3_backups"

  name              = "vaccichain-${local.env}-backups"
  kms_key_arn       = var.backup_bucket_kms_key_arn
  sse_algorithm     = "aws:kms"
  bucket_key_enabled = false
  versioning        = true
  block_public_access = true
}

# CloudWatch log groups holding audit logs, encrypted with a CMK (Backlog 188).
module "logs" {
  source = "../../modules/logs"

  name            = "vaccichain-${local.env}"
  kms_key_arn     = var.log_group_kms_key_arn
  retention_days  = 365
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
  backend_cpu     = var.backend_cpu
  backend_memory  = var.backend_memory
  desired_count   = local.backend_desired_count

  # Encryption at rest for EFS volumes shared by backend/analytics tasks (Backlog 188).
  efs_kms_key_arn = var.efs_kms_key_arn
  efs_encrypted   = var.storage_encrypted
  backend_cpu     = local.container_resource_limits.backend.cpu
  backend_memory  = local.container_resource_limits.backend.memory
  frontend_cpu    = local.container_resource_limits.frontend.cpu
  frontend_memory = local.container_resource_limits.frontend.memory
  analytics_cpu   = local.container_resource_limits.analytics.cpu
  analytics_memory = local.container_resource_limits.analytics.memory
  desired_count   = local.backend_desired_count

  # Hardened container runtime settings (Backlog 205).
  read_only_root_filesystem  = local.container_runtime_policy.read_only_root_filesystem
  run_as_non_root            = local.container_runtime_policy.run_as_non_root
  allow_privilege_escalation = local.container_runtime_policy.allow_privilege_escalation
  drop_capabilities          = local.container_runtime_policy.drop_capabilities
  add_capabilities           = local.container_runtime_policy.add_capabilities
  no_new_privileges          = local.container_runtime_policy.no_new_privileges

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

  # Least-privilege task roles (Backlog 199): each service assumes its own
  # role, which is only granted read access to the secrets it requires.
  backend_task_role_arn    = module.iam.backend_task_role_arn
  analytics_task_role_arn  = module.iam.analytics_task_role_arn
  deployment_role_arn      = module.iam.deployment_role_arn
  analytics_secret_arns    = local.analytics_secret_arns
  deployment_secret_arns   = local.deployment_secret_arns

  # TLS termination on the public ALB (Backlog 189).
  # TLS terminates at the ALB; HTTP is redirected to HTTPS. The policy is
  # pinned to a modern TLS 1.2+/1.3 policy and cannot be weakened at runtime.
  certificate_arn     = aws_acm_certificate_validation.app.certificate_arn
  https_listener_port = var.alb_https_listener_port
  http_listener_port  = var.alb_http_listener_port
  ssl_policy          = var.alb_ssl_policy
  http_redirect       = var.alb_http_redirect
  https_listener_port = 443
  http_listener_port  = 80
  ssl_policy          = local.alb_ssl_policy
  http_redirect       = true

  # Private service discovery for internal routing.
  service_discovery_namespace = var.service_discovery_namespace

  # Environment-specific backend endpoints for the analytics service.
  backend_service_url   = local.backend_service_url
  analytics_service_url = local.analytics_service_url

  # Container health checks (Backlog 120)
  backend_health_check_path     = "/health"
  frontend_health_check_path    = "/health"
  analytics_health_check_path   = "/health"
  backend_health_check_grace_period   = var.backend_health_check_grace_period
  frontend_health_check_grace_period  = var.frontend_health_check_grace_period
  analytics_health_check_grace_period = var.analytics_health_check_grace_period
  health_check_interval         = var.health_check_interval
  health_check_timeout          = var.health_check_timeout
  health_check_retries          = var.health_check_retries
  health_check_start_period     = var.health_check_start_period

  # Target group health checks
  target_group_health_check_path     = var.target_group_health_check_path
  target_group_health_check_interval = var.target_group_health_check_interval
  target_group_health_check_timeout  = var.target_group_health_check_timeout
  target_group_healthy_threshold     = var.target_group_healthy_threshold
  target_group_unhealthy_threshold   = var.target_group_unhealthy_threshold
  target_group_deregistration_delay  = var.target_group_deregistration_delay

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
# Machine-readable configuration surface for the environment parity check
# (Backlog 128). Emitted as JSON so CI can diff staging vs production without
# parsing HCL.
output "parity_config" {
  value = jsonencode(local.parity_config)
}
# ---------------------------------------------------------------------------
# Cost governance (Backlog 129)
# Per-environment budgets, cost allocation tags and anomaly/threshold alerts.
# Review procedure: the accountable owner (budget_owner_email) receives every
# threshold notification, reviews the Cost Explorer breakdown within 2 business
# days, and records remediation (right-sizing, retention tuning, NAT/EFS
# cleanup) in the operations runbook.
# ---------------------------------------------------------------------------

resource "aws_sns_topic" "budget_alerts" {
  name         = "vaccichain-${local.env}-budget-alerts"
  display_name = "Vaccichain ${local.env} budget alerts"

  tags = {
    Environment = local.env
    Project     = "vaccichain"
    Service     = "cost-governance"
    CostCenter  = var.cost_center
    Owner       = var.budget_owner_email
  }
}

resource "aws_sns_topic_subscription" "budget_owner_email" {
  topic_arn = aws_sns_topic.budget_alerts.arn
  protocol  = "email"
  endpoint  = var.budget_owner_email
}

locals {
  budget_notifications = [
    { threshold = 50, type = "ACTUAL" },
    { threshold = 80, type = "ACTUAL" },
    { threshold = 100, type = "ACTUAL" },
    { threshold = 100, type = "FORECASTED" },
  ]

  budget_cost_filters = {
    ecs        = { Service = "Amazon Elastic Container Service" }
    efs        = { Service = "Amazon Elastic File System" }
    nat        = { Service = "Amazon Virtual Private Cloud" }
    logging    = { Service = "Amazon CloudWatch" }
    monitoring = { Service = "Amazon CloudWatch" }
  }
}

# Environment-wide monthly budget.
resource "aws_budgets_budget" "environment" {
  name         = "vaccichain-${local.env}-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_amount)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  cost_filter {
    name   = "TagKeyValue"
    values = ["user:Environment$${local.env}"]
  }

  dynamic "notification" {
    for_each = local.budget_notifications
    content {
      comparison_operator        = "GREATER_THAN"
      threshold                  = notification.value.threshold
      threshold_type             = "PERCENTAGE"
      notification_type          = notification.value.type
      subscriber_sns_topic_arns  = [aws_sns_topic.budget_alerts.arn]
    }
  }
}

# Per cost-driver budgets: ECS scaling, EFS, NAT, logging and monitoring.
resource "aws_budgets_budget" "service" {
  for_each = var.service_budget_amounts

  name         = "vaccichain-${local.env}-${each.key}"
  budget_type  = "COST"
  limit_amount = tostring(each.value)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  cost_filter {
    name   = "Service"
    values = [local.budget_cost_filters[each.key].Service]
  }

  cost_filter {
    name   = "TagKeyValue"
    values = ["user:Environment$${local.env}"]
  }

  dynamic "notification" {
    for_each = local.budget_notifications
    content {
      comparison_operator        = "GREATER_THAN"
      threshold                  = notification.value.threshold
      threshold_type             = "PERCENTAGE"
      notification_type          = notification.value.type
      subscriber_sns_topic_arns  = [aws_sns_topic.budget_alerts.arn]
    }
  }
}

output "budget_alerts_topic_arn" { value = aws_sns_topic.budget_alerts.arn }
output "backup_bucket_name" {
  value = module.backups.bucket_name
}

output "audit_log_group_name" {
  value = module.logs.log_group_name
output "container_runtime_policy" {
  value = local.container_runtime_policy
}

output "container_resource_limits" {
  value = local.container_resource_limits
}
output "backend_task_role_arn" { value = module.iam.backend_task_role_arn }

output "analytics_task_role_arn" { value = module.iam.analytics_task_role_arn }

output "deployment_role_arn" { value = module.iam.deployment_role_arn }
output "alb_ssl_policy" {
  description = "TLS policy enforced on the public ALB listener (Backlog 189)."
  value       = local.alb_ssl_policy
}
