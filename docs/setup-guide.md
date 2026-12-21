# Setup Guide — VacciChain

This guide walks a new developer from zero to a running local stack on macOS, Linux, and Windows (WSL2).

## Prerequisites

- Git (>=2.30)
- Node.js 18.x (use `nvm` to manage versions)
- Rust (stable) + `wasm32-unknown-unknown` target
- `soroban-cli` (see Soroban docs)
- Python 3.11+
- Docker 23+ and Docker Compose v2
- Freighter wallet browser extension for local testing

## 1. Clone

```bash
git clone https://github.com/dev-fatima-24/VacciChain.git
cd VacciChain
cp .env.example .env
```

## 2. Configure environment variables

Open `.env` and set `HORIZON_URL`, `SOROBAN_RPC_URL`, `ADMIN_SECRET_KEY`, `ADMIN_PUBLIC_KEY`, and `VACCINATIONS_CONTRACT_ID` (if already deployed).

## 3. Install dependencies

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
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

## 4. Build & deploy contract (Testnet)

```bash
cd contracts
rustup target add wasm32-unknown-unknown
make build
# Export keys to env or update .env
make deploy
# Note CONTRACT_ID output — add to .env as VACCINATIONS_CONTRACT_ID
```

Common errors:
- "wasm target missing": run `rustup target add wasm32-unknown-unknown`
- "soroban not found": ensure `soroban-cli` is installed and on PATH

## 5. Run locally with Docker (recommended)

```bash
# from repo root
docker compose up --build
```

Services:
- Frontend: http://localhost:3000
- Backend: http://localhost:4000
- Python analytics: http://localhost:8001

## 6. Run without Docker (developer mode)

Open separate terminals:

```bash
# backend
cd backend && npm run dev

# frontend
cd frontend && npm run dev

# python service
cd python-service && uvicorn main:app --port 8001 --reload
```

## 7. Verify installation

- Visit the frontend and connect Freighter (ensure Testnet)
- Use the issuer flow to mint a test record
- Call `GET /verify/:wallet` to confirm on-chain verification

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

- "Cannot connect to Horizon": verify `HORIZON_URL` and network settings
- "Contract not found": ensure `VACCINATIONS_CONTRACT_ID` is set and contract deployed to the chosen network
- SEP-10 errors: check `SEP10_SERVER_KEY` and system time (NTP)
- "Freighter extension not detected": confirm the extension is installed and enabled for the site, the browser meets the minimum version above, and the page was reloaded after installing the extension. See [docs/troubleshooting.md](./troubleshooting.md) for the full extension troubleshooting path.
- "Network mismatch": make sure Freighter's selected network matches `HORIZON_URL` / `SOROBAN_RPC_URL` and that `VACCINATIONS_CONTRACT_ID` belongs to that network. See [docs/troubleshooting.md](./troubleshooting.md) for the network mismatch troubleshooting path.

If you hit a blocker, open an issue including your OS, Node/Rust versions, and the output of the failing command.
