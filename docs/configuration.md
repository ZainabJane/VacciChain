# Configuration Reference

All environment variables consumed by the VacciChain stack. Copy `.env.example` to `.env` and fill in the required values before starting any service.

```bash
cp .env.example .env
```

The backend validates its variables at startup via [Zod](https://zod.dev/). A missing or malformed required variable will print a clear error and exit with code 1 — no cryptic runtime failures.

## Canonical variable inventory

This document is the single source of truth for runtime configuration. Every variable below has exactly one documented **owner** (the service or tooling that reads it), one **default**, one **validation rule**, and one **secret classification**:

- **Secret** — must never be committed, logged, or placed in an example file with a real value. Example files must contain an obvious placeholder or be left empty.
- **Non-secret** — safe to commit and to display in logs and diagnostics.

`.env.example`, `env.example`, `docker-compose.yml`, and the Terraform variables must agree with this document. CI (`scripts/check-env-examples.mjs`) verifies that:

1. Every variable marked **Required: yes** in the [validation summary](#validation-summary) appears in `.env.example` and `env.example`.
2. No example file contains a value that looks like a real credential (Stellar secret keys, JWT secrets, database passwords, webhook tokens, private keys).
3. No variable is documented twice with conflicting defaults or rules.

If you add, rename, or remove a runtime variable, update this document, both example files, Compose, and Terraform in the same change.

---

## Startup validation

Configuration is validated **before the HTTP port is bound**. If any check fails the process prints an aggregated report to stderr and exits with code `1`; the server never starts in a half-configured state.

Validation runs in two phases:

1. **Field validation** — each variable is checked against its type/format rule (see the [validation summary](#validation-summary)).
2. **Cross-field validation** — combinations of variables are checked for contradictions (see [cross-field constraints](#cross-field-constraints)).

All failures from both phases are collected and reported together, so a single startup attempt surfaces every problem instead of one at a time.

### Aggregated error format

Each failing check is printed on its own line as `VARIABLE: message`, grouped under a header, followed by a hint:

```
Invalid configuration — 3 problem(s) found:

  HORIZON_URL: must be a valid URL (received "horizon-testnet")
  STELLAR_NETWORK_PASSPHRASE: does not match STELLAR_NETWORK=testnet (expected "Test SDF Network ; September 2015")
  ADMIN_PUBLIC_KEY: does not correspond to ADMIN_SECRET_KEY

Fix the variables above and restart. See docs/configuration.md for details.
```

Cross-field failures name every variable involved so the contradiction is obvious. The process exits with code `1` and no port is bound.

### Cross-field constraints

| Constraint | Rule | Example failure |
|---|---|---|
| Network ↔ Horizon | `HORIZON_URL` host must belong to the network selected by `STELLAR_NETWORK` | `STELLAR_NETWORK=mainnet` with `HORIZON_URL=https://horizon-testnet.stellar.org` |
| Network ↔ Soroban RPC | `SOROBAN_RPC_URL` host must belong to the network selected by `STELLAR_NETWORK` | `STELLAR_NETWORK=testnet` with `SOROBAN_RPC_URL=https://mainnet.sorobanrpc.com` |
| Network ↔ passphrase | `STELLAR_NETWORK_PASSPHRASE` must equal the canonical passphrase for `STELLAR_NETWORK` | `STELLAR_NETWORK=testnet` with the mainnet passphrase |
| Admin key pair | `ADMIN_PUBLIC_KEY` must be the public key derived from `ADMIN_SECRET_KEY` | Public key from a different account |
| Key separation | `SEP10_SERVER_KEY` and `ISSUER_SECRET_KEY` must differ from `ADMIN_SECRET_KEY` | Reusing the admin key as the SEP-10 signer |
| Key separation (all roles) | No two role keys (`ADMIN_SECRET_KEY`, `SEP10_SERVER_KEY`, `ISSUER_SECRET_KEY`) may resolve to the same Stellar account | `ISSUER_SECRET_KEY` and `SEP10_SERVER_KEY` derived from the same secret |
| Environment ↔ key | In production (`STELLAR_NETWORK=mainnet`), every role key must be a mainnet key; testnet keys are rejected | A key recorded in the inventory as `environment: testnet` supplied to a mainnet deployment |
| Signer privileges | Production rejects any role key whose on-chain signer weight or account thresholds exceed the role's permitted operations | `ISSUER_SECRET_KEY` account configured as a high-threshold admin signer |
| Contract address | `VACCINATIONS_CONTRACT_ID` must be a 56-character `C...` address | `VACCINATIONS_CONTRACT_ID=my-contract` |
| Ports | `PORT` and `ANALYTICS_PORT` must differ | Both set to `4000` |
| Rate limits | `RATE_LIMIT_SEP10` and `RATE_LIMIT_VERIFY` must be positive integers | `RATE_LIMIT_VERIFY=0` |
| Webhook type ↔ secret | `PAGERDUTY_ROUTING_KEY` required when `ALERT_WEBHOOK_TYPE=pagerduty`; `ALERT_EMAIL_TO` required when `ALERT_WEBHOOK_TYPE=email` | `ALERT_WEBHOOK_TYPE=pagerduty` with no routing key |
| Webhook URL | `ALERT_WEBHOOK_URL` must be HTTPS when set | `ALERT_WEBHOOK_URL=http://hooks.example.com` |
| CORS origins | `ALLOWED_ORIGINS` entries must be explicit `http(s)` origins with no wildcards; required in production | `ALLOWED_ORIGINS=*` or `ALLOWED_ORIGINS=https://*.example.com` |
| TLS enforcement | `TLS_ENFORCE` cannot be `false` in production; `NODE_TLS_REJECT_UNAUTHORIZED=0` is rejected | `NODE_ENV=production` with `TLS_ENFORCE=false` |

### Examples of contradictory configurations

**Wrong network pairing** — mainnet selected but testnet endpoints supplied:

```bash
STELLAR_NETWORK=mainnet
HORIZON_URL=https://horizon-testnet.stellar.org
SOROBAN_RPC_URL=https://soroban-testnet.stellar.org
STELLAR_NETWORK_PASSPHRASE=Test SDF Network ; September 2015
```

**Mismatched admin key pair** — public key does not belong to the secret key:

```bash
ADMIN_SECRET_KEY=<admin secret key>
ADMIN_PUBLIC_KEY=<public key of a different account>
```

**Reused key across roles** — the same secret is used for more than one role:

```bash
ADMIN_SECRET_KEY=<admin secret key>
SEP10_SERVER_KEY=<same secret as ADMIN_SECRET_KEY>
```

**Testnet key in production** — a key recorded in the inventory as belonging to `testnet` is supplied to a mainnet deployment:

```bash
STELLAR_NETWORK=mainnet
ISSUER_SECRET_KEY=<key whose inventory entry has environment: testnet>
```

**Over-privileged signer** — a role key whose account carries signer weight or thresholds beyond the role's permitted operations:

```bash
STELLAR_NETWORK=mainnet
ISSUER_SECRET_KEY=<issuer key whose account is also a high-threshold admin signer>
```

**Webhook type without its secret** — PagerDuty selected but no routing key:

```bash
ALERT_WEBHOOK_TYPE=pagerduty
ALERT_WEBHOOK_URL=https://events.pagerduty.com/v2/enqueue
# PAGERDUTY_ROUTING_KEY is missing
```

**Port collision** — backend and analytics bound to the same port:

```bash
PORT=4000
ANALYTICS_PORT=4000
```

---

## Key inventory and least-privilege keys

VacciChain separates Stellar keys by **role** and **environment** so that a compromise of one key has a bounded blast radius. Each role has its own key pair, and testnet keys are never reused on mainnet.

### Key inventory

The key inventory is a non-secret record of every key the system uses. It is maintained in version control (for example `docs/key-inventory.md` or a table in the deployment runbook) and **never contains secret values** — only metadata. Each entry records:

| Field | Description |
|---|---|
| `key_id` | Stable identifier for the key (e.g. `mainnet-issuer-01`) |
| `role` | One of `admin`, `sep10-server`, `issuer` |
| `environment` | `testnet` or `mainnet` |
| `public_key` | The Stellar public key (`G...`) — safe to store |
| `custody` | How the secret is held: e.g. `env-secret`, `kms`, `hsm`, `hardware-wallet`, `ci-secret-store` |
| `permitted_operations` | The operations the key is allowed to sign, e.g. `add_issuer`, `revoke_issuer`, `sep10_challenge`, `mint`, `revoke` |
| `rotation_due` | Date by which the key must be rotated |
| `owner` | Team or individual responsible for rotation and custody |

Secret values (`S...`) are **never** written to the inventory, logs, or documentation. The inventory references keys by `key_id` and public key only.

### Role separation

| Role | Env var | Permitted operations | Must not be able to |
|---|---|---|---|
| Admin | `ADMIN_SECRET_KEY` | `add_issuer`, `revoke_issuer`, contract admin calls | Sign SEP-10 challenges or mint/revoke vaccination records |
| SEP-10 server | `SEP10_SERVER_KEY` | Sign SEP-10 challenge transactions | Perform admin or issuer operations |
| Issuer | `ISSUER_SECRET_KEY` | `mint`, `revoke` vaccination records | Perform admin operations or sign SEP-10 challenges |

No two roles may share a key. The backend derives the public key from each secret at startup and rejects the configuration if any two roles resolve to the same account.

### Environment separation

- **Testnet keys** are used only with `STELLAR_NETWORK=testnet`.
- **Mainnet keys** are used only with `STELLAR_NETWORK=mainnet`.
- A key's `environment` in the inventory must match the deployment's `STELLAR_NETWORK`. Production (`mainnet`) rejects any key recorded as `testnet`.

### Production validation rules

When `STELLAR_NETWORK=mainnet`, startup and deployment tooling enforce:

1. **No testnet keys** — every role key must be recorded as `environment: mainnet` in the inventory. A testnet key aborts startup.
2. **No reused keys** — `ADMIN_SECRET_KEY`, `SEP10_SERVER_KEY`, and `ISSUER_SECRET_KEY` must resolve to three distinct accounts.
3. **Least-privilege signers** — the on-chain signer configuration of each role account is checked against the role's `permitted_operations`. A role account that carries signer weight or thresholds beyond its permitted operations (for example, an issuer account that is also a high-threshold admin signer) is rejected.
4. **Custody requirement** — production keys must be held by a non-`env-secret` custody method (e.g. `kms`, `hsm`, or `hardware-wallet`) as recorded in the inventory. Plain environment-variable custody is rejected for mainnet.

Failures are reported in the same aggregated format as other configuration errors and exit with code `1` before any port is bound or transaction is signed.

---

## Stellar / Soroban

### `STELLAR_NETWORK`
- Owner: backend, deployment tooling (`make deploy`, smoke tests)
- Required: yes for deployment and contract invocation tooling (`make deploy`, smoke tests); no for the backend runtime (defaults to `testnet`)
- Default: `testnet` (backend only)
- Allowed values: `testnet` | `mainnet`
- Secret: no
- Description: Selects the Stellar network. Controls which network passphrase is used when signing transactions. Must match `HORIZON_URL`, `SOROBAN_RPC_URL`, and `STELLAR_NETWORK_PASSPHRASE`.
- Description: Selects the Stellar network. Controls which network passphrase is used when signing transactions. Must match `HORIZON_URL`, `SOROBAN_RPC_URL`, and `STELLAR_NETWORK_PASSPHRASE`. Also selects which environment's keys are permitted (see [key inventory and least-privilege keys](#key-inventory-and-least-privilege-keys)).
- Deployment rule: deployment commands must receive the network **explicitly** (e.g. `make deploy NETWORK=testnet` or `STELLAR_NETWORK=testnet make deploy`). There is no implicit fallback for deployment — omitting the network aborts the command before any transaction is built or signed.
- Example: `STELLAR_NETWORK=testnet`

#### Network-specific configuration validation

Before deploying or invoking the contract, the tooling validates that every network-scoped variable is consistent with the explicitly selected `STELLAR_NETWORK`. A mismatch aborts the command with a non-zero exit code and no transaction is submitted.

| `STELLAR_NETWORK` | Expected `HORIZON_URL` | Expected `SOROBAN_RPC_URL` | Expected `STELLAR_NETWORK_PASSPHRASE` |
|---|---|---|---|
| `testnet` | `https://horizon-testnet.stellar.org` | `https://soroban-testnet.stellar.org` | `Test SDF Network ; September 2015` |
| `mainnet` | `https://horizon.stellar.org` | `https://mainnet.sorobanrpc.com` | `Public Global Stellar Network ; September 2015` |

Validation performed by the deployment tooling:

1. `STELLAR_NETWORK` is set and is one of the allowed values (no default is applied).
2. `HORIZON_URL` and `SOROBAN_RPC_URL` are valid HTTPS URLs and match the selected network's expected host.
3. `STELLAR_NETWORK_PASSPHRASE` exactly matches the selected network's passphrase.
4. `VACCINATIONS_CONTRACT_ID` is a well-formed contract address (56 characters, starts with `C`) and is recorded against the selected network.
5. The deployed contract's on-chain network identity (the network passphrase the contract was deployed under) matches the selected network.
6. Every role key matches the selected network's environment in the key inventory, and no two roles share a key (see [production validation rules](#production-validation-rules)).
=======

### `HORIZON_URL`
- Owner: backend, deployment tooling
- Required: yes
- Format: valid HTTPS URL
- Secret: no
- Description: Horizon REST API endpoint for the chosen network.
- Example (testnet): `HORIZON_URL=https://horizon-testnet.stellar.org`
- Example (mainnet): `HORIZON_URL=https://horizon.stellar.org`

### `SOROBAN_RPC_URL`
- Owner: backend, deployment tooling
- Required: yes
- Format: valid HTTPS URL
- Secret: no
- Description: Soroban RPC endpoint used to simulate and submit contract transactions.
- Example (testnet): `SOROBAN_RPC_URL=https://soroban-testnet.stellar.org`
- Example (mainnet): `SOROBAN_RPC_URL=https://mainnet.sorobanrpc.com`

### `STELLAR_NETWORK_PASSPHRASE`
- Owner: backend, deployment tooling
- Required: yes
- Format: non-empty string
- Secret: no
- Description: Network passphrase included in every transaction envelope. Must exactly match the target network.
- Example (testnet): `STELLAR_NETWORK_PASSPHRASE=Test SDF Network ; September 2015`
- Example (mainnet): `STELLAR_NETWORK_PASSPHRASE=Public Global Stellar Network ; September 2015`

### `HORIZON_TIMEOUT_MS`
- Owner: backend
- Required: no
- Default: `10000`
- Format: positive integer (milliseconds)
- Secret: no
- Description: Per-request timeout applied to every Horizon HTTP call. Prevents workers from blocking indefinitely on a slow or unresponsive Horizon endpoint. Exceeding the timeout aborts the request and surfaces a classified `timeout` error.
- Example: `HORIZON_TIMEOUT_MS=10000`

### `SOROBAN_RPC_TIMEOUT_MS`
- Owner: backend
- Required: no
- Default: `15000`
- Format: positive integer (milliseconds)
- Secret: no
- Description: Per-request timeout applied to every Soroban RPC call (simulation, submission, and status polling). Exceeding the timeout aborts the request and surfaces a classified `timeout` error.
- Example: `SOROBAN_RPC_TIMEOUT_MS=15000`

### `SOROBAN_RPC_MAX_RETRIES`
- Owner: backend
- Required: no
- Default: `3`
- Format: non-negative integer
- Secret: no
- Description: Maximum number of retries for Soroban RPC calls. Only idempotent, read-only operations (e.g. `simulateTransaction`, `getTransaction`) are retried. Transaction submission is never retried automatically — a submission that times out is reported as `indeterminate` so callers can reconcile via transaction hash instead of risking a duplicate submission. When retries are exhausted the call fails with a classified error and a structured correlation identifier.
- Example: `SOROBAN_RPC_MAX_RETRIES=3`

### `SOROBAN_RPC_RETRY_BASE_DELAY_MS`
- Owner: backend
- Required: no
- Default: `250`
- Format: positive integer (milliseconds)
- Secret: no
- Description: Base delay for exponential backoff between Soroban RPC retries. The delay for attempt *n* is `SOROBAN_RPC_RETRY_BASE_DELAY_MS * 2^(n-1)`, capped by `SOROBAN_RPC_RETRY_MAX_DELAY_MS`.
- Example: `SOROBAN_RPC_RETRY_BASE_DELAY_MS=250`

### `SOROBAN_RPC_RETRY_MAX_DELAY_MS`
- Owner: backend
- Required: no
- Default: `4000`
- Format: positive integer (milliseconds)
- Secret: no
- Description: Upper bound on the backoff delay between Soroban RPC retries.
- Example: `SOROBAN_RPC_RETRY_MAX_DELAY_MS=4000`

---

## Contract

### `VACCINATIONS_CONTRACT_ID`
- Owner: backend, deployment tooling
- Required: yes
- Format: 56-character Stellar contract address (starts with `C`)
- Secret: no
- Description: Deployed address of the VacciChain Soroban contract. Obtained from `make deploy` in the `contracts/` directory. The ID is network-specific — a contract deployed on `testnet` does not exist on `mainnet`. The tooling rejects a contract ID that does not belong to the explicitly selected `STELLAR_NETWORK`.
- Example: `VACCINATIONS_CONTRACT_ID=CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`

### `CONTRACT_ARTIFACT_HASH`
- Owner: deployment tooling / smoke tests
- Required: yes for deployment and smoke tests
- Format: 64-character lowercase hex string (SHA-256 of the compiled Wasm artifact)
- Secret: no
- Description: Hash of the Wasm artifact that was deployed. `make deploy` records the hash of the uploaded artifact; smoke tests recompute the hash of the local build and compare it against this value to confirm the deployed contract matches the expected artifact. A mismatch fails the smoke test.
- Example: `CONTRACT_ARTIFACT_HASH=9f2c1e7b4a6d8c0e5f3b1a2d4c6e8f0a1b3c5d7e9f1a3b5c7d9e1f3a5b7c9d1e`

---

## Backend auth

### `ADMIN_SECRET_KEY`
- Owner: backend
- Required: yes
- Format: 56-character Stellar secret key (starts with `S`)
- Secret: **yes** — never commit; example files must leave this empty or use a placeholder
- Description: Secret key of the account used to sign admin-level contract invocations (e.g. `add_issuer`, `revoke_issuer`). Keep this secret — never commit it.
- Example: `ADMIN_SECRET_KEY=SCZANGBA5RLMPI7JMTP2UOF4BIZX4ICOAP7MWKPKZUEZFEKNUMBMFTA`
- Description: Secret key of the account used to sign admin-level contract invocations (e.g. `add_issuer`, `revoke_issuer`). Keep this secret — never commit it. Must be a dedicated admin key, distinct from `SEP10_SERVER_KEY` and `ISSUER_SECRET_KEY`, and must belong to the environment selected by `STELLAR_NETWORK`. In production it must be held by a non-`env-secret` custody method.
- Example: `ADMIN_SECRET_KEY=<admin secret key>`

### `ADMIN_PUBLIC_KEY`
- Owner: backend
- Required: yes
- Format: 56-character Stellar public key (starts with `G`)
- Secret: no
- Description: Public key corresponding to `ADMIN_SECRET_KEY`. Used by the auth route to assign the `issuer` role when the admin wallet authenticates via SEP-10.
- Example: `ADMIN_PUBLIC_KEY=<admin public key>`

### `SEP10_SERVER_KEY`
- Owner: backend
- Required: yes
- Format: 56-character Stellar secret key (starts with `S`)
- Secret: **yes** — never commit; must differ from `ADMIN_SECRET_KEY`
- Description: Secret key used to sign SEP-10 challenge transactions. Should be a dedicated key, separate from `ADMIN_SECRET_KEY`.
- Example: `SEP10_SERVER_KEY=SBPOVRCGGG65T7FQBV5KCBZ7HNZSZQZQZQZQZQZQZQZQZQZQZQZQZQZ`
- Description: Secret key used to sign SEP-10 challenge transactions. Must be a dedicated key, separate from `ADMIN_SECRET_KEY` and `ISSUER_SECRET_KEY`, and must belong to the environment selected by `STELLAR_NETWORK`. Its account must not carry signer privileges beyond signing SEP-10 challenges.
- Example: `SEP10_SERVER_KEY=<sep10 server secret key>`

### `ISSUER_SECRET_KEY`
- Owner: backend
- Required: yes
- Format: 56-character Stellar secret key (starts with `S`)
- Secret: **yes** — never commit; must differ from `ADMIN_SECRET_KEY`
- Description: Secret key used to sign vaccination minting and revocation transactions submitted to the contract. Must correspond to an address authorized as an issuer on-chain.
- Example: `ISSUER_SECRET_KEY=SCZANGBA5RLMPI7JMTP2UOF4BIZX4ICOAP7MWKPKZUEZFEKNUMBMFTA`
- Description: Secret key used to sign vaccination minting and revocation transactions submitted to the contract. Must correspond to an address authorized as an issuer on-chain, must be distinct from the admin and SEP-10 keys, and must belong to the environment selected by `STELLAR_NETWORK`. In production its account must not carry admin-level signer privileges.
- Example: `ISSUER_SECRET_KEY=<issuer secret key>`

### `JWT_SECRET`
- Owner: backend
- Required: yes
- Format: non-empty string; minimum 32 characters recommended
- Secret: **yes** — never commit; example files must use a placeholder such as `change-me`
- Description: Secret used to sign and verify JWTs issued after SEP-10 authentication. Rotate this to invalidate all active sessions.
- Example: `JWT_SECRET=change-me-to-a-long-random-string-in-production`

---

## Backend server

### `ALLOWED_ORIGINS`
- Required: yes in production (no default is applied when `NODE_ENV=production`); no in development
- Default (development only): `http://localhost:3000`
- Format: comma-separated list of explicit origins, each a scheme + host + optional port (e.g. `https://app.vaccichain.example,https://admin.vaccichain.example`). No path, query, fragment, or trailing slash.
- Description: Browser origins permitted to make cross-origin requests to the backend. Every entry is validated at startup: malformed entries, non-`http(s)` schemes, and wildcard entries (`*`, `https://*.example.com`) are rejected and the process exits with code `1` before the port is bound.
- Credentialed access rule: the backend sends `Access-Control-Allow-Credentials: true` for allowlisted origins. A wildcard origin (`*`) is therefore **never** accepted — neither alone nor combined with credentials — and startup fails if one is present. Requests from origins not in the list receive no `Access-Control-Allow-Origin` header and are denied by the browser.
- Production rule: in production the allowlist must be explicit and non-empty; omitting `ALLOWED_ORIGINS` is a startup error rather than a fallback to localhost.
- Example: `ALLOWED_ORIGINS=https://app.vaccichain.example,https://admin.vaccichain.example`

### `PORT`
- Owner: backend
- Required: no
- Default: `4000`
- Format: positive integer
- Secret: no
- Description: TCP port the Express backend listens on.
- Example: `PORT=4000`

### `TRUST_PROXY`
- Owner: backend
- Required: no
- Default: `false`
- Allowed values: `false` | `true` | `loopback` | `linklocal` | `uniquelocal` | a comma-separated list of IP addresses/CIDR ranges | a non-negative integer (number of trusted hops)
- Secret: no
- Description: Value passed to Express `app.set('trust proxy', ...)`. Controls how the client IP is derived from `X-Forwarded-For` / `X-Real-IP`. Must match the deployed load-balancer topology: set `false` when the backend is directly exposed, `1` (or the LB's CIDR) when exactly one trusted proxy sits in front, and so on. When unset or `false`, forwarded headers are ignored and the socket address is used, preventing spoofed headers from bypassing rate limits or corrupting audit attribution.
- Example (single load balancer): `TRUST_PROXY=1`
- Example (known proxy range): `TRUST_PROXY=10.0.0.0/8,192.168.1.10`

> **Note:** `TRUST_PROXY` is documented once, here. The rate-limiting section below refers back to this entry rather than redefining it.

---

## Encryption in transit (TLS)

All production traffic paths — browser → edge/load balancer, edge → backend, backend → analytics, backend → PostgreSQL/Redis, and backend → Stellar Horizon / Soroban RPC / alert webhooks — must use TLS. The termination boundaries and the validated traffic paths are documented in `docs/tls.md`.

### `TLS_ENFORCE`
- Required: no
- Default: `true` when `NODE_ENV=production`, `false` otherwise
- Format: boolean (`true` | `false`)
- Description: When enabled, the backend rejects plaintext (`http://`) requests with `403` and requires `X-Forwarded-Proto: https` from a trusted proxy (see `TRUST_PROXY`). In production this value is forced to `true` at startup and cannot be turned off by environment configuration.
- Example: `TLS_ENFORCE=true`

### `TLS_CA_BUNDLE_PATH`
- Required: no
- Default: unset (system trust store)
- Format: file path to a PEM bundle
- Description: Additional CA certificates trusted for outbound TLS connections (e.g. an internal CA used by the analytics service or the PostgreSQL server). The bundle is loaded at startup; an unreadable or malformed bundle aborts startup.
- Example: `TLS_CA_BUNDLE_PATH=/etc/ssl/certs/internal-ca.pem`

### `TLS_MIN_VERSION`
- Required: no
- Default: `TLSv1.2`
- Allowed values: `TLSv1.2` | `TLSv1.3`
- Description: Minimum TLS protocol version accepted for inbound and outbound connections. Values below `TLSv1.2` are rejected at startup.
- Example: `TLS_MIN_VERSION=TLSv1.2`

### Certificate validation

Outbound TLS connections (Horizon, Soroban RPC, webhooks, PostgreSQL, Redis, analytics) always verify the peer certificate chain and hostname. There is **no** runtime environment variable to disable certificate validation: `NODE_TLS_REJECT_UNAUTHORIZED=0`, `TLS_INSECURE`, `TLS_SKIP_VERIFY`, and similar flags are ignored, and the backend refuses to start if `NODE_TLS_REJECT_UNAUTHORIZED` is set to `0` in production. Local development against self-signed endpoints must use `TLS_CA_BUNDLE_PATH` instead.

---

## Event index persistence

The backend maintains a local event index (SQLite by default) of on-chain vaccination events. The persistence strategy is documented in `docs/persistence-strategy.md`; the variables below select and tune it.

For operational procedures — measuring indexer lag, understanding checkpoints, replaying events, duplicate handling, and repairing the index after an RPC or database outage — see [`docs/indexer-consistency-recovery.md`](indexer-consistency-recovery.md).

### `DATABASE_PATH`
- Owner: backend
- Required: no
- Default: `/data/vaccichain.db`
- Format: file path; the parent directory must be writable
- Secret: no
- Description: Path to the SQLite database file used for the event index. Ignored when `DATABASE_URL` is set.
- Example: `DATABASE_PATH=/data/vaccichain.db`

### `DATABASE_URL`
- Owner: backend
- Required: no
- Default: unset (SQLite via `DATABASE_PATH`)
- Format: PostgreSQL connection URL (`postgres://user:pass@host:5432/db`)
- Secret: **yes** — contains database credentials; never commit a real value
- Description: When set, the event index uses the multi-writer PostgreSQL backend instead of SQLite. Required when running more than one backend task against a shared index. See `docs/persistence-strategy.md` for the load and failure analysis and the migration procedure.
- Example: `DATABASE_URL=postgres://vaccichain:secret@db:5432/vaccichain`

### `DATABASE_POOL_SIZE`
- Owner: backend
- Required: no
- Default: `10`
- Format: positive integer
- Secret: no
- Description: Maximum number of pooled connections per backend task when `DATABASE_URL` is set. Size so that `DATABASE_POOL_SIZE × backend task count` stays below the database's `max_connections`.
- Example: `DATABASE_POOL_SIZE=10`

### `DATABASE_BUSY_TIMEOUT_MS`
- Owner: backend
- Required: no
- Default: `5000`
- Format: positive integer (milliseconds)
- Secret: no
- Description: SQLite busy timeout applied to the event index connection. Longer values reduce `SQLITE_BUSY` errors under write contention at the cost of latency.
- Example: `DATABASE_BUSY_TIMEOUT_MS=5000`

### `DATABASE_BACKUP_PATH`
- Owner: backend
- Required: no
- Default: unset (scheduled backups disabled)
- Format: directory path; must be writable
- Secret: no
- Description: Directory where periodic event index backups are written. Backups use SQLite's online backup API (or `pg_dump` for PostgreSQL) and are safe to take while the service is running.
- Example: `DATABASE_BACKUP_PATH=/var/backups/vaccichain`

### `DATABASE_BACKUP_INTERVAL_MINUTES`
- Owner: backend
- Required: no
- Default: `60`
- Format: positive integer
- Secret: no
- Description: How often the event index backup job runs. Only used when `DATABASE_BACKUP_PATH` is set.
- Example: `DATABASE_BACKUP_INTERVAL_MINUTES=60`

---

## Public verification limits

Public verification endpoints (`GET /verify/:wallet`, batch verification) are bounded to protect memory, CPU, and response bandwidth.

### `VERIFY_MAX_RECORDS`
- Owner: backend
- Required: no
- Default: `100`
- Format: positive integer
- Secret: no
- Description: Maximum number of vaccination records returned in a single public record response. When a wallet has more records, the response is truncated and includes pagination metadata (`total`, `returned`, `truncated`, `nextCursor`). Clients page through the remainder with the `cursor` query parameter.
- Example: `VERIFY_MAX_RECORDS=100`

### `VERIFY_MAX_BATCH_SIZE`
- Owner: backend
- Required: no
- Default: `50`
- Format: positive integer
- Secret: no
- Description: Maximum number of wallets accepted in a single batch verification request. Requests above this limit are rejected with HTTP 413 before any lookup work is performed.
- Example: `VERIFY_MAX_BATCH_SIZE=50`

### `VERIFY_MAX_PAGE_SIZE`
- Owner: backend
- Required: no
- Default: `100`
- Format: positive integer
- Secret: no
- Description: Upper bound for the `limit` query parameter on paginated public verification responses. Values above this are clamped to the maximum.
- Example: `VERIFY_MAX_PAGE_SIZE=100`

---

## Batch verification

Controls the size and parallelism of batch verification requests (`POST /verify/batch`). Both values are bounded so a single request cannot overwhelm the backend, the Soroban RPC provider, or the Python worker pool.

### `BATCH_MAX_SIZE`
- Owner: backend
- Required: no
- Default: `100`
- Format: integer
- Allowed range: `1`–`1000` (values outside the range are rejected at startup)
- Secret: no
- Description: Maximum number of items accepted in a single batch verification request. Requests exceeding this limit are rejected with `400` and a structured error; they are not silently truncated.
- Example: `BATCH_MAX_SIZE=100`

### `BATCH_CONCURRENCY`
- Owner: backend
- Required: no
- Default: `5`
- Format: integer
- Allowed range: `1`–`32` (values outside the range are rejected at startup)
- Secret: no
- Description: Maximum number of batch items verified in parallel. Items beyond this are queued. Partial failures are reported per item in the response (`{ index, status, error }`) rather than failing the whole batch.
- Tuning guidance:
  - Keep `BATCH_CONCURRENCY` well below the RPC provider's per-second rate limit.
  - For rate-limited or shared RPC endpoints use `2`–`4`.
  - Do not raise above `16` without load testing — latency degrades and RPC throttling errors increase.
- Example: `BATCH_CONCURRENCY=5`

---

## Rate limiting

Sensitive operations are rate limited per client identity. The client identity is derived from the request using the trusted-proxy configuration below — forwarding headers (`X-Forwarded-For`, `X-Real-IP`) are only honoured when the immediate peer is a trusted proxy, so spoofed headers from untrusted clients are ignored.

> `TRUST_PROXY` is documented once, in the [Backend server](#trust_proxy) section. Its owner, default, allowed values, and secret classification are defined there.

### `RATE_LIMIT_SEP10`
- Owner: backend
- Required: no
- Default: `10`
- Format: positive integer
- Secret: no
- Description: Maximum SEP-10 challenge requests per client per minute. Protects the challenge endpoint from enumeration and DoS.
- Example: `RATE_LIMIT_SEP10=10`

### `RATE_LIMIT_VERIFY`
- Owner: backend
- Required: no
- Default: `60`
- Format: positive integer
- Secret: no
- Description: Maximum public verification requests (`GET /verify/:wallet`) per client per minute.
- Example: `RATE_LIMIT_VERIFY=60`

### `RATE_LIMIT_ONBOARDING`
- Owner: backend
- Required: no
- Default: `20`
- Format: positive integer
- Secret: no
- Description: Maximum onboarding requests per client per minute.
- Example: `RATE_LIMIT_ONBOARDING=20`

### `RATE_LIMIT_BATCH_VERIFY`
- Owner: backend
- Required: no
- Default: `10`
- Format: positive integer
- Secret: no
- Description: Maximum batch verification requests per client per minute. Batch endpoints are weighted by batch size where applicable.
- Example: `RATE_LIMIT_BATCH_VERIFY=10`

### `RATE_LIMIT_WINDOW_MS`
- Owner: backend
- Required: no
- Default: `60000`
- Format: positive integer (milliseconds)
- Secret: no
- Description: Length of the rate-limit window. All per-operation limits above are expressed per this window.
- Example: `RATE_LIMIT_WINDOW_MS=60000`

### `RATE_LIMIT_STORE`
- Owner: backend
- Required: no
- Default: `memory`
- Allowed values: `memory` | `redis`
- Secret: no
- Description: Backing store for rate-limit counters. Use `memory` for single-instance deployments. Use `redis` when running multiple backend replicas behind a load balancer so limits are enforced across the whole deployment rather than per instance.
- Example: `RATE_LIMIT_STORE=redis`

### `REDIS_URL`
- Owner: backend
- Required: when `RATE_LIMIT_STORE=redis`
- Format: valid Redis URL (`redis://` or `rediss://`)
- Secret: **yes** when it embeds a password; never commit a real value
- Description: Connection string for the shared rate-limit store. All replicas must point at the same Redis instance.
- Example: `REDIS_URL=redis://redis:6379/0`

### Rate-limit response headers

Every rate-limited response includes standard metadata so clients can back off correctly:

- `RateLimit-Limit` — the configured maximum for the operation in the current window.
- `RateLimit-Remaining` — requests remaining in the current window.
- `RateLimit-Reset` — seconds until the window resets.
- `Retry-After` — seconds to wait before retrying; present on `429 Too Many Requests` responses.

A throttled request returns HTTP `429` with a JSON body of the form `{ "error": "rate_limited", "retryAfter": <seconds> }`.

### Distributed deployment guidance

- Set `TRUST_PROXY` to the exact proxy hops or CIDRs in front of the backend. Never set `TRUST_PROXY=true` on an internet-facing instance without a proxy — it allows clients to spoof their identity via `X-Forwarded-For`.
- When running more than one backend replica, set `RATE_LIMIT_STORE=redis` and a shared `REDIS_URL` so counters are consistent across instances. With `memory`, each replica enforces its own limit, effectively multiplying the allowed rate by the replica count.
- Ensure load balancers preserve the original client address (or append to `X-Forwarded-For`) and that the trusted-proxy list matches the load balancer's egress addresses.

---

## Audit log

### `AUDIT_LOG_PATH`
- Owner: backend
- Required: no
- Default: `./audit.log` (relative to the backend working directory)
- Format: valid file path; the parent directory must be writable
- Secret: no
- Description: Path to the append-only NDJSON audit log file. Each line is a JSON object with `timestamp`, `requestId`, `actor`, `action`, `target`, `result`, and `meta`. Mint, revoke, consent, and administrative changes are always recorded. Never deleted or updated — only appended.
- Example: `AUDIT_LOG_PATH=/var/log/vaccichain/audit.log`

### `AUDIT_LOG_MAX_BYTES`
- Owner: backend
- Required: no
- Default: `10485760` (10 MiB)
- Format: positive integer (bytes)
- Secret: no
- Description: Size at which the current audit log file is rotated. On rotation the active file is renamed with a timestamp suffix and a new file is opened; rotation is atomic with respect to appends.
- Example: `AUDIT_LOG_MAX_BYTES=10485760`

### `AUDIT_LOG_MAX_FILES`
- Owner: backend
- Required: no
- Default: `10`
- Format: positive integer
- Secret: no
- Description: Number of rotated audit log files retained. Older files are deleted once this count is exceeded. Set `0` to retain rotated files indefinitely (not recommended in production).
- Example: `AUDIT_LOG_MAX_FILES=10`

### `AUDIT_LOG_RETENTION_DAYS`
- Owner: backend
- Required: no
- Default: `90`
- Format: positive integer
- Secret: no
- Description: Maximum age (in days) of rotated audit log files. Files older than this are removed by the retention job regardless of `AUDIT_LOG_MAX_FILES`. Set `0` to disable age-based retention.
- Example: `AUDIT_LOG_RETENTION_DAYS=90`

### `AUDIT_LOG_INTEGRITY_KEY`
- Owner: backend
- Required: no
- Default: unset (hash chaining only)
- Format: non-empty string; minimum 32 characters recommended
- Secret: **yes** — never commit; example files must use a placeholder
- Description: Secret used to compute the HMAC that chains each audit entry to its predecessor, making the log tamper-evident. When unset, entries are still hash-chained but the chain cannot be authenticated. Rotate only together with a documented re-seal procedure (see `docs/audit-log.md`).
- Example: `AUDIT_LOG_INTEGRITY_KEY=change-me-to-a-long-random-string`

### `AUDIT_LOG_VERIFY_ON_START`
- Owner: backend
- Required: no
- Default: `true`
- Format: boolean (`true` | `false`)
- Secret: no
- Description: When enabled, the backend verifies the integrity chain of the active and rotated audit logs at startup and logs a warning (or fails fast, per `AUDIT_LOG_FAIL_ON_INTEGRITY_ERROR`) if a break is detected.
- Example: `AUDIT_LOG_VERIFY_ON_START=true`

### `AUDIT_LOG_FAIL_ON_INTEGRITY_ERROR`
- Owner: backend
- Required: no
- Default: `false`
- Format: boolean (`true` | `false`)
- Secret: no
- Description: When `true`, an integrity verification failure at startup aborts the boot instead of logging a warning. Recommended for production deployments with strict audit requirements.
- Example: `AUDIT_LOG_FAIL_ON_INTEGRITY_ERROR=true`

### `AUDIT_LOG_FAILURE_MODE`
- Owner: backend
- Required: no
- Default: `fail-closed`
- Allowed values: `fail-closed` | `fail-open`
- Secret: no
- Description: Behaviour when an audit entry cannot be written (e.g. disk full, permission error). `fail-closed` rejects the originating mint/revoke/consent/admin request so no action goes unrecorded; `fail-open` allows the action and emits a high-severity alert. `fail-closed` is required for production.
- Example: `AUDIT_LOG_FAILURE_MODE=fail-closed`

---

## Data retention and purge

Retention is enforced by scheduled purge jobs. Each data class has its own retention window; audit and recovery records are protected from deletion.

### `RETENTION_AUDIT_LOG_DAYS`
- Owner: backend
- Required: no
- Default: `365`
- Format: positive integer (days)
- Secret: no
- Description: Retention window for audit log records. Audit records within this window are never purged. Records older than this window may be archived, but the append-only audit log file itself is never truncated in place — see `AUDIT_LOG_PATH`.
- Example: `RETENTION_AUDIT_LOG_DAYS=365`

### `RETENTION_INDEXED_RECORDS_DAYS`
- Owner: backend
- Required: no
- Default: `180`
- Format: positive integer (days)
- Secret: no
- Description: Retention window for off-chain indexed records (e.g. cached vaccination events). Records older than this window are eligible for purge. On-chain data is unaffected.
- Example: `RETENTION_INDEXED_RECORDS_DAYS=180`

### `RETENTION_OPERATIONAL_DATA_DAYS`
- Owner: backend
- Required: no
- Default: `30`
- Format: positive integer (days)
- Secret: no
- Description: Retention window for operational data such as request logs, metrics snapshots, and transient job state. Purely diagnostic — safe to purge aggressively.
- Example: `RETENTION_OPERATIONAL_DATA_DAYS=30`

### `RETENTION_PURGE_SCHEDULE_MINUTES`
- Owner: backend
- Required: no
- Default: `1440` (once per day)
- Format: positive integer (minutes)
- Secret: no
- Description: How often the retention purge job runs. The job deletes only records past their class-specific retention window and skips any record flagged as required for audit or recovery.
- Example: `RETENTION_PURGE_SCHEDULE_MINUTES=1440`

### `RETENTION_PURGE_BATCH_SIZE`
- Owner: backend
- Required: no
- Default: `500`
- Format: positive integer
- Secret: no
- Description: Maximum number of records deleted per batch within a single purge run. Bounds lock time and memory use on large purges.
- Example: `RETENTION_PURGE_BATCH_SIZE=500`

### `RETENTION_DRY_RUN`
- Owner: backend
- Required: no
- Default: `false`
- Format: boolean (`true` | `false`)
- Secret: no
- Description: When `true`, the purge job logs what it would delete without deleting anything. Use to validate retention settings before enabling automated deletion.
- Example: `RETENTION_DRY_RUN=false`

---

## Python analytics service

### `ANALYTICS_PORT`
- Owner: analytics service
- Required: no
- Default: `8001`
- Format: positive integer
- Secret: no
- Description: TCP port the FastAPI analytics service listens on.
- Example: `ANALYTICS_PORT=8001`

### `BACKEND_URL`
- Owner: analytics service
- Required: no (set automatically by Docker Compose)
- Default: `http://backend:4000`
- Format: valid HTTP/HTTPS URL, no trailing slash
- Secret: no
- Description: Base URL the analytics service uses to call the backend API. When running outside Docker, point this at the backend host.
- Description: Base URL the analytics service uses to call the backend API. When running outside Docker, point this at the backend host. In production this must be an `https://` URL; the analytics service verifies the backend certificate and refuses plaintext connections when `TLS_ENFORCE=true`.
- Example: `BACKEND_URL=http://localhost:4000`
- Example (production): `BACKEND_URL=https://backend.internal.vaccichain.example`

---

## Anomaly detection

The Python analytics service runs a periodic job that flags issuers whose mint volume exceeds a configurable threshold and dispatches alerts via webhook.

### `ANOMALY_THRESHOLD`
- Owner: analytics service
- Required: no
- Default: `50`
- Format: positive integer
- Secret: no
- Description: Number of mints above which an issuer is considered anomalous. The check compares each issuer's total lifetime mint count against this value. Lower values increase sensitivity (more alerts); higher values reduce noise. Start with the default and adjust based on your expected issuer volume.
- Environment scope: this is the **default** threshold. It can be overridden per environment (see `ANOMALY_THRESHOLD_<ENVIRONMENT>` below) so testnet, staging, and production can each run with their own sensitivity without editing code or redeploying.
- Tuning guidance:
  - Testnet / development: set low (e.g. `5`) to exercise the alert path without real data.
  - Production: baseline from 2–4 weeks of normal issuer activity, then set to ~2× the 99th-percentile daily volume per issuer.
- Example: `ANOMALY_THRESHOLD=50`

### `ANOMALY_ENVIRONMENT`
- Required: no
- Default: `development`
- Allowed values: `development` | `staging` | `production` (any lowercase identifier is accepted)
- Description: Name of the current environment. Used to select the environment-specific threshold override (`ANOMALY_THRESHOLD_<ENVIRONMENT>`) and recorded on every anomaly alert and review audit entry so reviewers can tell which environment an alert came from.
- Example: `ANOMALY_ENVIRONMENT=production`

### `ANOMALY_THRESHOLD_<ENVIRONMENT>`
- Required: no
- Default: unset (falls back to `ANOMALY_THRESHOLD`)
- Format: positive integer
- Description: Per-environment override of `ANOMALY_THRESHOLD`. The variable name is the uppercase form of `ANOMALY_ENVIRONMENT` with non-alphanumeric characters replaced by `_`, e.g. `ANOMALY_THRESHOLD_PRODUCTION`, `ANOMALY_THRESHOLD_STAGING`, `ANOMALY_THRESHOLD_DEVELOPMENT`. When set, it takes precedence over `ANOMALY_THRESHOLD` for that environment only.
- Tuning guidance:
  - Keep production thresholds conservative — a legitimate high-volume issuer should never be penalised automatically; alerts are routed to human review, not to automatic action.
  - Use a low override in development/staging to exercise the review workflow end to end.
- Example: `ANOMALY_THRESHOLD_PRODUCTION=250`

### `ANOMALY_REVIEW_ENABLED`
- Required: no
- Default: `true`
- Format: boolean (`true` | `false`)
- Description: Enables the human review workflow for anomaly alerts. When enabled, each alert is created with a review status of `pending` and can be dismissed or escalated by a reviewer; both actions are written to the audit log. When disabled, alerts are dispatched as before with no review tracking.
- Example: `ANOMALY_REVIEW_ENABLED=true`

### `ANOMALY_EVIDENCE_MAX_RECORDS`
- Required: no
- Default: `10`
- Format: positive integer (bounded, maximum `100`)
- Description: Maximum number of supporting records included in an alert's evidence summary. Evidence is bounded so payloads stay small and never expose more than the minimum needed to triage. Values above `100` are clamped to `100`.
- Example: `ANOMALY_EVIDENCE_MAX_RECORDS=10`

### `ANOMALY_EVIDENCE_INCLUDE_WALLETS`
- Required: no
- Default: `false`
- Format: boolean (`true` | `false`)
- Description: Controls whether the evidence summary includes wallet addresses. When `false` (the default), evidence contains only aggregate counts, time buckets, and truncated issuer identifiers — no per-recipient data. Enable only where reviewers are authorised to see recipient identifiers.
- Example: `ANOMALY_EVIDENCE_INCLUDE_WALLETS=false`

### `ANOMALY_REVIEW_SLA_HOURS`
- Required: no
- Default: `24`
- Format: positive integer (hours)
- Description: Target time for a reviewer to dismiss or escalate a `pending` alert. Alerts that remain pending beyond this window are flagged as overdue in the review queue and in the next scheduled alert digest. Does not change the alert itself or apply any automatic penalty.
- Example: `ANOMALY_REVIEW_SLA_HOURS=24`

### `ANOMALY_SCHEDULE_MINUTES`
- Owner: analytics service
- Required: no
- Default: `15`
- Format: positive integer
- Secret: no
- Description: How often (in minutes) the anomaly detection job runs. The scheduler uses APScheduler with an interval trigger. Shorter intervals catch anomalies faster but increase backend load; longer intervals reduce load but delay detection.
- Tuning guidance:
  - For near-real-time alerting use `5`.
  - For low-traffic deployments `30` or `60` is sufficient.
  - Do not set below `1` — the job itself takes a few seconds.
- Example: `ANOMALY_SCHEDULE_MINUTES=15`

---

## Webhook alerts

When an anomaly is detected the service POSTs a JSON payload to `ALERT_WEBHOOK_URL`. Three payload formats are supported, selected by `ALERT_WEBHOOK_TYPE`.

### `ALERT_WEBHOOK_URL`
- Owner: analytics service
- Required: no (alerts are silently skipped when unset)
- Format: valid HTTPS URL
- Secret: **yes** — webhook URLs embed a bearer token (e.g. Slack incoming-webhook URLs); never commit a real value
- Description: Endpoint that receives alert POSTs. Must accept `application/json`. Leave empty to disable alerting.
- Slack example URL format: `https://hooks.slack.com/services/<TEAM_ID>/<CHANNEL_ID>/<TOKEN>` (obtain from your Slack app's Incoming Webhooks page)
- Example: `ALERT_WEBHOOK_URL=https://your-webhook-endpoint.example.com/alert`

### `ALERT_WEBHOOK_TYPE`
- Owner: analytics service
- Required: no
- Default: `slack`
- Allowed values: `slack` | `pagerduty` | `email`
- Secret: no
- Description: Controls the JSON payload shape sent to `ALERT_WEBHOOK_URL`.
- Example: `ALERT_WEBHOOK_TYPE=slack`

### `PAGERDUTY_ROUTING_KEY`
- Owner: analytics service
- Required: when `ALERT_WEBHOOK_TYPE=pagerduty`
- Format: 32-character hex string
- Secret: **yes** — never commit; example files must leave this empty
- Description: PagerDuty Events API v2 integration key. Obtain from your PagerDuty service's "Integrations" tab. Set `ALERT_WEBHOOK_URL` to `https://events.pagerduty.com/v2/enqueue`.
- Example: `PAGERDUTY_ROUTING_KEY=abc123def456abc123def456abc123de`

### `ALERT_EMAIL_TO`
- Owner: analytics service
- Required: when `ALERT_WEBHOOK_TYPE=email`
- Format: valid email address
- Secret: no
- Description: Recipient address for email alerts. Your `ALERT_WEBHOOK_URL` must point to an HTTP-to-email relay (e.g. a custom endpoint or a service like Mailgun/SendGrid webhooks).
- Example: `ALERT_EMAIL_TO=ops@example.com`

---

### Alert payload formats

**Slack** (`ALERT_WEBHOOK_TYPE=slack`)

```json
{
  "text": "[VacciChain] Anomaly detected — issuer: GABC..., type: high_mint_volume, record_count: 73, timestamp: 2025-01-15T10:30:00+00:00",
  "review": {
    "status": "pending",
    "environment": "production",
    "threshold": 50,
    "evidence": {
      "record_count": 73,
      "window_start": "2025-01-15T09:30:00+00:00",
      "window_end": "2025-01-15T10:30:00+00:00",
      "sample_records": 10,
      "truncated": true
    }
  }
}
```

Every alert carries a bounded, privacy-safe `evidence` summary (aggregate counts and time bounds only; wallet addresses are omitted unless `ANOMALY_EVIDENCE_INCLUDE_WALLETS=true`) and a `review.status` of `pending`, `dismissed`, or `escalated`. Alerts never trigger an automatic penalty against the issuer — a human reviewer decides.

**PagerDuty** (`ALERT_WEBHOOK_TYPE=pagerduty`)

```json
{
  "routing_key": "<PAGERDUTY_ROUTING_KEY>",
  "event_action": "trigger",
  "payload": {
    "summary": "[VacciChain] Anomaly detected — issuer: GABC..., type: high_mint_volume, record_count: 73, timestamp: 2025-01-15T10:30:00+00:00",
    "severity": "warning",
    "source": "vaccichain-analytics",
    "custom_details": {
      "issuer": "GABC...",
      "record_count": 73,
      "timestamp": "2025-01-15T10:30:00+00:00"
    }
  }
}
```

**Email relay** (`ALERT_WEBHOOK_TYPE=email`)

```json
{
  "to": "<ALERT_EMAIL_TO>",
  "subject": "VacciChain Anomaly Alert",
  "body": "[VacciChain] Anomaly detected — issuer: GABC..., type: high_mint_volume, record_count: 73, timestamp: 2025-01-15T10:30:00+00:00"
}
```

---

### Testing alerts in a non-production environment

1. **Use a low threshold** — set `ANOMALY_THRESHOLD=1` so any issuer with more than one mint triggers an alert.

2. **Use a short schedule** — set `ANOMALY_SCHEDULE_MINUTES=1` so you don't wait long.

3. **Slack**: create a free Slack app, add an Incoming Webhook, and paste the URL into `ALERT_WEBHOOK_URL`. Set `ALERT_WEBHOOK_TYPE=slack`.

4. **PagerDuty**: create a free developer account, add a service with the "Events API v2" integration, copy the routing key, and set `ALERT_WEBHOOK_URL=https://events.pagerduty.com/v2/enqueue`.

5. **Local HTTP sink**: run a simple listener (e.g. `python3 -m http.server 9999` or [webhook.site](https://webhook.site)) and point `ALERT_WEBHOOK_URL` at it to inspect raw payloads without sending real notifications.

6. **Trigger manually**: call `GET /analytics/anomalies` on the analytics service — the scheduler calls the same function, so the response confirms what would be flagged.

7. **Exercise the review workflow** — set `ANOMALY_ENVIRONMENT=development` and `ANOMALY_THRESHOLD_DEVELOPMENT=1`, then dismiss or escalate the resulting alert. Confirm both the alert's `review.status` change and the corresponding audit log entry.

---

## Anomaly review workflow

Anomaly alerts are advisory. A flagged issuer is **never** penalised automatically; the alert enters a human review queue with status `pending` and a reviewer either dismisses it (legitimate high-volume issuer) or escalates it (suspected abuse). Both decisions are appended to the audit log (`AUDIT_LOG_PATH`) with the actor, alert identifier, environment, threshold in effect, and the bounded evidence summary.

- **Thresholds per environment** — `ANOMALY_THRESHOLD` sets the default; `ANOMALY_THRESHOLD_<ENVIRONMENT>` overrides it for the environment named by `ANOMALY_ENVIRONMENT`. This lets production run a conservative threshold while development/staging use a low one.
- **Bounded evidence** — each alert includes at most `ANOMALY_EVIDENCE_MAX_RECORDS` supporting records (hard cap `100`) and aggregate counts. Wallet addresses are excluded unless `ANOMALY_EVIDENCE_INCLUDE_WALLETS=true`.
- **Audited decisions** — dismissal and escalation are recorded as audit entries; the audit failure mode (`AUDIT_LOG_FAILURE_MODE`) applies, so with `fail-closed` a review decision that cannot be audited is rejected.
- **Overdue tracking** — pending alerts older than `ANOMALY_REVIEW_SLA_HOURS` are surfaced as overdue; they are not auto-dismissed or auto-escalated.

---

## Issuer onboarding notifications

Applicants are notified when an issuer application is received, needs changes, approved, or rejected. Notifications are dispatched through a single approved channel and contain only minimal status information — the application reference, the new status, and a link back to the applicant portal. No personal data, documents, or credentials are included in the message body.

Delivery is best-effort and decoupled from the application state machine: a failed send never rolls back or alters the application's stored status. Every delivery attempt is recorded, and failures are surfaced to administrators via the alerting channel described in [Webhook alerts](#webhook-alerts) and the audit log (`action: onboarding.notification_failed`).

### `ONBOARDING_NOTIFICATION_CHANNEL`
- Required: no
- Default: `email`
- Allowed values: `email` | `webhook`
- Description: Approved channel used for issuer onboarding status notifications. `email` sends through the configured relay; `webhook` POSTs a JSON payload to `ONBOARDING_NOTIFICATION_WEBHOOK_URL`. Any other value is rejected at startup.
- Example: `ONBOARDING_NOTIFICATION_CHANNEL=email`

### `ONBOARDING_NOTIFICATION_WEBHOOK_URL`
- Required: when `ONBOARDING_NOTIFICATION_CHANNEL=webhook`
- Format: valid HTTPS URL
- Description: Endpoint that receives onboarding status notification POSTs. Must accept `application/json`. The payload contains only the application reference, status, and portal link.
- Example: `ONBOARDING_NOTIFICATION_WEBHOOK_URL=https://notify.example.com/onboarding`

### `ONBOARDING_NOTIFICATION_FROM`
- Required: when `ONBOARDING_NOTIFICATION_CHANNEL=email`
- Format: valid email address
- Description: Sender address used for onboarding status emails. Must be on a domain authorised by the mail relay (SPF/DKIM aligned).
- Example: `ONBOARDING_NOTIFICATION_FROM=no-reply@vaccichain.example.com`

### `ONBOARDING_NOTIFICATION_RELAY_URL`
- Required: when `ONBOARDING_NOTIFICATION_CHANNEL=email`
- Format: valid HTTPS URL
- Description: HTTP-to-email relay endpoint used to deliver onboarding status emails. Same relay contract as `ALERT_WEBHOOK_URL` for `ALERT_WEBHOOK_TYPE=email`.
- Example: `ONBOARDING_NOTIFICATION_RELAY_URL=https://relay.example.com/send`

### `ONBOARDING_NOTIFICATION_TIMEOUT_MS`
- Required: no
- Default: `5000`
- Format: positive integer (milliseconds)
- Description: Per-attempt timeout for a notification delivery. A timeout is treated as a delivery failure: the application state is unchanged and the failure is recorded for administrators.
- Example: `ONBOARDING_NOTIFICATION_TIMEOUT_MS=5000`

### `ONBOARDING_NOTIFICATION_MAX_ATTEMPTS`
- Required: no
- Default: `3`
- Format: positive integer
- Description: Maximum delivery attempts per notification before the failure is escalated to administrators. Retries use exponential backoff and never re-run application state transitions.
- Example: `ONBOARDING_NOTIFICATION_MAX_ATTEMPTS=3`

---

## Feature-flag policy

Feature flags control staged rollouts of risky UI and API features. They are governed by the policy below so that rollouts stay reversible and flags do not accumulate indefinitely.

### Ownership

- Every flag has a named **owner** (a team or individual) recorded in the flag registry alongside the flag definition. A flag without an owner cannot be merged.
- The owner is responsible for the flag's targeting rules, its expiry date, and removing the flag once the rollout is complete.
- Ownership transfers require an update to the registry in the same change that transfers responsibility.

### Targeting

- Flags may target by environment, issuer/account allowlist, or a deterministic percentage rollout (stable hash of the account identifier).
- Targeting rules must be declared in the flag registry, not hard-coded in application logic.
- Percentage rollouts must be deterministic per account so a user's experience does not flip between requests.

### Expiry

- Every flag must declare an **expiry date** at creation. The default maximum lifetime is 90 days.
- A flag past its expiry date is treated as a release blocker: CI fails and the flag must either be removed or its expiry explicitly renewed with a documented reason.
- When a rollout reaches 100% and is stable, the flag is removed and the enabled behaviour becomes the default — flags are not left in place indefinitely.

### Emergency disable (kill switch)

- Every flag must support an emergency disable that forces the feature off for all targets, regardless of rollout percentage or allowlists.
- The kill switch is operated by setting the flag's override to `off` in the flag registry (or via the admin endpoint) and takes effect without a redeploy.
- Emergency disables are recorded in the audit log with the operator identity and reason, and are reviewed after the incident.

### Flags never bypass authorization or contract enforcement

- Feature flags only gate **presentation and optional behaviour**. They cannot grant access, elevate a role, or skip a check.
- Backend authorization (SEP-10 session, role checks, rate limits) and on-chain contract enforcement (issuer authorization, record validity) always run regardless of flag state. A flag that is `on` for a user who is not authorized must still be denied.
- Flags must not be used to disable audit logging, integrity checks, or contract validation.

### `FEATURE_FLAG_REGISTRY_PATH`
- Required: no
- Default: `./feature-flags.json` (relative to the backend working directory)
- Format: valid file path; the parent directory must be readable
- Description: Path to the flag registry file declaring each flag's owner, targeting rules, expiry date, and emergency-disable override. Validated at startup; a flag missing an owner or expiry date fails validation.
- Example: `FEATURE_FLAG_REGISTRY_PATH=/etc/vaccichain/feature-flags.json`

### `FEATURE_FLAG_ENFORCE_EXPIRY`
- Required: no
- Default: `true`
- Format: boolean (`true` | `false`)
- Description: When `true`, the backend refuses to start (and CI fails) if any flag in the registry is past its expiry date. Set to `false` only for a documented, time-boxed exception.
- Example: `FEATURE_FLAG_ENFORCE_EXPIRY=true`

### `FEATURE_FLAG_KILL_SWITCH`
- Required: no
- Default: unset (no global override)
- Format: comma-separated list of flag names
- Description: Emergency global override. Every listed flag is forced `off` for all targets, regardless of registry targeting or rollout percentage, without a redeploy. Intended for incident response; changes are audited.
- Example: `FEATURE_FLAG_KILL_SWITCH=new-onboarding-ui,batch-verify-v2`

---

## Deployment and smoke-test requirements

Deployment tooling enforces the following before and after submitting a deployment:

1. **Explicit network** — `STELLAR_NETWORK` must be supplied on the command line or environment; there is no implicit default for deployment commands.
2. **Network-specific configuration** — `HORIZON_URL`, `SOROBAN_RPC_URL`, and `STELLAR_NETWORK_PASSPHRASE` must match the selected network (see the table above).
3. **Contract ID ownership** — the smoke test queries the selected network's RPC for the contract instance and confirms `VACCINATIONS_CONTRACT_ID` exists on that network. A contract ID that resolves on a different network fails the check.
4. **Artifact hash match** — the smoke test recomputes the SHA-256 of the locally built Wasm artifact and compares it with `CONTRACT_ARTIFACT_HASH` (and with the hash recorded at deploy time). Any mismatch fails the smoke test.

Run the smoke test after every deployment:

```bash
make smoke-test NETWORK=testnet
```

The smoke test exits non-zero if the contract ID is not found on the expected network or if the artifact hash does not match.

---

## Monitoring (Grafana and Prometheus)

Grafana and Prometheus are exposed only through a controlled network path (private subnet, VPN, bastion, or an authenticating reverse proxy). They must never be bound to a public interface and must never run with default credentials.

### `GRAFANA_ADMIN_USER`
- Required: yes
- Format: non-empty string; must not be a default value (`admin`, `root`, `grafana`)
- Description: Administrator username for the Grafana console. Deployment validation rejects the default `admin` username.
- Example: `GRAFANA_ADMIN_USER=vaccichain-ops`

### `GRAFANA_PASSWORD`
- Required: yes
- Format: non-empty string; minimum 16 characters; must not be a default value (`admin`, `password`, `changeme`, `grafana`)
- Description: Administrator password for the Grafana console. Deployment validation rejects default or short passwords and refuses to start when the value is unset.
- Example: `GRAFANA_PASSWORD=<long-random-secret>`

### `PROMETHEUS_USER`
- Required: yes
- Format: non-empty string; must not be a default value (`admin`, `prometheus`)
- Description: Username for the basic-auth / reverse-proxy authentication protecting the Prometheus UI and API.
- Example: `PROMETHEUS_USER=vaccichain-ops`

### `PROMETHEUS_PASSWORD`
- Required: yes
- Format: non-empty string; minimum 16 characters; must not be a default value (`admin`, `password`, `changeme`, `prometheus`)
- Description: Password for the Prometheus UI and API. Deployment validation rejects default or short passwords.
- Example: `PROMETHEUS_PASSWORD=<long-random-secret>`

### `MONITORING_BIND_ADDRESS`
- Required: yes in production
- Format: IPv4/IPv6 address or CIDR-scoped interface address
- Description: Address the Grafana and Prometheus listeners bind to. In production this must be a private address (RFC 1918 / ULA) or loopback reachable only through the controlled network path. Deployment validation rejects `0.0.0.0`, `::`, and any public address in production.
- Example (private subnet): `MONITORING_BIND_ADDRESS=10.0.0.12`
- Example (loopback behind reverse proxy): `MONITORING_BIND_ADDRESS=127.0.0.1`

### Monitoring security constraints

Deployment validation enforces the following and aborts the deployment when any check fails:

1. **No default credentials** — `GRAFANA_ADMIN_USER`, `GRAFANA_PASSWORD`, `PROMETHEUS_USER`, and `PROMETHEUS_PASSWORD` must be set and must not match known default values. Empty or default values are rejected.
2. **No public listener exposure** — `MONITORING_BIND_ADDRESS` must not be a wildcard (`0.0.0.0`, `::`) or a public address in production. Grafana and Prometheus ports must not be published on public interfaces.
3. **Controlled network path only** — access is permitted only from the private network, VPN, bastion, or an authenticating reverse proxy. Direct internet access to Grafana or Prometheus is rejected.
## Dependency audit thresholds and CI behavior

Every ecosystem in the repository has a dependency audit that runs in CI. Each audit has a documented severity threshold, a defined exit behavior, and a report format that makes findings actionable. Audits are run directly (never piped into a formatter or `tee` without `set -o pipefail`) so a non-zero exit status is never masked.

### Thresholds and exit behavior per ecosystem

| Ecosystem | Tool | Command | Fails CI on | Exit behavior |
|---|---|---|---|---|
| Node.js (backend, frontend) | `npm audit` | `npm audit --audit-level=high` | Any `high` or `critical` advisory without an approved exception | Non-zero exit when an unexcepted finding meets or exceeds the threshold; CI job fails |
| Python (analytics service) | `pip-audit` | `pip-audit --strict --requirement requirements.txt` | Any known vulnerability without an approved exception | Non-zero exit on any finding; CI job fails |
| Rust (Soroban contract) | `cargo audit` | `cargo audit` | Any advisory without an approved exception | Non-zero exit on any finding; CI job fails |
| Container base images | `trivy image` | `trivy image --severity HIGH,CRITICAL --exit-code 1` | Any `HIGH` or `CRITICAL` vulnerability without an approved exception | Non-zero exit (`--exit-code 1`); CI job fails |

Rules that apply to all ecosystems:

- **No masked exit codes.** Audit commands must not be followed by `|| true`, `| tee`, or `;` in a way that discards the exit status. Pipelines use `set -o pipefail` (or `bash -o pipefail -c`) so the audit's exit code propagates to the CI job.
- **Thresholds are explicit.** The threshold is passed on the command line (e.g. `--audit-level=high`, `--severity HIGH,CRITICAL`) rather than relying on tool defaults, so a tool upgrade cannot silently change what fails CI.
- **Findings below the threshold are reported, not ignored.** `low` and `moderate` findings are still printed in the report for visibility but do not fail the job.
- **Exceptions are explicit and reviewed.** A finding that meets the threshold fails CI unless it is covered by an approved exception (see below). Exceptions never change the threshold itself.

### Audit report fields

Each audit report (and each CI failure summary) identifies, for every finding:

| Field | Description |
|---|---|
| `package` | Name of the vulnerable dependency (and the ecosystem/version range affected) |
| `severity` | Normalized severity: `low`, `moderate`, `high`, or `critical` |
| `fix_status` | One of `fix_available` (with the fixed version), `no_fix_available`, or `not_applicable` (e.g. dev-only or unreachable code path, with justification) |
| `exception` | The approved exception ID when the finding is excepted, otherwise `none` |

Example report line:

```
package=lodash severity=high fix_status=fix_available(4.17.21) exception=none
package=some-lib severity=moderate fix_status=no_fix_available exception=SEC-EXC-014
```

A finding with `exception=none` that meets or exceeds the threshold fails CI. A finding with an approved exception ID is reported but does not fail CI, and the exception is listed in the report so reviewers can see why it was allowed.

### Exception approval process

Exceptions are tracked in the repository (e.g. `security/audit-exceptions.yaml`) and must include:

1. **Exception ID** — unique identifier referenced in the audit report (e.g. `SEC-EXC-014`).
2. **Package and advisory** — the dependency name and advisory/CVE identifier.
3. **Justification** — why the finding is not exploitable or cannot be fixed now (e.g. no fix released, vulnerable path unreachable).
4. **Compensating control** — any mitigation in place.
5. **Owner and approver** — a named owner and a security reviewer who approved the exception.
6. **Expiry date** — exceptions expire (maximum 90 days) and must be re-reviewed; an expired exception no longer suppresses the finding and CI fails again.

Exceptions are reviewed in pull requests like any other code change. Adding or extending an exception requires approval from a security reviewer; self-approved exceptions are rejected by CI. When a fix becomes available, the exception must be removed and the dependency upgraded rather than extended.

---

## Validation summary

| Variable | Required | Validated by | Rule |
|---|---|---|---|
| `STELLAR_NETWORK` | yes (deployment) / no (backend) | Zod (backend) + deploy tooling | enum: `testnet` \| `mainnet`; must be explicit for deployment |
| `HORIZON_URL` | yes | Zod (backend) | valid URL |
| `SOROBAN_RPC_URL` | yes | Zod (backend) | valid URL |
| `HORIZON_TIMEOUT_MS` | no | Zod (backend) | positive integer (ms), default 10000 |
| `SOROBAN_RPC_TIMEOUT_MS` | no | Zod (backend) | positive integer (ms), default 15000 |
| `SOROBAN_RPC_MAX_RETRIES` | no | Zod (backend) | non-negative integer, default 3 |
| `SOROBAN_RPC_RETRY_BASE_DELAY_MS` | no | Zod (backend) | positive integer (ms), default 250 |
| `SOROBAN_RPC_RETRY_MAX_DELAY_MS` | no | Zod (backend) | positive integer (ms), default 4000 |
| `STELLAR_NETWORK_PASSPHRASE` | yes | Zod (backend) | non-empty string |
| `VACCINATIONS_CONTRACT_ID` | yes | Zod (backend) + deploy tooling | non-empty string; 56-char contract address; must belong to selected network |
| `CONTRACT_ARTIFACT_HASH` | yes (deployment) | deploy tooling / smoke test | 64-char hex SHA-256 of deployed Wasm artifact |
| `ADMIN_SECRET_KEY` | yes | Zod (backend) | non-empty string |
| `ADMIN_PUBLIC_KEY` | yes | runtime | valid Stellar public key format |
| `SEP10_SERVER_KEY` | yes | Zod (backend) | non-empty string |
| `ISSUER_SECRET_KEY` | yes | runtime | valid Stellar secret key format |
| `JWT_SECRET` | yes | Zod (backend) | non-empty string |
| `PORT` | no | Zod (backend) | positive integer, default 4000 |
| `BATCH_MAX_SIZE` | no | Zod (backend) | integer 1–1000, default 100 |
| `BATCH_CONCURRENCY` | no | Zod (backend) | integer 1–32, default 5 |
| `ALLOWED_ORIGINS` | yes (production) / no (development) | Zod (backend) | comma-separated explicit origins; no wildcards; default `http://localhost:3000` in development only |
| `TLS_ENFORCE` | no | Zod (backend) | boolean; forced `true` in production, default `false` otherwise |
| `TLS_CA_BUNDLE_PATH` | no | runtime | readable PEM bundle path; unset uses system trust store |
| `TLS_MIN_VERSION` | no | Zod (backend) | enum: `TLSv1.2` \| `TLSv1.3`, default `TLSv1.2` |
| `SOROBAN_FEE` | no | Zod (backend) | positive integer (stroops), default 100 |
| `SOROBAN_TIP` | no | Zod (backend) | non-negative integer (stroops), default 0 |
| `BODY_LIMIT` | no | Zod (backend) | size string, default `10kb` |
| `EVENT_POLL_INTERVAL_MS` | no | Zod (backend) | positive integer (ms), default 15000 |
| `TRUST_PROXY` | no | Zod (backend) | `false` \| `true` \| named range \| CIDR list \| hop count, default `false` |
| `DATABASE_PATH` | no | Zod (backend) | file path, default `/data/vaccichain.db` |
| `TRUST_PROXY` | no | Zod (backend) | `false` \| `true` \| hop count \| proxy IP/CIDR list, default `false` |
| `RATE_LIMIT_SEP10` | no | Zod (backend) | positive integer, default 10 |
| `RATE_LIMIT_VERIFY` | no | Zod (backend) | positive integer, default 60 |
| `RATE_LIMIT_ONBOARDING` | no | Zod (backend) | positive integer, default 20 |
| `RATE_LIMIT_BATCH_VERIFY` | no | Zod (backend) | positive integer, default 10 |
| `RATE_LIMIT_WINDOW_MS` | no | Zod (backend) | positive integer (ms), default 60000 |
| `RATE_LIMIT_STORE` | no | Zod (backend) | enum: `memory` \| `redis`, default `memory` |
| `REDIS_URL` | when store=redis | Zod (backend) | valid `redis://` or `rediss://` URL |
| `AUDIT_LOG_PATH` | no | runtime | writable path, default `./audit.log` |
| `RETENTION_AUDIT_LOG_DAYS` | no | Zod (backend) | positive integer (days), default 365 |
| `RETENTION_INDEXED_RECORDS_DAYS` | no | Zod (backend) | positive integer (days), default 180 |
| `RETENTION_OPERATIONAL_DATA_DAYS` | no | Zod (backend) | positive integer (days), default 30 |
| `RETENTION_PURGE_SCHEDULE_MINUTES` | no | Zod (backend) | positive integer (minutes), default 1440 |
| `RETENTION_PURGE_BATCH_SIZE` | no | Zod (backend) | positive integer, default 500 |
| `RETENTION_DRY_RUN` | no | Zod (backend) | boolean, default `false` |
| `ANALYTICS_PORT` | no | runtime | positive integer, default 8001 |
| `BACKEND_URL` | no | runtime | valid URL, default set by Compose |
| `LOG_LEVEL` | no | runtime | Python logging level, default `INFO` |
| `ANOMALY_THRESHOLD` | no | runtime | positive integer, default 50 |
| `ANOMALY_ENVIRONMENT` | no | runtime | lowercase identifier, default `development` |
| `ANOMALY_THRESHOLD_<ENVIRONMENT>` | no | runtime | positive integer; overrides `ANOMALY_THRESHOLD` for that environment |
| `ANOMALY_REVIEW_ENABLED` | no | runtime | boolean, default `true` |
| `ANOMALY_EVIDENCE_MAX_RECORDS` | no | runtime | positive integer, clamped to 100, default 10 |
| `ANOMALY_EVIDENCE_INCLUDE_WALLETS` | no | runtime | boolean, default `false` |
| `ANOMALY_REVIEW_SLA_HOURS` | no | runtime | positive integer (hours), default 24 |
| `ANOMALY_SCHEDULE_MINUTES` | no | runtime | positive integer, default 15 |
| `ALERT_WEBHOOK_URL` | no | runtime | valid HTTPS URL; alerts disabled if unset |
| `ALERT_WEBHOOK_TYPE` | no | runtime | enum: `slack` \| `pagerduty` \| `email`, default `slack` |
| `PAGERDUTY_ROUTING_KEY` | when type=pagerduty | runtime | 32-char hex string |
| `ALERT_EMAIL_TO` | when type=email | runtime | valid email address |
| `ONBOARDING_NOTIFICATION_CHANNEL` | no | Zod (backend) | enum: `email` \| `webhook`, default `email` |
| `ONBOARDING_NOTIFICATION_WEBHOOK_URL` | when channel=webhook | Zod (backend) | valid HTTPS URL |
| `ONBOARDING_NOTIFICATION_FROM` | when channel=email | Zod (backend) | valid email address |
| `ONBOARDING_NOTIFICATION_RELAY_URL` | when channel=email | Zod (backend) | valid HTTPS URL |
| `ONBOARDING_NOTIFICATION_TIMEOUT_MS` | no | Zod (backend) | positive integer (ms), default 5000 |
| `ONBOARDING_NOTIFICATION_MAX_ATTEMPTS` | no | Zod (backend) | positive integer, default 3 |
| `FEATURE_FLAG_REGISTRY_PATH` | no | Zod (backend) | readable file path, default `./feature-flags.json` |
| `FEATURE_FLAG_ENFORCE_EXPIRY` | no | Zod (backend) | boolean, default `true` |
| `FEATURE_FLAG_KILL_SWITCH` | no | Zod (backend) | comma-separated flag names, default unset |
| `EGRESS_ALLOWLIST` | no | runtime | comma-separated DNS names |
| `INTERNAL_API_ALLOWLIST` | no | runtime | comma-separated internal DNS names |
| `NAT_GATEWAY_ENABLED` | no | runtime | boolean, default `true` |
| `AUTOSCALING_ENABLED` | no | runtime | boolean, default `false` |
| `AUTOSCALING_MIN_TASKS` | no | runtime | positive integer, default 1 |
| `AUTOSCALING_MAX_TASKS` | no | runtime | positive integer `>=` min, default 4 |
| `AUTOSCALING_TARGET_CPU_PERCENT` | no | runtime | integer 1–100, default 70 |
| `AUTOSCALING_SCALE_OUT_COOLDOWN_SECONDS` | no | runtime | positive integer, default 60 |
| `AUTOSCALING_SCALE_IN_COOLDOWN_SECONDS` | no | runtime | positive integer, default 300 |
| `SINGLE_WRITER_MODE` | no | runtime | boolean, default `true` |
| `GRAFANA_ADMIN_USER` | yes | deploy validation | non-empty string; default usernames rejected |
| `GRAFANA_PASSWORD` | yes | deploy validation | non-empty string, min 16 chars; default passwords rejected |
| `PROMETHEUS_USER` | yes | deploy validation | non-empty string; default usernames rejected |
| `PROMETHEUS_PASSWORD` | yes | deploy validation | non-empty string, min 16 chars; default passwords rejected |
| `MONITORING_BIND_ADDRESS` | yes (production) | deploy validation | private or loopback address; wildcard/public bindings rejected |

---

## Environment parity checks

Staging and production are expected to run the same configuration. Accidental divergence — a missing variable, a different rate limit, a routing change, a smaller task size, or a dropped dependency — is a common source of "works in staging, breaks in production" incidents. The parity check compares the two environments and produces a report of every difference, so that only **intentional, documented** differences remain.

### What is compared

| Area | What is compared | Examples |
|---|---|---|
| Environment variables | Every variable in the [validation summary](#validation-summary), plus presence/absence of required variables | `RATE_LIMIT_VERIFY`, `AUDIT_LOG_FAILURE_MODE`, `TRUST_PROXY`, `BATCH_CONCURRENCY` |
| Routing / network | Network selection, endpoints, ingress and egress rules, allowlists | `STELLAR_NETWORK`, `HORIZON_URL`, `SOROBAN_RPC_URL`, `ALLOWED_ORIGINS`, `EGRESS_ALLOWLIST`, `INTERNAL_API_ALLOWLIST`, `NAT_GATEWAY_ENABLED` |
| Task resources | Compute and scaling settings for each service | `AUTOSCALING_ENABLED`, `AUTOSCALING_MIN_TASKS`, `AUTOSCALING_MAX_TASKS`, `AUTOSCALING_TARGET_CPU_PERCENT`, `AUTOSCALING_SCALE_OUT_COOLDOWN_SECONDS`, `AUTOSCALING_SCALE_IN_COOLDOWN_SECONDS`, `DATABASE_POOL_SIZE` |
| Service dependencies | Which backing services each environment depends on and how they are configured | `DATABASE_URL` vs `DATABASE_PATH`, `RATE_LIMIT_STORE`, `REDIS_URL`, `BACKEND_URL`, `ALERT_WEBHOOK_TYPE`, `ALERT_WEBHOOK_URL` |

Secret values are never printed. The report shows only whether a secret is **set** or **unset** in each environment, and whether the two agree.

### Report format

The check prints a table of differences, one row per item, followed by a summary:

```
Environment parity report — staging vs production

  AREA      KEY                          STAGING            PRODUCTION         STATUS
  env       RATE_LIMIT_VERIFY            60                 30                 DRIFT
  env       AUDIT_LOG_FAILURE_MODE       fail-closed        fail-open          SECURITY DRIFT
  env       JWT_SECRET                   set                set                OK
  env       REDIS_URL                    unset              set                DRIFT (allowlisted)
  routing   STELLAR_NETWORK              testnet            mainnet            DRIFT (allowlisted)
  routing   HORIZON_URL                  https://horizon-testnet...  https://horizon...  DRIFT (allowlisted)
  resources AUTOSCALING_MAX_TASKS        2                  4                  DRIFT (allowlisted)
  deps      RATE_LIMIT_STORE             memory             redis              DRIFT (allowlisted)

Summary: 8 difference(s) — 2 unexpected, 6 allowlisted, 0 missing required variable(s)
```

Status values:

- `OK` — identical in both environments.
- `DRIFT` — differs and is **not** allowlisted. Fails CI.
- `SECURITY DRIFT` — differs on a security-control variable (see below) and is **not** allowlisted. Fails CI.
- `DRIFT (allowlisted)` — differs, but an allowlist entry with a justification exists.
- `MISSING` — a required variable is absent in one or both environments. Fails CI.

### Security-control drift

A subset of variables is treated as security controls. Any difference in these fails CI unless explicitly allowlisted with a justification:

- `AUDIT_LOG_FAILURE_MODE` (must be `fail-closed` in production)
- `AUDIT_LOG_VERIFY_ON_START`, `AUDIT_LOG_FAIL_ON_INTEGRITY_ERROR`, `AUDIT_LOG_INTEGRITY_KEY` (set/unset)
- `TRUST_PROXY`
- `RATE_LIMIT_SEP10`, `RATE_LIMIT_VERIFY`, `RATE_LIMIT_ONBOARDING`, `RATE_LIMIT_BATCH_VERIFY`, `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_STORE`
- `BATCH_MAX_SIZE`, `BATCH_CONCURRENCY`, `VERIFY_MAX_RECORDS`, `VERIFY_MAX_BATCH_SIZE`, `VERIFY_MAX_PAGE_SIZE`
- `ALLOWED_ORIGINS`, `EGRESS_ALLOWLIST`, `INTERNAL_API_ALLOWLIST`
- `RETENTION_*` windows and `RETENTION_DRY_RUN`
- `SINGLE_WRITER_MODE`

### Running the check locally

The check is a standalone script that reads the resolved configuration of both environments (from the deployment manifests / environment files) and compares them:

```bash
# Compare the staging and production environment files
node scripts/check-env-parity.js \
  --staging .env.staging \
  --production .env.production \
  --allowlist config/env-parity-allowlist.json

# Machine-readable output for CI
node scripts/check-env-parity.js \
  --staging .env.staging \
  --production .env.production \
  --allowlist config/env-parity-allowlist.json \
  --format json
```

The script exits with code `0` when every difference is allowlisted and no required variable is missing, and with code `1` otherwise. Run it before promoting a change to production.

### Allowlisting an intentional difference

Differences that are intentional — for example, staging pointing at the testnet while production points at mainnet — must be recorded in `config/env-parity-allowlist.json` with a justification. Entries without a justification are rejected.

```json
[
  {
    "key": "STELLAR_NETWORK",
    "staging": "testnet",
    "production": "mainnet",
    "justification": "Staging must never touch mainnet; testnet is the only safe target for pre-production testing.",
    "owner": "platform-team",
    "reviewBy": "2025-12-31"
  },
  {
    "key": "AUTOSCALING_MAX_TASKS",
    "staging": "2",
    "production": "4",
    "justification": "Production serves live traffic and needs headroom; staging is sized for functional testing only.",
    "owner": "platform-team",
    "reviewBy": "2025-12-31"
  }
]
```

Guidelines for allowlist entries:

- One entry per differing key; the entry must match the observed values in both environments, so a later change to either value re-triggers the check.
- `justification` is required and must explain **why** the difference is safe.
- `owner` and `reviewBy` are required so stale entries are revisited.
- Security-control drift should be allowlisted only with a documented risk acceptance; prefer aligning the environments instead.

### CI behaviour

The parity check runs in CI on every pull request that touches configuration, deployment manifests, or infrastructure code. CI **fails** when:

- a required variable is missing in either environment (`MISSING`), or
- there is unexpected security-control drift (`SECURITY DRIFT`), or
- there is any unallowlisted difference (`DRIFT`).

Allowlisted differences are reported for visibility but do not fail the build.
=======
- Example: `RETENTION_
