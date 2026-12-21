# Release and Change Management Guide

This guide defines how changes move from development to production, how versions are assigned, how the changelog is maintained, how releases are promoted and rolled back, and how releases are communicated publicly. It is written so that any maintainer — including a new contributor — can prepare and ship a release using only the steps documented here.

---

## 1. Versioning Policy

This project follows [Semantic Versioning 2.0.0](https://semver.org/) in the form `MAJOR.MINOR.PATCH`.

| Change type | Version bump | Examples |
| --- | --- | --- |
| **MAJOR** | `X.0.0` | Breaking API changes, removed endpoints or fields, incompatible database migrations, breaking contract changes, dropped runtime support |
| **MINOR** | `0.X.0` | New backwards-compatible features, new endpoints, new optional fields, new configuration options |
| **PATCH** | `0.0.X` | Backwards-compatible bug fixes, documentation updates, dependency patches, performance improvements without behavior change |

### Pre-release identifiers

Pre-releases use a hyphenated suffix and are published to staging only:

- `1.4.0-rc.1`, `1.4.0-rc.2` — release candidates
- `1.4.0-beta.1` — beta builds for early testing

Pre-release versions are **never** promoted to production as-is; the final release drops the suffix (`1.4.0`).

### Rules

1. **One version, one source of truth.** The version is defined in the project manifest (e.g. `package.json` / `pyproject.toml` / `Cargo.toml`). Do not hardcode versions elsewhere; read them from the manifest or a generated constant.
2. **Bump the version in the release PR**, not in feature PRs. Feature PRs land on `main` without a version bump.
3. **Breaking changes require a MAJOR bump** and a migration note in the changelog (see §2).
4. **Contract changes follow the contract's own versioning** (see §5.4) and must be compatible with the application version that ships them.
5. **Never reuse a version number.** If a release is withdrawn, publish a new PATCH (e.g. `1.4.1`) rather than re-tagging `1.4.0`.

---

## 2. Changelog Update Requirements

The changelog lives at `CHANGELOG.md` and follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) conventions.

### Format

```markdown
## [Unreleased]

### Added
- ...

### Changed
- ...

### Deprecated
- ...

### Removed
- ...

### Fixed
- ...

### Security
- ...

## [1.4.0] - 2025-01-15

### Added
- New `/v1/reports` endpoint (#123)
```

### Requirements

1. **Every user-visible change must have a changelog entry.** Internal refactors, test-only changes, and CI tweaks do not require entries.
2. **Entries are added under `## [Unreleased]`** in the same PR that introduces the change. Reviewers must reject PRs that omit the entry.
3. **Each entry references the issue or PR number** in parentheses, e.g. `(#149)`.
4. **Entries are written for users**, not maintainers: describe the observable effect, not the implementation.
5. **Breaking changes** must appear under `### Changed` or `### Removed` with a `**BREAKING:**` prefix and a short migration note.
6. **At release time**, the release PR moves the `Unreleased` entries under a new `## [X.Y.Z] - YYYY-MM-DD` heading and leaves an empty `## [Unreleased]` section at the top.
7. **Comparison links** at the bottom of the file must be updated for the new tag:
   ```markdown
   [Unreleased]: https://github.com/<org>/<repo>/compare/v1.4.0...HEAD
   [1.4.0]: https://github.com/<org>/<repo>/compare/v1.3.2...v1.4.0
   ```

---

## 3. Environment Promotion (Staging → Production)

Changes flow through three environments:

```
feature branch ──PR──▶ main ──deploy──▶ staging ──promote──▶ production
```

### 3.1 Environments

| Environment | Purpose | Trigger | Data |
| --- | --- | --- | --- |
| **Preview** (per PR) | Isolated review of a PR | Automatic on PR open/update | Synthetic seed data |
| **Staging** | Integration testing, release candidates, QA sign-off | Automatic on merge to `main` | Anonymized snapshot, refreshed weekly |
| **Production** | Live users | Manual promotion of a tagged release | Live data |

### 3.2 Promotion procedure

1. **Merge to `main`.** All changes land on `main` via reviewed PRs. CI must be green.
2. **Staging deploys automatically** from `main`. The deployed commit SHA is recorded in the staging deployment log.
3. **Run the staging verification suite** (see §4, checklist items marked *staging*). This includes smoke tests, migration dry-runs, and contract compatibility checks.
4. **Cut a release candidate** (optional but recommended for MINOR/MAJOR releases):
   - Create a release PR that bumps the version and updates `CHANGELOG.md` (§2).
   - Tag the merge commit as `vX.Y.Z-rc.N` and deploy that tag to staging.
5. **Obtain sign-off.** At least one maintainer who is not the release author confirms the staging checklist is complete. Record sign-off in the release issue.
6. **Promote to production:**
   - Create the final release PR (if not already done) and merge it.
   - Tag the merge commit: `git tag -a vX.Y.Z -m "Release vX.Y.Z"` and push the tag.
   - Trigger the production deployment workflow for tag `vX.Y.Z` (or run the documented deploy command).
   - Watch the deployment dashboard and error tracking for 15 minutes after rollout.
7. **Verify production** using the post-deploy smoke checks (§4, *production* items).
8. **Publish the release** (§6) and close the release issue.

### 3.3 Promotion rules

- **Only tagged commits are promoted to production.** Never deploy an untagged `main` commit.
- **Staging must run the exact commit being promoted.** If `main` has moved since staging was verified, re-verify on staging before promoting.
- **Database migrations run before the new application version starts** (expand/contract pattern, §5.1). Migrations must be backwards-compatible with the previous application version so a rollback does not require a down-migration.
- **Feature flags** gate any change that cannot be safely rolled back by redeploying the previous version.

---

## 4. Release Checklist

Copy this checklist into the release issue and tick each item. Items marked **[staging]** are verified on staging; **[prod]** are verified after production deployment.

### 4.1 Pre-release

- [ ] All PRs for this release are merged to `main` and CI is green.
- [ ] Version bumped in the project manifest according to §1.
- [ ] `CHANGELOG.md` updated: `Unreleased` entries moved under the new version heading, comparison links updated (§2).
- [ ] Release PR reviewed and approved by a maintainer other than the author.
- [ ] Release issue created from the release template, listing included PRs and linked issues.
- [ ] Any feature flags for this release are documented (name, default state, owner).

### 4.2 Database checks **[staging]**

- [ ] All migrations for this release are listed in the release issue.
- [ ] Migrations have been applied to a staging database restored from a recent production snapshot.
- [ ] Migrations are **backwards-compatible** with the previous application version (expand/contract): no column drops or renames in the same release that stops using them.
- [ ] Migration runtime measured on staging; long-running migrations are scheduled or run online.
- [ ] Rollback path documented: either the migration is reversible (`down` migration tested) or the change is additive and safe to leave in place on rollback.
- [ ] Backup taken immediately before production migration (automated backup confirmed in the deployment log).

### 4.3 API checks **[staging]**

- [ ] API contract tests pass against the staging deployment.
- [ ] New or changed endpoints are covered by integration tests.
- [ ] Response schema changes are additive only, or a new API version is introduced (§5.4).
- [ ] Error responses and status codes for changed endpoints verified.
- [ ] Authentication and authorization behavior for changed endpoints verified.
- [ ] Rate limits and pagination behavior unchanged or documented.
- [ ] API documentation (OpenAPI spec / reference docs) regenerated and published.

### 4.4 Frontend checks **[staging]**

- [ ] Production build succeeds with no new warnings or errors.
- [ ] Smoke test of primary user flows on staging: sign-in, core navigation, and each flow touched by this release.
- [ ] Frontend works against the staging API version being promoted (no reliance on unreleased endpoints).
- [ ] Static assets and cache-busting verified (new bundle hashes served; no stale-asset errors).
- [ ] Accessibility and responsive checks on changed screens.
- [ ] Browser console free of new errors on changed pages.

### 4.5 Contract compatibility checks **[staging]**

- [ ] Shared contracts (OpenAPI schemas, GraphQL schema, event/message schemas, shared type packages) are versioned and the new version is published if changed.
- [ ] **Backwards compatibility:** consumers of the previous contract version continue to work against the new provider (verified by running contract tests for the previous version against staging).
- [ ] **Forwards compatibility:** the new consumer works against the previous provider version during the rollout window (verified by contract tests).
- [ ] Breaking contract changes are accompanied by a MAJOR version bump, a migration note in the changelog, and a deprecation window for old versions.
- [ ] Contract diff reviewed and approved by a maintainer responsible for the contract.

### 4.6 Production deployment **[prod]**

- [ ] Tag `vX.Y.Z` pushed and production deployment triggered from that tag.
- [ ] Database migrations completed successfully (check deployment log).
- [ ] Application health checks passing.
- [ ] Post-deploy smoke test of primary user flows passes.
- [ ] Error tracking and latency dashboards show no regression in the 15 minutes after deploy.
- [ ] Feature flags set to intended production state.

### 4.7 Post-release

- [ ] GitHub release published from tag `vX.Y.Z` with changelog excerpt (§6).
- [ ] Public communication sent per §6.
- [ ] Release issue closed with a link to the deployment record.
- [ ] Any follow-up items filed as issues and linked from the release issue.

---

## 5. Rollback Procedures

### 5.1 Decision criteria

Roll back if any of the following occur after a production deploy:

- Health checks fail or error rate exceeds the pre-deploy baseline by more than 2× for 5 minutes.
- A critical user flow is broken (sign-in, core read/write paths).
- Data corruption or loss is detected.
- A security issue is introduced by the release.

For non-critical regressions, prefer a forward fix (a PATCH release) if it can ship within the same day; otherwise roll back.

### 5.2 Application rollback

1. **Redeploy the previous tag** (`vX.Y.(Z-1)`) using the production deployment workflow. This is the default and fastest rollback path.
2. **Disable feature flags** introduced by the release if the issue is isolated to a flagged feature.
3. **Verify** health checks and smoke tests pass on the previous version.
4. **Record the rollback** in the release issue: time, reason, previous tag, and follow-up actions.

### 5.3 Database rollback

Because migrations follow the expand/contract pattern (§3.3), **application rollback does not require a database rollback** in most cases:

- **Additive migrations** (new tables, new nullable columns, new indexes): leave in place. The previous application version ignores them.
- **Destructive migrations** (drops, renames, type changes): must be split across two releases. The destructive step ships only after the previous application version is no longer deployed. If a destructive migration must be reversed, restore from the pre-migration backup taken per §4.2 and document the data-loss window.

### 5.4 Contract rollback

- Contract versions are immutable once published. To roll back a contract change, publish a new contract version that restores the previous shape, and bump the application version accordingly.
- Consumers pinned to the previous contract version are unaffected by a provider rollback as long as the provider still serves the previous version during the deprecation window.

### 5.5 Post-rollback

- Open an incident issue describing the failure, the rollback, and the root cause once known.
- Add a regression test that would have caught the failure before re-attempting the release.
- Re-run the full §4 checklist before re-promoting.

---

## 6. Public Communication

### 6.1 GitHub Release

Every production release gets a GitHub Release created from the tag:

- **Title:** `vX.Y.Z`
- **Body:** the changelog section for that version, plus a short summary paragraph for MINOR and MAJOR releases.
- **Breaking changes** are called out at the top with migration instructions.

### 6.2 Communication matrix

| Release type | GitHub Release | Changelog | Announcement | Advance notice |
| --- | --- | --- | --- | --- |
| **PATCH** | Yes | Yes | No | None |
| **MINOR** | Yes | Yes | Short post in release notes / community channel | None |
| **MAJOR** | Yes | Yes | Dedicated announcement with migration guide | At least 2 weeks before, plus deprecation notices in the previous MINOR releases |
| **Security fix** | Yes | Yes (under `Security`) | Coordinated disclosure per security policy | Per security policy; never before the fix is deployed |

### 6.3 Guidelines

- **Announce after production verification**, never before the deploy is confirmed healthy.
- **Describe user impact first**, then technical details.
- **Breaking changes** must include: what changed, who is affected, what to do, and the deadline for the old behavior.
- **Deprecations** are announced in the release where they are introduced and repeated in every subsequent release until removal.
- **Do not disclose security vulnerabilities** before the fix is live and the disclosure timeline in the security policy allows it.

---

## 7. Validating This Guide: Preparing a Test Release

This walkthrough prepares a test release using only the steps above. It uses a hypothetical PATCH release `1.4.1` containing one bug fix (PR #201, fixing issue #199).

1. **Confirm scope.** PR #201 is merged to `main`; CI is green. No other PRs are pending for this release.
2. **Bump the version.** In the release PR, change the manifest version from `1.4.0` to `1.4.1` (§1).
3. **Update the changelog.** Move the `Unreleased` entry `- Fix report export timeout (#201)` under a new heading `## [1.4.1] - 2025-02-03`, leave an empty `## [Unreleased]` section, and update the comparison links (§2).
4. **Open the release PR** titled `Release v1.4.1` and request review from a maintainer other than the author.
5. **Create the release issue** from the release template, listing PR #201 and issue #199, and paste the §4 checklist into it.
6. **Verify on staging.** Staging auto-deploys `main`. Work through §4.2–§4.5 on staging:
   - *Database:* no migrations in this release — mark the database items as N/A with a note.
   - *API:* contract tests pass; the export endpoint's response schema is unchanged.
   - *Frontend:* production build succeeds; export flow smoke-tested on staging.
   - *Contract:* no contract changes — mark as N/A with a note.
7. **Obtain sign-off.** A second maintainer confirms the staging items and comments approval on the release issue.
8. **Merge the release PR** and tag the merge commit: `git tag -a v1.4.1 -m "Release v1.4.1"` then `git push origin v1.4.1`.
9. **Deploy to production** by triggering the production deployment workflow for tag `v1.4.1` (§3.2 step 6).
10. **Verify production** using the §4.6 items: health checks pass, export smoke test passes, dashboards show no regression after 15 minutes.
11. **Publish the GitHub Release** for `v1.4.1` with the changelog excerpt (§6.1). As a PATCH release, no announcement is required (§6.2).
12. **Close the release issue** with a link to the deployment record and confirm no follow-ups are needed (§4.7).

Every step above references a section of this guide; no undocumented maintainer knowledge is required. If a step proves ambiguous during a real release, update this guide in the same PR that resolves the ambiguity.