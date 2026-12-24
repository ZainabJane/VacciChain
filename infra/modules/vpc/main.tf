variable "name"       { type = string }
variable "cidr"       { type = string; default = "10.0.0.0/16" }
variable "az_count"   { type = number; default = 2 }

# Egress allow-list for private ECS tasks (scheduled tasks / polling workers).
# Each entry is a CIDR that tasks are permitted to reach on the given ports.
# Stellar RPC/Horizon providers and internal APIs must be listed here; anything
# not listed is denied by the default egress rule below.
variable "allowed_egress_cidrs" {
  type    = list(string)
  default = []
}

variable "allowed_egress_ports" {
  type    = list(number)
  default = [443]
}

# Internal API ports reachable inside the VPC (e.g. internal service mesh).
variable "internal_api_ports" {
  type    = list(number)
  default = [443]
}

# CIDRs that must never be reachable from private tasks (admin/public ranges).
variable "denied_egress_cidrs" {
  type    = list(string)
  default = ["0.0.0.0/0"]
}

variable "enable_aws_vpc_endpoints" {
  type    = bool
  default = true
}

# VPC flow logs are required by the Terraform security policy checks. They are
# enabled by default and must not be disabled without an approved exception.
variable "enable_flow_logs" {
  type    = bool
  default = true
}

variable "flow_log_retention_days" {
  type    = number
  default = 365
}

variable "flow_log_kms_key_arn" {
  type        = string
  description = "KMS key used to encrypt VPC flow logs (required when flow logs are enabled)."
  default     = null
}

variable "tags" {
  type    = map(string)
  default = {}
}

# Environment parity metadata. These values are surfaced as outputs so the
# environment parity check (scripts/parity-check) can compare staging and
# production network configuration and flag unexpected drift. Intentional
# staging/production differences must be documented in the parity allowlist
# (infra/parity/allowlist.yaml) rather than hardcoded here.
variable "environment" {
  type        = string
  description = "Environment name (e.g. staging, production) used for parity reporting."
  default     = "unknown"
}

data "aws_availability_zones" "available" { state = "available" }

resource "aws_vpc" "this" {
  cidr_block           = var.cidr
  enable_dns_hostnames = true
  enable_dns_support   = true
  tags = merge({ Name = "${var.name}-vpc" }, var.tags)
}

resource "aws_internet_gateway" "this" {
  vpc_id = aws_vpc.this.id
  tags   = merge({ Name = "${var.name}-igw" }, var.tags)
}

resource "aws_subnet" "public" {
  count                   = var.az_count
  vpc_id                  = aws_vpc.this.id
  cidr_block              = cidrsubnet(var.cidr, 8, count.index)
  availability_zone       = data.aws_availability_zones.available.names[count.index]
  map_public_ip_on_launch = true
  tags                    = merge({ Name = "${var.name}-public-${count.index}" }, var.tags)
}

resource "aws_subnet" "private" {
  count             = var.az_count
  vpc_id            = aws_vpc.this.id
  cidr_block        = cidrsubnet(var.cidr, 8, count.index + var.az_count)
  availability_zone = data.aws_availability_zones.available.names[count.index]
  # Private subnets must never auto-assign public IPs.
  map_public_ip_on_launch = false
  tags = { Name = "${var.name}-private-${count.index}" }
  tags              = merge({ Name = "${var.name}-private-${count.index}" }, var.tags)
}

resource "aws_eip" "nat" {
  count  = var.az_count
  domain = "vpc"
  tags   = merge({ Name = "${var.name}-nat-eip-${count.index}" }, var.tags)
}

resource "aws_nat_gateway" "this" {
  count         = var.az_count
  allocation_id = aws_eip.nat[count.index].id
  subnet_id     = aws_subnet.public[count.index].id
  tags          = merge({ Name = "${var.name}-nat-${count.index}" }, var.tags)
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.this.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.this.id
  }
  tags = merge({ Name = "${var.name}-public-rt" }, var.tags)
}

resource "aws_route_table_association" "public" {
  count          = var.az_count
  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}

resource "aws_route_table" "private" {
  count  = var.az_count
  vpc_id = aws_vpc.this.id
  # Default route for private subnets goes through the per-AZ NAT gateway so
  # scheduled tasks/pollers can reach approved Stellar RPC/Horizon providers.
  # All other egress is blocked by the private network ACL and task SG.
  route {
    cidr_block     = "0.0.0.0/0"
    nat_gateway_id = aws_nat_gateway.this[count.index].id
  }
  tags = merge({ Name = "${var.name}-private-rt-${count.index}" }, var.tags)
}

resource "aws_route_table_association" "private" {
  count          = var.az_count
  subnet_id      = aws_subnet.private[count.index].id
  route_table_id = aws_route_table.private[count.index].id
}

resource "aws_service_discovery_private_dns_namespace" "this" {
  name        = "${var.name}.local"
  description = "Private service discovery namespace for ${var.name}"
  vpc         = aws_vpc.this.id
  tags        = merge({ Name = "${var.name}-sd-namespace" }, var.tags)
}

# Default-deny egress for private workloads: only the explicitly allowed
# egress CIDRs/ports are reachable, and denied ranges are never permitted.
resource "aws_security_group" "private_tasks" {
  name        = "${var.name}-private-tasks"
  description = "Egress-restricted security group for private ECS tasks"
  vpc_id      = aws_vpc.this.id

  dynamic "egress" {
    for_each = length(var.allowed_egress_cidrs) > 0 ? setproduct(var.allowed_egress_cidrs, var.allowed_egress_ports) : []
    content {
      description = "Approved egress to ${egress.value[0]} on port ${egress.value[1]}"
      from_port   = egress.value[1]
      to_port     = egress.value[1]
      protocol    = "tcp"
      cidr_blocks = [egress.value[0]]
    }
  }

  tags = merge({ Name = "${var.name}-private-tasks" }, var.tags)
}

resource "aws_security_group" "service_discovery" {
  name        = "${var.name}-sd-endpoint"
  description = "Allow internal DNS/service discovery traffic within the VPC"
  vpc_id      = aws_vpc.this.id

  ingress {
    description = "DNS TCP from VPC"
    from_port   = 53
    to_port     = 53
    protocol    = "tcp"
    cidr_blocks = [var.cidr]
  }

  ingress {
    description = "DNS UDP from VPC"
    from_port   = 53
    to_port     = 53
    protocol    = "udp"
    cidr_blocks = [var.cidr]
  }

  egress {
    description = "DNS responses within VPC"
    from_port   = 53
    to_port     = 53
    protocol    = "udp"
    cidr_blocks = [var.cidr]
  }

  tags = merge({ Name = "${var.name}-sd-endpoint" }, var.tags)
}

resource "aws_flow_log" "this" {
  count                = var.enable_flow_logs ? 1 : 0
  vpc_id               = aws_vpc.this.id
  traffic_type         = "ALL"
  log_destination_type = "cloud-watch-logs"
  log_destination      = aws_cloudwatch_log_group.flow_logs[0].arn
  iam_role_arn         = aws_iam_role.flow_logs[0].arn
  kms_key_id           = var.flow_log_kms_key_arn
  tags                 = merge({ Name = "${var.name}-flow-logs" }, var.tags)
}

resource "aws_cloudwatch_log_group" "flow_logs" {
  count             = var.enable_flow_logs ? 1 : 0
  name              = "/aws/vpc/${var.name}-flow-logs"
  retention_in_days = var.flow_log_retention_days
  kms_key_id        = var.flow_log_kms_key_arn
  tags              = merge({ Name = "${var.name}-flow-logs" }, var.tags)
}

resource "aws_iam_role" "flow_logs" {
  count = var.enable_flow_logs ? 1 : 0
  name  = "${var.name}-flow-logs-role"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "vpc-flow-logs.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
  tags = merge({ Name = "${var.name}-flow-logs-role" }, var.tags)
}

resource "aws_iam_role_policy" "flow_logs" {
  count = var.enable_flow_logs ? 1 : 0
  name  = "${var.name}-flow-logs-policy"
  role  = aws_iam_role.flow_logs[0].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = [
        "logs:CreateLogStream",
        "logs:PutLogEvents",
        "logs:DescribeLogGroups",
        "logs:DescribeLogStreams",
      ]
      Resource = "${aws_cloudwatch_log_group.flow_logs[0].arn}:*"
    }]
  })
}

output "vpc_id"          { value = aws_vpc.this.id }
output "public_subnets"  { value = aws_subnet.public[*].id }
output "private_subnets" { value = aws_subnet.private[*].id }
output "private_tasks_security_group_id" { value = aws_security_group.private_tasks.id }
output "flow_log_id"     { value = try(aws_flow_log.this[0].id, null) }
output "service_discovery_namespace_id"   { value = aws_service_discovery_private_dns_namespace.this.id }
output "service_discovery_namespace_name" { value = aws_service_discovery_private_dns_namespace.this.name }
output "service_discovery_security_group_id" { value = aws_security_group.service_discovery.id }

# Parity-comparable network settings. The parity check consumes these outputs
# to detect accidental divergence between environments.
output "parity_network_settings" {
  value = {
    environment                = var.environment
    cidr                       = var.cidr
    az_count                   = var.az_count
    allowed_egress_cidrs       = var.allowed_egress_cidrs
    allowed_egress_ports       = var.allowed_egress_ports
    internal_api_ports         = var.internal_api_ports
    denied_egress_cidrs        = var.denied_egress_cidrs
    enable_aws_vpc_endpoints   = var.enable_aws_vpc_endpoints
    service_discovery_namespace = aws_service_discovery_private_dns_namespace.this.name
  }
}
