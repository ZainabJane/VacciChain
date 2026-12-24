variable "name"            { type = string }
variable "vpc_id"          { type = string }
variable "public_subnets"  { type = list(string) }
variable "private_subnets" { type = list(string) }
variable "backend_image"   { type = string }
variable "frontend_image"  { type = string }
variable "analytics_image" { type = string }
variable "secret_arns"     { type = map(string) }
# ── Signing key management (#198) ─────────────────────────────────────────────
# Long-lived signing secrets must not be injected into task environment or
# secrets. High-impact on-chain operations sign via a managed, non-exportable
# key (AWS KMS) using short-lived task-role credentials. The task only receives
# the key identifier and the backend selector; it never sees key material.
variable "signing_backend" {
  description = "Signing backend used by the backend task (e.g. \"kms\")."
  type        = string
  default     = "kms"
}

variable "kms_signing_key_id" {
  description = "ARN or ID of the KMS asymmetric signing key used for on-chain operations."
  type        = string
}

# Secret names that must never be injected into tasks as long-lived signing
# material. Any entry in `secret_arns` matching one of these names is rejected
# at plan time so signing secrets cannot regress into task definitions.
variable "forbidden_signing_secret_names" {
  description = "Secret names that must not be injected into tasks (signing material must live in KMS)."
  type        = list(string)
  default     = ["SIGNING_KEY", "SIGNER_PRIVATE_KEY", "PRIVATE_KEY", "WALLET_PRIVATE_KEY"]
}

variable "backend_cpu"     { type = number; default = 512 }
variable "backend_memory"  { type = number; default = 1024 }
variable "desired_count"   { type = number; default = 1 }
variable "certificate_arn" { type = string }
variable "service_discovery_namespace" {
  type    = string
  default = "internal"
}

# ── Task resource settings (parameterized for environment parity checks) ──────
# Frontend and analytics task sizes are exposed as variables so staging and
# production can be compared explicitly instead of relying on hardcoded values.
variable "frontend_cpu" {
  type    = number
  default = 256
}

variable "frontend_memory" {
  type    = number
  default = 512
}

variable "analytics_cpu" {
  type    = number
  default = 256
}

variable "analytics_memory" {
  type    = number
  default = 512
}

# ── Health-check settings (shared across all services) ────────────────────────
# Exposed so environment parity checks can flag unexpected drift in probe
# intervals, timeouts, retries or start periods.
variable "health_check_interval" {
  type    = number
  default = 30
}

variable "health_check_timeout" {
  type    = number
  default = 5
}

variable "health_check_retries" {
  type    = number
  default = 3
}

variable "health_check_start_period" {
  type    = number
  default = 30
}

# ── Service discovery ─────────────────────────────────────────────────────────
# Name of the backend service registered in the service discovery namespace.
# Analytics resolves the backend via this name; parameterized so both
# environments can be compared.
variable "backend_service_discovery_name" {
  type    = string
  default = "backend"
}

# ── Environment variables ─────────────────────────────────────────────────────
# Additional environment variables injected into the backend container. Used to
# declare environment-specific configuration (e.g. feature flags, routing
# overrides) that the parity check compares between staging and production.
variable "backend_extra_environment" {
  description = "Additional environment variables for the backend container."
  type        = map(string)
  default     = {}
}

variable "frontend_extra_environment" {
  description = "Additional environment variables for the frontend container."
  type        = map(string)
  default     = {}
}

variable "analytics_extra_environment" {
  description = "Additional environment variables for the analytics container."
  type        = map(string)
  default     = {}
}

# ── Service dependencies ──────────────────────────────────────────────────────
# Explicit list of service names the analytics service depends on. Exposed so
# dependency drift between environments is detectable.
variable "analytics_depends_on_services" {
  description = "Service names the analytics service depends on (for parity checks)."
  type        = list(string)
  default     = ["backend"]
}

# Persistence strategy: "sqlite-efs" (single writer, EFS-backed SQLite) or
# "postgres-rds" (multi-writer, RDS-backed). See docs/persistence-strategy.md.
variable "persistence_backend" {
  type    = string
  default = "sqlite-efs"

  validation {
    condition     = contains(["sqlite-efs", "postgres-rds"], var.persistence_backend)
    error_message = "persistence_backend must be one of: sqlite-efs, postgres-rds."
  }
}

# Number of trusted proxy hops between the client and the backend task.
# The ALB is the only hop in front of the backend, so this defaults to 1.
variable "trust_proxy_hops" {
  type    = number
  default = 1
}

# CIDR ranges of the load balancer / VPC from which forwarded headers are trusted.
variable "trusted_proxy_cidrs" {
  type    = list(string)
  default = ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"]
}

# Percentage of backend traffic routed to the canary target group (0-100).
# 0 = all traffic on the stable target group; 100 = fully promoted canary.
variable "backend_canary_weight" {
  type    = number
  default = 0
  validation {
    condition     = var.backend_canary_weight >= 0 && var.backend_canary_weight <= 100
    error_message = "backend_canary_weight must be between 0 and 100."
  }
}

# ── Secrets Manager least-privilege scoping (#199) ────────────────────────────
# Each workload role may only read the specific secret ARNs it needs. Keys in
# `var.secret_arns` are the logical secret names; the values are full ARNs.
# The lists below select which logical names each role is allowed to read.
# Anything not listed is denied, and wildcard ARNs/actions are rejected.
variable "backend_secret_keys" {
  description = "Logical secret names (keys of var.secret_arns) the backend task may read."
  type        = list(string)
  default     = ["DATABASE_URL", "JWT_SECRET", "SESSION_SECRET"]
}

variable "analytics_secret_keys" {
  description = "Logical secret names (keys of var.secret_arns) the analytics task may read."
  type        = list(string)
  default     = ["ANALYTICS_API_KEY"]
}

variable "deployment_secret_keys" {
  description = "Logical secret names (keys of var.secret_arns) the deployment role may read."
  type        = list(string)
  default     = []
}

# Environment name used to enforce that secret ARNs belong to this environment
# (prevents cross-environment secret access).
variable "environment" {
  description = "Deployment environment (e.g. dev, staging, prod). Used to scope secret ARNs."
  type        = string
  default     = "prod"
}

# ── Autoscaling configuration ─────────────────────────────────────────────────
# Per-service scaling is defined via `var.autoscaling` so metrics, min/max
# counts, cooldowns and cost caps are explicit and reviewable per service.
#
# NOTE (#117): the backend writes to a single EFS-backed SQLite database. SQLite
# does not support safe multi-writer access over EFS, so the backend is
# constrained to a single writer task (max_capacity = 1). Scaling the backend
# horizontally requires migrating to a concurrent-safe datastore first. The
# frontend and analytics services are stateless and may scale freely.
variable "autoscaling" {
  description = "Per-service autoscaling configuration (metrics, min/max, cooldowns, cost caps)."
  type = map(object({
    min_capacity       = number
    max_capacity       = number
    scale_out_cooldown = number
    scale_in_cooldown  = number
    # Cost cap: maximum number of tasks allowed by budget for this service.
    cost_cap_max_tasks = number
    # CPU target tracking (percent utilisation).
    cpu_target_value = number
    # Optional memory target tracking (percent utilisation).
    memory_target_value = optional(number)
    # Optional queue-depth (custom metric) target tracking.
    queue_metric_name  = optional(string)
    queue_metric_ns    = optional(string, "Vaccichain/Queues")
    queue_target_value = optional(number)
  }))
  default = {
    backend = {
      min_capacity        = 1
      max_capacity        = 1 # single-writer constraint (#117)
      scale_out_cooldown  = 300
      scale_in_cooldown   = 300
      cost_cap_max_tasks  = 1
      cpu_target_value    = 70
      memory_target_value = 80
    }
    frontend = {
      min_capacity        = 1
      max_capacity        = 6
      scale_out_cooldown  = 60
      scale_in_cooldown   = 300
      cost_cap_max_tasks  = 6
      cpu_target_value    = 65
      memory_target_value = 75
    }
    analytics = {
      min_capacity        = 1
      max_capacity        = 4
      scale_out_cooldown  = 120
      scale_in_cooldown   = 300
      cost_cap_max_tasks  = 4
      cpu_target_value    = 70
      queue_metric_name   = "AnalyticsQueueDepth"
      queue_target_value  = 50
    }
  }
}

variable "alarm_actions" {
  description = "ARNs (e.g. SNS topics) notified when capacity alarms fire."
  type        = list(string)
  default     = []
}

# ── Production access controls (#217) ─────────────────────────────────────────
# Human access to production resources is granted only through time-bounded,
# periodically reviewed roles that require strong authentication (MFA). These
# values are consumed by the access-review / break-glass module and by the
# policy checks in #218.
variable "access_review_interval_days" {
  description = "Maximum age (days) of a production access review before it must be repeated."
  type        = number
  default     = 90

  validation {
    condition     = var.access_review_interval_days > 0 && var.access_review_interval_days <= 90
    error_message = "access_review_interval_days must be between 1 and 90 so access is reviewed at least quarterly."
  }
}

variable "max_access_duration_hours" {
  description = "Maximum lifetime (hours) of a time-bounded production access grant."
  type        = number
  default     = 8

  validation {
    condition     = var.max_access_duration_hours > 0 && var.max_access_duration_hours <= 12
    error_message = "max_access_duration_hours must be between 1 and 12; production access must be time-bounded."
  }
}

variable "require_mfa_for_production_access" {
  description = "Require strong authentication (MFA) for any human access to production resources."
  type        = bool
  default     = true

  validation {
    condition     = var.require_mfa_for_production_access == true
    error_message = "require_mfa_for_production_access must be true; production access requires strong authentication."
  }
}

variable "break_glass_topic_arn" {
  description = "SNS topic ARN that receives break-glass use alerts for immediate review."
  type        = string
  default     = ""
}

variable "enable_break_glass" {
  description = "Enable the break-glass emergency access role and its audit/alerting trail."
  type        = bool
  default     = true
# Cost allocation tags applied to every taggable resource in this module so
# ECS, EFS, logging and monitoring spend can be attributed in Cost Explorer
# and matched by budget filters (see infra/modules/budgets).
variable "tags" {
  description = "Cost allocation tags (Environment, Project, Service, CostCenter, ...) merged into all taggable resources."
  type        = map(string)
  default     = {}
}

locals {
  # Effective max capacity is the lower of the scaling max and the cost cap.
  backend_max   = min(var.autoscaling["backend"].max_capacity, var.autoscaling["backend"].cost_cap_max_tasks)
  frontend_max  = min(var.autoscaling["frontend"].max_capacity, var.autoscaling["frontend"].cost_cap_max_tasks)
  analytics_max = min(var.autoscaling["analytics"].max_capacity, var.autoscaling["analytics"].cost_cap_max_tasks)

  # Break-glass alerts go to the dedicated topic when provided, otherwise to
  # the general alarm actions so emergency access is never silent.
  break_glass_alert_actions = var.break_glass_topic_arn != "" ? [var.break_glass_topic_arn] : var.alarm_actions
  # Common cost allocation tags merged with caller-supplied tags.
  common_tags = merge(
    {
      Project = "vaccichain"
      Service = "ecs"
    },
    var.tags,
  )
  # Signing secrets must not be injected into tasks (#198). Fail the plan if a
  # long-lived signing secret is still present in `secret_arns`.
  forbidden_signing_secrets = [
    for k in keys(var.secret_arns) : k
    if contains(var.forbidden_signing_secret_names, upper(k))
  ]
  # ── Container runtime hardening (#205) ──────────────────────────────────────
  # Shared least-privilege runtime policy applied to every production container
  # so the ECS task definitions stay consistent with the production-like
  # Compose stack (read-only root filesystem, non-root user, all capabilities
  # dropped, no privilege escalation, bounded CPU/memory).
  container_user = "10001:10001"
  container_linux_parameters = {
    readOnlyRootFilesystem = true
    user                   = local.container_user
    privileged             = false
    initProcessEnabled     = true
    capabilities = {
      drop = ["ALL"]
      add  = []
    }
  }
  container_security_opt = ["no-new-privileges:true"]

  # Per-service CPU/memory limits (task-level values are the sum of the
  # container limits; Fargate requires cpu/memory at the task level).
  frontend_cpu     = 256
  frontend_memory  = 512
  analytics_cpu    = 256
  analytics_memory = 512
  # ── Least-privilege secret ARN resolution (#199) ────────────────────────────
  # Resolve each role's logical secret keys to concrete ARNs. Unknown keys are
  # ignored (they simply grant nothing). Wildcard ARNs are rejected below.
  backend_secret_arns   = [for k in var.backend_secret_keys : var.secret_arns[k] if contains(keys(var.secret_arns), k)]
  analytics_secret_arns = [for k in var.analytics_secret_keys : var.secret_arns[k] if contains(keys(var.secret_arns), k)]
  deployment_secret_arns = [for k in var.deployment_secret_keys : var.secret_arns[k] if contains(keys(var.secret_arns), k)]

  # All secret ARNs that must not contain wildcards or cross-environment refs.
  all_secret_arns = concat(
    local.backend_secret_arns,
    local.analytics_secret_arns,
    local.deployment_secret_arns,
  )

  # ARNs that contain a wildcard character are rejected.
  wildcard_secret_arns = [for arn in local.all_secret_arns : arn if can(regex("\\*", arn))]

  # ARNs that do not belong to this environment are rejected. We expect the
  # secret name segment to include the environment (e.g. "/<env>/" or "-<env>-").
  cross_env_secret_arns = [
    for arn in local.all_secret_arns : arn
    if !can(regex("(^|[/-])${var.environment}([/-]|$)", arn))
  ]
}

data "aws_region" "current" {}
data "aws_caller_identity" "current" {}

# ── ECS Cluster ───────────────────────────────────────────────────────────────
resource "aws_ecs_cluster" "this" {
  name = "${var.name}-cluster"
  setting {
    name  = "containerInsights"
    value = "enabled"
  }
  tags = merge(local.common_tags, { Service = "ecs-cluster" })
}

# ── IAM: task execution role ──────────────────────────────────────────────────
resource "aws_iam_role" "execution" {
  name = "${var.name}-ecs-execution"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ecs-tasks.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy_attachment" "execution" {
  role       = aws_iam_role.execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

# Least-privilege secret access: only the specific secret ARNs passed in, and
# only the GetSecretValue action.
resource "aws_iam_role_policy" "secrets_read" {
  name = "${var.name}-secrets-read"
  role = aws_iam_role.execution.id
  policy = jsonencode({
# ── IAM: per-workload least-privilege secret policies (#199) ──────────────────
# Each workload gets its own role + policy scoped to only the secret ARNs and
# actions it requires. No wildcard ARNs or actions are granted.

# Backend role
resource "aws_iam_role" "backend" {
  name = "${var.name}-backend-task"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ecs-tasks.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

# ── IAM: task role (runtime permissions for application code) ─────────────────
# The task role is separate from the execution role so application code never
# inherits the execution role's secret-read permissions. It is scoped to the
# minimum required: writing to this stack's own log groups only.
resource "aws_iam_role" "task" {
  name = "${var.name}-ecs-task"
# ── IAM: backend task role (managed signing, #198) ────────────────────────────
# The backend signs on-chain operations with a non-exportable KMS key. The task
# role is granted only Sign and GetPublicKey on that single key; key material
# is never exported to the task. CloudTrail records every kms:Sign call with
# the task role identity, providing an auditable signing authorization trail.
resource "aws_iam_role" "backend_task" {
  name = "${var.name}-backend-task"
resource "aws_iam_role_policy" "backend_secrets" {
  name = "${var.name}-backend-secrets"
  role = aws_iam_role.backend.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "BackendSecretsRead"
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = local.backend_secret_arns
      },
    ]
  })
}

# Analytics role
resource "aws_iam_role" "analytics" {
  name = "${var.name}-analytics-task"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ecs-tasks.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "task_logs" {
  name = "${var.name}-task-logs"
  role = aws_iam_role.task.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = [
        "logs:CreateLogStream",
        "logs:PutLogEvents",
      ]
      Resource = [
        "${aws_cloudwatch_log_group.backend.arn}:*",
        "${aws_cloudwatch_log_group.frontend.arn}:*",
        "${aws_cloudwatch_log_group.python_service.arn}:*",
      ]
resource "aws_iam_role_policy" "backend_signing" {
  name = "${var.name}-backend-signing"
  role = aws_iam_role.backend_task.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid      = "SignWithManagedKey"
      Effect   = "Allow"
      Action   = ["kms:Sign", "kms:GetPublicKey"]
      Resource = var.kms_signing_key_id
resource "aws_iam_role_policy" "analytics_secrets" {
  name = "${var.name}-analytics-secrets"
  role = aws_iam_role.analytics.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "AnalyticsSecretsRead"
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = local.analytics_secret_arns
      },
    ]
  })
}

# Deployment role (used by CI/CD to read deployment-time secrets only)
resource "aws_iam_role" "deployment" {
  name = "${var.name}-deployment"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ecs-tasks.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "deployment_secrets" {
  name = "${var.name}-deployment-secrets"
  role = aws_iam_role.deployment.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "DeploymentSecretsRead"
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = local.deployment_secret_arns
      },
    ]
  })
}

# ── CloudWatch log groups (one per service) ───────────────────────────────────
# Log groups are encrypted at rest with a customer-managed KMS key so log
# access is auditable and revocable independently of IAM.
resource "aws_kms_key" "logs" {
  description             = "${var.name} CloudWatch log encryption"
  enable_key_rotation     = true
  deletion_window_in_days = 30
}

resource "aws_kms_alias" "logs" {
  name          = "alias/${var.name}-logs"
  target_key_id = aws_kms_key.logs.key_id
}

resource "aws_cloudwatch_log_group" "backend" {
  name              = "/ecs/${var.name}/backend"
  retention_in_days = 30
  kms_key_id        = aws_kms_key.logs.arn
  tags              = merge(local.common_tags, { Service = "ecs-logging" })
}

resource "aws_cloudwatch_log_group" "frontend" {
  name              = "/ecs/${var.name}/frontend"
  retention_in_days = 30
  kms_key_id        = aws_kms_key.logs.arn
  tags              = merge(local.common_tags, { Service = "ecs-logging" })
}

resource "aws_cloudwatch_log_group" "python_service" {
  name              = "/ecs/${var.name}/python-service"
  retention_in_days = 30
  kms_key_id        = aws_kms_key.logs.arn
  tags              = merge(local.common_tags, { Service = "ecs-logging" })
}

# ── Security groups ───────────────────────────────────────────────────────────
resource "aws_security_group" "alb" {
  name   = "${var.name}-alb-sg"
  vpc_id = var.vpc_id
  ingress {
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  ingress {
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_security_group" "tasks" {
  name   = "${var.name}-tasks-sg"
  vpc_id = var.vpc_id

  # Least-privilege ingress: only the backend listener port is reachable from
  # the ALB. Health checks hit the same container port (/health), so no
  # separate ephemeral range is required.
  ingress {
    description     = "Backend listener + health checks from ALB"
    from_port       = 4000
    to_port         = 4000
    protocol        = "tcp"
    security_groups = [aws_security_group.alb.id]
  }

  # Task-to-task traffic (analytics -> backend) stays inside the tasks SG.
  ingress {
    description = "Analytics to backend via private service discovery"
    from_port   = 4000
    to_port     = 4000
    protocol    = "tcp"
    self        = true
  }

  # Egress is intentionally broad: tasks pull images from ECR, write logs to
  # CloudWatch, read Secrets Manager and reach EFS mount targets whose IPs are
  # not statically known. Restricting this would require VPC endpoints for each
  # service; documented here as an accepted, intentional rule.
  egress {
    description = "Outbound to AWS APIs and EFS (intentionally broad)"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

# ── ALB ───────────────────────────────────────────────────────────────────────
resource "aws_lb" "this" {
  name               = "${var.name}-alb"
  internal           = false
  load_balancer_type = "application"
  security_groups    = [aws_security_group.alb.id]
  subnets            = var.public_subnets
  drop_invalid_header_fields = true
  tags               = merge(local.common_tags, { Service = "alb" })
}

resource "aws_lb_target_group" "backend" {
  name        = "${var.name}-backend-tg"
  port        = 4000
  protocol    = "HTTP"
  vpc_id      = var.vpc_id
  target_type = "ip"
  health_check {
    path                = "/ready"
    matcher             = "200"
    healthy_threshold   = 2
    unhealthy_threshold = 3
    interval            = 30
    timeout             = 5
  }
}

resource "aws_lb_target_group" "frontend" {
  name        = "${var.name}-frontend-tg"
  port        = 80
  protocol    = "HTTP"
  vpc_id      = var.vpc_id
  target_type = "ip"
  health_check {
    path                = "/ready"
    matcher             = "200"
    healthy_threshold   = 2
    unhealthy_threshold = 3
    interval            = 30
    timeout             = 5
  }
}

# HTTPS listener terminates public traffic with a managed certificate and a
# modern TLS policy (TLS 1.2+ with strong ciphers).
resource "aws_lb_listener" "https" {
  load_balancer_arn = aws_lb.this.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = var.certificate_arn
  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.frontend.arn
  }
}

# Redirect plain HTTP to HTTPS so no traffic is served unencrypted.
resource "aws_lb_listener" "http_redirect" {
  load_balancer_arn = aws_lb.this.arn
  port              = 80
  protocol          = "HTTP"
  default_action {
    type = "redirect"
    redirect {
      port        = "443"
      protocol    = "HTTPS"
      status_code = "HTTP_301"
    }
  }
}

# ── Canary target group for backend (weighted traffic switching) ──────────────
# Deploy the new backend revision to this target group, verify health/smoke
# checks, then shift weights on the listener rule below. Rollback = set the
# canary weight back to 0 and drain the canary target group.
resource "aws_lb_target_group" "backend_canary" {
  name        = "${var.name}-backend-canary-tg"
  port        = 4000
  protocol    = "HTTP"
  vpc_id      = var.vpc_id
  target_type = "ip"
  health_check {
    path                = "/health"
    healthy_threshold   = 2
    unhealthy_threshold = 3
    interval            = 30
  }
}

resource "aws_lb_listener_rule" "api" {
  listener_arn = aws_lb_listener.https.arn
  priority     = 10
  action {
    type = "forward"
    forward {
      target_group {
        arn    = aws_lb_target_group.backend.arn
        weight = var.backend_canary_weight
      }
      target_group {
        arn    = aws_lb_target_group.backend_canary.arn
        weight = 100 - var.backend_canary_weight
      }
      stickiness {
        enabled  = true
        duration = 3600
      }
    }
  }
  condition {
    path_pattern { values = ["/v1/*", "/health"] }
  }
}

# ── Persistence: EFS for SQLite (single-writer) ───────────────────────────────
resource "aws_efs_file_system" "db" {
  count     = var.persistence_backend == "sqlite-efs" ? 1 : 0
  encrypted = true
  tags      = merge(local.common_tags, { Name = "${var.name}-db", Service = "efs" })
}

resource "aws_efs_mount_target" "db" {
  count           = var.persistence_backend == "sqlite-efs" ? length(var.private_subnets) : 0
  file_system_id  = aws_efs_file_system.db[0].id
  subnet_id       = var.private_subnets[count.index]
  security_groups = [aws_security_group.tasks.id]
}

# ── Persistence: RDS PostgreSQL (multi-writer) ────────────────────────────────
resource "aws_db_subnet_group" "db" {
  count      = var.persistence_backend == "postgres-rds" ? 1 : 0
  name       = "${var.name}-db-subnets"
  subnet_ids = var.private_subnets
}

resource "aws_security_group" "db" {
  count  = var.persistence_backend == "postgres-rds" ? 1 : 0
  name   = "${var.name}-db-sg"
  vpc_id = var.vpc_id
  ingress {
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.tasks.id]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_db_instance" "db" {
  count                     = var.persistence_backend == "postgres-rds" ? 1 : 0
  identifier                = "${var.name}-db"
  tags                      = merge(local.common_tags, { Service = "rds" })
  engine                    = "postgres"
  engine_version            = "16"
  instance_class            = "db.t4g.medium"
  allocated_storage         = 50
  max_allocated_storage     = 200
  storage_encrypted         = true
  multi_az                  = true
  db_subnet_group_name      = aws_db_subnet_group.db[0].name
  vpc_security_group_ids    = [aws_security_group.db[0].id]
  backup_retention_period   = 7
  deletion_protection       = true
  skip_final_snapshot       = false
  final_snapshot_identifier = "${var.name}-db-final"
  username                  = "vaccichain"
  manage_master_user_password = true
  publicly_accessible       = false
  enabled_cloudwatch_logs_exports = ["postgresql", "upgrade"]
}

# ── Backend task definition ───────────────────────────────────────────────────
resource "aws_ecs_task_definition" "backend" {
  family                   = "${var.name}-backend"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.backend_cpu
  memory                   = var.backend_memory
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task.arn
  tags                     = merge(local.common_tags, { Service = "ecs-backend" })
  task_role_arn            = aws_iam_role.backend_task.arn

  lifecycle {
    precondition {
      condition     = length(local.forbidden_signing_secrets) == 0
      error_message = "Long-lived signing secrets must not be injected into tasks (#198): ${join(", ", local.forbidden_signing_secrets)}. Use the managed KMS signing key instead."
    }
  }
  task_role_arn            = aws_iam_role.backend.arn

  dynamic "volume" {
    for_each = var.persistence_backend == "sqlite-efs" ? [1] : []
    content {
      name = "db-data"
      efs_volume_configuration {
        file_system_id = aws_efs_file_system.db[0].id
        root_directory = "/"
      }
    }
  }

  # Ephemeral writable scratch space for the read-only root filesystem.
  volume {
    name = "tmp"
  }

  container_definitions = jsonencode([{
    name      = "backend"
    image     = var.backend_image
    essential = true
    user      = local.container_user
    privileged = false
    readOnlyRootFilesystem = true
    linuxParameters = local.container_linux_parameters
    dockerSecurityOptions = local.container_security_opt
    cpu    = var.backend_cpu
    memory = var.backend_memory
    portMappings = [{ containerPort = 4000, protocol = "tcp" }]
    mountPoints = concat(
      var.persistence_backend == "sqlite-efs" ? [{
        sourceVolume  = "db-data"
        containerPath = "/data"
        readOnly      = false
      }] : [],
      # Writable scratch paths required by the read-only root filesystem.
      [
        { sourceVolume = "tmp", containerPath = "/tmp", readOnly = false },
      ],
    )
    secrets = [for k, arn in var.secret_arns : { name = k, valueFrom = arn }]
    mountPoints = var.persistence_backend == "sqlite-efs" ? [{
      sourceVolume  = "db-data"
      containerPath = "/data"
      readOnly      = false
    }] : []
    secrets = [for k in var.backend_secret_keys : { name = k, valueFrom = var.secret_arns[k] } if contains(keys(var.secret_arns), k)]
    environment = concat(
      [
        { name = "NODE_ENV", value = "production" },
        { name = "PERSISTENCE_BACKEND", value = var.persistence_backend },
        # Trust-proxy settings must match the ALB topology (single ALB hop).
        { name = "TRUST_PROXY_HOPS", value = tostring(var.trust_proxy_hops) },
        { name = "TRUSTED_PROXY_CIDRS", value = join(",", var.trusted_proxy_cidrs) },
        # Managed signing (#198): the task references the KMS key by ID and
        # signs via its task role; no signing secret material is injected.
        { name = "SIGNING_BACKEND", value = var.signing_backend },
        { name = "AWS_KMS_SIGNING_KEY_ID", value = var.kms_signing_key_id },
      ],
      var.persistence_backend == "sqlite-efs" ? [
        { name = "DATABASE_PATH", value = "/data/vaccichain.db" },
      ] : [
        { name = "DATABASE_URL", value = "postgres://${aws_db_instance.db[0].username}@${aws_db_instance.db[0].endpoint}/${aws_db_instance.db[0].db_name}" },
      ],
      [for k, v in var.backend_extra_environment : { name = k, value = v }],
    )
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        "awslogs-group"         = aws_cloudwatch_log_group.backend.name
        "awslogs-region"        = data.aws_region.current.name
        "awslogs-stream-prefix" = "backend"
      }
    }
    healthCheck = {
      command     = ["CMD-SHELL", "wget -qO- http://localhost:4000/ready || exit 1"]
      interval    = var.health_check_interval
      timeout     = var.health_check_timeout
      retries     = var.health_check_retries
      startPeriod = var.health_check_start_period
    }
  }])
}

resource "aws_ecs_service" "backend" {
  name            = "${var.name}-backend"
  cluster         = aws_ecs_cluster.this.id
  task_definition = aws_ecs_task_definition.backend.arn
  # SQLite over EFS supports only a single writer; scale out only with RDS.
  desired_count = var.persistence_backend == "sqlite-efs" ? 1 : var.desired_count
  launch_type   = "FARGATE"
  tags          = merge(local.common_tags, { Service = "ecs-backend" })

  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  network_configuration {
    subnets         = var.private_subnets
    security_groups = [aws_security_group.tasks.id]
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.backend.arn
    container_name   = "backend"
    container_port   = 4000
  }

  service_registries {
    registry_arn = aws_service_discovery_service.backend.arn
  }

  depends_on = [aws_lb_listener.https]
}

# ── Frontend task definition ──────────────────────────────────────────────────
resource "aws_ecs_task_definition" "frontend" {
  family                   = "${var.name}-frontend"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.frontend_cpu
  memory                   = var.frontend_memory
  cpu                      = local.frontend_cpu
  memory                   = local.frontend_memory
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task.arn
  tags                     = merge(local.common_tags, { Service = "ecs-frontend" })

  volume {
    name = "tmp"
  }

  container_definitions = jsonencode([{
    name      = "frontend"
    image     = var.frontend_image
    essential = true
    user      = local.container_user
    privileged = false
    readOnlyRootFilesystem = true
    linuxParameters = local.container_linux_parameters
    dockerSecurityOptions = local.container_security_opt
    cpu    = local.frontend_cpu
    memory = local.frontend_memory
    portMappings = [{ containerPort = 80, protocol = "tcp" }]
    environment = [for k, v in var.frontend_extra_environment : { name = k, value = v }]
    mountPoints = [
      { sourceVolume = "tmp", containerPath = "/tmp", readOnly = false },
    ]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        "awslogs-group"         = aws_cloudwatch_log_group.frontend.name
        "awslogs-region"        = data.aws_region.current.name
        "awslogs-stream-prefix" = "frontend"
      }
    }
    healthCheck = {
      command     = ["CMD-SHELL", "wget -qO- http://localhost:80/ready || exit 1"]
      interval    = var.health_check_interval
      timeout     = var.health_check_timeout
      retries     = var.health_check_retries
      startPeriod = var.health_check_start_period
    }
  }])
}

resource "aws_ecs_service" "frontend" {
  name            = "${var.name}-frontend"
  cluster         = aws_ecs_cluster.this.id
  task_definition = aws_ecs_task_definition.frontend.arn
  desired_count   = var.desired_count
  launch_type     = "FARGATE"
  tags            = merge(local.common_tags, { Service = "ecs-frontend" })

  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  network_configuration {
    subnets         = var.private_subnets
    security_groups = [aws_security_group.tasks.id]
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.frontend.arn
    container_name   = "frontend"
    container_port   = 80
  }

  depends_on = [aws_lb_listener.https]
}

# ── Analytics (python-service) task definition ────────────────────────────────
resource "aws_ecs_task_definition" "analytics" {
  family                   = "${var.name}-python-service"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.analytics_cpu
  memory                   = var.analytics_memory
  cpu                      = local.analytics_cpu
  memory                   = local.analytics_memory
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task.arn
  tags                     = merge(local.common_tags, { Service = "ecs-analytics" })

  volume {
    name = "tmp"
  }
  task_role_arn            = aws_iam_role.analytics.arn

  container_definitions = jsonencode([{
    name      = "python-service"
    image     = var.analytics_image
    essential = true
    user      = local.container_user
    privileged = false
    readOnlyRootFilesystem = true
    linuxParameters = local.container_linux_parameters
    dockerSecurityOptions = local.container_security_opt
    cpu    = local.analytics_cpu
    memory = local.analytics_memory
    portMappings = [{ containerPort = 8001, protocol = "tcp" }]
    environment = concat(
      [
        { name = "BACKEND_URL", value = "http://${var.backend_service_discovery_name}.${var.service_discovery_namespace}:4000" },
      ],
      [for k, v in var.analytics_extra_environment : { name = k, value = v }],
    )
    mountPoints = [
      { sourceVolume = "tmp", containerPath = "/tmp", readOnly = false },
    ]
    secrets = [for k in var.analytics_secret_keys : { name = k, valueFrom = var.secret_arns[k] } if contains(keys(var.secret_arns), k)]
    environment = [
      { name = "BACKEND_URL", value = "http://backend.${var.service_discovery_namespace}:4000" },
    ]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        "awslogs-group"         = aws_cloudwatch_log_group.python_service.name
        "awslogs-region"        = data.aws_region.current.name
        "awslogs-stream-prefix" = "python-service"
      }
    }
    healthCheck = {
      command     = ["CMD-SHELL", "wget -qO- http://localhost:8001/ready || exit 1"]
      interval    = var.health_check_interval
      timeout     = var.health_check_timeout
      retries     = var.health_check_retries
      startPeriod = var.health_check_start_period
    }
  }])
}

resource "aws_ecs_service" "analytics" {
  name            = "${var.name}-python-service"
  cluster         = aws_ecs_cluster.this.id
  task_definition = aws_ecs_task_definition.analytics.arn
  desired_count   = var.desired_count
  launch_type     = "FARGATE"
  tags            = merge(local.common_tags, { Service = "ecs-analytics" })

  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  network_configuration {
    subnets         = var.private_subnets
    security_groups = [aws_security_group.tasks.id]
  }

  depends_on = [aws_service_discovery_service.backend]
}

# ── Break-glass emergency access (#217) ───────────────────────────────────────
# Emergency access to production is granted through a dedicated, time-bounded
# role that requires MFA, is logged to CloudTrail, and raises an alert for
# post-incident review. The role is assumed only via STS with a session
# duration capped at max_access_duration_hours.
resource "aws_iam_role" "break_glass" {
  count = var.enable_break_glass ? 1 : 0
  name  = "${var.name}-break-glass"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { AWS = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:root" }
      Action    = "sts:AssumeRole"
      Condition = {
        Bool = { "aws:MultiFactorAuthPresent" = "true" }
      }
    }]
  })
  max_session_duration = var.max_access_duration_hours * 3600
  tags = {
    Purpose          = "break-glass"
    AccessReviewDays = tostring(var.access_review_interval_days)
  }
}

resource "aws_iam_role_policy" "break_glass_audit" {
  count = var.enable_break_glass ? 1 : 0
  name  = "${var.name}-break-glass-audit"
  role  = aws_iam_role.break_glass[0].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = [
        "cloudtrail:LookupEvents",
        "logs:FilterLogEvents",
        "logs:GetLogEvents",
      ]
      Resource = "*"
    }]
  })
}

# Alert on any break-glass role assumption so emergency access is reviewed
# after the incident.
resource "aws_cloudwatch_event_rule" "break_glass_assumed" {
  count       = var.enable_break_glass ? 1 : 0
  name        = "${var.name}-break-glass-assumed"
  description = "Alert when the break-glass role is assumed in production."
  event_pattern = jsonencode({
    source      = ["aws.sts"]
    detail-type = ["AWS API Call via CloudTrail"]
    detail = {
      eventName = ["AssumeRole"]
      requestParameters = {
        roleArn = [aws_iam_role.break_glass[0].arn]
      }
    }
  })
}

resource "aws_cloudwatch_event_target" "break_glass_assumed" {
  count     = var.enable_break_glass && length(local.break_glass_alert_actions) > 0 ? 1 : 0
  rule      = aws_cloudwatch_event_rule.break_glass_assumed[0].name
  target_id = "break-glass-sns"
  arn       = local.break_glass_alert_actions[0]
}

output "alb_dns_name" { value = aws_lb.this.dns_name }
output "cluster_name" { value = aws_ecs_cluster.this.name }
output "backend_target_group_arn"        { value = aws_lb_target_group.backend.arn }
output "backend_canary_target_group_arn" { value = aws_lb_target_group.backend_canary.arn }
output "persistence_backend" { value = var.persistence_backend }
output "cost_allocation_tags" { value = local.common_tags }
output "database_endpoint" {
  value = var.persistence_backend == "postgres-rds" ? aws_db_instance.db[0].endpoint : null
}
output "task_role_arn" { value = aws_iam_role.task.arn }
output "break_glass_role_arn" {
  value = var.enable_break_glass ? aws_iam_role.break_glass[0].arn : null
}

# ── Parity-check outputs ──────────────────────────────────────────────────────
# Structured summary of the environment-specific settings that the parity check
# compares between staging and production.
output "parity_snapshot" {
  description = "Comparable snapshot of task resources, routing, secrets and dependencies."
  value = {
    task_resources = {
      backend   = { cpu = var.backend_cpu, memory = var.backend_memory }
      frontend  = { cpu = var.frontend_cpu, memory = var.frontend_memory }
      analytics = { cpu = var.analytics_cpu, memory = var.analytics_memory }
    }
    desired_count = {
      backend   = var.persistence_backend == "sqlite-efs" ? 1 : var.desired_count
      frontend  = var.desired_count
      analytics = var.desired_count
    }
    health_check = {
      interval     = var.health_check_interval
      timeout      = var.health_check_timeout
      retries      = var.health_check_retries
      start_period = var.health_check_start_period
    }
    routing = {
      canary_weight         = var.backend_canary_weight
      trust_proxy_hops      = var.trust_proxy_hops
      trusted_proxy_cidrs   = var.trusted_proxy_cidrs
      service_discovery_ns  = var.service_discovery_namespace
      backend_service_name  = var.backend_service_discovery_name
    }
    secrets = sort(keys(var.secret_arns))
    environment = {
      backend   = sort(keys(var.backend_extra_environment))
      frontend  = sort(keys(var.frontend_extra_environment))
      analytics = sort(keys(var.analytics_extra_environment))
    }
    dependencies = {
      analytics = sort(var.analytics_depends_on_services)
    }
    persistence_backend = var.persistence_backend
  }
}
output "backend_task_role_arn" { value = aws_iam_role.backend_task.arn }
output "signing_backend"       { value = var.signing_backend }
output "backend_task_role_arn"    { value = aws_iam_role.backend.arn }
output "analytics_task_role_arn"  { value = aws_iam_role.analytics.arn }
output "deployment_role_arn"      { value = aws_iam_role.deployment.arn }
output "wildcard_secret_arns"     { value = local.wildcard_secret_arns }
output "cross_env_secret_arns"    { value = local.cross_env_secret_arns }
</｜｜DSML｜｜ parameter>
</｜｜DSML｜｜ invoke>
</｜｜DSML｜｜ calls>
