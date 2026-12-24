# Tabletop Exercise: Incident Response Runbooks

**Exercise ID:** TTX-001
**Date:** 2025-01-16
**Duration:** 90 minutes
**Facilitator:** Platform Reliability Lead
**Status:** Complete — follow-up actions tracked in issue tracker

## Purpose

Validate the incident response runbooks created under Backlog #130:

- `monitoring/runbooks/network-outage.md`
- `monitoring/runbooks/compromised-keys.md`
- `monitoring/runbooks/database-failure.md`
- `monitoring/runbooks/bad-deployment.md`

The exercise tests whether on-call engineers can detect, mitigate, roll back, escalate, and preserve evidence using only the documented procedures.

## Scenario

**Title:** Cascading outage from a bad deployment combined with credential exposure

**Narrative:**

At 14:02 UTC on a Tuesday, a routine application deployment is promoted to production. The release includes a configuration change that points the service at a stale database replica. Within four minutes, read traffic fails across all regions and error rates exceed 40%.

While the on-call engineer is triaging, the security scanner flags that a service account key used by the deployment pipeline was committed to a public repository 20 minutes earlier. The team must decide whether the key compromise is related to the outage and whether to rotate credentials during an active incident.

The scenario deliberately combines two runbooks (bad deployment and compromised keys) to test prioritization and cross-runbook coordination.

**Injected complications:**

1. The deployment rollback command in the runbook references a script that was renamed two weeks earlier.
2. The database replica is also the target of the suspected key compromise, raising the question of whether to fail over or rotate first.
3. The status page update template is missing a required approval step.

## Participants

| Role | Name | Responsibility in exercise |
| --- | --- | --- |
| Incident Commander (IC) | Platform Reliability Lead | Ran the exercise, injected complications, evaluated decisions |
| On-call Engineer (primary) | Backend Engineer A | Executed runbook steps, made mitigation decisions |
| On-call Engineer (secondary) | Backend Engineer B | Handled escalation and communication |
| Security Responder | Security Engineer | Advised on key compromise handling |
| Scribe | DevOps Engineer | Recorded timeline and decisions |
| Observer | Engineering Manager | Evaluated escalation and communication |
| Observer | Product Manager | Evaluated customer impact communication |

## Timeline

| Time (UTC) | Event |
| --- | --- |
| 14:00 | Exercise begins. Scenario brief delivered to participants. |
| 14:02 | Simulated deployment promoted. Participants notified of error rate spike via alert. |
| 14:05 | On-call Engineer A acknowledges alert, opens `bad-deployment.md` runbook. |
| 14:08 | Engineer A identifies the deployment as the likely cause and attempts rollback. |
| 14:11 | **Complication 1 injected:** rollback script path in runbook is stale. Engineer A improvises using git history. |
| 14:16 | Rollback initiated. Error rate begins to recover in simulation. |
| 14:18 | Security scanner alert delivered: key committed to public repo. |
| 14:20 | Engineer B opens `compromised-keys.md` runbook. IC declares this a security incident running in parallel. |
| 14:24 | **Complication 2 injected:** Security Responder notes the compromised key has access to the stale replica. Team debates failover vs. rotation order. |
| 14:31 | IC decides to rotate keys first, then verify replica integrity. Decision recorded. |
| 14:38 | Key rotation executed per runbook. Old key revoked. |
| 14:44 | Replica integrity check performed. No evidence of unauthorized access found in simulation. |
| 14:50 | **Complication 3 injected:** status page update requires approval not documented in runbook. Engineer B escalates to Engineering Manager. |
| 14:56 | Status page updated. Customer communication sent. |
| 15:05 | Evidence preservation steps reviewed: logs exported, deployment metadata captured, key rotation audit trail saved. |
| 15:15 | Incident declared resolved in simulation. |
| 15:20 | Hot wash begins. Participants discuss what worked and what did not. |
| 15:30 | Exercise ends. |

## Findings

### What worked well

- Alerting detected the error rate spike within three minutes, matching the runbook's detection expectations.
- The `bad-deployment.md` runbook clearly identified rollback as the first mitigation step.
- The `compromised-keys.md` runbook provided a clear key rotation procedure that was executed without error.
- Escalation paths were clear; the IC role was assumed quickly and communication cadence was maintained.
- Evidence preservation steps were documented and understood by participants.

### Gaps identified

1. **Stale script reference in bad-deployment runbook.** The rollback command referenced `scripts/rollback.sh`, which was renamed to `scripts/deploy-rollback.sh` two weeks before the exercise. The runbook was not updated.
2. **No guidance on concurrent incidents.** When the key compromise was discovered during the outage, the runbooks did not address how to prioritize or coordinate two simultaneous incidents. The IC made a reasonable decision, but it was not documented.
3. **Missing approval step for status page updates.** The status page update procedure in the runbooks did not mention the approval requirement that exists in the communication policy.
4. **No cross-reference between runbooks.** The `bad-deployment.md` runbook did not reference `compromised-keys.md` even though deployments are a common vector for credential exposure.
5. **Evidence preservation checklist is incomplete.** The runbooks mention preserving logs but do not specify retention windows or where to store evidence.
6. **No defined "all clear" criteria.** Participants were unsure when to declare the incident resolved; the IC made a judgment call.

## Follow-up action items

| # | Action | Owner | Due date | Status |
| --- | --- | --- | --- | --- |
| 1 | Update `bad-deployment.md` rollback command to reference `scripts/deploy-rollback.sh` and add a note to verify script paths during runbook reviews | Platform Reliability Lead | 2025-01-23 | Open |
| 2 | Add a "Concurrent Incidents" section to the incident response overview describing prioritization and IC coordination | Platform Reliability Lead | 2025-01-30 | Open |
| 3 | Add status page approval step to the communication section of all four runbooks | DevOps Engineer | 2025-01-23 | Open |
| 4 | Add cross-references between `bad-deployment.md` and `compromised-keys.md` | Security Engineer | 2025-01-23 | Open |
| 5 | Expand evidence preservation checklist with retention windows and storage locations | Security Engineer | 2025-02-06 | Open |
| 6 | Define "all clear" criteria for each runbook | Platform Reliability Lead | 2025-02-06 | Open |
| 7 | Schedule quarterly runbook review to catch stale references | Engineering Manager | 2025-02-13 | Open |
| 8 | Schedule TTX-002 for Q2 covering database failure and network outage scenarios | Platform Reliability Lead | 2025-04-15 | Open |

## Validation summary

The exercise validated that the four runbooks are usable under realistic pressure and that on-call engineers can follow them without prior rehearsal. Six gaps were identified, all with assigned owners and due dates. The runbooks are considered **conditionally validated** pending completion of action items 1–4, which address correctness issues that could cause delays during a real incident.

## Next exercise

TTX-002 is planned for Q2 2025 and will cover the `database-failure.md` and `network-outage.md` runbooks, incorporating lessons learned from this exercise.