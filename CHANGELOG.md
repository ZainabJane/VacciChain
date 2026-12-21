# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Every release must update this file before the release tag is created. See the [Release and Change-Management Guide](docs/release-and-change-management.md) for the full checklist, versioning rules, environment promotion, rollback, and public communication steps. At minimum, each release must:

- Move the relevant entries from `[Unreleased]` into a new versioned section dated with the release date (YYYY-MM-DD).
- Group entries under `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`, or `Security`.
- Add a link reference for the new version at the bottom of this file.
- Leave an empty `[Unreleased]` section for the next cycle.

## [Unreleased]
=======

### Added
- Placeholder for changes that will be included in the next release.
- Explicit network and contract-ID validation in deployment tooling: deployment commands now require an explicit network, validate network-specific configuration, and reject mismatched or missing network settings before any deployment or invocation.
- Deployment smoke tests that confirm the deployed contract ID belongs to the expected network and matches the expected artifact hash.
- Contract function and error-code compatibility documentation covering public methods, authorization requirements, error semantics, and version-specific behavior, with backend mapping tests verifying contract errors become stable API responses.
- Contract dependency and toolchain policy defining supported Rust, Soroban SDK, and CLI versions, CI verification of the declared toolchain and dependency advisories, and a dependency upgrade procedure requiring tests, resource comparison, and release-note updates.
- Explicit consent and allowlist semantics at the contract/API boundary, documenting state transitions and API behavior for absent, granted, revoked, and changed consent, along with tests proving unauthorized issuance is rejected and public verification does not reveal prohibited fields.
- Release and change-management guide (`docs/release-and-change-management.md`) defining versioning, changelog update requirements, environment promotion, rollback, and public communication, including a release checklist covering database, API, frontend, and contract compatibility checks.

## [0.1.0] - 2026-05-29

### Added
- Soroban smart contract for soulbound vaccination records.
- Express backend with Stellar SEP-10 authentication and JWT-based issuer authorization.
- React frontend for patient, issuer, and verification workflows.
- Python FastAPI analytics service for vaccination metrics and bulk verification.
- Docker Compose configuration for local multi-service development.
- Contract deployment, backend startup, and frontend build guides.
- Troubleshooting documentation for common RPC, key format, and Docker issues.
- Security guidance for secret scanning and HTTP header hardening.
- Staging environment workflow for release tagging and production promotion.
- Release and change-management guide with a repeatable release checklist.

## [References]

- [0.1.0]: https://github.com/dev-fatima-24/VacciChain/releases/tag/v0.1.0
- [Unreleased]: https://github.com/dev-fatima-24/VacciChain/compare/v0.1.0...HEAD