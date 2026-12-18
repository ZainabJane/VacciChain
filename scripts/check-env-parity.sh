#!/usr/bin/env bash
#
# check-env-parity.sh
#
# Compares environment-specific configuration between staging and production
# to detect accidental divergence in:
#   - required environment variables
#   - routing / network settings (VPC CIDR, AZ count, ALB/TLS, service discovery, proxy hops)
#   - ECS task resources (CPU/memory) and desired counts
#   - service dependencies (dependsOn, secret ARNs, RDS/EFS references)
#
# Intentional differences can be documented in scripts/env-parity-allowlist.json
# (or .yaml/.yml). Security-control drift outside the allowlist fails the check.
#
# Usage:
#   scripts/check-env-parity.sh [--report-only] [--allowlist <path>] [--report <path>]
#
# Exit codes:
#   0  parity OK (or --report-only)
#   1  required variables missing or unexpected security-control drift
#   2  usage / environment error

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

REPORT_ONLY=0
ALLOWLIST=""
REPORT_PATH="${REPO_ROOT}/env-parity-report.json"

usage() {
  cat <<'EOF'
Usage: check-env-parity.sh [options]

Options:
  --report-only        Emit the report but always exit 0 (for local use)
  --allowlist <path>   Path to allowlist JSON/YAML of documented differences
  --report <path>      Path for machine-readable report (default: env-parity-report.json)
  -h, --help           Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --report-only) REPORT_ONLY=1; shift ;;
    --allowlist) ALLOWLIST="${2:-}"; shift 2 ;;
    --allowlist=*) ALLOWLIST="${1#*=}"; shift ;;
    --report) REPORT_PATH="${2:-}"; shift 2 ;;
    --report=*) REPORT_PATH="${1#*=}"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if [[ -z "${ALLOWLIST}" ]]; then
  for candidate in \
    "${REPO_ROOT}/scripts/env-parity-allowlist.json" \
    "${REPO_ROOT}/scripts/env-parity-allowlist.yaml" \
    "${REPO_ROOT}/scripts/env-parity-allowlist.yml"; do
    if [[ -f "${candidate}" ]]; then
      ALLOWLIST="${candidate}"
      break
    fi
  done
fi

# ---------------------------------------------------------------------------
# Locate files
# ---------------------------------------------------------------------------
STAGING_TF="${REPO_ROOT}/infra/envs/staging/main.tf"
PROD_TF="${REPO_ROOT}/infra/envs/production/main.tf"
MOD_ECS="${REPO_ROOT}/infra/modules/ecs/main.tf"
MOD_SECRETS="${REPO_ROOT}/infra/modules/secrets/main.tf"
MOD_VPC="${REPO_ROOT}/infra/modules/vpc/main.tf"
STAGING_TASK_DEF="${REPO_ROOT}/staging/task-definition-backend.json"
ENV_EXAMPLE="${REPO_ROOT}/.env.example"
ENV_EXAMPLE_ALT="${REPO_ROOT}/env.example"

missing_files=()
for f in "${STAGING_TF}" "${PROD_TF}" "${MOD_ECS}" "${MOD_SECRETS}" "${MOD_VPC}" "${STAGING_TASK_DEF}"; do
  [[ -f "${f}" ]] || missing_files+=("${f}")
done

if [[ ${#missing_files[@]} -gt 0 ]]; then
  echo "ERROR: required input file(s) not found:" >&2
  printf '  - %s\n' "${missing_files[@]}" >&2
  exit 2
fi

# ---------------------------------------------------------------------------
# Helper: extract a value from a Terraform/HCL-ish file
#   tf_get <file> <key>   -> first "key = value" (strips quotes/comments)
# ---------------------------------------------------------------------------
tf_get() {
  local file="$1" key="$2"
  [[ -f "${file}" ]] || return 0
  grep -E "^[[:space:]]*${key}[[:space:]]*=" "${file}" 2>/dev/null \
    | head -n1 \
    | sed -E 's/^[[:space:]]*[A-Za-z0-9_]+[[:space:]]*=[[:space:]]*//' \
    | sed -E 's/[[:space:]]*#.*$//' \
    | sed -E 's/^"(.*)"$/\1/' \
    | sed -E "s/^'(.*)'$/\1/" \
    | tr -d '\r' \
    | sed -E 's/[[:space:]]+$//'
}

# Extract a nested block attribute, e.g. inside "resource ... { ... }"
# tf_get_in_block <file> <block_regex> <key>
tf_get_in_block() {
  local file="$1" block_re="$2" key="$3"
  [[ -f "${file}" ]] || return 0
  awk -v block_re="${block_re}" -v key="${key}" '
    BEGIN { inblock=0; depth=0 }
    {
      line=$0
      if (!inblock && line ~ block_re) { inblock=1; depth=0 }
      if (inblock) {
        # track braces
        n=gsub(/\{/,"{",line); m=gsub(/\}/,"}",line)
        depth += n - m
        if (line ~ ("^[[:space:]]*" key "[[:space:]]*=")) {
          v=line
          sub("^[[:space:]]*" key "[[:space:]]*=[[:space:]]*","",v)
          sub(/[[:space:]]*#.*$/,"",v)
          gsub(/^"|"$/,"",v)
          gsub(/^'\''|'\''$/,"",v)
          gsub(/[[:space:]]+$/,"",v)
          print v
          exit
        }
        if (depth <= 0) { inblock=0 }
      }
    }
  ' "${file}"
}

# Extract all occurrences of a key (one per line)
tf_get_all() {
  local file="$1" key="$2"
  [[ -f "${file}" ]] || return 0
  grep -E "^[[:space:]]*${key}[[:space:]]*=" "${file}" 2>/dev/null \
    | sed -E 's/^[[:space:]]*[A-Za-z0-9_]+[[:space:]]*=[[:space:]]*//' \
    | sed -E 's/[[:space:]]*#.*$//' \
    | sed -E 's/^"(.*)"$/\1/' \
    | tr -d '\r' \
    | sed -E 's/[[:space:]]+$//'
}

# Extract variable names from .env.example style files
env_keys() {
  local file="$1"
  [[ -f "${file}" ]] || return 0
  grep -E '^[[:space:]]*[A-Za-z_][A-Za-z0-9_]*[[:space:]]*=' "${file}" 2>/dev/null \
    | sed -E 's/^[[:space:]]*([A-Za-z_][A-Za-z0-9_]*)[[:space:]]*=.*$/\1/' \
    | sort -u
}

# Extract ${VAR} / ${VAR:-default} references from a file
config_var_refs() {
  local file="$1"
  [[ -f "${file}" ]] || return 0
  grep -oE '\$\{[A-Za-z_][A-Za-z0-9_]*' "${file}" 2>/dev/null \
    | sed -E 's/^\$\{//' \
    | sort -u
}

# Extract JSON string values for a key (top-level or nested) using python
json_get() {
  local file="$1" key="$2"
  python3 - "${file}" "${key}" <<'PY'
import json, sys
path, key = sys.argv[1], sys.argv[2]
try:
    with open(path) as fh:
        data = json.load(fh)
except Exception:
    sys.exit(0)

def walk(node):
    if isinstance(node, dict):
        for k, v in node.items():
            if k == key:
                if isinstance(v, (str, int, float, bool)):
                    print(v)
                elif isinstance(v, list):
                    for item in v:
                        if isinstance(item, (str, int, float, bool)):
                            print(item)
            walk(v)
    elif isinstance(node, list):
        for item in node:
            walk(item)

walk(data)
PY
}

# Extract dependsOn names from a task definition JSON
json_depends_on() {
  local file="$1"
  python3 - "${file}" <<'PY'
import json, sys
try:
    with open(sys.argv[1]) as fh:
        data = json.load(fh)
except Exception:
    sys.exit(0)

def walk(node):
    if isinstance(node, dict):
        for k, v in node.items():
            if k == "dependsOn" and isinstance(v, list):
                for item in v:
                    if isinstance(item, dict) and "containerName" in item:
                        print(item["containerName"])
            walk(v)
    elif isinstance(node, list):
        for item in node:
            walk(item)

walk(data)
PY
}

# ---------------------------------------------------------------------------
# Collect values
# ---------------------------------------------------------------------------
# Required env vars: union of .env.example keys and backend config references
REQUIRED_VARS_FILE="$(mktemp)"
{
  if [[ -f "${ENV_EXAMPLE}" ]]; then env_keys "${ENV_EXAMPLE}"; fi
  if [[ -f "${ENV_EXAMPLE_ALT}" ]]; then env_keys "${ENV_EXAMPLE_ALT}"; fi
  config_var_refs "${STAGING_TASK_DEF}"
  config_var_refs "${STAGING_TF}"
  config_var_refs "${PROD_TF}"
} | sort -u > "${REQUIRED_VARS_FILE}"

# Vars actually defined in staging/production terraform env files
STAGING_VARS_FILE="$(mktemp)"
PROD_VARS_FILE="$(mktemp)"
env_keys "${STAGING_TF}" > "${STAGING_VARS_FILE}"
env_keys "${PROD_TF}" > "${PROD_VARS_FILE}"

# Routing / network settings
STAGING_VPC_CIDR="$(tf_get "${STAGING_TF}" vpc_cidr)"
PROD_VPC_CIDR="$(tf_get "${PROD_TF}" vpc_cidr)"
[[ -z "${STAGING_VPC_CIDR}" ]] && STAGING_VPC_CIDR="$(tf_get_in_block "${STAGING_TF}" 'module[[:space:]]+"vpc"' cidr_block)"
[[ -z "${PROD_VPC_CIDR}" ]] && PROD_VPC_CIDR="$(tf_get_in_block "${PROD_TF}" 'module[[:space:]]+"vpc"' cidr_block)"

STAGING_AZ_COUNT="$(tf_get "${STAGING_TF}" az_count)"
PROD_AZ_COUNT="$(tf_get "${PROD_TF}" az_count)"
[[ -z "${STAGING_AZ_COUNT}" ]] && STAGING_AZ_COUNT="$(tf_get "${MOD_VPC}" az_count)"
[[ -z "${PROD_AZ_COUNT}" ]] && PROD_AZ_COUNT="$(tf_get "${MOD_VPC}" az_count)"

STAGING_TLS_POLICY="$(tf_get "${STAGING_TF}" ssl_policy)"
PROD_TLS_POLICY="$(tf_get "${PROD_TF}" ssl_policy)"
[[ -z "${STAGING_TLS_POLICY}" ]] && STAGING_TLS_POLICY="$(tf_get "${STAGING_TF}" tls_policy)"
[[ -z "${PROD_TLS_POLICY}" ]] && PROD_TLS_POLICY="$(tf_get "${PROD_TF}" tls_policy)"

STAGING_ALB_SCHEME="$(tf_get "${STAGING_TF}" alb_scheme)"
PROD_ALB_SCHEME="$(tf_get "${PROD_TF}" alb_scheme)"
[[ -z "${STAGING_ALB_SCHEME}" ]] && STAGING_ALB_SCHEME="$(tf_get "${STAGING_TF}" internal)"
[[ -z "${PROD_ALB_SCHEME}" ]] && PROD_ALB_SCHEME="$(tf_get "${PROD_TF}" internal)"

STAGING_SD_NAMESPACE="$(tf_get "${STAGING_TF}" service_discovery_namespace)"
PROD_SD_NAMESPACE="$(tf_get "${PROD_TF}" service_discovery_namespace)"
[[ -z "${STAGING_SD_NAMESPACE}" ]] && STAGING_SD_NAMESPACE="$(tf_get "${STAGING_TF}" namespace)"
[[ -z "${PROD_SD_NAMESPACE}" ]] && PROD_SD_NAMESPACE="$(tf_get "${PROD_TF}" namespace)"

STAGING_PROXY_HOPS="$(tf_get "${STAGING_TF}" proxy_hops)"
PROD_PROXY_HOPS="$(tf_get "${PROD_TF}" proxy_hops)"
[[ -z "${STAGING_PROXY_HOPS}" ]] && STAGING_PROXY_HOPS="$(tf_get "${STAGING_TF}" forwarded_headers)"
[[ -z "${PROD_PROXY_HOPS}" ]] && PROD_PROXY_HOPS="$(tf_get "${PROD_TF}" forwarded_headers)"

# ECS task resources and desired counts
STAGING_TASK_CPU="$(tf_get "${STAGING_TF}" task_cpu)"
PROD_TASK_CPU="$(tf_get "${PROD_TF}" task_cpu)"
[[ -z "${STAGING_TASK_CPU}" ]] && STAGING_TASK_CPU="$(json_get "${STAGING_TASK_DEF}" cpu)"
[[ -z "${PROD_TASK_CPU}" ]] && PROD_TASK_CPU="$(tf_get "${MOD_ECS}" cpu)"

STAGING_TASK_MEMORY="$(tf_get "${STAGING_TF}" task_memory)"
PROD_TASK_MEMORY="$(tf_get "${PROD_TF}" task_memory)"
[[ -z "${STAGING_TASK_MEMORY}" ]] && STAGING_TASK_MEMORY="$(json_get "${STAGING_TASK_DEF}" memory)"
[[ -z "${PROD_TASK_MEMORY}" ]] && PROD_TASK_MEMORY="$(tf_get "${MOD_ECS}" memory)"

STAGING_DESIRED_COUNT="$(tf_get "${STAGING_TF}" desired_count)"
PROD_DESIRED_COUNT="$(tf_get "${PROD_TF}" desired_count)"
[[ -z "${STAGING_DESIRED_COUNT}" ]] && STAGING_DESIRED_COUNT="$(tf_get "${MOD_ECS}" desired_count)"
[[ -z "${PROD_DESIRED_COUNT}" ]] && PROD_DESIRED_COUNT="$(tf_get "${MOD_ECS}" desired_count)"

# Service dependencies
STAGING_DEPENDS_ON="$(json_depends_on "${STAGING_TASK_DEF}" | sort -u | paste -sd, -)"
PROD_DEPENDS_ON="$(tf_get_all "${PROD_TF}" depends_on | sort -u | paste -sd, -)"

STAGING_SECRET_ARNS="$(grep -oE 'arn:aws:secretsmanager:[^"[:space:]]+' "${STAGING_TASK_DEF}" 2>/dev/null | sort -u | paste -sd, -)"
PROD_SECRET_ARNS="$(grep -oE 'arn:aws:secretsmanager:[^"[:space:]]+' "${PROD_TF}" "${MOD_SECRETS}" 2>/dev/null | sort -u | paste -sd, -)"

STAGING_RDS_REFS="$(grep -oE 'aws_db_instance\.[A-Za-z0-9_]+|rds_[A-Za-z0-9_]+' "${STAGING_TF}" 2>/dev/null | sort -u | paste -sd, -)"
PROD_RDS_REFS="$(grep -oE 'aws_db_instance\.[A-Za-z0-9_]+|rds_[A-Za-z0-9_]+' "${PROD_TF}" 2>/dev/null | sort -u | paste -sd, -)"

STAGING_EFS_REFS="$(grep -oE 'aws_efs_[A-Za-z0-9_]+|efs_[A-Za-z0-9_]+' "${STAGING_TF}" "${STAGING_TASK_DEF}" 2>/dev/null | sort -u | paste -sd, -)"
PROD_EFS_REFS="$(grep -oE 'aws_efs_[A-Za-z0-9_]+|efs_[A-Za-z0-9_]+' "${PROD_TF}" 2>/dev/null | sort -u | paste -sd, -)"

# Security controls
STAGING_ENCRYPTION="$(tf_get "${STAGING_TF}" encryption_enabled)"
PROD_ENCRYPTION="$(tf_get "${PROD_TF}" encryption_enabled)"
[[ -z "${STAGING_ENCRYPTION}" ]] && STAGING_ENCRYPTION="$(tf_get "${MOD_SECRETS}" kms_key_id)"
[[ -z "${PROD_ENCRYPTION}" ]] && PROD_ENCRYPTION="$(tf_get "${MOD_SECRETS}" kms_key_id)"

STAGING_PUBLIC_ACCESS="$(tf_get "${STAGING_TF}" public_access)"
PROD_PUBLIC_ACCESS="$(tf_get "${PROD_TF}" public_access)"
[[ -z "${STAGING_PUBLIC_ACCESS}" ]] && STAGING_PUBLIC_ACCESS="$(tf_get "${STAGING_TF}" publicly_accessible)"
[[ -z "${PROD_PUBLIC_ACCESS}" ]] && PROD_PUBLIC_ACCESS="$(tf_get "${PROD_TF}" publicly_accessible)"

STAGING_IAM_SCOPE="$(tf_get "${STAGING_TF}" iam_scope)"
PROD_IAM_SCOPE="$(tf_get "${PROD_TF}" iam_scope)"
[[ -z "${STAGING_IAM_SCOPE}" ]] && STAGING_IAM_SCOPE="$(tf_get "${STAGING_TF}" secret_scope)"
[[ -z "${PROD_IAM_SCOPE}" ]] && PROD_IAM_SCOPE="$(tf_get "${PROD_TF}" secret_scope)"

# ---------------------------------------------------------------------------
# Allowlist handling
# ---------------------------------------------------------------------------
ALLOWLIST_JSON="$(mktemp)"
if [[ -n "${ALLOWLIST}" && -f "${ALLOWLIST}" ]]; then
  python3 - "${ALLOWLIST}" > "${ALLOWLIST_JSON}" <<'PY'
import json, sys, os
path = sys.argv[1]
try:
    if path.endswith((".yaml", ".yml")):
        try:
            import yaml
            with open(path) as fh:
                data = yaml.safe_load(fh) or {}
        except ImportError:
            # Minimal fallback: treat as JSON
            with open(path) as fh:
                data = json.load(fh)
    else:
        with open(path) as fh:
            data = json.load(fh)
except Exception as e:
    print(json.dumps({"error": str(e)}))
    sys.exit(0)
if isinstance(data, dict) and "allow" in data:
    data = data["allow"]
if not isinstance(data, list):
    data = []
print(json.dumps(data))
PY
else
  echo '[]' > "${ALLOWLIST_JSON}"
fi

# ---------------------------------------------------------------------------
# Build report with python
# ---------------------------------------------------------------------------
export STAGING_VPC_CIDR PROD_VPC_CIDR STAGING_AZ_COUNT PROD_AZ_COUNT
export STAGING_TLS_POLICY PROD_TLS_POLICY STAGING_ALB_SCHEME PROD_ALB_SCHEME
export STAGING_SD_NAMESPACE PROD_SD_NAMESPACE STAGING_PROXY_HOPS PROD_PROXY_HOPS
export STAGING_TASK_CPU PROD_TASK_CPU STAGING_TASK_MEMORY PROD_TASK_MEMORY
export STAGING_DESIRED_COUNT PROD_DESIRED_COUNT
export STAGING_DEPENDS_ON PROD_DEPENDS_ON STAGING_SECRET_ARNS PROD_SECRET_ARNS
export STAGING_RDS_REFS PROD_RDS_REFS STAGING_EFS_REFS PROD_EFS_REFS
export STAGING_ENCRYPTION PROD_ENCRYPTION STAGING_PUBLIC_ACCESS PROD_PUBLIC_ACCESS
export STAGING_IAM_SCOPE PROD_IAM_SCOPE

python3 - \
  "${REQUIRED_VARS_FILE}" "${STAGING_VARS_FILE}" "${PROD_VARS_FILE}" \
  "${ALLOWLIST_JSON}" "${REPORT_PATH}" <<'PY'
import json, os, sys

required_file, staging_vars_file, prod_vars_file, allowlist_file, report_path = sys.argv[1:6]

def read_lines(p):
    try:
        with open(p) as fh:
            return [l.strip() for l in fh if l.strip()]
    except Exception:
        return []

required = set(read_lines(required_file))
staging_vars = set(read_lines(staging_vars_file))
prod_vars = set(read_lines(prod_vars_file))

try:
    with open(allowlist_file) as fh:
        allowlist = json.load(fh)
except Exception:
    allowlist = []
if not isinstance(allowlist, list):
    allowlist = []

def is_allowed(category, key):
    for entry in allowlist:
        if not isinstance(entry, dict):
            continue
        if entry.get("category") == category and entry.get("key") == key:
            return entry.get("reason", "documented")
    return None

def env(name):
    return os.environ.get(name, "")

checks = []
failures = []
warnings = []

def add_check(category, key, staging, production, severity="info", security=False):
    allowed = is_allowed(category, key)
    same = (staging == production)
    status = "ok"
    if not same:
        if allowed:
            status = "allowed"
        else:
            status = "drift"
            if security or severity == "error":
                failures.append(f"{category}.{key}: staging={staging!r} production={production!r}")
            else:
                warnings.append(f"{category}.{key}: staging={staging!r} production={production!r}")
    checks.append({
        "category": category,
        "key": key,
        "staging": staging,
        "production": production,
        "status": status,
        "allowed_reason": allowed,
        "security_control": security,
    })

# Required env vars
for var in sorted(required):
    in_staging = var in staging_vars
    in_prod = var in prod_vars
    allowed = is_allowed("env_var", var)
    if not in_staging or not in_prod:
        if allowed:
            status = "allowed"
        else:
            status = "missing"
            failures.append(f"env_var.{var}: missing in {'staging' if not in_staging else ''}{' ' if not in_staging and not in_prod else ''}{'production' if not in_prod else ''}".strip())
        checks.append({
            "category": "env_var",
            "key": var,
            "staging": in_staging,
            "production": in_prod,
            "status": status,
            "allowed_reason": allowed,
            "security_control": False,
        })
    else:
        checks.append({
            "category": "env_var",
            "key": var,
            "staging": True,
            "production": True,
            "status": "ok",
            "allowed_reason": None,
            "security_control": False,
        })

# Routing / network
add_check("network", "vpc_cidr", env("STAGING_VPC_CIDR"), env("PROD_VPC_CIDR"))
add_check("network", "az_count", env("STAGING_AZ_COUNT"), env("PROD_AZ_COUNT"))
add_check("network", "alb_scheme", env("STAGING_ALB_SCHEME"), env("PROD_ALB_SCHEME"), security=True)
add_check("network", "service_discovery_namespace", env("STAGING_SD_NAMESPACE"), env("PROD_SD_NAMESPACE"))
add_check("network", "proxy_hops", env("STAGING_PROXY_HOPS"), env("PROD_PROXY_HOPS"))

# Security controls
add_check("security", "tls_policy", env("STAGING_TLS_POLICY"), env("PROD_TLS_POLICY"), security=True)
add_check("security", "encryption", env("STAGING_ENCRYPTION"), env("PROD_ENCRYPTION"), security=True)
add_check("security", "public_access", env("STAGING_PUBLIC_ACCESS"), env("PROD_PUBLIC_ACCESS"), security=True)
add_check("security", "iam_secret_scope", env("STAGING_IAM_SCOPE"), env("PROD_IAM_SCOPE"), security=True)

# Task resources
add_check("resources", "task_cpu", env("STAGING_TASK_CPU"), env("PROD_TASK_CPU"))
add_check("resources", "task_memory", env("STAGING_TASK_MEMORY"), env("PROD_TASK_MEMORY"))
add_check("resources", "desired_count", env("STAGING_DESIRED_COUNT"), env("PROD_DESIRED_COUNT"))

# Dependencies
add_check("dependencies", "depends_on", env("STAGING_DEPENDS_ON"), env("PROD_DEPENDS_ON"))
add_check("dependencies", "secret_arns", env("STAGING_SECRET_ARNS"), env("PROD_SECRET_ARNS"), security=True)
add_check("dependencies", "rds_refs", env("STAGING_RDS_REFS"), env("PROD_RDS_REFS"))
add_check("dependencies", "efs_refs", env("STAGING_EFS_REFS"), env("PROD_EFS_REFS"))

report = {
    "generated_by": "scripts/check-env-parity.sh",
    "summary": {
        "total_checks": len(checks),
        "failures": len(failures),
        "warnings": len(warnings),
        "allowed_differences": sum(1 for c in checks if c["status"] == "allowed"),
    },
    "failures": failures,
    "warnings": warnings,
    "checks": checks,
}

with open(report_path, "w") as fh:
    json.dump(report, fh, indent=2)

# Human-readable output
print("=" * 72)
print("Environment Parity Report (staging vs production)")
print("=" * 72)
for c in checks:
    marker = {"ok": "OK", "allowed": "ALLOW", "drift": "DRIFT", "missing": "MISSING"}.get(c["status"], c["status"].upper())
    line = f"[{marker:7}] {c['category']}.{c['key']}"
    if c["status"] in ("drift", "missing"):
        line += f"  staging={c['staging']!r} production={c['production']!r}"
    if c["allowed_reason"]:
        line += f"  (allowed: {c['allowed_reason']})"
    print(line)

print("-" * 72)
print(f"Checks: {len(checks)}  Failures: {len(failures)}  Warnings: {len(warnings)}  Allowed: {report['summary']['allowed_differences']}")
if failures:
    print("\nFAILURES:")
    for f in failures:
        print(f"  - {f}")
if warnings:
    print("\nWARNINGS:")
    for w in warnings:
        print(f"  - {w}")
print(f"\nMachine-readable report written to: {report_path}")
print("=" * 72)

sys.exit(1 if failures else 0)
PY
PY_EXIT=$?

rm -f "${REQUIRED_VARS_FILE}" "${STAGING_VARS_FILE}" "${PROD_VARS_FILE}" "${ALLOWLIST_JSON}"

if [[ "${REPORT_ONLY}" -eq 1 ]]; then
  exit 0
fi

exit "${PY_EXIT}"