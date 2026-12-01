# 05I checkpoint 4: documentation and security check repairs, for independent review

Same branch and draft pull request. Not merged, not deployed. No infrastructure, real credential, GitHub secret or
repository setting was created or changed; no live Bungie request; server side writes stay disabled.

## Owner decisions recorded (Dec 1 2026)

1. The Settings separation stays as built. The legacy owner views are not restored.
2. The pull request stays a **draft** until the replacement private dashboard is deployed and validated as part of an
   explicitly approved rollout. GitHub Pages production stays unchanged until then.
   (`acceptance-checklists.md` describes the order: staging and production are deployed from the branch.)

## Security checks

| Item | Finding | Change |
|---|---|---|
| Dependency review failed with Forbidden | The comparison endpoint also refuses the owner's own request, the repository is public and not a fork, and the SBOM endpoint is not found: the repository's **dependency graph is off**. GitHub documents that dependency review is available once it is enabled | **Owner action** (below). The job still fails until then; it now says what to check. Nothing is skipped or ignored |
| The lockfile audit was skipped | It was a later step of the same job | Its own job, with no condition and nothing it waits for. `ci_guard_tests.js` enforces this and refuses `continue-on-error` or a lowered severity |
| The combined CodeQL check failed with 4 high alerts although its three jobs passed | All four in test code: an unchecked callback from a message, a pattern that missed some script tags, two loose address matches | Fixed in the test code; no alert dismissed, no path excluded |

**Owner action:** repository Settings, Security section, **Advanced Security**, **Dependency graph**, **Enable**, then
re-run the `Dependency review` job. Recommended at the same time, all free for public repositories and currently off:
Dependabot alerts, secret scanning, push protection, private vulnerability reporting.

> Update Dec 1 2026 (checkpoint 5): the dependency graph is enabled; `Dependency review` passed on `7e7efd1` (Security checks run 46713402232). The rows above are kept as the record of the checkpoint 4 run.

## Documents

| Requested | Document |
|---|---|
| Security architecture, diagrams, data flows | `security-architecture.md` |
| Threat model | `threat-model.md` |
| ASVS matrix | `asvs-l2.md`: ASVS 5.0.0, all 253 L1 and L2 requirements: 101 met locally, 42 partial, 5 not met, 8 not assessed, 97 not applicable |
| SOC 2 readiness gaps | `soc2-controls.md` (no certification claimed) |
| Privacy and retention | `privacy.md` (draft), `data-retention.md` |
| Incident response | `incident-response.md` |
| Backup, recovery, rollback | `disaster-recovery.md`, `worker/app/ops/post-restore.sql` |
| Runbooks | `runbooks.md` |
| Authentication, sync | `authentication.md`, `cloud-sync.md` |
| Cost and capacity | `capacity-and-cost.md` |
| Acceptance checklists | `acceptance-checklists.md` |
| ZAP and browser plan | `staging-validation-plan.md` |
| CPU limits and proposals | `worker-cpu.md` |
| Specification and gaps | `05i-traceability.md` |
| Security policy | `../SECURITY.md` |

## What writing them found

| Finding | Where | Action taken |
|---|---|---|
| A database restore would resend a used refresh token, revive signed-out sessions and turn in-game changes back on | threat T8 | **Fixed in procedure:** post-restore script with a test (`tests/cloud/restore_tests.mjs`, 12 checks) |
| After a restore, records and accounts deleted since the restore point return | T8 | documented; manual step; no script |
| Any Bungie account may sign in; about six accounts at full quota fill the free database | T12 | decision needed |
| The dashboard shares an origin with the player app | T9 | decision needed |
| The push rate limit runs after the request body is read | T12, proposal S6 | proposal only |
| Refused requests are not logged | ASVS 16.3.3 | proposal only |
| No session limit; no administrator session revocation | ASVS 7.1.2, 7.4.5 | proposal only |
| Account and item ids appear in API query strings | ASVS 14.2.1 | keep request logging off |
| Existing website: OAuth state from `Math.random`; no CSP on Pages | T22, T23 | follow up |

No application behaviour changed in this checkpoint. Code changes: the security workflow, its guard test, three test
files for the alerts, the post-restore SQL and its test.

## Unverified, and kept closed

- **Cloudflare Access second factor claim.** Not named in Cloudflare's documentation. The dashboard refuses any token
  without `amr` containing `mfa`, `hwk` or `swk`, and any configuration gap. Verify in staging; never weaken the rule to
  e-mail alone.
- ASVS ids and levels were read through an automated page reader: spot check before outside use.
- The AICPA criteria text could not be read.
- No command in the operational documents has been run against Cloudflare.

## Not done

Everything that needs staging or approval: ZAP, other browsers and phones, real DIM files, real Bungie and Access
behaviour, CPU on Cloudflare, quota and burst tests, restore on a real database, independent review and penetration test.
Before and after screenshots are not committed. 05J, 05K, 05L and Prompt 06 are not started.

## After review: two test reliability fixes (approved Dec 1 2026)

CI on `2718b40` failed on `e2e_vendors.py`, which depended on the day it ran, and the clock dependent
`loadout_tests.js` check was still open. Both are fixed in the tests only (`docs/progress.md`, Known test flakes);
`vendors.html`, `loadouts.js` and every other shipped file are unchanged, and no existing assertion was removed or
changed. Deliberately broken copies of the pages are still caught: six ways of breaking Xûr's window or redraw, and a
template that keeps an instance id.

## Test results

Recorded in the pull request for the exact head commit.
