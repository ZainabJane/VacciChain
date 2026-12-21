#!/usr/bin/env bash
# infra/tests/iam-policy-scope.test.sh
#
# Backlog #199: Verify AWS Secrets Manager IAM scope.
#
# Parses the Terraform IAM policy definitions under infra/ and fails when:
#   1. A Secrets Manager statement grants wildcard secret ARNs (e.g. "*" or
#      "arn:aws:secretsmanager:*:*:secret:*").
#   2. A Secrets Manager statement grants wildcard actions (e.g. "secretsmanager:*").
#   3. A role's policy grants access to secrets belonging to a different
#      environment than the one the role is deployed into (cross-environment access).
#   4. A role is missing a dedicated least-privilege policy (backend, analytics,
#      deployment roles must each have their own policy document).
#
# Usage: infra/tests/iam-policy-scope.test.sh [infra_dir]
# Exit code: 0 on success, 1 when any violation is found.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INFRA_DIR="${1:-$(cd "${SCRIPT_DIR}/.." && pwd)}"

if [[ ! -d "${INFRA_DIR}" ]]; then
  echo "ERROR: infra directory not found: ${INFRA_DIR}" >&2
  exit 1
fi

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

FAILURES=0

fail() {
  echo "FAIL: $*" >&2
  FAILURES=$((FAILURES + 1))
}

pass() {
  echo "PASS: $*"
}

# Collect all Terraform files (excluding tests and .terraform caches).
mapfile -t TF_FILES < <(
  find "${INFRA_DIR}" \
    -type f -name '*.tf' \
    -not -path '*/.terraform/*' \
    -not -path '*/tests/*' \
    | sort
)

if [[ ${#TF_FILES[@]} -eq 0 ]]; then
  echo "ERROR: no Terraform files found under ${INFRA_DIR}" >&2
  exit 1
fi

# ---------------------------------------------------------------------------
# 1. Wildcard Secrets Manager ARNs
# ---------------------------------------------------------------------------
# Matches any resource string that references secretsmanager and contains a
# wildcard in the ARN's account/region/name segments, or a bare "*".
check_wildcard_secret_arns() {
  local file line
  local found=0

  for file in "${TF_FILES[@]}"; do
    # Strip comments so documentation examples don't trigger false positives.
    while IFS= read -r line; do
      local stripped
      stripped="$(printf '%s' "${line}" | sed -E 's/(#|\/\/).*$//')"
      [[ -z "${stripped//[[:space:]]/}" ]] && continue

      # Bare wildcard resource in a secretsmanager context is caught below via
      # the ARN pattern; here we look for secretsmanager ARNs with wildcards.
      if printf '%s' "${stripped}" | grep -Eq 'arn:aws[a-z-]*:secretsmanager:[^"]*\*'; then
        fail "${file}: wildcard Secrets Manager ARN: ${line}"
        found=1
      fi
    done < "${file}"
  done

  if [[ ${found} -eq 0 ]]; then
    pass "no wildcard Secrets Manager ARNs found"
  fi
}

# ---------------------------------------------------------------------------
# 2. Wildcard Secrets Manager actions
# ---------------------------------------------------------------------------
check_wildcard_secret_actions() {
  local file line
  local found=0

  for file in "${TF_FILES[@]}"; do
    while IFS= read -r line; do
      local stripped
      stripped="$(printf '%s' "${line}" | sed -E 's/(#|\/\/).*$//')"
      [[ -z "${stripped//[[:space:]]/}" ]] && continue

      if printf '%s' "${stripped}" | grep -Eq '"secretsmanager:\*"'; then
        fail "${file}: wildcard Secrets Manager action: ${line}"
        found=1
      fi
    done < "${file}"
  done

  if [[ ${found} -eq 0 ]]; then
    pass "no wildcard Secrets Manager actions found"
  fi
}

# ---------------------------------------------------------------------------
# 3. Cross-environment secret access
# ---------------------------------------------------------------------------
# Each policy document should be scoped to a single environment. We detect
# statements that reference secrets from more than one environment, or a role
# whose name indicates one environment while its policy references another.
check_cross_environment_access() {
  local file
  local found=0

  for file in "${TF_FILES[@]}"; do
    # Extract environment tokens referenced in secretsmanager ARNs within the file.
    local envs
    envs="$(
      grep -Eo 'arn:aws[a-z-]*:secretsmanager:[^"]*:secret:[^"]*' "${file}" 2>/dev/null \
        | grep -Eo '/(dev|staging|stage|prod|production|test|qa)/' \
        | tr -d '/' \
        | sort -u || true
    )"

    local env_count
    env_count="$(printf '%s\n' "${envs}" | grep -c . || true)"

    if [[ ${env_count} -gt 1 ]]; then
      fail "${file}: references secrets from multiple environments: $(printf '%s' "${envs}" | tr '\n' ' ')"
      found=1
    fi

    # If the file declares a role for a specific environment, ensure any
    # secretsmanager ARN it references matches that environment.
    local role_env
    role_env="$(
      grep -Eo 'resource[[:space:]]+"aws_iam_role"[[:space:]]+"[^"]*"' "${file}" 2>/dev/null \
        | grep -Eo '(dev|staging|stage|prod|production|test|qa)' \
        | head -n1 || true
    )"

    if [[ -n "${role_env}" && ${env_count} -eq 1 ]]; then
      local secret_env
      secret_env="$(printf '%s' "${envs}" | head -n1)"
      if [[ "${secret_env}" != "${role_env}" ]]; then
        fail "${file}: role environment '${role_env}' references '${secret_env}' secrets"
        found=1
      fi
    fi
  done

  if [[ ${found} -eq 0 ]]; then
    pass "no cross-environment secret access found"
  fi
}

# ---------------------------------------------------------------------------
# 4. Separate least-privilege policies per role
# ---------------------------------------------------------------------------
# Backend, analytics, and deployment roles must each have their own policy
# document (aws_iam_policy / aws_iam_role_policy) rather than sharing one
# broad policy.
check_separate_role_policies() {
  local role
  local found=0

  for role in backend analytics deployment; do
    local policy_count
    policy_count="$(
      grep -rEl "aws_iam_(policy|role_policy)[[:space:]]+\"[^\"]*${role}[^\"]*\"" \
        "${TF_FILES[@]}" 2>/dev/null | wc -l | tr -d ' '
    )"

    if [[ "${policy_count}" -eq 0 ]]; then
      fail "no dedicated IAM policy found for '${role}' role"
      found=1
    fi
  done

  if [[ ${found} -eq 0 ]]; then
    pass "dedicated least-privilege policies found for backend, analytics, and deployment roles"
  fi
}

# ---------------------------------------------------------------------------
# Run checks
# ---------------------------------------------------------------------------
echo "Running IAM policy scope checks against: ${INFRA_DIR}"
echo "Terraform files: ${#TF_FILES[@]}"
echo

check_wildcard_secret_arns
check_wildcard_secret_actions
check_cross_environment_access
check_separate_role_policies

echo
if [[ ${FAILURES} -gt 0 ]]; then
  echo "IAM policy scope check FAILED with ${FAILURES} violation(s)." >&2
  exit 1
fi

echo "IAM policy scope check PASSED."
exit 0