#!/usr/bin/env bash
# Validates that every environment variable required by the codebase is present
# in both .env.example and env.example, and that example files contain no real
# credentials. Exits 1 if any variable is missing or a credential is detected.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV_EXAMPLE="$ROOT/.env.example"
ENV_EXAMPLE_ALT="$ROOT/env.example"
ERRORS=0

# Variables that are intentionally internal/runtime-only and not required in .env.example
SKIP_VARS=(
  "NODE_ENV"
  "CI"
  "PATH"
)

# Variables required for production access review, break-glass controls, and
# secure disposal / demo reset procedures (backlog items #217 and #219).
# These must be documented in .env.example so missing configuration is caught in CI.
REQUIRED_OPERATIONAL_VARS=(
  # ── #217: Production access review & break-glass controls ──────────────────
  "ACCESS_REVIEW_INTERVAL_DAYS"
  "ACCESS_ROLE_MAX_TTL_HOURS"
  "ACCESS_REVIEW_OWNER"
  "BREAK_GLASS_ENABLED"
  "BREAK_GLASS_APPROVER_EMAILS"
  "BREAK_GLASS_ALERT_CHANNEL"
  "BREAK_GLASS_REVIEW_SLA_HOURS"
  # ── #219: Secure disposal & demo reset procedures ──────────────────────────
  "DEMO_RESET_ENABLED"
  "DEMO_RESET_CONFIRM_TOKEN"
  "DEMO_RESET_ALLOWED_ENVS"
  "DEMO_RESET_RESIDUAL_DATA_LOG"
  "DISPOSAL_RETENTION_DAYS"
)

check_var() {
check_var_in_file() {
  local var="$1"
  local file="$2"
  local label="$3"
  # Skip variables in the exclusion list
  for skip in "${SKIP_VARS[@]}"; do
    [[ "$var" == "$skip" ]] && return
  done
  if [[ ! -f "$file" ]]; then
    echo "MISSING FILE: $label ($file) does not exist"
    ERRORS=$((ERRORS + 1))
    return
  fi
  if ! grep -qE "^[# ]*${var}=" "$file"; then
    echo "MISSING: $var not found in $label"
    ERRORS=$((ERRORS + 1))
  fi
}

# Check that a required variable is present in the alternate template (env.example)
# when that template exists. Divergence between the two templates is flagged.
check_var_alt() {
  local var="$1"
  # Skip variables in the exclusion list
  for skip in "${SKIP_VARS[@]}"; do
    [[ "$var" == "$skip" ]] && return
  done
  if [[ ! -f "$ENV_EXAMPLE_ALT" ]]; then
    return
  fi
  if ! grep -qE "^[# ]*${var}=" "$ENV_EXAMPLE_ALT"; then
    echo "MISSING: $var not found in env.example (template divergence)"
    echo "  See the environment parity report for documented differences."
    ERRORS=$((ERRORS + 1))
  fi
check_var() {
  local var="$1"
  check_var_in_file "$var" "$ENV_EXAMPLE" ".env.example"
  check_var_in_file "$var" "$ENV_EXAMPLE_ALT" "env.example"
}

# ── Backend: extract from config.js (Zod schema keys) ────────────────────────
while IFS= read -r var; do
  [[ -z "$var" ]] && continue
  check_var "$var"
  check_var_alt "$var"
done < <(grep -oP '(?<=\s)[A-Z][A-Z0-9_]+(?=:)' "$ROOT/backend/src/config.js" | sort -u)

# ── Python service: extract os.getenv() calls ─────────────────────────────────
while IFS= read -r var; do
  [[ -z "$var" ]] && continue
  check_var "$var"
  check_var_alt "$var"
done < <(grep -rhoP '(?<=os\.getenv\()["\x27][A-Z][A-Z0-9_]+["\x27]' \
  "$ROOT/python-service/" | tr -d '"'"'" | sort -u)

# ── Monitoring security validation (Backlog 126) ─────────────────────────────
# Ensure monitoring consoles are not reachable with default credentials or
# from untrusted networks.

# Known default / weak passwords that must never be used for monitoring consoles
WEAK_PASSWORDS=(
  "admin"
  "password"
  "changeme"
  "grafana"
  "prometheus"
  "admin123"
  "root"
  "secret"
  "123456"
  "default"
)

# Read the effective value of a variable from .env.example (last uncommented
# assignment wins). Returns empty string if not found.
get_env_value() {
  local var="$1"
  local line
  line="$(grep -E "^[# ]*${var}=" "$ENV_EXAMPLE" | tail -n 1 || true)"
  # Strip leading comment markers and the "VAR=" prefix
  line="${line#\#}"
  line="${line# }"
  line="${line#"${var}"=}"
  # Strip surrounding quotes
  line="${line%\"}"
  line="${line#\"}"
  line="${line%\'}"
  line="${line#\'}"
  printf '%s' "$line"
}

# Determine whether we are validating a production deployment
is_production() {
  local env_val
  env_val="$(get_env_value "NODE_ENV")"
  [[ "${env_val:-}" == "production" ]] && return 0
  [[ "${DEPLOY_ENV:-}" == "production" ]] && return 0
  [[ "${NODE_ENV:-}" == "production" ]] && return 0
  return 1
}

validate_monitoring_password() {
  local var="$1"
  local value
  value="$(get_env_value "$var")"

  if ! grep -qE "^[# ]*${var}=" "$ENV_EXAMPLE"; then
    echo "MONITORING SECURITY: $var is missing from .env.example"
    ERRORS=$((ERRORS + 1))
    return
  fi

  if [[ -z "$value" ]]; then
    echo "MONITORING SECURITY: $var is empty in .env.example"
    ERRORS=$((ERRORS + 1))
    return
  fi

  local lower
  lower="$(printf '%s' "$value" | tr '[:upper:]' '[:lower:]')"
  for weak in "${WEAK_PASSWORDS[@]}"; do
    if [[ "$lower" == "$weak" ]]; then
      echo "MONITORING SECURITY: $var uses a default/weak value ('$value')"
      ERRORS=$((ERRORS + 1))
      return
    fi
  done
}

validate_monitoring_bind_address() {
  local var="MONITORING_BIND_ADDRESS"
  local value
  value="$(get_env_value "$var")"

  if ! grep -qE "^[# ]*${var}=" "$ENV_EXAMPLE"; then
    echo "MONITORING SECURITY: $var is missing from .env.example"
    ERRORS=$((ERRORS + 1))
    return
  fi

  if [[ -z "$value" ]]; then
    echo "MONITORING SECURITY: $var is empty in .env.example"
    ERRORS=$((ERRORS + 1))
    return
  fi

  if is_production; then
    case "$value" in
      0.0.0.0|::|"[::]"|"*")
        echo "MONITORING SECURITY: $var is set to a public listener ('$value') in production"
        ERRORS=$((ERRORS + 1))
        ;;
    esac
    # Reject obviously public/global addresses in production
    if [[ "$value" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
      if [[ "$value" != "127.0.0.1" && "$value" != 127.* ]]; then
        echo "MONITORING SECURITY: $var is set to a non-loopback address ('$value') in production"
        ERRORS=$((ERRORS + 1))
      fi
    fi
  fi
}

validate_monitoring_compose() {
  local compose_file="$ROOT/monitoring/docker-compose.monitoring.yml"
  [[ -f "$compose_file" ]] || return 0

  # Reject default Grafana password fallbacks (e.g. ${GRAFANA_PASSWORD:-admin})
  if grep -nE 'GRAFANA_PASSWORD[^}]*:-[^}]*\}' "$compose_file" >/dev/null 2>&1; then
    local fallback
    fallback="$(grep -oE 'GRAFANA_PASSWORD[^}]*:-[^}]*\}' "$compose_file" | head -n 1)"
    if grep -qiE ':-[^}]*(admin|password|changeme|grafana|secret|default)' <<<"$fallback"; then
      echo "MONITORING SECURITY: docker-compose.monitoring.yml contains a default Grafana password fallback ($fallback)"
      ERRORS=$((ERRORS + 1))
    fi
  fi

  # Reject hardcoded default Grafana admin password
  if grep -nE 'GF_SECURITY_ADMIN_PASSWORD[[:space:]]*[:=][[:space:]]*["'"'"']?(admin|password|changeme|grafana|secret|default)["'"'"']?[[:space:]]*$' "$compose_file" >/dev/null 2>&1; then
    echo "MONITORING SECURITY: docker-compose.monitoring.yml hardcodes a default Grafana admin password"
    ERRORS=$((ERRORS + 1))
  fi

  # Reject public port bindings such as 0.0.0.0:3000 or 0.0.0.0:9090
  if grep -nE '0\.0\.0\.0:(3000|9090)' "$compose_file" >/dev/null 2>&1; then
    echo "MONITORING SECURITY: docker-compose.monitoring.yml exposes monitoring ports on 0.0.0.0"
    ERRORS=$((ERRORS + 1))
  fi

  # Reject bare port mappings (e.g. "3000:3000" / "9090:9090") which bind to all interfaces
  if grep -nE '^[[:space:]]*-[[:space:]]*["'"'"']?(3000|9090):(3000|9090)["'"'"']?[[:space:]]*$' "$compose_file" >/dev/null 2>&1; then
    echo "MONITORING SECURITY: docker-compose.monitoring.yml binds monitoring ports to all interfaces"
    ERRORS=$((ERRORS + 1))
  fi
}

validate_monitoring_password "GRAFANA_PASSWORD"
validate_monitoring_password "PROMETHEUS_PASSWORD"
validate_monitoring_bind_address
validate_monitoring_compose

if [[ $ERRORS -gt 0 ]]; then
  echo ""
  echo "ERROR: $ERRORS variable(s) missing from .env.example"
  echo "Add them with a placeholder value and inline comment."
  echo "If a template divergence is intentional, document it in the environment parity report."
  exit 1
fi

echo "OK: all required variables are present in .env.example"
# ── Credential scan on example files ─────────────────────────────────────────
# Fails if any example file appears to contain a real credential.
scan_credentials() {
  local file="$1"
  local label="$2"
  [[ -f "$file" ]] || return

  # Stellar secret keys (S followed by 55 base32 chars)
  if grep -qE '(^|[^A-Za-z0-9])S[A-Z2-7]{55}([^A-Za-z0-9]|$)' "$file"; then
    echo "CREDENTIAL: possible Stellar secret key found in $label"
    ERRORS=$((ERRORS + 1))
  fi

  # AWS access key IDs
  if grep -qE '(AKIA|ASIA)[0-9A-Z]{16}' "$file"; then
    echo "CREDENTIAL: possible AWS access key found in $label"
    ERRORS=$((ERRORS + 1))
  fi

  # Stripe-style secret keys
  if grep -qE '(sk|rk)_(live|test)_[A-Za-z0-9]{16,}' "$file"; then
    echo "CREDENTIAL: possible Stripe secret key found in $label"
    ERRORS=$((ERRORS + 1))
  fi

  # GitHub tokens
  if grep -qE 'gh[pousr]_[A-Za-z0-9]{20,}' "$file"; then
    echo "CREDENTIAL: possible GitHub token found in $label"
    ERRORS=$((ERRORS + 1))
  fi

  # Slack tokens
  if grep -qE 'xox[baprs]-[A-Za-z0-9-]{10,}' "$file"; then
    echo "CREDENTIAL: possible Slack token found in $label"
    ERRORS=$((ERRORS + 1))
  fi

  # Private keys
  if grep -qE '-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----' "$file"; then
    echo "CREDENTIAL: possible private key found in $label"
    ERRORS=$((ERRORS + 1))
  fi

  # JWT secrets / API keys assigned a long non-placeholder value
  # Flags assignments like JWT_SECRET=<long random-looking value> that are not
  # obvious placeholders (e.g. changeme, your-, example, placeholder, xxx, <...>).
  while IFS= read -r line; do
    local key="${line%%=*}"
    local val="${line#*=}"
    # Strip surrounding quotes and trailing comments
    val="${val%%#*}"
    val="${val%\"}"; val="${val#\"}"
    val="${val%\'}"; val="${val#\'}"
    val="$(printf '%s' "$val" | tr -d '[:space:]')"
    [[ -z "$val" ]] && continue
    # Skip obvious placeholders
    if printf '%s' "$val" | grep -qiE '^(changeme|change_me|your[-_]|example|placeholder|replace|todo|xxx+|<.*>|\$\{.*\}|\$[A-Z_]+|test[-_]|dummy|sample)'; then
      continue
    fi
    # Flag long high-entropy-looking values (>= 32 chars, mixed classes)
    if [[ ${#val} -ge 32 ]] && printf '%s' "$val" | grep -qE '[A-Za-z]' && printf '%s' "$val" | grep -qE '[0-9]'; then
      echo "CREDENTIAL: possible secret value assigned to ${key} in $label"
      ERRORS=$((ERRORS + 1))
    fi
  done < <(grep -E '^[# ]*[A-Z][A-Z0-9_]*(SECRET|KEY|TOKEN|PASSWORD|PASSWD|CREDENTIAL)[A-Z0-9_]*=' "$file" || true)
}

scan_credentials "$ENV_EXAMPLE" ".env.example"
scan_credentials "$ENV_EXAMPLE_ALT" "env.example"

if [[ $ERRORS -gt 0 ]]; then
  echo ""
  echo "ERROR: $ERRORS issue(s) found in environment example files"
  echo "Ensure all required variables are present in both .env.example and env.example,"
  echo "and replace any real credentials with placeholders."
  exit 1
fi

echo "OK: all required variables are present in .env.example and env.example"
echo "OK: no real credentials detected in example files"
