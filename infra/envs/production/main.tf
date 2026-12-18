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

locals {
  env = "production"

  # Backend task count is gated on the multi-writer database being in place.
  backend_desired_count = var.backend_desired_count

  backend_environment = {
    EVENT_INDEX_ENGINE = var.event_index_engine
    TRUST_PROXY_HOPS   = tostring(var.trust_proxy_hops)
  }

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

  # Persistence and proxy configuration passed to the backend tasks.
  backend_environment = local.backend_environment
  backend_secret_arns = merge(
    module.secrets.secret_arns,
    { EVENT_INDEX_DATABASE_URL = module.event_index_db.connection_secret_arn }
  )

  # TLS termination on the public ALB.
  certificate_arn     = aws_acm_certificate_validation.app.certificate_arn
  https_listener_port = var.alb_https_listener_port
  http_listener_port  = var.alb_http_listener_port
  ssl_policy          = var.alb_ssl_policy
  http_redirect       = var.alb_http_redirect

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

# Machine-readable configuration surface for the environment parity check
# (Backlog 128). Emitted as JSON so CI can diff staging vs production without
# parsing HCL.
output "parity_config" {
  value = jsonencode(local.parity_config)
}
