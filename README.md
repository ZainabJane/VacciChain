#  Vacci-Chain

[![CI](https://github.com/ZainabJanee/VacciChain/actions/workflows/ci.yml/badge.svg)](https://github.com/ZainabJanee/VacciChain/actions/workflows/ci.yml)

> Blockchain-based vaccination records on Stellar — soulbound, verifiable, tamper-evident.

VacciChain is a reference implementation that lets organizations issue vaccination records as non-transferable NFTs (soulbound tokens) on the Stellar network via Soroban smart contracts. Patients hold records in their Stellar wallets. Third parties can verify status on-chain without a central database.

> **Compliance status:** VacciChain is **not** certified or approved for production healthcare use, and makes no claim of compliance with HIPAA, GDPR, or any other health-data or privacy regulation. A jurisdictional and data-protection assessment is tracked in [docs/compliance-assessment.md](docs/compliance-assessment.md); see also the [Privacy Policy](docs/privacy-policy.md). Do not deploy to mainnet with real patient data until that assessment is complete and signed off by qualified counsel.
> Blockchain-based vaccination records on Stellar — soulbound, non-transferable, and verifiable on-chain.

VacciChain lets governments and healthcare providers issue vaccination records as non-transferable NFTs (soulbound tokens) on the Stellar network via Soroban smart contracts. Patients hold records in their Stellar wallets. Schools, employers, and border agencies can query vaccination status on-chain without relying on a central database.

Records are immutable once written to the contract and cannot be transferred between wallets. VacciChain does **not** verify the truthfulness of the data an issuer supplies, and the integrity of records depends on the security of issuer and admin keys. See [Limitations and Disclaimers](#️-limitations-and-disclaimers).

---

##  Features

-  **Issuer-gated minting** — only addresses authorized by the contract admin can issue vaccination NFTs
-  **Soulbound tokens** — transfer attempts are reverted at the contract level
-  **On-chain verification** — any third party can query the vaccination records associated with a wallet address
-  **SEP-10 authentication** — Stellar Web Auth challenges with expiry and single-use nonces for replay-resistant sessions
-  **Analytics service** — vaccination rates, issuer activity, and anomaly detection
-  **Fully dockerized** — one command to spin up the entire stack

---

## 🌐 Public Demo Environment

You can explore VacciChain without setting up a local environment by visiting our live demo.

> **⚠️ DEMO ONLY — TESTNET — NOT REAL MEDICAL DATA**
>
> This environment runs exclusively on **Stellar Testnet**. It is a resettable demonstration sandbox and must never be used to store real patient, vaccination, or other medical records. All demo records are synthetic and are **deleted on a schedule** (weekly, every Sunday at 00:00 UTC). Demo setup uses isolated test credentials and cannot be pointed at mainnet by default.

* **Network:** Stellar Testnet only (mainnet is not supported for the demo)
* **Data:** Synthetic demo records only — **no real medical data**
* **Reset Schedule:** Weekly (Every Sunday at 00:00 UTC) — all demo data is wiped
* **Credentials:** Isolated demo-only keys; never reuse production keys here

### Testing as an Issuer
To evaluate the issuer flow (minting and revoking records), you can connect your Freighter wallet using testnet credentials. **Ensure your wallet is set to Testnet.** Confirmation screens in the demo UI repeat that the network is Testnet and that data will be reset.

> **⚠️ Security Warning:** The demo database and contract state are wiped periodically. Anything you create in the demo will be lost.

## 🚀 Staging Environment

A production-equivalent staging environment is automatically deployed on every merge to `main`:

* **URL:** https://staging.vaccichain.example.com
* **Network:** Stellar Testnet
* **Deployment:** Automatic via GitHub Actions
* **Infrastructure:** AWS ECS Fargate

See [docs/staging-environment.md](docs/staging-environment.md) for testing and monitoring procedures.

For database schema upgrades, backup schedules, retention, restore verification, and recovery objectives, see [docs/database-migration-backup.md](docs/database-migration-backup.md).

---

##  Architecture

```
vacci-chain/
├── contracts/                   # Rust — Soroban smart contracts
│   ├── src/
│   │   ├── lib.rs               # Contract entrypoint
│   │   ├── mint.rs              # Issue vaccination NFT
│   │   ├── verify.rs            # On-chain verification logic
│   │   ├── storage.rs           # Key-value storage schemas
│   │   └── events.rs            # Contract event definitions
│   ├── Cargo.toml
│   └── Makefile                 # build, test, deploy targets
│
├── backend/                     # Node.js — Express REST API
│   ├── src/
│   │   ├── routes/
│   │   │   ├── auth.js          # SEP-10 challenge + verify
│   │   │   ├── vaccination.js   # Issue and fetch records
│   │   │   ├── verify.js        # Public verification endpoint
│   │   │   ├── admin.js         # Admin: issuer allowlist management
│   │   │   ├── consent.js       # Patient consent grants + revocations
│   │   │   └── onboarding.js    # Issuer onboarding workflow
│   │   ├── middleware/
│   │   │   ├── auth.js          # JWT guard middleware
│   │   │   ├── issuer.js        # Authorized issuer check
│   │   │   └── admin.js         # Admin role guard
│   │   ├── stellar/
│   │   │   ├── sep10.js         # Challenge generation + signature verify
│   │   │   └── soroban.js       # Contract invocation helpers
│   │   ├── db/                  # Database access layer + migrations
│   │   └── app.js
│   ├── package.json
│   └── Dockerfile
│
├── frontend/                    # React — patient, issuer & admin UI
│   ├── src/
│   │   ├── pages/
│   │   │   ├── Landing.jsx
│   │   │   ├── PatientDashboard.jsx
│   │   │   ├── IssuerDashboard.jsx
│   │   │   ├── IssuerOnboarding.jsx
│   │   │   ├── AdminDashboard.jsx
│   │   │   ├── ConsentSettings.jsx
│   │   │   └── VerifyPage.jsx
│   │   ├── hooks/
│   │   │   ├── useFreighter.js  # Wallet connect + SEP-10 flow
│   │   │   └── useVaccination.js
│   │   └── components/
│   │       ├── NFTCard.jsx
│   │       └── VerificationBadge.jsx
│   ├── package.json
│   └── Dockerfile
│
├── python-service/              # Python — FastAPI analytics
│   ├── main.py
│   ├── routes/
│   │   ├── analytics.py         # Vaccination rates, issuer stats
│   │   └── batch.py             # Bulk verification scripts
│   ├── requirements.txt
│   └── Dockerfile
│
├── indexing/                    # Event indexer — contract event ingestion
│   ├── src/                     # Streams Soroban events into the database
│   └── Dockerfile
│
├── database/                    # Schema, migrations, seed data
│   └── migrations/
│
├── infra/                       # Infrastructure as code (AWS ECS Fargate, Terraform)
│   ├── terraform/
│   └── Dockerfile
│
├── monitoring/                  # Prometheus, Grafana, alerting rules
│   ├── dashboards/
│   └── alerts/
│
├── docs/                        # Authoritative documentation
├── scripts/                     # Setup, deployment, and maintenance scripts
└── docker-compose.yml
```

### Service boundaries

| Component | Responsibility | Talks to |
|---|---|---|
| `contracts/` | On-chain source of truth: minting, soulbound enforcement, issuer allowlist | Stellar / Soroban RPC |
| `backend/` | REST API, SEP-10 auth, admin, consent, onboarding, database access | Contracts, database, indexer |
| `frontend/` | Patient, issuer, and admin web UI | Backend API, Freighter |
| `python-service/` | Analytics, anomaly detection, bulk verification | Backend API |
| `indexing/` | Ingests contract events into the database for querying | Soroban RPC, database |
| `database/` | Persistent storage schema and migrations | Backend, indexer |
| `infra/` | Provisioning and deployment (AWS ECS Fargate) | CI/CD |
| `monitoring/` | Metrics, dashboards, and alerting | All services |

### Documentation index

Start here — each component has one authoritative document:

| Area | Authoritative document |
|---|---|
| Backend API & services | [backend/README.md](backend/README.md) |
| Smart contracts | [contracts/README.md](contracts/README.md) |
| Infrastructure & deployment | [infra/README.md](infra/README.md) |
| Monitoring & alerting | [monitoring/README.md](monitoring/README.md) |
| Full directory map | [docs/folder-structure.md](docs/folder-structure.md) |
| Environment variables | [docs/configuration.md](docs/configuration.md) |
| Developer setup walkthrough | [docs/setup-guide.md](docs/setup-guide.md) |
| API reference | [docs/api-reference.md](docs/api-reference.md) |
| Troubleshooting | [docs/troubleshooting.md](docs/troubleshooting.md) |
| Release history | [CHANGELOG.md](CHANGELOG.md) |

See the visual architecture diagram in [docs/architecture.mmd](docs/architecture.mmd) and the rendered SVG below:

![VacciChain Architecture](docs/architecture.svg)

For an expanded developer setup walkthrough see [docs/setup-guide.md](docs/setup-guide.md).

API integrators should consult the full API reference at [docs/api-reference.md](docs/api-reference.md) and the [authentication and role matrix](docs/api-authorization-matrix.md). Before relying on a verification result, read [what public verification proves and does not prove](docs/public-verification-privacy.md). Contract release, upgrade and rollback steps are in the [deployment runbook](docs/contract-deployment-runbook.md).
See [Troubleshooting Guide](docs/troubleshooting.md) for common contract deployment, backend startup, frontend build, and Docker issues.
See [Browser and Wallet Compatibility](docs/compatibility.md) for the full compatibility matrix, tested critical wallet flows, and troubleshooting paths for extension and network mismatch issues.

See [CHANGELOG](CHANGELOG.md) for release history and versioned feature tracking.

---

##  Architecture Decision Records

Material architecture choices — including data storage, privacy, scaling, and operational ownership — must be recorded as an ADR using the [ADR template](docs/adr/template.md). Decisions that are still open should be committed as **proposed** ADRs so the rationale and trade-offs are discoverable before implementation.

| ADR | Title | Status |
|---|---|---|
| [001](docs/adr/001-stellar-soroban-choice.md) | Stellar + Soroban as the contract platform | Accepted |
| [002](docs/adr/002-soulbound-token-design.md) | Soulbound (non-transferable) token design | Accepted |
| [003](docs/adr/003-sep10-authentication.md) | SEP-10 authentication for sessions | Accepted |
| [004](docs/adr/004-python-analytics-separation.md) | Separate Python analytics service | Accepted |
| [005](docs/adr/005-patient-allowlist.md) | Patient allowlist for record issuance | Proposed |
| [template](docs/adr/template.md) | ADR template (copy for new decisions) | — |

Status values are `accepted`, `superseded` (link the replacing ADR), or `proposed`.

---

##  Operations & Releases

- [Service Level Objectives and On-Call](docs/slo-oncall.md) — availability, latency, and data freshness goals, error budgets, alert ownership, and support boundaries.
- [Release and Change-Management Guide](docs/release-guide.md) — versioning, changelog updates, environment promotion, rollback, and release communication.

---

##  Tech Stack

| Layer | Technology |
|---|---|
| Smart Contracts | Rust · Soroban SDK |
| Backend | Node.js · Express.js · Stellar SDK |
| Frontend | React · Freighter API |
| Analytics | Python · FastAPI |
| Auth | SEP-10 · JWT |
| Infrastructure | Docker · Docker Compose |
| Network | Stellar Testnet (mainnet not yet supported — see [compliance assessment](docs/compliance-assessment.md)) |

---

##  Smart Contract

The Soroban contract (`contracts/`) enforces all core rules. No backend can override it.

### Functions

| Function | Access | Description |
|---|---|---|
| `mint_vaccination(patient, vaccine, date, issuer)` | Issuer only | Issues a soulbound vaccination NFT |
| `transfer(...)` | Blocked | Always reverts — tokens are non-transferable |
| `verify_vaccination(wallet)` | Public | Returns vaccination status + metadata list |
| `add_issuer(address)` | Admin only | Authorizes a new healthcare provider |
| `revoke_issuer(address)` | Admin only | Removes issuer authorization |

### Storage Schema

```
patient_address  →  Vec<token_id>
token_id         →  VaccinationRecord { vaccine_name, date, issuer, timestamp }
issuer_address   →  bool (authorized)
```

### Security Controls
- Issuer allowlist checked on every mint
- Duplicate record detection before minting
- All inputs validated at contract boundary
- Replay protection via SEP-10 nonces
- No reentrancy patterns — single-entry invocation model
- Safe arithmetic throughout
- All critical actions emit on-chain events

These controls constrain how records are written and transferred. They do not validate whether the vaccine, date, or issuer-supplied details are factually correct, and they do not protect against compromise of an authorized issuer or admin key.

---

##  Backend API

Base URL: `http://localhost:4000/v1`

> All endpoints are versioned. Responses include an `API-Version: 1` header.
> Unversioned paths (`/auth/...`, `/vaccination/...`, etc.) return a `308 Permanent Redirect` to `/v1/...` with a `Deprecation: true` header.

### Auth

| Method | Endpoint | Description |
|---|---|---|
| POST | `/auth/sep10` | Generate SEP-10 challenge transaction |
| POST | `/auth/verify` | Verify signed challenge, issue JWT |

### Vaccination

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| POST | `/vaccination/issue` | Issuer JWT | Mint NFT via Soroban contract |
| GET | `/vaccination/:wallet` | JWT | Fetch all records for a wallet |

### Verification

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| GET | `/verify/:wallet` | None | Public vaccination status check |

---

##  Browser and Wallet Compatibility

VacciChain requires a browser with the Freighter wallet extension installed to connect a wallet and sign SEP-10 challenges. The public verification page works without a wallet.

| Client | Supported | Notes |
|---|---|---|
| Chrome / Chromium | Latest 2 stable versions | Primary supported browser |
| Firefox | Latest 2 stable versions | Supported |
| Microsoft Edge | Latest 2 stable versions | Supported |
| Safari | Not supported | Freighter extension is unavailable |
| Mobile browsers | Not supported | No extension support; use the verification page only |

| Wallet | Supported | Notes |
|---|---|---|
| Freighter | v2.0.0 or newer | Required for connect, SEP-10 signing, and issuer flows |
| Other Stellar wallets | Not supported | No wallet-connect integration yet |

| Network | Supported | Notes |
|---|---|---|
| Stellar Testnet | Yes | Default for demo and staging environments |
| Stellar Mainnet | Yes | Requires matching `STELLAR_NETWORK` and `STELLAR_NETWORK_PASSPHRASE` configuration |

**Fallback behavior for unsupported clients:**

- If Freighter is not installed or the version is below the minimum, the connect wallet action is disabled and an inline message links to the Freighter install page.
- If the wallet is on a different network than the app, signing is blocked and the UI prompts the user to switch networks in Freighter.
- If the browser is unsupported, the app shows a compatibility notice and directs users to the public verification page, which needs no wallet.

See [docs/compatibility.md](docs/compatibility.md) for the full compatibility matrix, tested critical wallet flows, and troubleshooting paths for extension and network mismatch issues.

---

##  Frontend Pages

**Landing** — Project overview and connect wallet CTA

**Patient Dashboard** — View all vaccination NFTs held in connected wallet, with vaccine name, date, and issuer details

**Issuer Dashboard** — Authorized issuers can fill and submit the vaccination form; mints directly to patient wallet via contract

**Verification Page** — Enter any Stellar wallet address and get an instant on-chain verification result with badge

---

## 🐍 Analytics Service

Base URL: `http://localhost:8001`

| Endpoint | Description |
|---|---|
| `GET /analytics/rates` | Vaccination rates by vaccine type and region |
| `GET /analytics/issuers` | Issuer activity — volume, frequency, last active |
| `POST /batch/verify` | Bulk verify a list of wallet addresses |
| `GET /analytics/anomalies` | Flag unusual minting patterns |

---

##  SEP-10 Auth Flow

```
Client (Freighter)                Backend                    Stellar Network
      │                              │                              │
      │── POST /auth/sep10 ─────────►│                              │
      │                              │── build challenge tx ───────►│
      │◄── challenge tx ─────────────│                              │
      │                              │                              │
      │── sign with wallet ──────────┤                              │
      │                              │                              │
      │── POST /auth/verify ────────►│                              │
      │     { signed_tx }            │── verify signature ─────────►│
      │                              │◄── valid ────────────────────│
      │◄── JWT ──────────────────────│                              │
```

---

##  Docker Setup

```bash
# Start all services
docker compose up --build

# Services and ports
# frontend        → http://localhost:3000
# backend         → http://localhost:4000
# python-service  → http://localhost:8001
```

`docker-compose.yml` wires all services on an internal `vaccichain` network. Only frontend, backend, and analytics ports are exposed to the host.

---

##  Quick Start

This guide walks a clean machine through installing every toolchain, configuring test credentials, starting all services, and running the checks. It is validated on Ubuntu 22.04/24.04 (x86_64) with bash; see the platform caveats at the end of this section.

### Prerequisites

| Tool | Version | Install (Linux) |
|---|---|---|
| Git | 2.40+ | `sudo apt-get install -y git` |
| Rust | stable | `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \| sh -s -- -y` |
| WASM target | — | `rustup target add wasm32-unknown-unknown` |
| Soroban CLI | latest | `cargo install --locked soroban-cli` |
| Node.js | 18+ (20 LTS recommended) | via [nvm](https://github.com/nvm-sh/nvm): `nvm install 20` |
| Python | 3.11+ | `sudo apt-get install -y python3.11 python3.11-venv` |
| Docker Engine + Compose v2 | 24+ | [Docker install docs](https://docs.docker.com/engine/install/ubuntu/) |
| Gitleaks | latest | `sudo apt-get install -y gitleaks` (or download a release binary) |
| Freighter Wallet | latest | [browser extension](https://www.freighter.app/) |

After installing Rust, reload your shell (`source "$HOME/.cargo/env"`) so `cargo` and `soroban` are on `PATH`.

### 1. Clone & configure

```bash
git clone https://github.com/your-org/vacci-chain.git
cd vacci-chain
cp .env.example .env
# Fill in your Stellar keys and contract IDs (see Environment Variables below)
```

For local development you can generate throwaway testnet keys with `soroban keys generate dev-admin --network testnet` and `soroban keys generate dev-issuer --network testnet`, then fund them via Friendbot. Never commit real keys — `.env` is git-ignored.

### 2. Setup secret scanning protection

```bash
# Linux/macOS
./scripts/setup-git-hooks.sh

# Windows
.\scripts\setup-git-hooks.ps1
```

This installs [Gitleaks](https://github.com/gitleaks/gitleaks) pre-commit hooks to prevent accidental commits of Stellar secret keys, JWT secrets, and other credentials. See [docs/secret-scanning-setup.md](docs/secret-scanning-setup.md) for details.

### 3. Deploy the contract

```bash
cd contracts
make build       # compile to WASM
make deploy      # deploy to testnet, outputs CONTRACT_ID
make test        # run contract unit tests
cd ..
```

Copy the printed `CONTRACT_ID` into `VACCINATIONS_CONTRACT_ID` in `.env`.

### 4. Run with Docker

```bash
docker compose up --build
```

This starts the frontend, backend, python-service, indexer, and database. Apply database migrations if they are not run automatically by the compose entrypoint:

```bash
docker compose exec backend npm run migrate
```

### 5. Run locally (without Docker)

```bash
# Backend
cd backend && npm install && npm run migrate && npm run dev

# Frontend (new terminal)
cd frontend && npm install && npm run dev

# Python service (new terminal)
cd python-service && python3 -m venv .venv && source .venv/bin/activate \
  && pip install -r requirements.txt && uvicorn main:app --port 8001

# Indexer (new terminal)
cd indexing && npm install && npm run dev
```

### 6. Run the checks

```bash
# Smart contract
cd contracts && cargo test && cd ..

# Backend
cd backend && npm test && cd ..

# Frontend
cd frontend && npm test && cd ..

# Python service
cd python-service && pytest && cd ..

# Indexer
cd indexing && npm test && cd ..

# Full stack via Docker
docker compose config --quiet
```

### Platform caveats

- **Linux (Ubuntu/Debian):** the commands above are validated. On Fedora/Arch substitute `dnf`/`pacman` for `apt-get`; package names may differ.
- **macOS:** install toolchains with Homebrew (`brew install git node python@3.11 gitleaks`); Docker Desktop provides Compose v2. `sed -i` syntax differs from GNU sed.
- **Windows:** use WSL2 with an Ubuntu image and follow the Linux steps; native PowerShell users should run `.\scripts\setup-git-hooks.ps1` and use `docker compose` from Docker Desktop.
- **ARM64:** Soroban CLI and Docker images build from source on arm64 and take noticeably longer; prebuilt images are published for `linux/amd64` only.

For an expanded walkthrough, troubleshooting, and CI parity notes see [docs/setup-guide.md](docs/setup-guide.md).

---

##  Environment Variables

Copy `.env.example` to `.env` and fill in the required values. The backend validates all variables at startup and exits with a clear error message if anything is missing or malformed.

| Variable | Required | Default | Description |
|---|---|---|---|
| `STELLAR_NETWORK` | no | `testnet` | `testnet` or `mainnet` |
| `HORIZON_URL` | yes | — | Horizon REST API URL for the chosen network |
| `SOROBAN_RPC_URL` | yes | — | Soroban RPC endpoint for contract calls |
| `STELLAR_NETWORK_PASSPHRASE` | yes | — | Must exactly match the target network |
| `VACCINATIONS_CONTRACT_ID` | yes | — | Deployed contract address (starts with `C`) |
| `ADMIN_SECRET_KEY` | yes | — | Signs admin contract invocations (starts with `S`) |
| `ADMIN_PUBLIC_KEY` | yes | — | Grants `issuer` role on SEP-10 login (starts with `G`) |
| `SEP10_SERVER_KEY` | yes | — | Signs SEP-10 challenge transactions (starts with `S`) |
| `ISSUER_SECRET_KEY` | yes | — | Signs mint/revoke transactions (starts with `S`) |
| `JWT_SECRET` | yes | — | Signs JWTs; rotate to invalidate all sessions |
| `PORT` | no | `4000` | Backend listen port |
| `RATE_LIMIT_SEP10` | no | `10` | Max SEP-10 requests per IP per minute |
| `RATE_LIMIT_VERIFY` | no | `60` | Max verify requests per IP per minute |
| `AUDIT_LOG_PATH` | no | `./audit.log` | Path to append-only NDJSON audit log |
| `ANALYTICS_PORT` | no | `8001` | Python analytics service port |
| `BACKEND_URL` | no | `http://backend:4000` | Analytics service → backend base URL |
| `ANOMALY_THRESHOLD` | no | `50` | Mint count above which an issuer is flagged |
| `ANOMALY_SCHEDULE_MINUTES` | no | `15` | How often (minutes) the anomaly check runs |
| `ALERT_WEBHOOK_URL` | no | — | Webhook URL to POST alerts to (Slack/PagerDuty/email) |
| `ALERT_WEBHOOK_TYPE` | no | `slack` | Webhook payload format: `slack`, `pagerduty`, or `email` |
| `PAGERDUTY_ROUTING_KEY` | no | — | PagerDuty Events API v2 routing key (required when `ALERT_WEBHOOK_TYPE=pagerduty`) |
| `ALERT_EMAIL_TO` | no | — | Recipient address (required when `ALERT_WEBHOOK_TYPE=email`) |

For full descriptions, format rules, and examples see [docs/configuration.md](docs/configuration.md).

---

##  Testing

```bash
# Smart contract tests
cd contracts && cargo test

# Backend tests
cd backend && npm test

# Python service tests
cd python-service && pytest
```

For the cross-service test strategy — what is validated at unit, contract, integration, browser, and deployment levels, the ownership map for critical user journeys and system properties, CI-required checks, and locally runnable commands — see [docs/test-strategy.md](docs/test-strategy.md).

---

##  Security Notes

The following controls are implemented in the current codebase:

- **Security headers** — CSP, X-Frame-Options, and other headers are configured to mitigate XSS, clickjacking, and MIME sniffing (see [docs/security-headers.md](docs/security-headers.md))
- Soulbound enforcement is at the **contract level** — transfer calls revert in the contract, so no UI or backend can move a token
- Issuer authorization is **on-chain** — adding/removing issuers requires an admin-signed contract call
- SEP-10 challenges expire after 5 minutes and are single-use
- JWTs are short-lived (1 hour) and scoped by role (`patient` | `issuer`)
- All contract events are emitted and indexable for audit trails
- HTTP security headers (CSP, HSTS, X-Frame-Options, etc.) are documented in [docs/security-headers.md](docs/security-headers.md)
- **Data protection & privacy** — applicable health-data and privacy obligations have **not** yet been assessed or certified. See [docs/compliance-assessment.md](docs/compliance-assessment.md) and the [Privacy Policy](docs/privacy-policy.md). No compliance claim should be made until qualified counsel signs off.

---

##  Reporting a Vulnerability

**Please do not open public GitHub issues, pull requests, or discussions for security vulnerabilities.**

- **Security contact:** `security@vaccichain.example.com` (see [SECURITY.md](SECURITY.md) for the full contact and escalation details)
- **Disclosure policy:** [SECURITY.md](SECURITY.md) — private reporting channel, triage, disclosure, and remediation timelines
- **Repository metadata:** the security contact and policy are also published via GitHub's [security policy](SECURITY.md) and repository security advisories

When reporting, share only what is necessary to reproduce and triage the issue — a description of the affected component, the impact, and minimal reproduction steps. **Never include real patient data, vaccination records, wallet secret keys, JWTs, or other credentials.** Use testnet accounts and synthetic data in any proof of concept.

We aim to acknowledge reports within 2 business days, complete initial triage within 5 business days, and coordinate disclosure within 90 days of the report (sooner once a fix is released). See [SECURITY.md](SECURITY.md) for the full process.
- Contract events are emitted for critical actions and can be indexed for audit trails

These controls reduce specific classes of misuse but are not a guarantee of overall system security. In particular, anyone holding an authorized issuer or admin secret key can mint or revoke records, and the contract cannot detect incorrect data supplied by an authorized issuer.

---

## 🛡️ Limitations and Disclaimers

- **Not certified or regulator-approved.** VacciChain is not certified, accredited, or approved by any regulator or public health authority. Nothing in this repository or its documentation should be read as a claim of regulatory compliance (for example HIPAA, GDPR, or national immunization registry requirements).
- **Data truthfulness is not verified.** The contract records what an authorized issuer submits. It does not confirm that a vaccination occurred, that the vaccine or date is accurate, or that the issuer followed clinical or legal requirements.
- **Key security is the trust anchor.** Record integrity depends on the operational security of issuer and admin keys. A compromised authorized key can issue or revoke records.
- **On-chain data is public and pseudonymous.** Wallet addresses and vaccination metadata written to the contract are visible to anyone. They are pseudonymous, not anonymous, and may be linkable to individuals through other data.
- **Legal and compliance review is required.** Deploying VacciChain for real-world use requires review by qualified legal and compliance stakeholders in each jurisdiction, including data protection, medical record, and accessibility obligations.
- **Testnet and demo environments are not production.** Demo and staging environments run on Stellar Testnet and are reset periodically; do not store real patient data in them.

---

##  License

MIT © VacciChain Contributors

---

## 🗺️ Roadmap

| Milestone | Target | Focus |
|-----------|--------|-------|
| v0.1 — Testnet MVP | 2026-06-30 | Core contract, backend, frontend, CI |
| v0.2 — Security Hardening | 2026-09-30 | Auth hardening, audit, onboarding |
| v1.0 — Mainnet Launch | 2026-12-31 | Production deployment (gated on completed compliance assessment — see [docs/compliance-assessment.md](docs/compliance-assessment.md)) |
| v1.0 — Mainnet Launch | 2026-12-31 | Production deployment, legal and compliance review |

See [docs/roadmap.md](docs/roadmap.md) for full milestone details, success criteria, and issue triage.
