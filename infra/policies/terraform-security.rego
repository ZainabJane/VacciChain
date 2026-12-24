package terraform.security

# ---------------------------------------------------------------------------
# Terraform plan security policy (Backlog #218)
#
# Enforces, as code, the following requirements on Terraform plans:
#   1. Encryption at rest
#   2. Private subnet placement
#   3. TLS enforcement
#   4. IAM scope (least privilege)
#   5. Logging / audit trail
#
# Every denial carries a remediation message. Violations cannot be bypassed
# unless an approved exception exists in the exception document supplied to
# the policy job (see the exception schema at the bottom of this file).
# ---------------------------------------------------------------------------

import future.keywords.contains
import future.keywords.every
import future.keywords.if
import future.keywords.in

# ---------------------------------------------------------------------------
# Input contract
#
#   input.plan.resource_changes[]  - Terraform plan resource changes
#   input.exceptions[]             - Approved exception records (optional)
#   input.environment              - "staging" | "production"
#
# Each exception record must match the schema documented at the bottom of
# this file. Exceptions that are malformed, unapproved, or expired are
# ignored and never suppress a violation.
# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------
# Exception handling
# ---------------------------------------------------------------------------

# An exception is only honoured when it is approved, has a justification,
# has an approver, and has not expired relative to input.now (RFC3339).
valid_exception(exc) if {
	exc.approved == true
	is_string(exc.approver)
	count(trim_space(exc.approver)) > 0
	is_string(exc.justification)
	count(trim_space(exc.justification)) > 0
	is_string(exc.expires)
	time.parse_rfc3339_ns(exc.expires) > time.parse_rfc3339_ns(input.now)
}

# An exception applies to a violation when the rule id matches and the
# resource address matches (exact address or a prefix wildcard).
exception_applies(exc, rule_id, address) if {
	valid_exception(exc)
	exc.rule_id == rule_id
	address_matches(exc.resource, address)
}

address_matches(pattern, address) if {
	pattern == address
}

address_matches(pattern, address) if {
	endswith(pattern, "*")
	prefix := trim_suffix(pattern, "*")
	startswith(address, prefix)
}

is_excepted(rule_id, address) if {
	some exc in input.exceptions
	exception_applies(exc, rule_id, address)
}

# ---------------------------------------------------------------------------
# Resource helpers
# ---------------------------------------------------------------------------

# Resources that are being created or updated (deletes are not evaluated).
managed_changes contains rc if {
	some rc in input.plan.resource_changes
	rc.change.actions[_] in {"create", "update"}
}

# Flattened attribute view of a resource change.
attrs(rc) := rc.change.after

resource_type(rc) := rc.type

resource_address(rc) := rc.address

# ---------------------------------------------------------------------------
# Rule 1: Encryption at rest
# ---------------------------------------------------------------------------

encryption_rule_id := "SEC-ENC-001"

# Storage resources that must declare server-side encryption.
encryption_required_types := {
	"aws_ebs_volume",
	"aws_rds_instance",
	"aws_db_instance",
	"aws_dynamodb_table",
	"aws_s3_bucket",
	"aws_efs_file_system",
	"aws_redshift_cluster",
	"aws_elasticache_replication_group",
}

encryption_violations contains violation if {
	some rc in managed_changes
	resource_type(rc) in encryption_required_types
	not is_encrypted(rc)
	not is_excepted(encryption_rule_id, resource_address(rc))
	violation := {
		"rule_id": encryption_rule_id,
		"resource": resource_address(rc),
		"severity": "high",
		"message": sprintf(
			"%s (%s) is not encrypted at rest. Remediation: enable server-side encryption (e.g. set `encrypted = true` for EBS/RDS, `server_side_encryption { enabled = true }` for S3, or `server_side_encryption { enabled = true }` with a KMS key for DynamoDB) and re-run the plan.",
			[resource_address(rc), resource_type(rc)],
		),
	}
}

is_encrypted(rc) if {
	attrs(rc).encrypted == true
}

is_encrypted(rc) if {
	attrs(rc).storage_encrypted == true
}

is_encrypted(rc) if {
	attrs(rc).server_side_encryption[_].enabled == true
}

is_encrypted(rc) if {
	attrs(rc).kms_key_id != null
	attrs(rc).kms_key_id != ""
}

# ---------------------------------------------------------------------------
# Rule 2: Private subnet placement
# ---------------------------------------------------------------------------

private_subnet_rule_id := "SEC-NET-001"

# Resources that must not be placed in public subnets.
private_subnet_required_types := {
	"aws_instance",
	"aws_db_instance",
	"aws_rds_instance",
	"aws_elasticache_replication_group",
	"aws_redshift_cluster",
	"aws_ecs_service",
	"aws_lambda_function",
}

private_subnet_violations contains violation if {
	some rc in managed_changes
	resource_type(rc) in private_subnet_required_types
	not is_private_placement(rc)
	not is_excepted(private_subnet_rule_id, resource_address(rc))
	violation := {
		"rule_id": private_subnet_rule_id,
		"resource": resource_address(rc),
		"severity": "high",
		"message": sprintf(
			"%s (%s) is not placed in a private subnet. Remediation: attach the resource to a private subnet (e.g. `subnet_id` referencing a subnet with `map_public_ip_on_launch = false`, or `subnet_ids` from a private subnet tier) and remove any public IP association.",
			[resource_address(rc), resource_type(rc)],
		),
	}
}

is_private_placement(rc) if {
	attrs(rc).associate_public_ip_address == false
	attrs(rc).publicly_accessible != true
}

is_private_placement(rc) if {
	attrs(rc).publicly_accessible == false
	attrs(rc).associate_public_ip_address != true
}

# ---------------------------------------------------------------------------
# Rule 3: TLS enforcement
# ---------------------------------------------------------------------------

tls_rule_id := "SEC-TLS-001"

tls_required_types := {
	"aws_lb_listener",
	"aws_alb_listener",
	"aws_api_gateway_stage",
	"aws_cloudfront_distribution",
	"aws_s3_bucket_policy",
}

tls_violations contains violation if {
	some rc in managed_changes
	resource_type(rc) in tls_required_types
	not enforces_tls(rc)
	not is_excepted(tls_rule_id, resource_address(rc))
	violation := {
		"rule_id": tls_rule_id,
		"resource": resource_address(rc),
		"severity": "high",
		"message": sprintf(
			"%s (%s) does not enforce TLS. Remediation: terminate TLS with a valid certificate and redirect plaintext traffic (e.g. set `protocol = \"HTTPS\"` on listeners, `ssl_policy` to TLS 1.2+, or deny `aws:SecureTransport = false` in bucket policies).",
			[resource_address(rc), resource_type(rc)],
		),
	}
}

enforces_tls(rc) if {
	attrs(rc).protocol == "HTTPS"
}

enforces_tls(rc) if {
	attrs(rc).protocol == "TLS"
}

enforces_tls(rc) if {
	attrs(rc).viewer_protocol_policy == "redirect-to-https"
}

enforces_tls(rc) if {
	attrs(rc).viewer_protocol_policy == "https-only"
}

enforces_tls(rc) if {
	attrs(rc).ssl_policy != null
	attrs(rc).ssl_policy != ""
}

# ---------------------------------------------------------------------------
# Rule 4: IAM scope (least privilege)
# ---------------------------------------------------------------------------

iam_scope_rule_id := "SEC-IAM-001"

iam_policy_types := {
	"aws_iam_policy",
	"aws_iam_role_policy",
	"aws_iam_policy_document",
}

iam_scope_violations contains violation if {
	some rc in managed_changes
	resource_type(rc) in iam_policy_types
	not is_scoped_iam(rc)
	not is_excepted(iam_scope_rule_id, resource_address(rc))
	violation := {
		"rule_id": iam_scope_rule_id,
		"resource": resource_address(rc),
		"severity": "high",
		"message": sprintf(
			"%s (%s) grants overly broad IAM permissions. Remediation: replace wildcard actions/resources with the specific actions and resource ARNs required, and avoid `Action = \"*\"` or `Resource = \"*\"`.",
			[resource_address(rc), resource_type(rc)],
		),
	}
}

is_scoped_iam(rc) if {
	not has_wildcard_action(rc)
	not has_wildcard_resource(rc)
}

has_wildcard_action(rc) if {
	some stmt in policy_statements(rc)
	stmt_action_is_wildcard(stmt)
}

has_wildcard_resource(rc) if {
	some stmt in policy_statements(rc)
	stmt_resource_is_wildcard(stmt)
}

policy_statements(rc) := stmts if {
	is_array(attrs(rc).statement)
	stmts := attrs(rc).statement
} else := stmts if {
	is_object(attrs(rc).statement)
	stmts := [attrs(rc).statement]
} else := []

stmt_action_is_wildcard(stmt) if {
	stmt.action == "*"
}

stmt_action_is_wildcard(stmt) if {
	some a in stmt.action
	a == "*"
}

stmt_resource_is_wildcard(stmt) if {
	stmt.resource == "*"
}

stmt_resource_is_wildcard(stmt) if {
	some r in stmt.resource
	r == "*"
}

# ---------------------------------------------------------------------------
# Rule 5: Logging / audit trail
# ---------------------------------------------------------------------------

logging_rule_id := "SEC-LOG-001"

logging_required_types := {
	"aws_cloudtrail",
	"aws_s3_bucket",
	"aws_lb",
	"aws_alb",
	"aws_api_gateway_stage",
	"aws_vpc",
}

logging_violations contains violation if {
	some rc in managed_changes
	resource_type(rc) in logging_required_types
	not has_logging(rc)
	not is_excepted(logging_rule_id, resource_address(rc))
	violation := {
		"rule_id": logging_rule_id,
		"resource": resource_address(rc),
		"severity": "medium",
		"message": sprintf(
			"%s (%s) is missing required logging/audit configuration. Remediation: enable access/flow logging (e.g. `enable_logging = true` for CloudTrail, `access_logs { enabled = true }` for load balancers, `logging { ... }` for API Gateway, or `enable_flow_log = true` for VPCs).",
			[resource_address(rc), resource_type(rc)],
		),
	}
}

has_logging(rc) if {
	attrs(rc).enable_logging == true
}

has_logging(rc) if {
	attrs(rc).enable_flow_log == true
}

has_logging(rc) if {
	attrs(rc).access_logs[_].enabled == true
}

has_logging(rc) if {
	attrs(rc).logging[_].enabled == true
}

has_logging(rc) if {
	attrs(rc).logging_configuration[_].enabled == true
}

# ---------------------------------------------------------------------------
# Aggregated decision
# ---------------------------------------------------------------------------

violations contains v if {
	some v in encryption_violations
}

violations contains v if {
	some v in private_subnet_violations
}

violations contains v if {
	some v in tls_violations
}

violations contains v if {
	some v in iam_scope_violations
}

violations contains v if {
	some v in logging_violations
}

# Deny when any violation remains after approved exceptions are applied.
deny contains msg if {
	some v in violations
	msg := sprintf("[%s] %s", [v.rule_id, v.message])
}

# ---------------------------------------------------------------------------
# Exception schema (documentation)
#
# Exceptions are supplied to the policy job as JSON (input.exceptions).
# Each record MUST contain:
#
#   {
#     "rule_id":       "SEC-ENC-001",          # required, must match a rule id
#     "resource":      "aws_s3_bucket.logs",   # required, exact address or
#                                              #   prefix wildcard ("aws_s3_bucket.*")
#     "approver":      "security-lead",        # required, non-empty
#     "justification": "Legacy bucket ...",    # required, non-empty
#     "expires":       "2025-12-31T00:00:00Z", # required, RFC3339, must be
#                                              #   in the future relative to
#                                              #   input.now
#     "approved":      true                    # required, must be true
#   }
#
# Records missing any field, with approved != true, or with an expiry in the
# past are ignored and do NOT suppress violations.
# ---------------------------------------------------------------------------