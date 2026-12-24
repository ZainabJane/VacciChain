# VacciChain Roadmap

This document expands on the milestones listed in the README with success criteria, dependencies, and issue triage guidance.

> **Personas and validated user problems:** every feature in the scope lists below is mapped to a validated user problem and the persona it serves. See [docs/personas.md](./personas.md) for the persona definitions (Patient, Issuer, Administrator, Verifier), their primary tasks, constraints, accessibility needs, and the supported use cases. Each feature entry links to the relevant persona section.

---

## Milestones

### v0.1 — Testnet MVP
**Target:** 2026-06-30  
**Focus:** Core contract, backend, frontend, CI

#### Scope
- Soroban smart contract: `mint_vaccination`, `verify_vaccination`, `add_issuer`, `revoke_issuer`, soulbound transfer block
  - *User problem:* Patients cannot prove vaccination status without handing over a paper card that is easily forged or lost; issuers cannot revoke a record once issued. Serves [Patient](./personas.md#patient) and [Issuer](./personas.md#issuer).
- Backend REST API: SEP-10 auth, vaccination issue/fetch, public verify endpoint
  - *User problem:* Issuers need an authenticated, auditable way to write records, and verifiers need a lookup that requires no account. Serves [Issuer](./personas.md#issuer) and [Verifier](./personas.md#verifier).
- Frontend: Landing, Patient Dashboard, Issuer Dashboard, Verification Page
  - *User problem:* Each persona has a distinct task and must not be forced through another persona's flow. Serves [Patient](./personas.md#patient), [Issuer](./personas.md#issuer), and [Verifier](./personas.md#verifier).
- Freighter wallet integration and SEP-10 flow
  - *User problem:* Patients must control their own credential without a custodial account, and issuers must prove control of an authorized key. Serves [Patient](./personas.md#patient) and [Issuer](./personas.md#issuer).
- Docker Compose stack (all services)
  - *User problem:* Administrators and contributors need a reproducible local environment to evaluate and test the system. Serves [Administrator](./personas.md#administrator).
- GitHub Actions CI pipeline with contract, backend, and Python tests
  - *User problem:* Administrators need confidence that a release does not regress the guarantees patients and verifiers rely on. Serves [Administrator](./personas.md#administrator).

#### Success Criteria
- [ ] Contract deploys to Stellar Testnet and all functions pass unit tests
- [ ] SEP-10 challenge/verify flow issues a valid JWT
- [ ] Authorized issuer can mint a vaccination record; patient wallet reflects it
- [ ] Transfer attempt on a soulbound token is reverted by the contract
- [ ] Public `/verify/:wallet` returns correct status without authentication
- [ ] `docker compose up --build` starts all services with no manual steps
- [ ] CI passes on every pull request to `main`

#### Dependencies
- None — this is the foundation milestone.

---

### v0.2 — Security Hardening
**Target:** 2026-09-30  
**Focus:** Auth hardening, audit, onboarding

#### Scope
- Third-party security audit of the Soroban contract and backend auth layer
  - *User problem:* Patients and verifiers must be able to trust the integrity of a record; administrators need an independent assessment before mainnet. Serves [Patient](./personas.md#patient), [Verifier](./personas.md#verifier), and [Administrator](./personas.md#administrator).
- Remediation of all critical and high findings from the audit
  - *User problem:* Known vulnerabilities undermine every persona's trust in the system. Serves [Administrator](./personas.md#administrator).
- Secret scanning pre-commit hooks (Gitleaks) and CI enforcement
  - *User problem:* A leaked issuer or deployment key would let an attacker mint fraudulent records. Serves [Administrator](./personas.md#administrator) and [Issuer](./personas.md#issuer).
- Comprehensive security headers (CSP, X-Frame-Options, MIME sniffing protection)
  - *User problem:* Patients and verifiers use shared or public devices and need protection from script injection and content spoofing. Serves [Patient](./personas.md#patient) and [Verifier](./personas.md#verifier).
- Rate limiting on SEP-10 and verify endpoints
  - *User problem:* Public verification must stay available under abuse, and issuer credentials must not be brute-forced. Serves [Verifier](./personas.md#verifier) and [Issuer](./personas.md#issuer).
- Append-only NDJSON audit log for all issuer actions
  - *User problem:* Administrators must be able to reconstruct who issued or revoked a record after the fact. Serves [Administrator](./personas.md#administrator).
- Anomaly detection in the analytics service with configurable alerting (Slack / PagerDuty / email)
  - *User problem:* A compromised or misbehaving issuer account must be detected quickly rather than after the fact. Serves [Administrator](./personas.md#administrator).
- Developer onboarding documentation and contribution guide
  - *User problem:* New contributors and administrators cannot safely operate or extend the system without a documented path. Serves [Administrator](./personas.md#administrator).

#### Success Criteria
- [ ] Audit report received; all critical/high findings resolved and re-verified
- [ ] Gitleaks hook blocks commits containing Stellar secret keys or JWT secrets
- [ ] Security headers score A or above on [securityheaders.com](https://securityheaders.com)
- [ ] Rate limits enforced and returning `429` under load test
- [ ] Audit log written for every mint and revoke action
- [ ] Anomaly alert fires when an issuer exceeds `ANOMALY_THRESHOLD` mints in the detection window
- [ ] New contributor can set up the project and run all tests following the README alone

#### Dependencies
- Requires v0.1 to be complete and stable on Testnet.

---

### v1.0 — Mainnet Launch
**Target:** 2026-12-31  
**Focus:** Production deployment, compliance

#### Scope
- Mainnet contract deployment with audited and hardened contract code
  - *User problem:* Patients and verifiers need a durable, publicly verifiable record that outlives any single issuer's systems. Serves [Patient](./personas.md#patient) and [Verifier](./personas.md#verifier).
- Production infrastructure on AWS ECS Fargate with staging environment parity
  - *User problem:* Administrators need a production environment that behaves like the one changes were tested on. Serves [Administrator](./personas.md#administrator).
- Automated staging deployment on merge to `main` via GitHub Actions
  - *User problem:* Administrators need releases that are repeatable and free of manual steps. Serves [Administrator](./personas.md#administrator).
- Environment variable validation at backend startup
  - *User problem:* A misconfigured deployment can silently break issuance or verification for every persona. Serves [Administrator](./personas.md#administrator).
- Compliance review for relevant healthcare data regulations
  - *User problem:* Patients must know what data is stored and why, and issuers must not be asked to hold more than they need. Serves [Patient](./personas.md#patient) and [Issuer](./personas.md#issuer).
- Public demo environment with weekly reset schedule
  - *User problem:* Evaluators, verifiers, and prospective issuers need a safe place to try the flow without real records. Serves [Verifier](./personas.md#verifier) and [Issuer](./personas.md#issuer).
- Full end-to-end test suite covering the mainnet flow
  - *User problem:* Every persona's primary task must be verified before launch, not just the contract. Serves [Patient](./personas.md#patient), [Issuer](./personas.md#issuer), [Administrator](./personas.md#administrator), and [Verifier](./personas.md#verifier).

#### Success Criteria
- [ ] Contract deployed to Stellar Mainnet; contract ID published in documentation
- [ ] Staging environment at `https://staging.vaccichain.example.com` auto-deploys on merge to `main`
- [ ] Backend exits with a clear error on startup if any required env variable is missing or malformed
- [ ] End-to-end tests pass against the staging environment before every mainnet release
- [ ] Compliance review completed and findings documented
- [ ] Zero critical security findings open at time of launch

#### Dependencies
- Requires v0.2 audit remediation to be complete.
- Mainnet deployment keys and contract ID must be provisioned before the release cut.

---

## Issue Triage

Issues are labelled and prioritized as follows:

| Priority | Label | Criteria | Target Response |
|----------|-------|----------|-----------------|
| Critical | `priority: critical` | Security vulnerability, data loss, or mainnet blocker | Same day |
| High | `priority: high` | Blocks a milestone success criterion | Within 3 days |
| Medium | `priority: medium` | Degrades functionality but has a workaround | Current or next milestone |
| Low | `priority: low` | Docs, polish, non-blocking improvements | Backlog |

**Triage process:**
1. New issues are triaged within 48 hours of opening.
2. Assign a milestone label (`v0.1`, `v0.2`, `v1.0`, or `backlog`) and a priority label.
3. Critical and high issues block the milestone they are assigned to — the milestone cannot ship until they are resolved.
4. Issues without enough information to reproduce are labelled `needs-info` and closed after 14 days of no response.
5. Every feature issue must name the persona it serves and the validated user problem it addresses (see [docs/personas.md](./personas.md)). Issues that cannot be traced to a documented persona need are labelled `needs-research` and are not scheduled into a milestone until validated.
