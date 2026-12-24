# Setup Guide — VacciChain

This guide walks a new developer from a clean machine to a running local stack. It is validated on Ubuntu 22.04/24.04 LTS (x86_64) and includes caveats for macOS and Windows (WSL2).

> **Supported environments**
> - **Linux (primary):** Ubuntu 22.04+ / Debian 12+ (x86_64). Other distros should work with equivalent package names.
> - **macOS:** 13+ (Apple Silicon or Intel). Use Homebrew for system packages.
> - **Windows:** Windows 11 with **WSL2** (Ubuntu 22.04+). Native Windows shells are not supported; run all commands inside WSL2.

## 0. Prerequisites

| Tool | Version | Purpose |
| --- | --- | --- |
| Git | >= 2.30 | Source control |
| Node.js | 18.x (LTS) | Frontend + backend |
| npm | >= 9 (bundled with Node 18) | Package manager |
| Python | 3.11+ | Python analytics service |
| Rust | stable | Contract development |
| `wasm32-unknown-unknown` target | matching Rust | Contract build |
| `soroban-cli` | latest | Contract build/deploy |
| Docker Engine | 23+ | Local stack |
| Docker Compose | v2 (`docker compose`) | Local stack |
| Freighter wallet | browser extension | Local testing |

## 1. Install toolchains

### Linux (Ubuntu/Debian)

```bash
sudo apt-get update
sudo apt-get install -y git curl build-essential pkg-config libssl-dev python3 python3-venv python3-pip

# Node.js 18 via nvm
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.7/install.sh | bash
source ~/.nvm/nvm.sh
nvm install 18
nvm use 18

# Rust + wasm target
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
source "$HOME/.cargo/env"
rustup target add wasm32-unknown-unknown

# Soroban CLI (prebuilt binary; see Soroban docs for alternatives)
cargo install --locked soroban-cli

# Docker Engine + Compose v2 (official convenience script)
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker "$USER"   # log out/in afterwards
docker compose version
```

### macOS

```bash
brew install git nvm python@3.11
# follow nvm post-install instructions, then:
nvm install 18 && nvm use 18

curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
source "$HOME/.cargo/env"
rustup target add wasm32-unknown-unknown
cargo install --locked soroban-cli

# Docker Desktop for Mac provides Docker Engine + Compose v2
brew install --cask docker
```

**macOS caveats**
- Apple Silicon: ensure Docker Desktop is set to use the Apple Virtualization framework; some images may run under emulation and be slower.
- `nvm` requires the shell profile snippet from its installer to be sourced in every new terminal.

### Windows (WSL2)

1. In an elevated PowerShell: `wsl --install -d Ubuntu-22.04`, then reboot and finish Ubuntu user setup.
2. Install Docker Desktop for Windows and enable **Settings → Resources → WSL Integration** for your Ubuntu distro.
3. Inside the WSL2 Ubuntu terminal, follow the **Linux** instructions above.

**Windows caveats**
- Clone the repository inside the WSL filesystem (e.g. `~/projects/VacciChain`), not under `/mnt/c/...`; file I/O across the boundary is slow and breaks file watching.
- Keep Docker Desktop running before invoking `docker compose`.
- Do not mix native Windows Node/Python with WSL2 tooling.

## 2. Clone the repository

```bash
git clone https://github.com/dev-fatima-24/VacciChain.git
cd VacciChain
cp .env.example .env
```

## 3. Configure environment and test credentials

Open `.env` and set the following. **Never commit `.env` or real secrets.**

| Variable | Description |
| --- | --- |
| `HORIZON_URL` | Stellar Horizon endpoint (e.g. Testnet `https://horizon-testnet.stellar.org`) |
| `SOROBAN_RPC_URL` | Soroban RPC endpoint for the chosen network |
| `ADMIN_SECRET_KEY` | Test-only Stellar secret key for the admin/issuer account |
| `ADMIN_PUBLIC_KEY` | Matching public key |
| `VACCINATIONS_CONTRACT_ID` | Deployed contract ID (set after step 6) |
| `SEP10_SERVER_KEY` | Test-only signing key for SEP-10 auth |
| `JWT_SECRET` | Random local-only string for session tokens |

**Generating test credentials (Testnet only):**

```bash
# Create and fund a throwaway Testnet account via Friendbot
curl "https://friendbot.stellar.org?addr=<YOUR_PUBLIC_KEY>"
```

- Use **Testnet keys only** in local development. Never paste Mainnet keys into `.env`.
- Generate local-only random values at runtime rather than hardcoding them, e.g.:
  ```bash
  python3 -c "import secrets; print(secrets.token_urlsafe(32))"
  ```
- For Docker Compose, the same `.env` at the repo root is picked up automatically. If you run services natively, export the variables in each terminal (`set -a; source .env; set +a`).

## 4. Install project dependencies

### Backend

```bash
cd backend
npm ci
```

### Frontend

```bash
cd ../frontend
npm ci
```

### Python service

```bash
cd ../python-service
python3 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install -r requirements.txt
```

> On Windows/WSL2 use the same commands inside the Ubuntu terminal. On macOS/Linux, `source .venv/bin/activate` is the activation command.

## 5. Build & deploy the contract (Testnet)

```bash
cd contracts
rustup target add wasm32-unknown-unknown
make build
# Ensure ADMIN_SECRET_KEY / network env vars are exported or present in ../.env
make deploy
# Copy the printed CONTRACT_ID into ../.env as VACCINATIONS_CONTRACT_ID
```

Common errors:
- `wasm target missing`: run `rustup target add wasm32-unknown-unknown`.
- `soroban not found`: ensure `soroban-cli` is installed and `~/.cargo/bin` is on `PATH`.
- `insufficient balance`: fund the deployer account on Testnet via Friendbot first.

## 6. Start services with Docker Compose (recommended)

```bash
# from repo root
docker compose up --build
```

Services:
- Frontend: http://localhost:3000
- Backend: http://localhost:4000
- Python analytics: http://localhost:8001

Useful commands:

```bash
docker compose ps          # service status
docker compose logs -f     # follow logs
docker compose down        # stop and remove containers
docker compose down -v     # also remove volumes
```

**Platform caveats**
- Linux: if you see `permission denied` on the Docker socket, re-login after `usermod -aG docker` or run with `sudo` temporarily.
- macOS/Windows: confirm Docker Desktop is running and WSL integration is enabled (Windows).

## 7. Run without Docker (developer mode)

Open separate terminals from the repo root and export `.env` in each (`set -a; source .env; set +a`):

```bash
# backend
cd backend && npm run dev

# frontend
cd frontend && npm run dev

# python service
cd python-service && source .venv/bin/activate && uvicorn main:app --port 8001 --reload
```

## 8. Run checks and tests

Run these before opening a pull request:

```bash
# Backend
cd backend
npm run lint
npm test

# Frontend
cd ../frontend
npm run lint
npm test

# Python service
cd ../python-service
source .venv/bin/activate
pytest

# Contracts
cd ../contracts
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
make build

# Docker (validate compose file and images)
cd ..
docker compose config
docker compose build
```

## 9. Verify the installation

- Visit the frontend at http://localhost:3000 and connect Freighter (ensure the wallet is set to **Testnet**).
- Use the issuer flow to mint a test record.
- Call `GET /verify/:wallet` on the backend to confirm on-chain verification.

## Internationalization

The frontend ships with two supported locales: `en` (default) and `fr`. Any missing translation key falls back to `en`, so English strings must always be present.

When you add or change user-visible strings, add the corresponding entries to every locale file and run the locale-parity check before opening a PR:

```bash
cd frontend
npm run i18n:check
```

The check fails if any supported locale is missing a required key.

## Browser and Wallet Compatibility

The frontend targets modern evergreen browsers and the Freighter browser extension. The summary below covers the minimums; see [docs/compatibility.md](./compatibility.md) for the full compatibility matrix, the exact tested versions, and the critical wallet flows verified on each combination (connect, network switch, issuer mint, and `GET /verify/:wallet`).

| Client | Minimum supported | Notes |
| --- | --- | --- |
| Chrome / Chromium | 110+ | Primary target; Freighter extension supported |
| Edge | 110+ | Chromium-based; Freighter extension supported |
| Firefox | 110+ | Freighter extension supported |
| Safari | 16.4+ | Freighter extension availability varies; see compatibility matrix |
| Freighter extension | 2.0+ | Required for wallet connect and signing flows |
| Mobile browsers | Not supported | No extension support; use a desktop browser |

Required network settings:

- `HORIZON_URL` and `SOROBAN_RPC_URL` must point at the same network (Testnet by default).
- Freighter must be set to the matching network (Testnet for local development) before connecting.
- `VACCINATIONS_CONTRACT_ID` must be the contract deployed on that same network.

Fallback behavior for unsupported clients:

- If the browser is below the minimum version or Freighter is not installed, the frontend shows a compatibility notice instead of the wallet connect button and disables issuer actions.
- If Freighter is installed but set to a different network than the configured RPC/Horizon endpoints, the frontend blocks signing and prompts the user to switch networks.
- Read-only verification (`GET /verify/:wallet`) remains available without a wallet extension.

## Troubleshooting

- `Cannot connect to Horizon`: verify `HORIZON_URL` and network settings.
- `Contract not found`: ensure `VACCINATIONS_CONTRACT_ID` is set and the contract is deployed to the chosen network.
- SEP-10 errors: check `SEP10_SERVER_KEY` and system time (enable NTP).
- `docker: command not found` / socket errors: confirm Docker is installed and running; on Linux re-login after adding your user to the `docker` group.
- Slow file watching or installs on Windows: move the repo into the WSL2 filesystem (`~/...`).
- "Cannot connect to Horizon": verify `HORIZON_URL` and network settings
- "Contract not found": ensure `VACCINATIONS_CONTRACT_ID` is set and contract deployed to the chosen network
- SEP-10 errors: check `SEP10_SERVER_KEY` and system time (NTP)
- "Freighter extension not detected": confirm the extension is installed and enabled for the site, the browser meets the minimum version above, and the page was reloaded after installing the extension. See [docs/troubleshooting.md](./troubleshooting.md) for the full extension troubleshooting path.
- "Network mismatch": make sure Freighter's selected network matches `HORIZON_URL` / `SOROBAN_RPC_URL` and that `VACCINATIONS_CONTRACT_ID` belongs to that network. See [docs/troubleshooting.md](./troubleshooting.md) for the network mismatch troubleshooting path.

If you hit a blocker, open an issue including your OS, Node/Rust/Python versions, and the output of the failing command.
For RPC and wallet failures — including rate limits, stale network state, invalid signatures, and unavailable wallets — see the **RPC and Wallet Failures** section of [docs/troubleshooting.md](./troubleshooting.md). Each entry lists the symptom, likely cause, recovery steps, and the escalation data to collect.

> **Never paste secret keys, seed phrases, or signed credentials into issues, tickets, or chat.** Share only public keys, transaction hashes, timestamps, and error messages.

If you hit a blocker, open an issue including your OS, Node/Rust versions, and the output of the failing command.
