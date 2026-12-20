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

check_var() {
  local var="$1"
  check_var_in_file "$var" "$ENV_EXAMPLE" ".env.example"
  check_var_in_file "$var" "$ENV_EXAMPLE_ALT" "env.example"
}

# ── Backend: extract from config.js (Zod schema keys) ────────────────────────
while IFS= read -r var; do
  [[ -z "$var" ]] && continue
  check_var "$var"
done < <(grep -oP '(?<=\s)[A-Z][A-Z0-9_]+(?=:)' "$ROOT/backend/src/config.js" | sort -u)

# ── Python service: extract os.getenv() calls ─────────────────────────────────
while IFS= read -r var; do
  [[ -z "$var" ]] && continue
  check_var "$var"
done < <(grep -rhoP '(?<=os\.getenv\()["\x27][A-Z][A-Z0-9_]+["\x27]' \
  "$ROOT/python-service/" | tr -d '"'"'" | sort -u)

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