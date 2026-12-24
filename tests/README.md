# Testing in VacciChain

This document describes the shared factories and mocks used for testing in VacciChain, along with the integration, policy, release smoke, and reliability test suites.

> **Cross-service test strategy:** For the full test strategy — what is validated at unit, contract, integration, browser, and deployment levels, plus the ownership map and CI-required checks — see [docs/test-strategy.md](../docs/test-strategy.md).

## Backend Factories

Located in `backend/tests/factories/`.

### Vaccination Record Factory
Generates mock vaccination records with realistic data.
```javascript
const { vaccinationRecordFactory } = require('./factories');
const record = vaccinationRecordFactory({ vaccine_name: 'COVID-19' });
```

### JWT Factory
Generates signed JWTs for different roles (`patient`, `issuer`).
```javascript
const { jwtFactory } = require('./factories');
const token = jwtFactory({ role: 'issuer' });
```

### SEP-10 Challenge Factory
Generates mock SEP-10 challenge transactions.
```javascript
const { sep10ChallengeFactory } = require('./factories');
const challenge = sep10ChallengeFactory('GB...');
```

## Frontend MSW Handlers

Located in `frontend/src/mocks/handlers.js`.
These handlers mock all API endpoints used by the frontend.

### Supported Endpoints
- `POST /auth/sep10`
- `POST /auth/verify`
- `GET /vaccination/:wallet`
- `POST /vaccination/issue`
- `GET /verify/:wallet`
- `POST /patient/register`
- `GET /admin/api-keys`
- `POST /admin/api-keys`
- `DELETE /admin/api-keys/:id`

## Migrating Existing Tests
All backend tests have been migrated to use these factories. When adding new tests, please utilize the factories instead of manual data setup to ensure tests remain maintainable and less brittle.

## Container Integration Tests (Docker Compose)

Located in `tests/integration/`. These tests verify the real service network, health checks, mounted configuration, and startup ordering in a clean environment.

### Running Locally
```bash
docker compose -f docker-compose.test.yml up -d --wait
npm run test:integration
docker compose -f docker-compose.test.yml down -v
```

### What Is Verified
- **Service health**: every service in the supported Compose profile reports healthy via its configured health check before tests run.
- **Critical routes**: smoke requests against the API, frontend, and verification endpoints confirm the network wiring and mounted configuration are correct.
- **Startup ordering**: services that depend on the database or contract network wait for their dependencies to become healthy.

### Teardown Guarantees
- All containers, networks, and volumes are removed with `down -v`.
- Test credentials are generated at runtime and never persisted; no shared production resources are touched.
- The Compose profile used for tests is isolated from staging and production configuration.

## Terraform Plan Policy Tests

Located in `tests/terraform/`. Static policy checks run against generated Terraform plans for both staging and production.

### What Is Checked
- Public database exposure (databases must not be publicly accessible).
- Overly broad security groups (no `0.0.0.0/0` ingress on sensitive ports).
- Missing encryption at rest and in transit.
- Missing production protections (deletion protection, backups, logging).

### Negative Fixtures
`tests/terraform/fixtures/negative/` contains intentionally invalid plans. CI runs the policy suite against these fixtures and asserts that each prohibited change fails, proving the checks are effective.

```bash
npm run test:terraform-policy
```

## Release Smoke Tests (Contract Network Identity)

Located in `tests/release/`. Before application promotion, these tests confirm that the expected code and contract are deployed to the configured Stellar network.

### What Is Verified
- The configured network (testnet/mainnet) matches the expected network for the release.
- The deployed contract ID matches the expected contract ID.
- The deployed artifact hash matches the expected artifact hash.
- A safe read-only contract method executes successfully against the deployed contract.

### Promotion Gate
A mismatched network, contract ID, or artifact hash fails the smoke test and blocks promotion.

```bash
npm run test:release-smoke
```

## Flake-Rate Measurement and Flaky Test Ownership

Key browser and integration suites are run repeatedly in CI to measure flake rate over time.

### Measuring Flake Rate
- CI runs the key suites multiple times per pipeline and records pass/fail results per test.
- Flake rate is reported per suite and per test in the CI summary.
- Fixed sleeps and shared state are replaced with explicit waits and isolated fixtures.

### Retries and Persistent Failures
- Retries are limited and never mask persistent failures; a test that fails after retries is reported as failed.
- Each flaky test is tracked with an owner and a root-cause fix. Flaky tests are recorded in `tests/flaky-tests.md` with:
  - Test name and suite
  - Owner
  - Observed flake rate
  - Root cause and fix status

When a test is identified as flaky, add an entry to `tests/flaky-tests.md` and assign an owner before merging.
