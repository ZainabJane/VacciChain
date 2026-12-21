#!/usr/bin/env bash
#
# Release smoke test for contract network identity.
#
# Confirms that the expected code and contract are deployed to the configured
# Stellar network before application promotion.
#
# Required environment variables:
#   STELLAR_NETWORK_PASSPHRASE  Expected network passphrase (e.g. "Test SDF Network ; September 2015")
#   STELLAR_RPC_URL             Soroban RPC endpoint for the target network
#   CONTRACT_ID                 Expected contract ID (C...)
#   EXPECTED_ARTIFACT_HASH      Expected contract WASM artifact hash (hex, 64 chars)
#
# Optional environment variables:
#   READ_ONLY_METHOD            Safe read-only contract method to invoke (default: "version")
#   READ_ONLY_METHOD_ARGS       JSON array of arguments for the read-only method (default: "[]")
#   SMOKE_TEST_TIMEOUT          Per-command timeout in seconds (default: 30)
#   STELLAR_CLI                 Path to the stellar CLI binary (default: "stellar")
#
# Exits non-zero on any mismatch or failure so promotion is blocked.

set -euo pipefail

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------

STELLAR_CLI="${STELLAR_CLI:-stellar}"
READ_ONLY_METHOD="${READ_ONLY_METHOD:-version}"
READ_ONLY_METHOD_ARGS="${READ_ONLY_METHOD_ARGS:-[]}"
SMOKE_TEST_TIMEOUT="${SMOKE_TEST_TIMEOUT:-30}"

log() {
  printf '[release-smoke-test] %s\n' "$*" >&2
}

fail() {
  printf '[release-smoke-test] ERROR: %s\n' "$*" >&2
  exit 1
}

require_env() {
  local name="$1"
  if [[ -z "${!name:-}" ]]; then
    fail "Required environment variable ${name} is not set."
  fi
}

# ---------------------------------------------------------------------------
# Pre-flight validation
# ---------------------------------------------------------------------------

require_env STELLAR_NETWORK_PASSPHRASE
require_env STELLAR_RPC_URL
require_env CONTRACT_ID
require_env EXPECTED_ARTIFACT_HASH

if ! command -v "${STELLAR_CLI}" >/dev/null 2>&1; then
  fail "Stellar CLI '${STELLAR_CLI}' not found in PATH."
fi

if ! command -v jq >/dev/null 2>&1; then
  fail "jq is required but not found in PATH."
fi

# Normalize expected artifact hash (strip optional 0x prefix, lowercase).
EXPECTED_ARTIFACT_HASH="${EXPECTED_ARTIFACT_HASH#0x}"
EXPECTED_ARTIFACT_HASH="$(printf '%s' "${EXPECTED_ARTIFACT_HASH}" | tr '[:upper:]' '[:lower:]')"

if [[ ! "${EXPECTED_ARTIFACT_HASH}" =~ ^[0-9a-f]{64}$ ]]; then
  fail "EXPECTED_ARTIFACT_HASH must be a 64-character hex string (got '${EXPECTED_ARTIFACT_HASH}')."
fi

if [[ ! "${CONTRACT_ID}" =~ ^C[A-Z2-7]{55}$ ]]; then
  fail "CONTRACT_ID does not look like a valid Stellar contract ID (got '${CONTRACT_ID}')."
fi

run_with_timeout() {
  if command -v timeout >/dev/null 2>&1; then
    timeout "${SMOKE_TEST_TIMEOUT}" "$@"
  else
    "$@"
  fi
}

# ---------------------------------------------------------------------------
# 1. Verify the configured network identity
# ---------------------------------------------------------------------------

log "Querying network identity from ${STELLAR_RPC_URL}..."

NETWORK_INFO_JSON="$(run_with_timeout "${STELLAR_CLI}" network info \
  --rpc-url "${STELLAR_RPC_URL}" \
  --output json 2>/dev/null)" || fail "Failed to query network info from RPC '${STELLAR_RPC_URL}'."

ACTUAL_PASSPHRASE="$(printf '%s' "${NETWORK_INFO_JSON}" | jq -r '.passphrase // empty')"

if [[ -z "${ACTUAL_PASSPHRASE}" ]]; then
  fail "Could not determine network passphrase from RPC response."
fi

if [[ "${ACTUAL_PASSPHRASE}" != "${STELLAR_NETWORK_PASSPHRASE}" ]]; then
  fail "Network passphrase mismatch. Expected '${STELLAR_NETWORK_PASSPHRASE}', got '${ACTUAL_PASSPHRASE}'."
fi

log "Network passphrase verified."

# ---------------------------------------------------------------------------
# 2. Verify the contract exists on the configured network
# ---------------------------------------------------------------------------

log "Checking contract ${CONTRACT_ID} on network..."

CONTRACT_INFO_JSON="$(run_with_timeout "${STELLAR_CLI}" contract info \
  --id "${CONTRACT_ID}" \
  --rpc-url "${STELLAR_RPC_URL}" \
  --network-passphrase "${STELLAR_NETWORK_PASSPHRASE}" \
  --output json 2>/dev/null)" || fail "Contract '${CONTRACT_ID}' not found on the configured network."

# Extract the deployed WASM hash from the contract info response.
ACTUAL_ARTIFACT_HASH="$(printf '%s' "${CONTRACT_INFO_JSON}" | jq -r '
  (.wasm_hash // .wasmHash // .wasm.hash // .contract.wasm_hash // empty)
' 2>/dev/null || true)"

ACTUAL_ARTIFACT_HASH="${ACTUAL_ARTIFACT_HASH#0x}"
ACTUAL_ARTIFACT_HASH="$(printf '%s' "${ACTUAL_ARTIFACT_HASH}" | tr '[:upper:]' '[:lower:]')"

if [[ -z "${ACTUAL_ARTIFACT_HASH}" ]]; then
  fail "Could not determine deployed artifact hash for contract '${CONTRACT_ID}'."
fi

if [[ "${ACTUAL_ARTIFACT_HASH}" != "${EXPECTED_ARTIFACT_HASH}" ]]; then
  fail "Artifact hash mismatch for contract '${CONTRACT_ID}'. Expected '${EXPECTED_ARTIFACT_HASH}', got '${ACTUAL_ARTIFACT_HASH}'."
fi

log "Contract identity and artifact hash verified."

# ---------------------------------------------------------------------------
# 3. Invoke a safe read-only contract method
# ---------------------------------------------------------------------------

log "Invoking read-only method '${READ_ONLY_METHOD}' on contract ${CONTRACT_ID}..."

INVOKE_OUTPUT="$(run_with_timeout "${STELLAR_CLI}" contract invoke \
  --id "${CONTRACT_ID}" \
  --rpc-url "${STELLAR_RPC_URL}" \
  --network-passphrase "${STELLAR_NETWORK_PASSPHRASE}" \
  --send=no \
  -- "${READ_ONLY_METHOD}" ${READ_ONLY_METHOD_ARGS} 2>&1)" || {
    printf '%s\n' "${INVOKE_OUTPUT}" >&2
    fail "Read-only method '${READ_ONLY_METHOD}' invocation failed."
  }

log "Read-only method '${READ_ONLY_METHOD}' succeeded."

log "Release smoke test passed: network, contract identity, artifact hash, and read-only method all verified."
exit 0