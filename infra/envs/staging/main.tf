terraform {
  required_version = ">= 1.6"
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 5.0" }
  }
  backend "s3" {
    bucket         = "vaccichain-tfstate"
    key            = "staging/terraform.tfstate"
    region         = "us-east-1"
    encrypt        = true
    kms_key_id     = "alias/vaccichain-tfstate"
    dynamodb_table = "vaccichain-tfstate-lock"
  }
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Environment = "staging"
      Project     = "vaccichain"
      ManagedBy   = "terraform"
      CostCenter  = "vaccichain-staging"
    }
  }
}

variable "aws_account_id" {
  type        = string
  description = "AWS account ID that owns the staging environment resources."
  validation {
    condition     = can(regex("^[0-9]{12}$", var.aws_account_id))
    error_message = "aws_account_id must be a 12-digit AWS account ID."
  }
}

variable "aws_region" {
  type        = string
  description = "AWS region for the staging environment."
  default     = "us-east-1"
  validation {
    condition     = can(regex("^[a-z]{2}-[a-z]+-[0-9]$", var.aws_region))
    error_message = "aws_region must be a valid AWS region identifier (e.g. us-east-1)."
  }
}

variable "domain_name" {
  type        = string
  description = "Public DNS domain served by the environment ALB (must match the production domain shape)."
  validation {
    condition     = length(var.domain_name) > 0 && can(regex("^[a-z0-9.-]+\\.[a-z]{2,}$", var.domain_name))
    error_message = "domain_name must be a non-empty fully qualified domain name."
  }
}

variable "hosted_zone_id" {
  type        = string
  description = "Route 53 hosted zone ID used for ACM DNS validation records."
  validation {
    condition     = can(regex("^Z[0-9A-Z]{1,32}$", var.hosted_zone_id))
    error_message = "hosted_zone_id must be a valid Route 53 hosted zone ID."
  }
}

variable "tls_policy" {
  type        = string
  description = "ALB HTTPS listener security policy. Must match the production security control."
  default     = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  validation {
    condition     = can(regex("^ELBSecurityPolicy-TLS13-", var.tls_policy))
    error_message = "tls_policy must be a TLS 1.3-capable ELB security policy."
  }
}

variable "kms_key_arn" {
  type        = string
  description = "KMS key ARN used to encrypt environment data stores (must be customer-managed, not the AWS default key)."
  validation {
    condition     = can(regex("^arn:aws:kms:[a-z0-9-]+:[0-9]{12}:key/.+$", var.kms_key_arn))
    error_message = "kms_key_arn must be a valid customer-managed KMS key ARN."
  }
}

variable "secret_scope" {
  type        = string
  description = "Secret scoping prefix for this environment. Secrets must be environment-scoped and never shared with production."
  default     = "vaccichain/staging"
  validation {
    condition     = var.secret_scope == "vaccichain/staging"
    error_message = "secret_scope must be 'vaccichain/staging' so staging secrets never resolve to production values."
  }
}

variable "state_bucket" {
  type        = string
  description = "S3 bucket holding Terraform state for this environment (supplied via backend config)."
  validation {
    condition     = length(var.state_bucket) > 0
    error_message = "state_bucket must be provided and non-empty."
  }
}

variable "state_key" {
  type        = string
  description = "S3 object key for this environment's Terraform state (supplied via backend config)."
  validation {
    condition     = length(var.state_key) > 0 && !can(regex("prod", var.state_key))
    error_message = "state_key must be non-empty and must not reference production state."
  }
}

variable "environment" {
  type        = string
  description = "Deployment environment name."
  default     = "staging"
  validation {
    condition     = var.environment == "staging"
    error_message = "This configuration only supports the staging environment."
  }
}

variable "backend_image"   { type = string }
variable "frontend_image"  { type = string }
variable "analytics_image" { type = string }

# Immutable artifact digests (sha256:...) produced by the release build.
# These must match the attested artifacts recorded in the provenance metadata.
variable "backend_digest"   { type = string }
variable "frontend_digest"  { type = string }
variable "analytics_digest" { type = string }

# Trusted provenance metadata emitted by the build workflow (e.g. in-toto
# attestation / SLSA provenance). Each entry links an artifact to its source
# revision, build workflow, and dependency inputs.
variable "provenance" {
  type = object({
    source_revision = string
    build_workflow  = string
    build_run_id    = string
    artifacts = object({
      backend   = string
      frontend  = string
      analytics = string
    })
  })
  description = "Trusted provenance metadata for release artifacts (source revision, build workflow, attested digests)."
}

variable "backend_health_check_path" {
  type        = string
  description = "HTTP path used by the backend container and target group health checks"
  default     = "/health"
}

variable "frontend_health_check_path" {
  type        = string
  description = "HTTP path used by the frontend container and target group health checks"
  default     = "/"
}

variable "analytics_health_check_path" {
  type        = string
  description = "HTTP path used by the analytics container and target group health checks"
  default     = "/health"
}

variable "health_check_interval" {
  type        = number
  description = "Seconds between health check probes"
  default     = 30
}

variable "health_check_timeout" {
  type        = number
  description = "Seconds before a health check probe times out"
  default     = 5
}

variable "health_check_healthy_threshold" {
  type        = number
  description = "Consecutive successful probes required to mark a target healthy"
  default     = 2
}

variable "health_check_unhealthy_threshold" {
  type        = number
  description = "Consecutive failed probes required to mark a target unhealthy"
  default     = 3
}

variable "health_check_grace_period" {
  type        = number
  description = "Seconds ECS waits before starting container health checks after task start"
  default     = 60
}

variable "health_check_start_period" {
  type        = number
  description = "Seconds the container health check start period allows for boot before failures count"
  default     = 30
}

variable "health_check_retries" {
  type        = number
  description = "Number of consecutive container health check failures before the container is marked unhealthy"
  default     = 3
}

# Hardened container runtime policy (backlog #205).
# Staging mirrors production least-privilege settings: non-root users,
# read-only root filesystems, all Linux capabilities dropped, and explicit
# CPU/memory limits for every container in the task definition.
variable "container_runtime_policy" {
  type = object({
    run_as_non_root     = bool
    read_only_root_fs   = bool
    drop_all_capabilities = bool
    cpu                 = number
    memory              = number
    writable_paths      = list(string)
  })
  description = "Least-privilege runtime settings applied to every staging container."
  default = {
    run_as_non_root       = true
    read_only_root_fs     = true
    drop_all_capabilities = true
    cpu                   = 512
    memory                = 1024
    writable_paths        = ["/tmp"]
  }
  validation {
    condition     = var.container_runtime_policy.run_as_non_root && var.container_runtime_policy.read_only_root_fs && var.container_runtime_policy.drop_all_capabilities
    error_message = "container_runtime_policy must enforce non-root execution, a read-only root filesystem, and dropping all Linux capabilities."
  }
  validation {
    condition     = var.container_runtime_policy.cpu > 0 && var.container_runtime_policy.memory > 0
    error_message = "container_runtime_policy must define positive CPU and memory limits."
  }
  validation {
    condition     = alltrue([for p in var.container_runtime_policy.writable_paths : startswith(p, "/")])
    error_message = "container_runtime_policy.writable_paths entries must be absolute paths."
  }
}

# Persistence strategy for the event index (backlog #52).
# Staging mirrors production topology: a single ALB fronts the backend, so the
# SQLite-based index is retained here for load/failure analysis. The selected
# multi-writer database option is exercised via the persistence_mode variable.
variable "persistence_mode" {
  type        = string
  default     = "sqlite"
  description = "Event index persistence backend: 'sqlite' (single-writer) or 'postgres' (multi-writer)."
  validation {
    condition     = contains(["sqlite", "postgres"], var.persistence_mode)
    error_message = "persistence_mode must be either 'sqlite' or 'postgres'."
  }
}

# Trust-proxy configuration (backlog #56).
# Staging sits behind exactly one ALB hop, so the backend must trust the
# forwarded headers from that single proxy layer only. This prevents spoofed
# X-Forwarded-For headers from bypassing rate limits or corrupting audit
# attribution.
variable "trust_proxy_hops" {
  type        = number
  default     = 1
  description = "Number of trusted proxy hops in front of the backend (matches ALB topology)."
}

# Production access review and break-glass controls (backlog #217).
# Human access to staging mirrors the production governance model: roles are
# time-bounded, require strong (MFA-backed) authentication, and are reviewed
# periodically. Staging roles are explicitly prevented from assuming any
# production role.
variable "access_role_max_session_hours" {
  type        = number
  default     = 4
  description = "Maximum session duration (hours) for human access roles in staging."
  validation {
    condition     = var.access_role_max_session_hours >= 1 && var.access_role_max_session_hours <= 8
    error_message = "access_role_max_session_hours must be between 1 and 8 hours to keep access time-bounded."
  }
}

variable "access_review_interval_days" {
  type        = number
  default     = 30
  description = "Maximum days between periodic access reviews for staging roles."
  validation {
    condition     = var.access_review_interval_days >= 1 && var.access_review_interval_days <= 90
    error_message = "access_review_interval_days must be between 1 and 90 days."
  }
}

variable "break_glass_role_arn" {
  type        = string
  default     = ""
  description = "Optional ARN of the staging break-glass role used for audited emergency access."
# Cost governance (backlog #129).
variable "monthly_budget_amount" {
  type        = number
  default     = 300
  description = "Monthly USD budget for the staging environment."
  validation {
    condition     = var.monthly_budget_amount > 0
    error_message = "monthly_budget_amount must be greater than zero."
  }
}

variable "budget_owner_email" {
  type        = string
  description = "Email address of the accountable owner receiving budget and anomaly notifications."
  validation {
    condition     = can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", var.budget_owner_email))
    error_message = "budget_owner_email must be a valid email address."
# Encryption at rest (backlog #188).
# Staging mirrors production encryption settings so that unencrypted storage
# configurations are caught before they reach production. Every sensitive
# persistence layer (database volumes, backups, audit logs, secrets) must be
# encrypted with a customer-managed KMS key owned by the security team.
variable "kms_key_arn" {
  type        = string
  description = "Customer-managed KMS key ARN used to encrypt all sensitive staging storage (database volumes, backups, audit logs, secrets)."
  validation {
    condition     = can(regex("^arn:aws:kms:[a-z0-9-]+:[0-9]{12}:key/[0-9a-f-]{36}$", var.kms_key_arn))
    error_message = "kms_key_arn must be a valid customer-managed KMS key ARN (arn:aws:kms:<region>:<account>:key/<uuid>)."
  }
}

variable "kms_key_owner" {
  type        = string
  description = "Team or role that owns the KMS key used for sensitive staging storage."
  default     = "security"
  validation {
    condition     = length(var.kms_key_owner) > 0
    error_message = "kms_key_owner must be provided and non-empty."
  }
}

variable "storage_encryption_enabled" {
  type        = bool
  description = "Whether encryption at rest is enabled for all sensitive staging storage. Must remain true; unencrypted storage is rejected."
  default     = true
  validation {
    condition     = var.storage_encryption_enabled == true
    error_message = "storage_encryption_enabled must be true: unencrypted production/staging storage is not permitted."
  }
}

variable "backup_encryption_enabled" {
  type        = bool
  description = "Whether backups of sensitive staging storage are encrypted. Must remain true; unencrypted backups are rejected."
  default     = true
  validation {
    condition     = var.backup_encryption_enabled == true
    error_message = "backup_encryption_enabled must be true: unencrypted backups are not permitted."
  }
}

variable "audit_log_encryption_enabled" {
  type        = bool
  description = "Whether audit logs are encrypted at rest. Must remain true; unencrypted audit logs are rejected."
  default     = true
  validation {
    condition     = var.audit_log_encryption_enabled == true
    error_message = "audit_log_encryption_enabled must be true: unencrypted audit logs are not permitted."
# TLS termination and in-transit encryption (backlog #189).
# Staging mirrors the production TLS boundary: the public ALB terminates TLS
# with a managed ACM certificate and a modern policy, plaintext HTTP is
# redirected to HTTPS, and internal service-to-service calls use verified TLS.
# Certificate validation is intentionally not exposed as a variable so it
# cannot be disabled by ordinary runtime configuration.
variable "tls_policy" {
  type        = string
  description = "ALB listener TLS security policy (must be a modern policy; legacy policies are rejected)."
  default     = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  validation {
    condition     = can(regex("^ELBSecurityPolicy-TLS13-", var.tls_policy))
    error_message = "tls_policy must be a TLS 1.3-capable ELB security policy (ELBSecurityPolicy-TLS13-*)."
  }
}

variable "domain_name" {
  type        = string
  description = "Public DNS name fronted by the ALB (covered by the managed ACM certificate)."
  validation {
    condition     = can(regex("^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$", var.domain_name))
    error_message = "domain_name must be a valid lowercase DNS name."
  }
}

variable "hosted_zone_id" {
  type        = string
  description = "Route 53 hosted zone ID used for ACM DNS validation records."
  validation {
    condition     = can(regex("^Z[0-9A-Z]{1,32}$", var.hosted_zone_id))
    error_message = "hosted_zone_id must be a Route 53 hosted zone ID."
  }
}

locals {
  env = "staging"

  # Time-bounded, MFA-protected access roles for staging. These mirror the
  # production governance model but are scoped to the staging account only.
  access_roles = {
    operator = {
      description         = "Time-bounded staging operator access (deploy/read)."
      max_session_hours   = var.access_role_max_session_hours
      require_mfa         = true
      review_interval_days = var.access_review_interval_days
    }
    break_glass = {
      description         = "Audited break-glass access for staging incidents."
      max_session_hours   = 1
      require_mfa         = true
      review_interval_days = var.access_review_interval_days
    }
  }

  # Derived trust-proxy setting passed to the backend container. A numeric hop
  # count is used rather than a blanket `true` so only the ALB is trusted.
  trust_proxy_setting = tostring(var.trust_proxy_hops)

  # Encryption configuration mirrored from production (backlog #188).
  # Key ownership: the security team owns the customer-managed KMS key
  # referenced by var.kms_key_arn; rotation is managed by AWS KMS.
  encryption = {
    enabled        = var.storage_encryption_enabled
    backup_enabled = var.backup_encryption_enabled
    audit_logs     = var.audit_log_encryption_enabled
    kms_key_arn    = var.kms_key_arn
    kms_key_owner  = var.kms_key_owner
  }
  # Internal service-to-service URL. Uses HTTPS against the private service
  # discovery name so analytics -> backend traffic is encrypted in transit and
  # the backend certificate is verified against the internal trust bundle.
  analytics_backend_url = "https://backend.${local.env}.vaccichain.internal"

  backend_environment = {
    PERSISTENCE_MODE = var.persistence_mode
    TRUST_PROXY      = local.trust_proxy_setting
    ENVIRONMENT      = local.env
    SECRET_SCOPE     = var.secret_scope
  }

  # Documented, intentional staging-vs-production differences. The parity check
  # (scripts/env_parity_check.py) reads this allowlist and only tolerates drift
  # for the keys listed here; anything else is reported as accidental divergence.
  parity_allowlist = {
    environment      = "staging"
    desired_count    = "1"
    persistence_mode = var.persistence_mode
    trust_proxy_hops = tostring(var.trust_proxy_hops)
    domain_name      = var.domain_name
    vpc_cidr         = "10.1.0.0/16"
    service_discovery_namespace = "${local.env}.vaccichain.internal"

    # Enforce verified TLS for outbound provider and service calls. These are
    # hard-coded (not variables) so certificate validation cannot be turned off
    # through runtime configuration.
    TLS_VERIFY_CERTS     = "true"
    TLS_MIN_VERSION      = "1.2"
    INTERNAL_TLS_ENABLED = "true"
  }
}

module "vpc" {
  source   = "../../modules/vpc"
  name     = "vaccichain-${local.env}"
  cidr     = "10.1.0.0/16"
  az_count = 2
}

# Secret rotation and emergency revocation wiring (backlog #196).
# Staging mirrors production so rotation drills and compromise runbooks can be
# exercised here first. Only secret *references* (ARNs / names) are passed
# around; no secret values are stored in state, logs, or outputs.
variable "secret_rotation_days" {
  type        = number
  default     = 30
  description = "Maximum age (days) of a secret version before rotation is required."
  validation {
    condition     = var.secret_rotation_days >= 1 && var.secret_rotation_days <= 365
    error_message = "secret_rotation_days must be between 1 and 365."
  }
}

variable "secret_rotation_window_hours" {
  type        = number
  default     = 24
  description = "Overlap window (hours) during which the previous secret version remains valid after rotation."
  validation {
    condition     = var.secret_rotation_window_hours >= 0 && var.secret_rotation_window_hours <= 168
    error_message = "secret_rotation_window_hours must be between 0 and 168."
  }
}

variable "secret_revocation_alarm_topic_arn" {
  type        = string
  default     = ""
  description = "Optional SNS topic ARN notified when a secret is revoked or rotation fails. Leave empty to disable."
  validation {
    condition     = var.secret_revocation_alarm_topic_arn == "" || can(regex("^arn:aws:sns:[a-z0-9-]+:[0-9]{12}:[A-Za-z0-9_-]+$", var.secret_revocation_alarm_topic_arn))
    error_message = "secret_revocation_alarm_topic_arn must be empty or a valid SNS topic ARN."
  }
}

module "secrets" {
  source = "../../modules/secrets"
  name   = "vaccichain-${local.env}"

  # Rotation and revocation controls shared with production.
  rotation_days               = var.secret_rotation_days
  rotation_window_hours       = var.secret_rotation_window_hours
  revocation_alarm_topic_arn  = var.secret_revocation_alarm_topic_arn
  enable_rotation             = true
  enable_emergency_revocation = true
}

# Time-bounded, MFA-protected human access roles for staging (backlog #217).
# Each role is scoped to the staging account and explicitly denies assuming
# any production role, so staging credentials cannot escalate to production.
resource "aws_iam_role" "access" {
  for_each = local.access_roles

  name                 = "vaccichain-${local.env}-${each.key}"
  description          = each.value.description
  max_session_duration = each.value.max_session_hours * 3600

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Principal = {
          AWS = "arn:aws:iam::${var.aws_account_id}:root"
        }
        Action = "sts:AssumeRole"
        Condition = {
          Bool = {
            "aws:MultiFactorAuthPresent" = tostring(each.value.require_mfa)
          }
          NumericLessThanEquals = {
            "aws:MultiFactorAuthAge" = "3600"
          }
        }
      }
    ]
  })

  tags = {
    Name                 = "vaccichain-${local.env}-${each.key}"
    Environment          = local.env
    AccessReviewInterval = "${each.value.review_interval_days}d"
    TimeBounded          = "true"
  }
}

# Explicit deny: staging access roles must never assume production roles.
resource "aws_iam_role_policy" "deny_production_assume" {
  for_each = aws_iam_role.access

  name = "deny-production-assume"
  role = each.value.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Deny"
        Action   = "sts:AssumeRole"
        Resource = "arn:aws:iam::*:role/*prod*"
      }
    ]
  })
  source       = "../../modules/secrets"
  name         = "vaccichain-${local.env}"
  secret_scope = var.secret_scope
  kms_key_arn  = var.kms_key_arn
  source      = "../../modules/secrets"
  name        = "vaccichain-${local.env}"
  kms_key_arn = var.kms_key_arn
}

# Encrypted audit log bucket (backlog #188). Audit logs are sensitive and must
# be encrypted at rest with the customer-managed KMS key.
resource "aws_s3_bucket" "audit_logs" {
  bucket = "vaccichain-${local.env}-audit-logs-${var.aws_account_id}"
}

resource "aws_s3_bucket_server_side_encryption_configuration" "audit_logs" {
  bucket = aws_s3_bucket.audit_logs.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = var.kms_key_arn
    }
    bucket_key_enabled = true
  }
}

resource "aws_s3_bucket_versioning" "audit_logs" {
  bucket = aws_s3_bucket.audit_logs.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_public_access_block" "audit_logs" {
  bucket                  = aws_s3_bucket.audit_logs.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# Least-privilege IAM policies for the staging workloads (backlog #199).
# Each role may only read the staging secret ARNs it actually needs; the
# deployment role is limited to the staging application secrets and never
# receives access to production secrets.
locals {
  staging_secret_arn_prefix = "arn:aws:secretsmanager:${var.aws_region}:${var.aws_account_id}:secret:vaccichain-${local.env}/"

  backend_secret_arns = [
    for arn in module.secrets.secret_arns : arn
    if startswith(arn, "${local.staging_secret_arn_prefix}backend/")
  ]

  analytics_secret_arns = [
    for arn in module.secrets.secret_arns : arn
    if startswith(arn, "${local.staging_secret_arn_prefix}analytics/")
  ]

  deployment_secret_arns = [
    for arn in module.secrets.secret_arns : arn
    if startswith(arn, "${local.staging_secret_arn_prefix}deployment/")
  ]
}

data "aws_iam_policy_document" "backend_secrets" {
  statement {
    sid       = "StagingBackendSecretsRead"
    effect    = "Allow"
    actions   = ["secretsmanager:GetSecretValue", "secretsmanager:DescribeSecret"]
    resources = local.backend_secret_arns
  }

  statement {
    sid       = "DenyProductionSecrets"
    effect    = "Deny"
    actions   = ["secretsmanager:*"]
    resources = ["arn:aws:secretsmanager:${var.aws_region}:${var.aws_account_id}:secret:vaccichain-prod/*"]
  }
}

data "aws_iam_policy_document" "analytics_secrets" {
  statement {
    sid       = "StagingAnalyticsSecretsRead"
    effect    = "Allow"
    actions   = ["secretsmanager:GetSecretValue", "secretsmanager:DescribeSecret"]
    resources = local.analytics_secret_arns
  }

  statement {
    sid       = "DenyProductionSecrets"
    effect    = "Deny"
    actions   = ["secretsmanager:*"]
    resources = ["arn:aws:secretsmanager:${var.aws_region}:${var.aws_account_id}:secret:vaccichain-prod/*"]
  }
}

data "aws_iam_policy_document" "deployment_secrets" {
  statement {
    sid       = "StagingDeploymentSecretsRead"
    effect    = "Allow"
    actions   = ["secretsmanager:GetSecretValue", "secretsmanager:DescribeSecret"]
    resources = local.deployment_secret_arns
  }

  statement {
    sid       = "DenyProductionSecrets"
    effect    = "Deny"
    actions   = ["secretsmanager:*"]
    resources = ["arn:aws:secretsmanager:${var.aws_region}:${var.aws_account_id}:secret:vaccichain-prod/*"]
  }
}

resource "aws_iam_policy" "backend_secrets" {
  name        = "vaccichain-${local.env}-backend-secrets"
  description = "Least-privilege Secrets Manager access for the ${local.env} backend role."
  policy      = data.aws_iam_policy_document.backend_secrets.json
}

resource "aws_iam_policy" "analytics_secrets" {
  name        = "vaccichain-${local.env}-analytics-secrets"
  description = "Least-privilege Secrets Manager access for the ${local.env} analytics role."
  policy      = data.aws_iam_policy_document.analytics_secrets.json
}

resource "aws_iam_policy" "deployment_secrets" {
  name        = "vaccichain-${local.env}-deployment-secrets"
  description = "Least-privilege Secrets Manager access for the ${local.env} deployment role."
  policy      = data.aws_iam_policy_document.deployment_secrets.json
}

# Private service discovery namespace for internal service-to-service routing.
resource "aws_service_discovery_private_dns_namespace" "internal" {
  name        = "${local.env}.vaccichain.internal"
  description = "Private service discovery namespace for vaccichain ${local.env}"
  vpc         = module.vpc.vpc_id
}

# Managed ACM certificate with automatic DNS validation/renewal.
resource "aws_acm_certificate" "public" {
  domain_name       = var.domain_name
  validation_method = "DNS"

  lifecycle {
    create_before_destroy = true
  }

  tags = {
    Name        = "vaccichain-${local.env}"
    Environment = local.env
  }
}

resource "aws_route53_record" "cert_validation" {
  for_each = {
    for dvo in aws_acm_certificate.public.domain_validation_options : dvo.domain_name => {
      name   = dvo.resource_record_name
      record = dvo.resource_record_value
      type   = dvo.resource_record_type
    }
  }

  allow_overwrite = true
  name            = each.value.name
  records         = [each.value.record]
  ttl             = 60
  type            = each.value.type
  zone_id         = var.hosted_zone_id
}

resource "aws_acm_certificate_validation" "public" {
  certificate_arn         = aws_acm_certificate.public.arn
  validation_record_fqdns = [for record in aws_route53_record.cert_validation : record.fqdn]
}

module "ecs" {
  source          = "../../modules/ecs"
  name            = "vaccichain-${local.env}"
  vpc_id          = module.vpc.vpc_id
  public_subnets  = module.vpc.public_subnets
  private_subnets = module.vpc.private_subnets
  backend_image   = "${var.backend_image}@${var.backend_digest}"
  frontend_image  = "${var.frontend_image}@${var.frontend_digest}"
  analytics_image = "${var.analytics_image}@${var.analytics_digest}"
  secret_arns     = module.secrets.secret_arns

  # Per-role, least-privilege secret access (backlog #199).
  backend_secret_arns    = local.backend_secret_arns
  analytics_secret_arns  = local.analytics_secret_arns
  deployment_secret_arns = local.deployment_secret_arns

  backend_secrets_policy_arn    = aws_iam_policy.backend_secrets.arn
  analytics_secrets_policy_arn  = aws_iam_policy.analytics_secrets.arn
  deployment_secrets_policy_arn = aws_iam_policy.deployment_secrets.arn

  desired_count = 1

  # HTTPS listener with managed certificate and modern TLS policy.
  certificate_arn = aws_acm_certificate_validation.public.certificate_arn
  tls_policy      = var.tls_policy

  # Explicit HTTP -> HTTPS redirect (plaintext application traffic rejected).
  http_redirect_to_https = true

  # Internal service-to-service traffic must use verified TLS (backlog #189).
  internal_tls_enabled = true
  internal_tls_verify  = true

  # Private service discovery for analytics -> backend calls.
  service_discovery_namespace_arn  = aws_service_discovery_private_dns_namespace.internal.arn
  service_discovery_namespace_name = aws_service_discovery_private_dns_namespace.internal.name
  analytics_backend_url            = local.analytics_backend_url

  backend_health_check_path   = var.backend_health_check_path
  frontend_health_check_path  = var.frontend_health_check_path
  analytics_health_check_path = var.analytics_health_check_path

  health_check_interval            = var.health_check_interval
  health_check_timeout             = var.health_check_timeout
  health_check_healthy_threshold   = var.health_check_healthy_threshold
  health_check_unhealthy_threshold = var.health_check_unhealthy_threshold
  health_check_grace_period        = var.health_check_grace_period
  health_check_start_period        = var.health_check_start_period
  health_check_retries             = var.health_check_retries

  # Persistence and trust-proxy configuration for the staging topology.
  backend_environment = local.backend_environment
  trust_proxy_hops    = var.trust_proxy_hops

  # Security controls that must stay in parity with production.
  kms_key_arn = var.kms_key_arn
  secret_scope = var.secret_scope
  # Encryption at rest for database volumes, backups, and audit logs.
  kms_key_arn                = var.kms_key_arn
  storage_encryption_enabled = var.storage_encryption_enabled
  backup_encryption_enabled  = var.backup_encryption_enabled
  audit_log_encryption       = var.audit_log_encryption_enabled
  # Hardened runtime policy (backlog #205) shared with production.
  container_runtime_policy = var.container_runtime_policy
}

output "alb_dns_name" { value = module.ecs.alb_dns_name }

output "persistence_mode" { value = var.persistence_mode }

output "trust_proxy_hops" { value = var.trust_proxy_hops }

# Secret rotation/revocation observability. Only non-sensitive metadata is
# exported (ARNs, names, rotation settings) — never secret values.
output "secret_rotation_days" { value = var.secret_rotation_days }

output "secret_rotation_window_hours" { value = var.secret_rotation_window_hours }

output "secret_arns" {
  value       = module.secrets.secret_arns
  description = "ARNs of managed secrets (references only, no values)."
}

output "secret_names" {
  value       = module.secrets.secret_names
  description = "Names of managed secrets (references only, no values)."
}
output "tls_policy" { value = var.tls_policy }

output "secret_scope" { value = var.secret_scope }

output "parity_allowlist" { value = local.parity_allowlist }
# ---------------------------------------------------------------------------
# Cost governance (backlog #129)
# ---------------------------------------------------------------------------

resource "aws_sns_topic" "cost_alerts" {
  name = "vaccichain-${local.env}-cost-alerts"
}

resource "aws_sns_topic_subscription" "cost_alerts_owner" {
  topic_arn = aws_sns_topic.cost_alerts.arn
  protocol  = "email"
  endpoint  = var.budget_owner_email
}

locals {
  budget_thresholds = [
    { type = "ACTUAL", amount = 50 },
    { type = "ACTUAL", amount = 80 },
    { type = "ACTUAL", amount = 100 },
    { type = "FORECASTED", amount = 100 },
  ]

  cost_budgets = {
    ecs        = { limit = var.monthly_budget_amount * 0.5, filter = "Amazon Elastic Container Service" }
    efs        = { limit = var.monthly_budget_amount * 0.1, filter = "Amazon Elastic File System" }
    nat        = { limit = var.monthly_budget_amount * 0.15, filter = "Amazon Virtual Private Cloud" }
    logging    = { limit = var.monthly_budget_amount * 0.1, filter = "Amazon CloudWatch" }
    monitoring = { limit = var.monthly_budget_amount * 0.15, filter = "Amazon CloudWatch" }
  }
}

resource "aws_budgets_budget" "cost" {
  for_each = local.cost_budgets

  name         = "vaccichain-${local.env}-${each.key}"
  budget_type  = "COST"
  limit_amount = format("%.2f", each.value.limit)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  cost_filter {
    name   = "Service"
    values = [each.value.filter]
  }

  cost_filter {
    name   = "TagKeyValue"
    values = ["user:Environment$staging"]
  }

  dynamic "notification" {
    for_each = local.budget_thresholds
    content {
      comparison_operator        = "GREATER_THAN"
      threshold                  = notification.value.amount
      threshold_type             = notification.value.type
      notification_type          = "ACTUAL"
      subscriber_sns_topic_arns  = [aws_sns_topic.cost_alerts.arn]
      subscriber_email_addresses = [var.budget_owner_email]
    }
  }
}

output "cost_alerts_topic_arn" { value = aws_sns_topic.cost_alerts.arn }
output "encryption_config" {
  description = "Encryption-at-rest configuration and key ownership for sensitive staging storage."
  value       = local.encryption
}

output "audit_log_bucket" {
  description = "Encrypted S3 bucket holding staging audit logs."
  value       = aws_s3_bucket.audit_logs.bucket
}
output "container_runtime_policy" { value = var.container_runtime_policy }
output "backend_secret_arns" { value = local.backend_secret_arns }

output "analytics_secret_arns" { value = local.analytics_secret_arns }

output "deployment_secret_arns" { value = local.deployment_secret_arns }
output "tls_policy" { value = var.tls_policy }

output "analytics_backend_url" { value = local.analytics_backend_url }
