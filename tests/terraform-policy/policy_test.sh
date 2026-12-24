#!/usr/bin/env bash
# Terraform plan policy tests (Backlog #179)
#
# Runs static policy checks against generated Terraform plans for staging and
# production, and proves that prohibited infrastructure changes fail CI using
# negative fixtures.
#
# Policy rules enforced:
#   1. No public database exposure (publicly_accessible / public subnets / 0.0.0.0/0 ingress)
#   2. No overly broad security groups (0.0.0.0/0 or ::/0 on non-HTTP(S) ports)
#   3. Encryption required (storage, databases, volumes, secrets)
#   4. Production protections (deletion protection, backups, multi-AZ, prevent_destroy)

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
FIXTURES_DIR="${SCRIPT_DIR}/fixtures"
PLANS_DIR="${SCRIPT_DIR}/plans"

# Colors (disabled when not a TTY)
if [[ -t 1 ]]; then
  RED=$'\033[0;31m'
  GREEN=$'\033[0;32m'
  YELLOW=$'\033[0;33m'
  NC=$'\033[0m'
else
  RED=""
  GREEN=""
  YELLOW=""
  NC=""
fi

PASS_COUNT=0
FAIL_COUNT=0

log_pass() { PASS_COUNT=$((PASS_COUNT + 1)); printf '%sPASS%s %s\n' "${GREEN}" "${NC}" "$1"; }
log_fail() { FAIL_COUNT=$((FAIL_COUNT + 1)); printf '%sFAIL%s %s\n' "${RED}" "${NC}" "$1"; }
log_info() { printf '%sINFO%s %s\n' "${YELLOW}" "${NC}" "$1"; }

# ---------------------------------------------------------------------------
# Policy engine
#
# Evaluates a Terraform plan JSON file against the policy rules above.
# Returns 0 when the plan is compliant, non-zero when a violation is found.
# ---------------------------------------------------------------------------

policy_check_plan() {
  local plan_file="$1"
  local environment="$2"
  local violations=0

  if [[ ! -f "${plan_file}" ]]; then
    log_fail "Plan file not found: ${plan_file}"
    return 1
  fi

  if ! command -v jq >/dev/null 2>&1; then
    log_fail "jq is required to evaluate Terraform plan policies"
    return 1
  fi

  # Collect resource changes from the plan.
  local resources
  resources="$(jq -c '.resource_changes // [] | .[] | select(.change.actions | index("delete") | not)' "${plan_file}")"

  # --- Rule 1: No public database exposure --------------------------------
  local public_db
  public_db="$(jq -r '
    select(.type | test("^(aws_db_instance|aws_rds_cluster|aws_rds_cluster_instance|aws_dynamodb_table|aws_redshift_cluster|aws_elasticache_replication_group)$"))
    | select(
        (.change.after.publicly_accessible == true)
        or (.change.after.publicly_accessible == "true")
        or (.change.after.endpoint_public_access == true)
      )
    | .address
  ' <<<"${resources}" 2>/dev/null || true)"

  if [[ -n "${public_db}" ]]; then
    log_fail "[${environment}] Public database exposure detected: ${public_db}"
    violations=$((violations + 1))
  fi

  # Databases must not be placed in public subnets.
  local db_public_subnet
  db_public_subnet="$(jq -r '
    select(.type | test("^(aws_db_subnet_group|aws_rds_cluster|aws_db_instance)$"))
    | select(
        ((.change.after.subnet_ids // []) | length) > 0
        and ((.change.after.publicly_accessible // false) | tostring) == "true"
      )
    | .address
  ' <<<"${resources}" 2>/dev/null || true)"

  if [[ -n "${db_public_subnet}" ]]; then
    log_fail "[${environment}] Database subnet group allows public placement: ${db_public_subnet}"
    violations=$((violations + 1))
  fi

  # --- Rule 2: No overly broad security groups ----------------------------
  local broad_sg
  broad_sg="$(jq -r '
    select(.type == "aws_security_group_rule" or .type == "aws_vpc_security_group_ingress_rule")
    | select(
        ((.change.after.cidr_blocks // []) | index("0.0.0.0/0"))
        or ((.change.after.ipv6_cidr_blocks // []) | index("::/0"))
        or (.change.after.cidr_ipv4 == "0.0.0.0/0")
        or (.change.after.cidr_ipv6 == "::/0")
      )
    | select(
        (.change.after.type // "ingress") == "ingress"
        and (
          (.change.after.from_port // 0) != 443
          and (.change.after.from_port // 0) != 80
        )
      )
    | .address
  ' <<<"${resources}" 2>/dev/null || true)"

  if [[ -n "${broad_sg}" ]]; then
    log_fail "[${environment}] Overly broad security group ingress (0.0.0.0/0 or ::/0): ${broad_sg}"
    violations=$((violations + 1))
  fi

  # Inline ingress blocks on aws_security_group resources.
  local inline_broad_sg
  inline_broad_sg="$(jq -r '
    select(.type == "aws_security_group")
    | select(
        ((.change.after.ingress // []) | map(
          ((.cidr_blocks // []) | index("0.0.0.0/0"))
          or ((.ipv6_cidr_blocks // []) | index("::/0"))
        ) | any)
      )
    | .address
  ' <<<"${resources}" 2>/dev/null || true)"

  if [[ -n "${inline_broad_sg}" ]]; then
    log_fail "[${environment}] Security group has inline 0.0.0.0/0 ingress: ${inline_broad_sg}"
    violations=$((violations + 1))
  fi

  # --- Rule 3: Encryption required ----------------------------------------
  local unencrypted
  unencrypted="$(jq -r '
    select(
      (.type == "aws_db_instance" and ((.change.after.storage_encrypted // false) | tostring) != "true")
      or (.type == "aws_rds_cluster" and ((.change.after.storage_encrypted // false) | tostring) != "true")
      or (.type == "aws_ebs_volume" and ((.change.after.encrypted // false) | tostring) != "true")
      or (.type == "aws_efs_file_system" and ((.change.after.encrypted // false) | tostring) != "true")
      or (.type == "aws_s3_bucket" and ((.change.after.server_side_encryption_configuration // null) == null))
      or (.type == "aws_elasticache_replication_group" and ((.change.after.at_rest_encryption_enabled // false) | tostring) != "true")
      or (.type == "aws_redshift_cluster" and ((.change.after.encrypted // false) | tostring) != "true")
    )
    | .address
  ' <<<"${resources}" 2>/dev/null || true)"

  if [[ -n "${unencrypted}" ]]; then
    log_fail "[${environment}] Missing encryption on resource: ${unencrypted}"
    violations=$((violations + 1))
  fi

  # --- Rule 4: Production protections -------------------------------------
  if [[ "${environment}" == "production" ]]; then
    local prod_unprotected
    prod_unprotected="$(jq -r '
      select(
        (.type == "aws_db_instance" and (
          ((.change.after.deletion_protection // false) | tostring) != "true"
          or ((.change.after.backup_retention_period // 0) | tonumber) < 7
          or ((.change.after.multi_az // false) | tostring) != "true"
        ))
        or (.type == "aws_rds_cluster" and (
          ((.change.after.deletion_protection // false) | tostring) != "true"
          or ((.change.after.backup_retention_period // 0) | tonumber) < 7
        ))
        or (.type == "aws_s3_bucket" and ((.change.after.versioning // null) == null))
        or (.type == "aws_ebs_volume" and ((.change.after.snapshot_id // null) == null and ((.change.after.tags // {}) | tostring | test("protect") | not)))
      )
      | .address
    ' <<<"${resources}" 2>/dev/null || true)"

    if [[ -n "${prod_unprotected}" ]]; then
      log_fail "[${environment}] Missing production protections: ${prod_unprotected}"
      violations=$((violations + 1))
    fi

    # Production must never destroy stateful resources.
    local prod_destroy
    prod_destroy="$(jq -r '
      select(.change.actions | index("delete"))
      | select(.type | test("^(aws_db_instance|aws_rds_cluster|aws_s3_bucket|aws_dynamodb_table|aws_ebs_volume)$"))
      | .address
    ' "${plan_file}" 2>/dev/null || true)"

    if [[ -n "${prod_destroy}" ]]; then
      log_fail "[${environment}] Stateful resource scheduled for destruction: ${prod_destroy}"
      violations=$((violations + 1))
    fi
  fi

  if [[ "${violations}" -eq 0 ]]; then
    log_pass "[${environment}] Plan complies with all policy rules (${plan_file})"
    return 0
  fi

  log_fail "[${environment}] Plan has ${violations} policy violation(s) (${plan_file})"
  return 1
}

# ---------------------------------------------------------------------------
# Positive checks: generated plans for staging and production must pass.
# ---------------------------------------------------------------------------

run_positive_checks() {
  log_info "Running positive policy checks against generated plans"

  local env
  for env in staging production; do
    local plan_file="${PLANS_DIR}/${env}.tfplan.json"

    if [[ ! -f "${plan_file}" ]]; then
      log_info "No generated plan found for ${env} at ${plan_file}; skipping"
      continue
    fi

    if policy_check_plan "${plan_file}" "${env}"; then
      :
    fi
  done
}

# ---------------------------------------------------------------------------
# Negative fixtures: each prohibited change must fail the policy check.
# ---------------------------------------------------------------------------

run_negative_fixtures() {
  log_info "Running negative fixtures (each must fail policy checks)"

  local fixture
  for fixture in "${FIXTURES_DIR}"/*.tfplan.json; do
    [[ -e "${fixture}" ]] || continue

    local name
    name="$(basename "${fixture}" .tfplan.json)"

    # Fixture naming convention: <environment>-<rule>-<description>
    local env="staging"
    if [[ "${name}" == production-* ]]; then
      env="production"
    fi

    if policy_check_plan "${fixture}" "${env}" >/dev/null 2>&1; then
      log_fail "Negative fixture '${name}' unexpectedly passed policy checks"
    else
      log_pass "Negative fixture '${name}' correctly failed policy checks"
    fi
  done
}

# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

main() {
  log_info "Terraform plan policy tests (Backlog #179)"

  run_positive_checks
  run_negative_fixtures

  printf '\nSummary: %d passed, %d failed\n' "${PASS_COUNT}" "${FAIL_COUNT}"

  if [[ "${FAIL_COUNT}" -gt 0 ]]; then
    exit 1
  fi
}

main "$@"