# Cross-Service Test Strategy and Ownership Map

**Backlog item:** #154
**Status:** Active
**Last reviewed:** see git history

This document defines what is validated at each level of the test pyramid across the
repository, who owns each suite, which checks are required in CI, and how to run
everything locally.

---

## 1. Validation Levels

| Level | Scope | What it proves | Example tests |
| --- | --- | --- | --- |
| **Unit** | Single module/function, no I/O, no network | Pure logic, edge cases, error branches | Backend service helpers, DTO validation, JWT claim parsing; frontend reducers/hooks; contract schema validators; python-service parsers |
| **Contract** | Producer/consumer API and event schemas | Request/response shapes, status codes, event payloads, backwards compatibility | OpenAPI schema validation, JSON Schema checks for events, Pact-style consumer contracts, Soroban contract ABI snapshots |
| **Integration** | Service + real dependencies (DB, queue, chain stub) | Wiring, transactions, migrations, retries, idempotency keys | Backend API tests against Postgres/Redis test containers; python-service against local queue; contract tests against a local chain node |
| **Browser (Playwright)** | Full stack through a real browser | Critical user journeys, auth flows, accessibility basics, client/server contract in practice | SEP-10 login, vaccination issuance form, public verification page, consent/allowlist management, analytics dashboard |
| **Deployment** | Built artifacts in a staging-like environment | Migrations apply cleanly, health checks pass, smoke journeys succeed, rollback works | `docker-compose` e2e stack, staging smoke suite, upgrade/rollback rehearsal |

### 1.1 Matrix by service

| Service | Unit | Contract | Integration | Browser | Deployment |
| --- | --- | --- | --- | --- | --- |
| **backend** (NestJS/Node) | `npm test` — services, guards, pipes, DTOs | OpenAPI schema diff + consumer contract tests | Supertest against test DB/Redis; migration tests | Exercised indirectly via Playwright journeys | Smoke + migration check in compose stack |
| **frontend** (Next.js/React) | `npm test` (Jest + Testing Library) — components, hooks, formatters | Typed API client generated from OpenAPI; schema assertions | MSW-backed integration tests for data fetching | `npm run test:e2e` (Playwright) — all critical journeys | Built image served in compose stack, smoke-checked |
| **contracts** (Soroban/Rust) | `make test` — pure contract logic | ABI snapshot + event schema assertions | Local chain / test ledger integration tests | N/A (covered through backend/frontend journeys) | Deploy + invoke smoke test on testnet/staging |
| **python-service** | `pytest tests/unit` | Schema validation of inbound/outbound payloads | `pytest tests/integration` against local queue/DB | N/A (consumed via backend journeys) | Container health check + smoke task in compose stack |

**Rule of thumb:** if a behaviour can be asserted without I/O, it belongs in a unit
test. Anything that crosses a process boundary needs a contract test *and* at least
one integration test. Anything a user can see must have a browser test.

---

## 2. Critical Journeys and System Properties → Suites and Owners

### 2.1 Critical user journeys

| Journey | Primary suites | Supporting suites | Owner |
| --- | --- | --- | --- |
| **SEP-10 login** (challenge → sign → token) | `backend/test/auth/sep10.e2e-spec.ts`, `frontend/e2e/login.spec.ts` | `backend/test/auth/sep10.service.spec.ts` (unit), OpenAPI contract test for `/auth/*` | Auth squad (`@auth-owners`) |
| **Vaccination issuance** (record creation → chain write → confirmation) | `backend/test/vaccination/issue.e2e-spec.ts`, `frontend/e2e/issuance.spec.ts` | `contracts/tests/issuance_*` (contract), `python-service/tests/integration/test_issuance_consumer.py` | Vaccination squad (`@vaccination-owners`) |
| **Public verification** (lookup by ID / QR) | `backend/test/verification/public.e2e-spec.ts`, `frontend/e2e/verify.spec.ts` | `backend/test/verification/verify.service.spec.ts` (unit), contract test for verification response schema | Verification squad (`@verification-owners`) |
| **Patient consent / allowlist** (grant, revoke, enforce) | `backend/test/consent/allowlist.e2e-spec.ts`, `frontend/e2e/consent.spec.ts` | `backend/test/consent/policy.spec.ts` (unit), python-service consent sync integration test | Consent squad (`@consent-owners`) |
| **Analytics** (event ingest → aggregation → dashboard) | `python-service/tests/integration/test_analytics_pipeline.py`, `frontend/e2e/analytics.spec.ts` | `python-service/tests/unit/test_aggregators.py`, backend event-emit contract test | Analytics squad (`@analytics-owners`) |

### 2.2 System properties

| Property | What is asserted | Suites | Owner |
| --- | --- | --- | --- |
| **Auth / authorization** | Tokens rejected when expired/tampered; role checks on every protected route; SEP-10 challenge single-use | `backend/test/auth/*`, `backend/test/guards/*`, `frontend/e2e/login.spec.ts` | Auth squad (`@auth-owners`) |
| **Idempotency** | Duplicate issuance/consent requests with the same idempotency key produce one side effect; retries are safe | `backend/test/idempotency/*.e2e-spec.ts`, `python-service/tests/integration/test_idempotent_consumer.py` | Platform squad (`@platform-owners`) |
| **Rate limiting** | Configured limits enforced per route/identity; 429 with `Retry-After`; limits covered by contract | `backend/test/rate-limit/*.e2e-spec.ts`, OpenAPI contract test for 429 responses | Platform squad (`@platform-owners`) |
| **Serialization** | Wire formats match schemas (dates, enums, optional fields); unknown fields rejected or ignored per policy; event payloads round-trip | Contract suites for backend, contracts, python-service; `backend/test/serialization/*` | Contracts guild (`@contracts-owners`) |
| **Upgrade safety** | Migrations are forward-only and re-runnable; contract storage layout changes are additive; rollback rehearsal passes | `backend/test/migrations/*`, `contracts/tests/upgrade_*`, deployment smoke + rollback job | Platform squad (`@platform-owners`) + Contracts guild (`@contracts-owners`) |

> Owners are the default reviewers for changes to the listed suites. If a journey
> spans squads, the journey owner is accountable for the end-to-end browser test.

---

## 3. CI-Required Checks

All workflows live in `.github/workflows/`. The table below lists every required
job; a PR cannot merge while any **Blocking** check is red.

| Workflow / job | Trigger | Blocking | What it runs |
| --- | --- | --- | --- |
| `ci-backend.yml` / `unit` | `pull_request`, `push` to `main` | Yes | `npm test` (unit) in `backend/` |
| `ci-backend.yml` / `integration` | `pull_request`, `push` to `main` | Yes | Integration + e2e-spec suites against test Postgres/Redis |
| `ci-frontend.yml` / `unit` | `pull_request`, `push` to `main` | Yes | `npm test` (Jest) in `frontend/` |
| `ci-frontend.yml` / `e2e` | `pull_request`, `push` to `main` | Yes | Playwright suite against the compose stack |
| `ci-contracts.yml` / `test` | `pull_request`, `push` to `main` | Yes | `make test` in `contracts/` (unit + contract snapshots) |
| `ci-python.yml` / `pytest` | `pull_request`, `push` to `main` | Yes | `pytest` (unit + integration) in `python-service/` |
| `ci-contracts.yml` / `openapi-diff` | `pull_request` | Yes | Breaking-change detection on the OpenAPI schema |
| `lint.yml` / `lint` | `pull_request`, `push` to `main` | Yes | ESLint/Prettier/Ruff/clippy across services |
| `deploy-staging.yml` / `smoke` | `push` to `main`, manual | Yes (for deploy) | Compose/staging smoke journeys + migration check |
| `nightly.yml` / `full-e2e` | `schedule` (nightly) | No (alerts only) | Full Playwright + integration matrix, flake report |

If a workflow file is renamed or a job is added, update this table in the same PR.

---

## 4. Locally Runnable Commands

Run the narrowest suite that covers your change, then the full set before opening a PR.

### backend

```bash
cd backend
npm ci
npm test                 # unit tests
npm run test:integration # integration + *.e2e-spec.ts (needs Docker for test DB/Redis)
npm run test:cov         # coverage report
```

### frontend

```bash
cd frontend
npm ci
npm test                 # Jest + Testing Library
npm run test:e2e         # Playwright (starts the app; see playwright.config.ts)
npx playwright test e2e/login.spec.ts   # single journey
```

### contracts

```bash
cd contracts
make test                # unit + contract snapshot tests
make test-integration    # local chain / test ledger integration
```

### python-service

```bash
cd python-service
python -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
pytest tests/unit
pytest tests/integration
```

### Full stack (docker-compose e2e)

```bash
docker compose -f docker-compose.test.yml up --build -d
# wait for health checks, then:
cd frontend && npm run test:e2e -- --baseURL=http://localhost:3000
docker compose -f docker-compose.test.yml down -v
```

### Pre-PR checklist

1. Unit tests for every service you touched.
2. Contract tests if you changed an API, event, or contract ABI.
3. The relevant Playwright journey if you changed user-visible behaviour.
4. Migration test if you added a migration.
5. Update this document if you added a suite, journey, or CI job.