# Contributing to VacciChain

Thank you for your interest in contributing. This guide covers everything you need to go from zero to a merged pull request.

## Table of Contents

- [Code of Conduct](#code-of-conduct)
- [Reporting Bugs](#reporting-bugs)
- [Reporting Security Vulnerabilities](#reporting-security-vulnerabilities)
- [Requesting Features](#requesting-features)
- [Getting Started](#getting-started)
  - [Clean-Machine Setup Guide](#clean-machine-setup-guide)
  - [Fork and Clone](#fork-and-clone)
  - [Secret Scanning Protection](#secret-scanning-protection)
- [Branching Strategy](#branching-strategy)
- [Commit Conventions](#commit-conventions)
- [Code Style and Linting](#code-style-and-linting)
- [Running Tests](#running-tests)
- [Pull Request Process](#pull-request-process)
- [Branch Protection Rules](#branch-protection-rules)
- [Docker Base Image Pinning](#docker-base-image-pinning)
- [Database Schema, Migration, and Backup Changes](#database-schema-migration-and-backup-changes)
- [Architecture Decision Records](#architecture-decision-records)
- [Releases and Change Management](#releases-and-change-management)
- [Dependency Vulnerability Response Policy](#dependency-vulnerability-response-policy)

---

## Code of Conduct

We are committed to a welcoming and inclusive community. All contributors are expected to:

- Use respectful and inclusive language
- Accept constructive criticism gracefully
- Focus on what is best for the project and its users
- Show empathy toward other community members

Unacceptable behavior includes harassment, discrimination, intimidation, offensive comments related to personal characteristics, and unwelcome sexual attention. Report violations to the maintainers by opening a private issue or emailing the project contact. All reports will be reviewed and investigated promptly.

---

## Reporting Bugs

Use the **Bug Report** issue template on GitHub:

1. Go to [Issues → New Issue](https://github.com/ZainabJane/VacciChain/issues/new/choose)
2. Select **Bug Report**
3. Fill in the description, steps to reproduce, expected vs. actual behavior, and your environment (OS, Node.js version, Docker version, etc.)
4. Attach relevant logs or screenshots

Before opening a new bug report, search existing issues to avoid duplicates. If you find an open issue that matches, add a comment with any additional context rather than opening a new one.

> **Do not report security vulnerabilities as public issues.** See [Reporting Security Vulnerabilities](#reporting-security-vulnerabilities) below.

---

## Reporting Security Vulnerabilities

**Do not open a public GitHub issue, pull request, or discussion for a security vulnerability.** Public disclosure before a fix is available puts users and their vaccination records at risk.

Report vulnerabilities privately through the process described in [SECURITY.md](SECURITY.md):

- **Security contact:** the maintainers listed in [SECURITY.md](SECURITY.md) (see the repository's security policy for the current private reporting channel).
- **What to include:** a short description of the issue, the affected component (backend, frontend, contracts, python-service), steps to reproduce, and the potential impact. Screenshots or logs are helpful only if they contain no real data.
- **What *not* to include:** real patient or vaccination records, personal identifiers, production credentials, Stellar secret keys, JWT secrets, or full exploit payloads beyond what is needed to demonstrate the issue. Use synthetic or redacted data in any reproduction.
- **What to expect:** acknowledgement of your report, an initial triage assessment, a remediation timeline, and coordinated disclosure once a fix is released. Timelines and the full triage process are defined in [SECURITY.md](SECURITY.md).

If you are unsure whether something is a security issue, report it privately first — we would rather triage a false positive than have a real vulnerability disclosed publicly.

### Handling sensitive data in issues and PRs

In all public issues, pull requests, comments, and commit messages:

- Never paste real patient data, vaccination records, or personal health information — use synthetic or redacted examples.
- Never paste credentials, API keys, Stellar secret keys, JWT secrets, or `.env` contents. If a secret was exposed, rotate it immediately and follow [docs/secret-scanning-setup.md](docs/secret-scanning-setup.md).
- Redact logs and screenshots before attaching them; remove tokens, headers, wallet addresses, and identifiers.
- Keep exploit details minimal in public threads — share the full details only through the private channel in [SECURITY.md](SECURITY.md).

---

## Requesting Features

Use the **Feature Request** issue template on GitHub:

1. Go to [Issues → New Issue](https://github.com/ZainabJane/VacciChain/issues/new/choose)
2. Select **Feature Request**
3. Describe the problem you are trying to solve, your proposed solution, and any alternatives you considered
4. Fill in the acceptance criteria so reviewers know when the feature is complete

---

## Getting Started

### Clean-Machine Setup Guide

The authoritative, step-by-step onboarding instructions for a fresh machine live in **[docs/setup-guide.md](docs/setup-guide.md)**. That guide covers:

- Installing every required toolchain (Node.js, Python, Rust, `wasm32-unknown-unknown`, Soroban CLI, Docker + Docker Compose, Freighter Wallet)
- Platform caveats for supported Linux distributions, macOS, and Windows (WSL2)
- Configuring test credentials and environment variables
- Starting the frontend, backend, Python analytics service, and smart contracts
- Running the full check and test suite

Follow that guide first. This document intentionally does not duplicate setup steps so there is a single source of truth.

### Fork and Clone

External contributors must work from a fork. Do **not** push branches directly to the upstream repository.

```bash
# 1. Fork the repository on GitHub (click "Fork" in the top-right corner)

# 2. Clone your fork
git clone https://github.com/<your-username>/VacciChain.git
cd VacciChain

# 3. Add the upstream remote so you can pull future changes
git remote add upstream https://github.com/dev-fatima-24/VacciChain.git

# 4. Verify your remotes
git remote -v
# origin    https://github.com/<your-username>/VacciChain.git (fetch)
# origin    https://github.com/<your-username>/VacciChain.git (push)
# upstream  https://github.com/dev-fatima-24/VacciChain.git (fetch)
# upstream  https://github.com/dev-fatima-24/VacciChain.git (push)
```

To keep your fork up to date before starting new work:

```bash
git fetch upstream
git checkout main
git merge upstream/main
git push origin main
```

### Secret Scanning Protection

VacciChain uses [Gitleaks](https://github.com/gitleaks/gitleaks) to prevent accidental commits of Stellar secret keys, JWT secrets, and other credentials. Install the pre-commit hook before making any commits:

```bash
# Linux / macOS
./scripts/setup-git-hooks.sh

# Windows
.\scripts\setup-git-hooks.ps1
```

The hook runs automatically on every `git commit`. If it fires, remove the detected secret, rotate it if it was ever pushed, and commit again. See [docs/secret-scanning-setup.md](docs/secret-scanning-setup.md) for full details.

> **Never commit real Stellar secret keys, JWT secrets, or API keys.** Use `.env` (which is gitignored) for all secrets. The `.env.example` file must only contain placeholder values.

---

## Branching Strategy

All work happens on feature branches. The `main` branch is protected — direct pushes are blocked.

### Branch naming

| Pattern | When to use |
|---------|-------------|
| `feature/<short-description>` | New features |
| `fix/<short-description>` | Bug fixes |
| `docs/<short-description>` | Documentation-only changes |
| `chore/<short-description>` | Tooling, dependencies, CI |
| `issues/<issue-numbers>` | When addressing one or more GitHub issues |

Examples: `feature/batch-verify-endpoint`, `fix/sep10-nonce-expiry`, `issues/77-79-82`

### Creating a branch

Always branch from an up-to-date `main`:

```bash
git fetch upstream          # or: git fetch origin (if you are a maintainer)
git checkout main
git merge upstream/main
git checkout -b feature/my-feature
```

---

## Commit Conventions

We follow [Conventional Commits](https://www.conventionalcommits.org/). Every commit message must match this format:

```
<type>(<scope>): <subject>

[optional body]

[optional footer — e.g. Closes #42]
```

### Types

| Type | Use for |
|------|---------|
| `feat` | A new feature |
| `fix` | A bug fix |
| `docs` | Documentation changes only |
| `style` | Formatting, whitespace — no logic change |
| `refactor` | Code restructuring without behavior change |
| `perf` | Performance improvements |
| `test` | Adding or updating tests |
| `chore` | Build, dependency, or tooling changes |

### Scope (optional)

Use the affected area: `backend`, `frontend`, `contracts`, `python-service`, `auth`, `vaccination`, `verify`, `analytics`, or an issue number like `#77`.

### Examples

```bash
git commit -m "feat(backend): add OpenAPI spec generation"
git commit -m "fix(#77): resolve swagger endpoint routing"
git commit -m "docs: add contributor onboarding guide"
git commit -m "test(contracts): add mint_vaccination edge-case tests"
git commit -m "chore: pin Node.js base image digest"
```

Keep the subject line under 72 characters. Use the body to explain *why*, not *what* — the diff shows what changed.

---

## Code Style and Linting

### JavaScript / Node.js (backend & frontend)

- Follow the existing code style in each file — indentation, quote style, and semicolons must be consistent with the surrounding code.
- Use `const` and `let`; never `var`.
- Prefer `async/await` over raw Promise chains.
- All route handlers must use the shared `validate` middleware (Zod schemas) for input validation.
- Do not introduce new dependencies without discussion in an issue first.

Documentation links and documented commands are checked in CI (see [docs/docs-ci.md](docs/docs-ci.md)); run `node scripts/docs/check-docs.js` locally before opening a docs PR.

If a linter is configured in the project (`npm run lint`), run it before committing:

```bash
cd backend && npm run lint
cd frontend && npm run lint
```

Fix all errors and warnings before opening a PR. Do not disable lint rules inline without a comment explaining why.

### Rust (contracts)

- Run `cargo fmt` before committing:
  ```bash
  cd contracts && cargo fmt
  ```
- Run `cargo clippy` and resolve all warnings:
  ```bash
  cd contracts && cargo clippy -- -D warnings
  ```

### Python (analytics service)

- Follow [PEP 8](https://peps.python.org/pep-0008/).
- Run `black` and `flake8` if they are available in the project:
  ```bash
  cd python-service
  black .
  flake8 .
  ```

### General

- Do not commit commented-out code.
- Remove debug `console.log` / `print` statements before opening a PR.
- Keep functions small and focused. If a function is hard to test, it is probably doing too much.
- Add JSDoc / docstring comments to public functions and non-obvious logic.

---

## Running Tests

Run the full test suite for every service you touched before opening a PR. All checks must pass. See [docs/setup-guide.md](docs/setup-guide.md) for toolchain installation and environment setup required to run these commands.

For the full picture of what is validated at each level (unit, contract, integration, browser, and deployment), which suite owns which critical user journey or system property, and the exact CI-required checks and locally runnable commands per service, see [docs/test-strategy.md](docs/test-strategy.md).

### Backend

```bash
cd backend
npm test                  # run Jest suite (exits after one pass)
npm run test:coverage     # run with coverage — must meet 70% lines/functions/branches
```

The coverage gate is enforced in CI. If your changes drop coverage below 70% in any category, the build will fail. Add tests for any new code you introduce.

### Smart contracts

```bash
cd contracts
cargo test
```

### Python analytics service

```bash
cd python-service
pytest
```

### End-to-end tests

```bash
docker compose -f docker-compose.e2e.yml up --build --abort-on-container-exit
```

E2E tests run against the full Docker stack. They are also run automatically in CI on every PR.

---

## Pull Request Process

### Before submitting

1. Sync your branch with the latest `main` to avoid merge conflicts:
   ```bash
   git fetch upstream
   git rebase upstream/main
   ```
2. Run all tests for the services you changed (see [Running Tests](#running-tests)).
3. Run linters and formatters (see [Code Style and Linting](#code-style-and-linting)).
4. Update documentation if your changes affect user-facing behavior, environment variables, or API contracts.
5. If your changes touch the database schema, add or modify migrations, or affect backup/restore behavior, update [docs/database-migration-backup.md](docs/database-migration-backup.md) and [docs/restore_procedure.md](docs/restore_procedure.md) as described in [Database Schema, Migration, and Backup Changes](#database-schema-migration-and-backup-changes).
5. If your change makes a material architecture choice (data storage, privacy, scaling, operational ownership, or similar), add an ADR using the repository template and link it from the [ADR index](#architecture-decision-records).
6. Ensure no secrets or `.env` values are included in your commits.
5. Ensure no secrets or `.env` values are included in your commits.
6. Ensure no real patient data, personal health information, or sensitive identifiers appear in the PR description, diff, tests, or screenshots — use synthetic fixtures instead.
7. If your change relates to a security fix, coordinate with the maintainers via the private channel in [SECURITY.md](SECURITY.md) rather than describing the vulnerability in the public PR.

### Submitting

1. Push your branch to your fork:
   ```bash
   git push -u origin feature/my-feature
   ```
2. Open a pull request against `main` on the upstream repository.
3. The PR template will be pre-populated — fill in every section:
   - **Description** — what changed and why
   - **Type of change** — bug fix, feature, breaking change, docs
   - **Changes made** — bullet list of the key changes
   - **Testing** — how you tested the changes and what the results were
   - **Checklist** — check every box that applies
4. Link related issues in the description: `Closes #42` or `Relates to #77, #79`.

### Review and merge

- At least **one maintainer approval** is required before merging.
- All CI checks (tests, linting, security scans) must pass.
- If a reviewer requests changes, push updates to the same branch — do not open a new PR.
- Respond to all review comments, either by making the change or explaining why you disagree.
- Once approved, a maintainer will merge using:
  - **Squash and merge** — for single-purpose changes where one clean commit is appropriate
  - **Create a merge commit** — for multi-commit PRs with logically distinct commits

---

## Branch Protection Rules

The `main` branch is protected with the following rules:

| Rule | Setting |
|------|---------|
| Direct pushes to `main` | Blocked — all changes must go through a PR |
| Required approving reviews | 1 — at least one maintainer must approve |
| Required status checks | All CI jobs must pass (`contract`, `backend`, `frontend`, `python`, `all-tests`) |
| Stale review dismissal | Enabled — new commits dismiss existing approvals |
| Branch deletable | No — `main` cannot be deleted or force-pushed |

---

## Docker Base Image Pinning

All `FROM` statements use pinned SHA256 digests to ensure reproducible, auditable builds:

```dockerfile
FROM node:18.18.2-alpine@sha256:18a70ffe45b8a3db9e3e8dd85a92d7beab70d395e0d529ada0d9de0319c8b4d7
```

**Rules:**
- Never use untagged images (`FROM python` is not allowed).
- Always include both a version tag and a digest.
- Use specific version tags (`node:18.18.2-alpine`) rather than floating tags (`node:18-alpine`).

**Updating a base image:**

```bash
docker pull node:20-alpine
docker inspect node:20-alpine --format '{{index .RepoDigests 0}}'
# Copy the sha256 digest and update the Dockerfile FROM line
```

[Renovate](renovate.json) runs daily and opens PRs for digest updates automatically. Digest-only updates are auto-merged; version bumps require manual review.

---

## Database Schema, Migration, and Backup Changes

Changes that alter the database schema, add or edit migrations, or affect backup/restore behavior require extra care and documentation:

- **Schema upgrades and migrations** — follow [docs/database-migration-backup.md](docs/database-migration-backup.md). It describes how to safely apply a migration to a copy of the current production schema in staging before it reaches production, including pre-migration backups and rollback steps.
- **Backup schedules, retention, and recovery objectives** — also documented in [docs/database-migration-backup.md](docs/database-migration-backup.md), covering backup frequency, retention windows, and the tested RPO/RTO targets.
- **Restore verification** — follow [docs/restore_procedure.md](docs/restore_procedure.md). It records the tested RPO/RTO and the validation procedure to run after a restore.

When opening a PR that includes any of the above, state in the PR description which documents you updated and summarize the staging migration or restore test you performed.
## Architecture Decision Records

Design rationale is recorded as Architecture Decision Records (ADRs) so that past choices stay discoverable and open decisions are visible.

- **Index:** [docs/adr/README.md](docs/adr/README.md) links every ADR and labels each one as **accepted**, **superseded**, or **proposed**.
- **Template:** [docs/adr/template.md](docs/adr/template.md) is the required format for new records.

**When to write an ADR:** any material architecture choice — data storage, privacy, scaling, operational ownership, or a change to an existing decision — must be recorded using the repository ADR template. Copy the template to `docs/adr/NNNN-short-title.md`, fill in context, decision, consequences, and status, and add a row to the index in the same pull request.

Superseded decisions are never deleted: mark the old record as superseded (linking to its replacement) and add the new record as accepted.

---

## Releases and Change Management

Versioning, changelog updates, environment promotion, rollback, and public communication for releases are defined in the [release and change-management guide](docs/release-guide.md).

Before preparing any release, follow the guide's checklist, which covers database, API, frontend, and contract compatibility checks. Contributors whose changes affect versioned behavior, migrations, or public contracts should update the changelog as described there.
## Dependency Vulnerability Response Policy

This policy covers **Node.js** (`backend/`, `frontend/`), **Python** (`python-service/`), **Rust** (`contracts/`), and **container** dependencies (Dockerfiles and base images). It defines who owns a finding, how quickly it must be fixed, and how exceptions are handled.

### Triage

Every dependency finding — from Dependabot, Renovate, `npm audit`, `pip-audit`, `cargo audit`, or container image scanning — must be triaged within **2 business days** of being reported. Triage means:

1. **Confirm the finding** — verify the vulnerable package and version are actually present in the affected service (check lockfiles: `package-lock.json`, `requirements.txt`, `Cargo.lock`, and Dockerfile `FROM` lines).
2. **Assess exploitability** — determine whether the vulnerable code path is reachable from our code, whether the package is a direct or transitive dependency, and whether it is only used in development/test tooling. Record the result as **reachable**, **not reachable**, or **dev-only**.
3. **Assign an owner** — the owner is the maintainer responsible for the affected service (see the table below). If a finding spans multiple services, assign one owner per service.
4. **Set a due date** — derive the due date from the severity and exploitability table below and record it on the tracking issue.

Findings are tracked as GitHub issues using the `security` and `dependencies` labels. The triage result (owner, exploitability, due date) must be written in a comment on the issue so it is auditable.

### Ownership

| Area | Dependencies | Default owner |
|------|--------------|---------------|
| Backend | `backend/package.json`, `backend/package-lock.json` | Backend maintainer |
| Frontend | `frontend/package.json`, `frontend/package-lock.json` | Frontend maintainer |
| Python analytics | `python-service/requirements.txt` | Python service maintainer |
| Smart contracts | `contracts/Cargo.toml`, `contracts/Cargo.lock` | Contracts maintainer |
| Containers | All `Dockerfile`s, `docker-compose*.yml` images | DevOps / release maintainer |

If you are unsure who the owner is, ask in the tracking issue and a maintainer will assign one before the triage deadline.

### Remediation deadlines

Due dates are counted from the date the finding is triaged:

| Severity | Exploitability | Remediation deadline |
|----------|----------------|----------------------|
| Critical | Reachable | **24 hours** |
| Critical | Not reachable or dev-only | **7 days** |
| High | Reachable | **7 days** |
| High | Not reachable or dev-only | **30 days** |
| Medium | Reachable | **30 days** |
| Medium | Not reachable or dev-only | **90 days** |
| Low | Any | **90 days** (next scheduled dependency update) |

Remediation normally means upgrading to a patched version. If no patched version exists, or the upgrade is blocked by an incompatible API change, follow the exception process below. A finding is only closed once the fix is merged to `main` or an approved exception is recorded.

### Exceptions

An exception may be granted when a fix is not feasible within the deadline. Every exception must be recorded as a comment on the tracking issue and must include all three of the following:

- **Rationale** — why the finding cannot be remediated now (for example: no patched release exists, the upgrade requires a breaking change tracked in another issue, or the vulnerable code path is confirmed unreachable).
- **Expiry date** — a fixed date, no more than **90 days** from approval, after which the exception lapses and the finding must be re-triaged. Exceptions are never open-ended.
- **Compensating controls** — what mitigates the risk in the meantime (for example: input validation at the boundary, network egress restrictions, disabling the affected feature flag, or additional monitoring/alerting).

Exceptions must be approved by a maintainer who is not the finding's owner. When an exception expires, the finding re-enters triage with a new due date based on its severity and exploitability. Repeated exceptions for the same finding require escalation to the maintainers and a plan to remove the dependency or apply the fix.

---

## Questions?

If something in this guide is unclear, open an issue with the `question` label or start a discussion in the repository. We are happy to help.

For anything security-related, do **not** use public issues or discussions — follow [SECURITY.md](SECURITY.md) instead.
