# Troubleshooting Guide

This guide documents common VacciChain setup and runtime errors, with exact symptoms, root causes, and solutions.

## Contract Deployment

### 1. `error: failed to parse manifest at `contracts/Cargo.toml`

- Symptom: `cargo build` or `cargo test` fails immediately with a manifest parse error.
- Cause: The Rust `Cargo.toml` file in `contracts/` contains a malformed dependency entry, missing quote, or invalid TOML syntax.
- Solution: Open `contracts/Cargo.toml`, fix the broken line, and rerun `cargo build`. Use `cargo check` to validate before deployment.

### 2. `Soroban RPC error: failed to connect to http://127.0.0.1:9000`

- Symptom: Contract deployment or local tests cannot connect to the Soroban RPC endpoint.
- Cause: The Soroban standalone node or emulator is not running, or it is bound to a different host/port than expected.
- Solution: Start the local RPC server and confirm its address. For example, run the designated Soroban node command, then verify `http://127.0.0.1:9000` is reachable.

### 3. `invalid key format` or `Secret key may not be a valid ED25519 secret key`

- Symptom: Deployment scripts or contract signing fail with a key format validation error.
- Cause: The private key or secret seed is malformed, missing the `S...` prefix, or wrapped in accidental whitespace/newlines.
- Solution: Confirm the key is a valid Stellar secret seed, remove extra whitespace, and place the correct key into the environment variable used by deployment scripts. Never paste the key into tickets or logs; see [RPC and Wallet Failures](#rpc-and-wallet-failures) for safe escalation data.

### 4. `error: failed to resolve patch for dependency`

- Symptom: The contract build fails during dependency resolution.
- Cause: A patch, workspace member, or local path reference in `contracts/Cargo.toml` is incorrect or missing.
- Solution: Verify all path and git dependencies in `contracts/Cargo.toml` exist and are accessible. Correct any broken relative paths before retrying.

## Backend Startup

### 5. `Error: Cannot find module 'dotenv'`

- Symptom: Backend startup fails before the API starts.
- Cause: Dependencies were not installed in `backend/` or `npm install`/`yarn install` was not run.
- Solution: From `/backend`, run `npm install` and then restart the backend with `npm start` or the standard startup script.

### 6. `Error: ENOENT: no such file or directory, open '.env'`

- Symptom: The backend reports a missing `.env` file when booting.
- Cause: Required runtime environment variables are not configured locally.
- Solution: Copy `env.example` to `.env` in the repo root and update the required backend keys and URLs. Ensure the backend service loads the correct `.env` file.

### 7. `Failed to initialize contract client: invalid network passphrase`

- Symptom: Backend API cannot connect to Stellar/Soroban when invoking contracts.
- Cause: The network passphrase is misconfigured for Testnet/Mainnet, or the wrong RPC network is selected.
- Solution: Confirm `STELLAR_NETWORK_PASSPHRASE` and RPC endpoint values in backend config match the target environment.

### 8. `Error: connect ECONNREFUSED 127.0.0.1:8000`

- Symptom: The backend cannot reach a dependent service such as analytics or Soroban RPC.
- Cause: A local service is not running or is bound to a different port.
- Solution: Start the missing dependency and verify the host:port values in the backend configuration.

### 8a. `Startup failed: <component> initialization error` (structured startup diagnostic)

- Symptom: The backend exits with a non-zero status during boot and prints a structured diagnostic such as `{"level":"fatal","event":"startup_failed","component":"database","code":"DB_CONNECT_FAILED","message":"..."}`. The API never begins listening.
- Cause: A required initialization step (configuration, secrets, database, or poller) failed. Startup is fail-fast: the process reports the first failing component and aborts rather than running in a partially initialized state.
- Solution: Read the `component` and `code` fields of the diagnostic to identify the failing step, then fix the underlying cause before restarting:
  - `component: "config"` — a required environment variable is missing or malformed. Compare your `.env` against `env.example` and correct the offending key.
  - `component: "secrets"` — a secret is missing, empty, or fails validation (for example an invalid Stellar secret seed). Re-provision the secret and confirm it has no stray whitespace or newlines.
  - `component: "database"` — the database is unreachable or credentials are rejected. Verify the connection URL, that the database is running, and that migrations have been applied.
  - `component: "poller"` — the poller could not start (for example a missing RPC endpoint or an unreachable upstream). Confirm the poller's endpoint configuration and that the upstream service is reachable.
- Note: Diagnostics never include secret values; only the component, error code, and a safe message are emitted.

### 8b. Readiness endpoint reports `not ready` after startup

- Symptom: The process is running but `GET /health/ready` (or the configured readiness probe) returns a non-ready status.
- Cause: Readiness stays `false` until every required initialization step (config, secrets, database, poller) has succeeded. A service that is still initializing, or that failed a step and was restarted, will report not ready.
- Solution: Check the startup logs for a `startup_failed` diagnostic and resolve the reported component. Once all required steps succeed, readiness flips to `true` automatically; no manual toggle is needed. If readiness never becomes true, confirm the readiness probe is pointed at the correct port and path.

## Frontend Build

### 9. `vite v... failed to load js file: /src/main.jsx`

- Symptom: Frontend build fails while resolving a module.
- Cause: A missing file, wrong import path, or inconsistent file extension under `frontend/src`.
- Solution: Confirm the file exists, correct the import paths, and rerun `npm run build` from `frontend/`.

### 10. `SyntaxError: Unexpected token '<'`

- Symptom: Browser or frontend build fails after loading a file as HTML instead of JS.
- Cause: The dev server is serving an HTML error page because the requested asset path is missing or the router is misconfigured.
- Solution: Check the build output path, verify `frontend/vite.config.js` settings, and ensure the asset URL matches the expected route.

### 11. `Error: Cannot find module 'react'`

- Symptom: Frontend fails on startup or during build with a missing dependency.
- Cause: Dependencies were not installed in the frontend package or `node_modules` is stale.
- Solution: From `/frontend`, run `npm install` and then restart the frontend development server.

## Docker and Compose Issues

### 12. `Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?`

- Symptom: Any Docker command fails immediately.
- Cause: Docker is not running or the current user lacks permission to access the Docker socket.
- Solution: Start Docker and confirm your user can access it. On Linux, use `sudo systemctl start docker` or add your user to the `docker` group.

### 13. `Error response from daemon: network vacci-chain_default not found`

- Symptom: `docker-compose up` fails while starting services.
- Cause: The Compose network was removed or not created due to a prior partial teardown.
- Solution: Recreate the compose network by running `docker compose up -d` from the repo root or `docker compose down && docker compose up -d`.

### 14. `Bind for 0.0.0.0:4000 failed: port is already allocated`

- Symptom: A container cannot start because its published port is in use.
- Cause: Another service is already listening on the same host port.
- Solution: Stop the conflicting service or change the published port in `docker-compose.yml`.

### 15. `ERROR: for backend  Cannot start service backend: failed to create endpoint`

- Symptom: Docker Compose reports a container endpoint or networking failure.
- Cause: Docker networking is corrupt, container names conflict, or stale resources remain.
- Solution: Run `docker compose down --volumes --remove-orphans`, then `docker compose up -d`.

### 16. `ERROR: Version in "./docker-compose.yml" is unsupported.`

- Symptom: Compose refuses to parse the YAML file.
- Cause: The installed Docker Compose version is older than the file version in the repo.
- Solution: Upgrade Docker Compose or use the Compose CLI shipped with Docker Desktop / Docker Engine.

## Database Integrity and Startup Checks

### 17. `DatabaseIntegrityError: index database is corrupt or unreadable`

- Symptom: Backend startup or readiness fails with a database integrity error, and record reads or event processing are refused.
- Cause: The index database file is corrupt, truncated, or inaccessible (bad permissions, missing volume mount, disk full).
- Solution: Do not delete or reinitialize the database. Inspect the file and its permissions, check available disk space, and restore from the most recent backup if the file is damaged. The service intentionally refuses to start rather than silently creating an empty replacement database.

### 18. `DatabaseIntegrityError: schema version mismatch (expected X, found Y)`

- Symptom: Startup or readiness check fails reporting a schema version mismatch.
- Cause: The database was created by a different application version, or a migration did not complete.
- Solution: Run the documented migration/upgrade procedure for the target version. If the database is newer than the application, deploy the matching application version instead of downgrading the database.

### 19. `DatabaseIntegrityError: required table(s) missing: <names>`

- Symptom: Startup or readiness check fails listing missing tables.
- Cause: The database was partially initialized, a migration failed midway, or the wrong database file is configured.
- Solution: Confirm the configured database path points at the intended index database, then run the migration procedure to create the missing tables. Do not point the service at an empty file to bypass the check.

### 20. `RateLimitMisconfigured: untrusted proxy headers ignored` or clients all share one rate-limit bucket

- Symptom: Rate limits are not applied per client, every request appears to come from the same address, or spoofed `X-Forwarded-For` headers bypass limits.
- Cause: Trusted proxy configuration is missing or too permissive, so client identity is derived from untrusted forwarding headers.
- Solution: Configure the trusted proxy list to match your actual load balancer/reverse proxy addresses and ensure the proxy sets the forwarding headers. Never trust forwarding headers from arbitrary clients. Verify limits return documented retry metadata (`Retry-After`) and test burst behavior behind the proxy. For client-facing `429` recovery steps, see [RPC and Wallet Failures](#rpc-and-wallet-failures).

## RPC and Wallet Failures

> **Never share secrets.** Do not paste secret keys (`S...` seeds), seed phrases, signed XDR or SEP-10 challenge transactions, or JWTs into tickets, chat, or issue trackers. Support staff will never ask for them. When collecting logs or request payloads, redact them first using the same approach as `frontend/src/utils/redact.js` (replace secret-like fields and signed payloads with `[REDACTED]`), and share only truncated public keys (for example `GABC...WXYZ`).

Each entry below follows the same template: **Symptom**, **Likely cause**, **Recovery**, and **Escalation data to collect**.

### R1. Rate limits (`429 Too Many Requests`)

- **Symptom:** RPC calls or API requests fail with HTTP `429`, a `rate_limit_exceeded` error code, or a `Retry-After` header; the UI shows repeated "too many requests" errors.
- **Likely cause:** The client is sending bursts above the configured limit, retries are not backed off, or several clients share one bucket because trusted proxy configuration is wrong (see entry 20).
- **Recovery:**
  1. Stop retrying immediately and wait for the `Retry-After` interval (or apply exponential backoff with jitter) before sending another request.
  2. Reduce request concurrency and batch or cache read-only RPC calls where possible.
  3. If every client appears to share one bucket, verify the trusted proxy configuration so client identity is derived correctly.
  4. Re-check the documented limits in `docs/resource-limits.md` before raising them.
- **Escalation data to collect:** request ID, timestamp (with timezone), endpoint/route, HTTP status and error code, `Retry-After` value, approximate request rate, and sanitized logs (no secrets or signed payloads).

### R2. Stale network state (wrong passphrase, sequence number, or ledger)

- **Symptom:** Contract calls fail with errors such as `invalid network passphrase`, `tx_bad_seq`, `tx_too_late`, or results that reference an outdated ledger; the wallet shows a different network than the app.
- **Likely cause:** The client or wallet is pointed at a different network (Testnet vs Mainnet) or RPC endpoint, the account sequence number is cached and out of date, or the transaction was built against an old ledger.
- **Recovery:**
  1. Confirm the network passphrase and RPC URL in the app configuration and in the wallet match the intended environment.
  2. Refresh the account state: reload the account/sequence number from the RPC endpoint and rebuild the transaction rather than re-submitting the old one.
  3. Switch the wallet to the correct network, then reconnect and retry the action.
  4. If the transaction expired, start a new flow instead of resubmitting the stale signed XDR.
- **Escalation data to collect:** request ID, timestamp, endpoint/route, HTTP status and error code, network passphrase (the passphrase string itself is public, not a secret), truncated public key, wallet name/version, and sanitized logs.

### R3. Invalid signatures

- **Symptom:** SEP-10 verification or transaction submission fails with `invalid signature`, `signature verification failed`, or `tx_bad_auth`.
- **Likely cause:** The signed challenge or transaction was produced for a different network, account, or nonce; the challenge expired; the wallet signed with a different key than the one expected; or the payload was altered after signing.
- **Recovery:**
  1. Request a fresh SEP-10 challenge (see `docs/sep10-auth.md`) and sign it once, without modifying it.
  2. Confirm the wallet is on the correct network and using the expected account before signing.
  3. Do not reuse an old signed challenge or XDR; discard it and start a new authentication flow.
  4. If the error persists, verify the server's network passphrase and the client's signing key match the intended account.
- **Escalation data to collect:** request ID, timestamp, endpoint/route, HTTP status and error code, network passphrase, truncated public key, wallet name/version, and sanitized logs. Never include the signed challenge, signed XDR, or any secret key.

### R4. Unavailable wallet

- **Symptom:** The "Connect wallet" action does nothing, the wallet extension is not detected, or the connection drops mid-flow with a timeout or "wallet not available" error.
- **Likely cause:** The wallet extension is not installed, disabled, locked, or outdated; the browser blocks the extension on this origin; or the wallet is connected to an unsupported network.
- **Recovery:**
  1. Confirm the wallet extension is installed, enabled, unlocked, and up to date, then reload the page.
  2. Check that the site is served over the expected origin (HTTPS in production) and that the extension is allowed to run there.
  3. Switch the wallet to the supported network, reconnect, and retry the action.
  4. If using a hardware or mobile wallet, confirm the device is connected and the approval prompt was completed.
- **Escalation data to collect:** request ID, timestamp, endpoint/route, HTTP status and error code (if any), wallet name/version, browser and OS version, network passphrase, truncated public key (if a connection was established), and sanitized logs.

## Blockchain Outages and Degraded Mode

### 21. UI shows `cached` or `stale` badges, or a degraded-mode banner

- Symptom: The frontend displays a `cached` or `stale` badge on data, or a degraded-mode banner appears at the top of the app. Reads still render, but they are not marked as live-verified.
- Cause: Stellar RPC or Horizon cannot be reached, so the backend serves the last known data instead of performing an authoritative live verification. `cached` means the data was recently fetched and is still within its freshness window; `stale` means the freshness window has expired and the data may no longer reflect on-chain state.
- Solution: Treat `cached` data as a recent snapshot and `stale` data as potentially outdated. Check `GET /health/ready` to confirm whether the RPC/Horizon dependency is healthy, verify the configured RPC and Horizon endpoints, and retry once connectivity is restored. Do not make decisions that require authoritative state while data is `stale`.

### 22. API returns `503` with `RPC_DEGRADED`

- Symptom: Read or write requests fail with HTTP `503` and an error code of `RPC_DEGRADED`.
- Cause: The backend cannot reach Stellar RPC or Horizon, so it refuses to present unverified data or accept writes it cannot submit. This is intentional degraded-mode behavior.
- Solution: Confirm the RPC/Horizon endpoints in backend configuration are correct and reachable, check `GET /health/ready` for the failing component, and retry the request after connectivity is restored. Cached reads may still be available through endpoints that explicitly serve cached data.

### 23. API returns `TX_UNCONFIRMED` or a write never shows as confirmed

- Symptom: A write request returns `TX_UNCONFIRMED`, or the UI keeps a transaction in a pending state instead of showing it as confirmed.
- Cause: The transaction was submitted but confirmation polling timed out before the transaction status could be verified on-chain (for example, RPC became unreachable during polling, or the network did not include the transaction within the polling window).
- Solution: Do not assume the write succeeded. Wait for connectivity to be restored and re-check the transaction status by its hash before retrying. Only treat a write as confirmed once the transaction status has been verified as successful on-chain; a submitted or pending transaction is never presented as confirmed.

### 24. Which operations are unavailable during an outage

- Reads: Authoritative live verification is unavailable while RPC/Horizon is unreachable. Endpoints that support it may return `cached` or `stale` data, clearly labeled as such; anything requiring live on-chain state returns `503 RPC_DEGRADED`.
- Writes: New writes cannot be submitted and return `503 RPC_DEGRADED`. Writes already submitted but not yet verified return `TX_UNCONFIRMED` and must not be presented as confirmed.
- Solution: Check `GET /health/ready`, verify RPC/Horizon endpoint configuration, and retry after connectivity is restored. Never assume an unconfirmed write succeeded.
## Incident Response and Recovery Runbooks

When an incident is in progress, stop troubleshooting ad hoc and follow the runbooks. Each runbook covers detection, mitigation, rollback, escalation, and evidence preservation.

- [Incident Response Runbooks](runbooks/incident-response.md) — procedures for:
  - Network outage
  - Compromised keys
  - Database failure
  - Bad deployment
- [Tabletop Exercise Record](runbooks/tabletop-exercise.md) — validation of the runbooks, findings, and recorded follow-up actions.

Operators responding to an incident should open the relevant runbook first, then use the sections above only for the underlying error detail.
## Client Compatibility (Browser and Wallet)

See the [compatibility matrix](./compatibility.md) for the full list of supported browsers, Freighter versions, network settings, and the fallback behavior for unsupported clients.

### 21. `Freighter wallet not detected` or unsupported browser

- Symptom: The app shows a "wallet not detected" / "connect wallet" error, the Freighter button does nothing, or the UI warns that the current browser is unsupported. Wallet-dependent flows (connect, balance, signing) are unavailable.
- Cause: One of the following:
  - The browser is not on the supported list in the [compatibility matrix](./compatibility.md) (for example an outdated browser or a browser without extension support).
  - The Freighter extension is installed but disabled, or the page was opened before the extension finished loading.
  - The installed Freighter version is older than the minimum supported version listed in the [compatibility matrix](./compatibility.md).
- Solution:
  1. Check your browser and Freighter version against the [compatibility matrix](./compatibility.md).
  2. Switch to a supported browser, or update your browser to a supported version.
  3. Confirm the Freighter extension is installed and enabled in your browser's extension manager, then reload the page.
  4. Update Freighter to the latest version if it is below the minimum supported version.
  5. If the client is still unsupported, follow the fallback behavior described in the [compatibility matrix](./compatibility.md) (read-only browsing remains available; wallet actions are disabled).

### 22. `Network mismatch: wallet on a different Stellar network than the app`

- Symptom: The app reports a network mismatch, or wallet actions fail with a network error even though Freighter is connected. Signing is blocked until the networks match.
- Cause: Freighter is configured for a different Stellar network (for example Testnet vs. Mainnet or Futurenet) than the network the app is configured to use via `VITE_STELLAR_NETWORK`.
- Solution:
  1. Open Freighter and switch to the network the app expects (see the network settings in the [compatibility matrix](./compatibility.md)).
  2. Alternatively, if you are running the app locally, set `VITE_STELLAR_NETWORK` in your `.env` to match the network selected in Freighter, then restart the frontend dev server.
  3. Reload the page and reconnect the wallet. Signing remains blocked until both sides report the same network.
  4. If the mismatch persists, confirm the network passphrase and RPC endpoint in your configuration match the target environment (see entry 7 above).

### 23. `Unsupported Freighter version`

- Symptom: The app warns that the installed Freighter version is unsupported, or wallet flows fail after a Freighter update.
- Cause: The installed Freighter version is below the minimum supported version, or is a version not listed as tested in the [compatibility matrix](./compatibility.md).
- Solution:
  1. Compare your Freighter version (shown in the extension's settings/about panel) with the supported versions in the [compatibility matrix](./compatibility.md).
  2. Update Freighter through your browser's extension store to a supported version.
  3. Reload the app and reconnect the wallet.
  4. If you are on the latest Freighter release and it is not yet listed as supported, check the [compatibility matrix](./compatibility.md) for the documented fallback behavior and report the version so it can be tested.
## Indexer Consistency and Recovery

For the full procedure — checkpoints, event replay, duplicate handling, and repair after an RPC or database outage — see the [Indexer Consistency and Recovery Guide](./indexer-consistency-and-recovery.md). The guide contains the tested commands for measuring lag and restoring consistency; use those commands instead of editing the database by hand or issuing unreviewed contract calls.

### 21. Indexer lag is growing or the API serves stale data

- Symptom: Contract events are not reflected in the API, the indexer's last processed ledger falls behind the chain head, or lag metrics keep increasing.
- Cause: The poller is slow, the RPC endpoint is throttling or unreachable, or the indexer process is not running.
- Solution: Follow the "Check current lag" commands in the [Indexer Consistency and Recovery Guide](./indexer-consistency-and-recovery.md) to measure lag against the chain head. Confirm the poller is running and its RPC endpoint is reachable, then let the indexer catch up. Do not advance the checkpoint manually to hide lag.

### 22. Checkpoint mismatch or indexer refuses to resume

- Symptom: The indexer reports a checkpoint that does not match the ledger it is replaying from, or it refuses to start from the stored checkpoint.
- Cause: The checkpoint was written by a different network or contract deployment, a partial write occurred during a crash, or the database was restored from a backup taken at a different point.
- Solution: Use the checkpoint inspection and reset commands documented in the [Indexer Consistency and Recovery Guide](./indexer-consistency-and-recovery.md) to reconcile the checkpoint with the intended network and contract. Never edit checkpoint rows directly in the database.

### 23. Duplicate events or double-counted balances

- Symptom: The same contract event appears more than once, balances or totals are inflated, or replaying a ledger range produces duplicates.
- Cause: Events were replayed from an earlier checkpoint, or a retry after an RPC timeout re-delivered an event that had already been processed.
- Solution: The indexer deduplicates by event identity; verify the deduplication key and replay range using the commands in the [Indexer Consistency and Recovery Guide](./indexer-consistency-and-recovery.md). Re-run the documented replay procedure for the affected ledger range rather than deleting rows manually.

### 24. Recovery after an RPC or database outage

- Symptom: The indexer stopped processing during an RPC outage or database restart and has not resumed, or it reports integrity errors after the outage.
- Cause: The poller exited on repeated RPC failures, or the database connection was lost mid-write.
- Solution: Restore the RPC endpoint or database first, confirm it is healthy, then follow the outage recovery steps in the [Indexer Consistency and Recovery Guide](./indexer-consistency-and-recovery.md) to resume from the last consistent checkpoint and replay any missed ledger range. If the database reports an integrity error, see items 17–19 above and restore from backup instead of reinitializing.

## Quick Hints

- Always run `npm install` in both `backend/` and `frontend/` after pulling updates.
- Before reporting wallet issues, check your browser and Freighter version against the [compatibility matrix](./compatibility.md).
- Use `docker compose logs <service>` to inspect failing service output.
- Validate environment variables before startup: missing or malformed secrets are the most common source of failures.
- If deployment still fails, check the exact error message before applying a generic fix.
- Never delete or reinitialize an index database to clear an integrity error; restore from backup or run migrations instead.
- When rate limits behave unexpectedly, check trusted proxy configuration before adjusting limit values.
- During a blockchain outage, `cached`/`stale` badges and `503 RPC_DEGRADED`/`TX_UNCONFIRMED` responses are expected degraded-mode behavior; check `/health/ready` and never assume an unconfirmed write succeeded.

## Support and escalation

See [support channels and record corrections](support.md) for the right owner,
first-response targets and what to exclude from a ticket.
- For RPC and wallet errors (rate limits, stale network state, invalid signatures, unavailable wallets), see [RPC and Wallet Failures](#rpc-and-wallet-failures) and never paste secret keys, seed phrases, signed XDR/challenges, or JWTs into tickets.
- For RPC and wallet errors, see [RPC and Wallet Failures](#rpc-and-wallet-failures) above, and never paste secret keys, seed phrases, signed XDR/challenges, or JWTs into tickets.
