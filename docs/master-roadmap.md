# Master roadmap and task tracking

One place that lists every milestone and tracked project, its state, and where its details live. It records scope and status only; each milestone document stays the source of truth for its own rows. Dated Dec 6 2026, statuses refreshed Dec 7 2026 (through main `10b83af`); **reconciled Dec 14 2026 (through main `f1d7580`)** against actual merged/open PR and issue history — the 05M row and its sub-table below were stale (last said "Requirements only"; 05M Phases 1–3b had in fact substantially progressed since). Update this file in the same change that opens, advances or closes a milestone.

Rules: no milestone number is assigned without the owner; proposals are labelled Proposed; nothing marked Proposed may be started before owner approval; Deep Scan slices reuse existing features instead of duplicating them.

**Status labels used below** (owner-approved Dec 14 2026 reconciliation): Implementation complete · Staging verified · Production released · Partial · Blocked · Deferred · Proposed · Not started. A row may combine two (e.g. "Implementation complete, staging only" for work merged but not yet in production) — the combination is written out, never abbreviated to a label this list doesn't contain.

## Milestones and projects

| Id | Name | State | Details |
|---|---|---|---|
| 05I | App worker, cloud sync, admin dashboard | Merged (PR 79). The app worker is on staging only, not deployed to production | `docs/05i-staging-handoff.md` |
| 05J | D2 Command Center UI | Merged (PR 80) | `docs/05j-staging-validation-checklist.md` |
| 05J.1 | Operations reliability | Merged (PR 82) | `docs/operations.md` |
| 05K | Game data delivery and caching | Merged | `docs/performance-05k.md` |
| 05K.1 | Player UI/UX modernization | Merged (PR 85, main `78c6139`) | `docs/player-ui-ux-modernization.md` |
| 05L | Loadout Studio, optimizer, workflows | **Released** (PR 86, main `8f57f22`; record PR 89). Native Equip review not screenshot verified; `e2e_char_all.py` monitored (`e2e_cloud_app.py` sign-out step fixed in PR 91) | `docs/05l-workflows.md` |
| Hotfix, no number | Write safety: error 38, send once, block unknown outcomes | **Released** Dec 7 2026 (PR 90 `ec01601`, PR 91 `10b83af`). Remaining limits listed in PR 91 | PR 90, PR 91 |
| 05L.1 | Studio redesign | **Preserved as a tracked proposal** (owner decision Dec 14 2026). 05L has closed; not started, needs owner approval | private proposal, not yet committed |
| 05M | Application Reliability & Release Quality, Revision 2.1 (M01–M30) | **Partial.** Phase 1 (M01–M08), Phase 2 (M11–M14, M16 (automated half only — see M16's own row for its unresolved manual-enforcement gap), M18, M25), and Phase 3 (M09, M10, M26, M27, M28's Chromium/WebKit portion) are implementation complete and production released. **M17 partial** (implemented, under second security review round, not merged — PR 128). M28's Firefox portion and the real-account acceptance procedure remain open; M29's reporting-infrastructure half is production released, its Activity Stream/performance half is **not started**, blocked on Phase 4. **Phase 4 (M19–M24) is not started, not authorized.** **Phase 5 (M15, M30) is not started** — no exact-head release-gate declaration or final evidence package has ever been assembled for 05M as a whole. See the M01–M30 sub-table below, now checked directly against the recovered Revision 2.1 specification (`docs/05m-revision-2.1-specification.md`, recovered and committed Dec 14 2026) | `docs/05m-backlog.md`, `docs/progress.md`, `docs/05m-revision-2.1-specification.md`, sub-table below |
| M17 | Staging-secret retrieval: auditable, access-controlled retrieval path; existing key fingerprints, Access, disabled-writes and pending-migration checks stay intact; no real secret values in evidence (05M Revision 2.1, M17) | **Partial.** The DPAPI-protected, audited retrieval mechanism for the staging API key is implemented, tested (synthetic credentials only), and under a second security review round — PR #128, **not yet merged**, nothing released. Only the staging API key is wired in; no real secret is provisioned for the other staging secrets (client secret, encryption keys, deploy credential), and no real owner acceptance of the mechanism has happened. Kept as its own item, separate from API Security Hardening below, until their exact scopes are compared (owner decision Dec 14 2026) — the two may overlap in scope; details of that comparison are not recorded here | `docs/05m-backlog.md` item 3, `docs/05m-revision-2.1-specification.md`, `docs/m17-staging-secret-retrieval.md`, PR 128 |
| API Security Hardening | Credential and data handling for the Bungie API (details private) | Owner approved, not started, before milestone 08. Kept separate from M17 above pending the scope comparison just noted | private record |
| 06 | Universal Equipment Management | Requirements only, `WRITES_ENABLED` stays false | `docs/prompt-06-equipment-management-requirements.md` |
| 07 | Crucible Intelligence | Not started. Deep Scan proposes adding PvE raid and dungeon history | this file, `docs/deep-scan-api-audit.md` |
| 08 | Cloudflare production migration (owner confirmed Dec 6 2026), after API Security Hardening, between Secret Sauce gates 07A and 08A | Not started | this file |
| Pending number | Clan Command Center and Discord presence, after the migration | Not started, number to be approved by the owner | this file |
| 09 | Final readiness: name, trademark, artwork, privacy notice, licences | Not started, gated by Secret Sauce 08A | `docs/05j-cutover-and-cleanup.md` |
| Secret Sauce | Pre launch IP, provenance and monetization limits. Two owner stated gates, recorded here for the first time (they were not in this file before): **07A** before migration 08, **08A** after the migration and before final readiness 09 | In the pipeline | private record |
| Clean House | Scope recorded privately, owner to confirm | In the pipeline, **scheduled around the completion of core features through milestone 07** (owner decision Dec 14 2026) | private record |
| Exotic Class Item Intelligence v1 | PvE/PvP rankings, cited research, verified legal combinations, confidence ratings; unrated never gets an automatic dismantle recommendation | **Preserved as a tracked proposal** (owner decision Dec 14 2026), held outside 05L | private proposal |
| **Deep Scan** | Bungie API and Manifest intelligence audit | **Research delivered with stated gaps, awaiting advisor and owner review** | `docs/deep-scan-api-audit.md`, issue 87 |

## 05M acceptance requirements, M01–M30 (reconciled Dec 14 2026 against the recovered specification)

**The full original Revision 2.1 specification was missing from this repository and from project memory as of the Dec 14 2026 first reconciliation pass below; it has since been recovered by the owner from their own file library and committed verbatim at `docs/05m-revision-2.1-specification.md`.** Every row below now cites that document's own acceptance text directly (the "Acceptance matrix" for M01–M15, the "Revision 2 acceptance addendum" for M16–M30), checked against actual merged-PR and test evidence — not the short glosses used in the first reconciliation pass, which are now superseded.

| Id | Required outcome (quoted from the recovered spec) | Status | Evidence |
|---|---|---|---|
| M01 | Nonzero child exit never passes, even with success marker | Implementation complete, production released | PR 92, main `bc57fe6` |
| M02 | Missing/invalid completion and empty required test discovery fail | Implementation complete, production released | PR 92 |
| M03 | Git enumeration failure cannot produce clean secret scan | Implementation complete, production released | PR 92 |
| M04 | Unexpected unreadable tracked text is reported as incomplete/failure, no secret values printed | Implementation complete, production released | PR 92 |
| M05 | Clean and synthetic secret fixtures behave correctly; documented exclusions explicit | Implementation complete, production released | PR 92 |
| M06 | Checkout A and B cannot accidentally execute each other's tests or overwrite each other's output | Implementation complete, production released | PR 92, `tests/_paths.py` |
| M07 | Initial assertion failures remain visible and blocking under approved retry policy | Implementation complete, production released | PR 92 |
| M08 | Transient infrastructure retry is bounded and visibly reported | Implementation complete, production released | PR 92 |
| M09 | Focused WebKit CI exercises actual interactions and persistence with mocked data | Implementation complete, production released | PR 117 (main `d48e145`); follow-up reliability fix PR 120 (main `eb31a49`) |
| M10 | Browser coverage documents supported engines, emulation limits and measured CI cost | Implementation complete, production released | PR 116, `docs/05m-browser-coverage.md` |
| M11 | Cache activation removes only app-owned obsolete caches; unrelated caches survive | Implementation complete, production released | PR 104 (`sw.js`); `tests/e2e_sw_cache.py` labels its own cross-cache-isolation check "M11" directly |
| M12 | Offline/upgrade/private route behavior and account data isolation remain correct | Implementation complete, production released | PR 104; `tests/e2e_sw_cache.py` (offline navigation, private-route exclusion from caching — its own docstring names this "M11/M12"). WebKit's own `set_offline()` limitation on this engine is documented in the test, not a gap in `sw.js` |
| M13 | Release inventory excludes unintended root files and detects missing dependencies | Implementation complete, production released | PR 104, `tools/deploy/site-inventory.js` |
| M14 | Pages and Worker package checks use expected revision/config shape without exposing keys | Implementation complete, production released | PR 104; `site-inventory.js` is credential-free by design (never reads or prints a secret, per `CLAUDE.md`) |
| M15 | Exact-head relevant regression and security checks pass; unresolved flakes and coverage gaps documented | **Not started as a formal milestone declaration.** Every individual 05M PR has in practice met this bar at its own head (CI green, gaps documented in that PR's own closure note) — but no single "05M as a whole, at this exact head" release-gate declaration has ever been made, and Phase 4/M19–M24 remain open, so the gate cannot close yet regardless | Phase 5 exit criterion; see Phase ordering below |
| M16 | Server build stamp mismatches or missing definitions fail before deploy; strict deploy-flag validation is tested with harmless fixtures | **Re-reassessed Dec 14 2026 — the first reassessment (same day) still conflated two different deploy paths; corrected again below, distinguishing four separate things rather than two.** (1) **Automated Pages/static-site build-stamp validation**: implementation complete, production released. `site-inventory.js`'s build-stamp check is wired into `pages.yml` and confirmed running on every real production deploy. This protects the **GitHub Pages / production static site** build stamp (`?v=`/`__BUILD__` placeholders in HTML/JS/CSS) — a different deploy path from the one M16's own text was motivated by. (2) **Manual staging Worker bundle verification**: implementation complete as tested code, but **not automated**. `verify-deploy.js --check-bundle` is the check that actually verifies the Worker's own compiled `D2CC_BUILD` literal — the exact requirement M16's text names ("server build stamp... fail before deploy") and the exact failure class of the historical `abdf0f0-1` staging incident this requirement was written in response to. It never runs `wrangler` itself and is invoked only by the owner's own hands, after their own `wrangler deploy --dry-run`, never from any automated pipeline (`pages.yml` does not deploy the Worker at all; Worker/staging deploys are a separate, manual, owner-run procedure). (3) **Tested strict-deploy-flag validation tooling**: `verify-deploy.js`'s command-builder (refuses a dirty working tree, a `--build`/`--tag` mismatch against HEAD, or `--env production`) is implementation complete as tested code, same manual-tool caveat as (2). (4) **Remaining automated staging Worker enforcement gap, unresolved**: there is no automated check that stops a staging deploy from omitting `--define D2CC_BUILD` before it happens — only the owner remembering to run (2) by hand after their own dry run catches it, which is exactly the gap the historical incident fell through. This gap is **not addressed by this correction**; it would need its own separately authorized implementation (e.g. a required, scripted pre-flight before the owner's own `wrangler deploy` command) to close | PR 104 (`site-inventory.js`, `verify-deploy.js`); `tests/verify_deploy_tests.js`, `tests/e2e_verify_deploy.py`; this correction found via advisor review during the M17 scope assessment |
| M17 | Staging secrets retrieval is auditable and access-controlled; existing key fingerprints, Access, disabled writes and pending-migration checks remain intact; no real secret values in evidence | Partial -- implemented and under a second security review round, not merged (PR 128); see M17 row above | `docs/05m-backlog.md` item 3; see M17 row above |
| M18 | Release smoke opens Loadouts, optimizer anchor and Migration at desktop and mobile widths; reports failed assets and JS/security errors | Implementation complete, production released | PR 104, `tools/ops/smoke.py` |
| M19 | Document cold/warm page, assets, JS byte totals, manifest parse/cache and rendering p50/p95 with exact revision, device/browser and network profile | Not started, not authorized (Phase 4) | — |
| M20 | Vault, Loadouts/Studio, Armor Optimizer and navigation have measured baseline and owner-reviewed regression budgets; performance optimizations do not alter saved state or item results | Not started, not authorized (Phase 4) | — |
| M21 | Activity Stream exposes measurement of Bungie observation time, polling/API response time and UI presentation time; source-lag and absent-data states are explicit | Not started, not authorized (Phase 4) | — |
| M22 | New-drop display does not wait for optional wishlist/god-roll enrichment when inventory data and safe minimum definitions are available; fixture verifies delayed enrichment | Not started, not authorized (Phase 4) | — |
| M23 | Candidate adaptive refresh respects visibility, account binding, dedupe, bounded API volume, rate/backoff and stale-data conditions; no 15–20 s polling enabled without benchmarks/approval | Not started, not authorized (Phase 4) | — |
| M24 | Optional activity-completion API signal is researched separately with official source, privacy and publication-lag evidence; no unsupported guarantee of immediate PGCR availability | Not started, not authorized (Phase 4) | — |
| M25 | Simulated transient 503 and permanently missing assets produce distinguishable results; release inventory still fails on missing required assets | Implementation complete, production released | PR 104, `tools/ops/smoke.py`'s retry/transient-vs-repeated-failure logic (same PR as M18, a separate requirement) |
| M26 | CI browser setup timing is measured and controlled, with browser versions pinned and workflow duration documented without paid runners | Implementation complete, production released | PR 116 |
| M27 | WebKit service-worker interception regression is reproducible and fixed or openly waived by owner; no weakened CSP, hidden test exceptions or silent retry-green | Implementation complete, production released | PR 106, main `31c5a71` |
| M28 | PR #90/#91 safeguards pass mocked Chromium/WebKit/Firefox scenarios where supported; unsupported cross-tab-lock behavior and manual recovery risks explicitly recorded | **Partial.** Chromium: implementation complete, production released (pre-existing `tests/e2e_write_retry.py` plus PR 90/91). WebKit: implementation complete, production released (Batches A/B/C — PR 121 main `4837547`, PR 122 main `e066081`, PR 123 main `f1d7580`, all mocked identities, no real Bungie accounts). Firefox: **not started, deferred** — this requirement names Firefox explicitly, so M28 cannot close without it or an owner waiver. The unsupported cross-tab-lock behavior **is explicitly recorded** (Batch B's simulated-stale-read reproduction) and manual-recovery risks **are explicitly recorded** (issue #125) — the recording itself satisfies that clause of M28's text; remediating either is a separate, not-yet-authorized item | PR 121, 122, 123; issue #125 |
| M29 | Test reports preserve initial failures, retried passes and hard failures with sanitized evidence, including Activity Stream and performance regression cases | Partial — the preserve/report-evidence half is implementation complete, production released (`tests/run_all.py`); the Activity Stream/performance regression-case half cannot exist until Phase 4 (M19–M24) produces something to regression-test, so it is **not started**, not merely blocked by choice | `tests/run_all.py`, `docs/progress.md` |
| M30 | Owner receives exact-head diff, test evidence, performance comparisons, throttle budget, known limits, rollback and deploy recommendation before a separate merge approval | **Not started.** No single consolidated evidence package for 05M as a whole has ever been assembled; individual PRs carry partial elements of this (diff, test evidence, known limits) but never performance comparisons or a throttle budget, since Phase 4 hasn't run | Phase 5 exit criterion |

### Phase ordering (as specified, unchanged)

Phase 0 (reconcile) → **Phase 1 (M01–M08)** implementation complete, production released → **Phase 2 (M11–M14, M16, M18, M25)** implementation complete, production released; **M17 partial** (implemented, under review, not merged) → **Phase 3 (M09–M10, M26–M29)** implementation complete, production released except M28's Firefox portion and M29's Activity-Stream/performance half → **Phase 4 (M19–M24), not started, not authorized** → **Phase 5 (M15, M30), not started** — gated on every earlier phase closing, including M17 and Phase 4. Phase 5 cannot be entered while Phase 4 is unauthorized; this is the specification's own ordering, not a judgment call made here.

## Tracked limitations and follow-ups (reconciled Dec 14 2026)

| Item | Status | Evidence / next step |
|---|---|---|
| Firefox browser coverage | **Deferred, not cancelled** (owner decision Dec 14 2026) | Phase 3c; pending separate owner authorization before any CI change |
| Web Locks fallback limitation | **Known limitation, preserved; remediation tracked separately** (owner decision Dec 14 2026) | First flagged `error38-hotfix` memory; reproduced deterministically (simulated stale read, not observed) in M28 Batch B. No remediation proposed or authorized by M28 — a future fix, if pursued, is its own item and would need the Batch B/C test expectations updated to match |
| Real-account write-safety acceptance | **Proposed, not started; no live Bungie mutations authorized** (owner decision Dec 14 2026) | M28 Batches A–C test mocked identities only. Owner-run procedure proposed in PR #123: sign in as account 1, lock one harmless reversible item, leave the session open; sign in as account 2 in the same browser profile, lock a different item; confirm neither account's write-hold notice leaks to the other; switch back to account 1 and confirm it is unchanged |
| Manual-recovery UX on the write-hold notice | **Proposed, not started** | Issue #125. Notice can't be dismissed, takes room on phone, persists for items that no longer exist, hard to reach by keyboard while an item panel traps focus, review doesn't itself verify against a fresh read. Zero work applied across PR #90/#91 or M28 Batches A–C |
| Dedicated Trials of Osiris page | **Proposed, not started** | Issue #124 (tracking only; full requirements stay in #97/DS-3, not duplicated). Cross-referenced against milestone 07 Crucible Intelligence |

## Project Deep Scan (issue 87)

Owner approved all feature areas for planning only. The audit is read only and produced the coverage matrix, the unsupported list and the dependency ordered proposal. The slices below are proposals; none is started and none has a milestone number.

| Slice | Scope | Reuses | Depends on | State |
|---|---|---|---|---|
| DS-0 | Shared read only game data layer, live shape probe | existing readers, `gamedata.js` | API terms question, 05M checks | Proposed |
| DS-1 | Guardian Journey: ranks, triumphs, seals, titles, checklists, metrics, Orders reminder, season pass state | Today, Home | DS-0 | Proposed |
| DS-2 | Collections, catalysts, crafting patterns, sources | shaders.html, Exotic Class Item Intelligence v1 | DS-0 | Proposed |
| DS-3 | Activity readiness, farming, build validation, vendor recommendations, Portal, featured quests | Today, vendors.html, roll engine, loadout model | DS-0, DS-2 | Proposed |
| 07 extended | PGCR, weapon usage, trends, PvE history | milestone 07 | terms answer, retention design | Proposed |
| DS-4 | Quest tracking write, `EquipItems` batch | milestone 06 write framework | 06, owner decision | Proposed. Any write is built only inside milestone 06's security framework (`WRITES_ENABLED` false, Allow In-Game Changes, review, read back) and stays disabled until the owner approves it explicitly. Must also fit the PR 91 write guard (audit section 8) |
| DS-5 | Profiles, commendations, lore | Home, lookup | DS-0, redistribution answer | Proposed |
| DS-6 | Alerts, news, manifest diff, API usage | ops monitor, `manifest-operations.md` | API Security Hardening | Proposed |
| Pending number | Clan Command Center | formerly listed as 08 | Cloudflare production migration (08), API Security Hardening, Preview endpoint verification | Unchanged scope |

Unsupported, never to be built: season reward claims (`Actions/Seasons/ClaimReward`, `Triumphs/Reward`, scope `BnetWrite`), Orders reward claim (no endpoint), Fireteam Finder, weekly Vanguard Alerts, non free `InsertSocketPlug`, dismantling, purchases, crafting actions, artifact perk changes.

Owner decisions recorded Dec 14 2026: historical-article research — the existing keyword-search research is accepted with its documented limitations (`docs/deep-scan-change-log.md` section 1); the entire historical article review is not being repeated. Live probe remains deferred pending separate authorization (unchanged). The written question to Bungie (`docs/deep-scan-bungie-question-DRAFT.md`) is prepared and ready for owner review; **still not sent**. DS-4 stays deferred until milestone 06 lands and the owner gives separate, explicit write authorization. Deep Scan slice numbering preserves the dependency order above without assigning new milestone numbers.

Owner decisions still pending: final milestone numbers and order (none assigned here), DS-4 in or out (deferred per above, not yet decided), running the one time read only live probe (`docs/deep-scan-live-probe-plan.md`, not executed), sending the written question to Bungie (`docs/deep-scan-bungie-question-DRAFT.md`, not sent) before any server side storage.

Done since the first draft: Bungie's patch notes, TWIDs and developer posts were read as text, in part by section and in part by keyword, with the limits stated in `docs/deep-scan-change-log.md` section 1 (publication dates, change dates, links and confidence are kept there).

## Project Secret Sauce gates

The owner's two gates are part of the order and Deep Scan does not remove, move or merge either:

- **07A**: before the Cloudflare production migration (milestone 08).
- **08A**: after the migration, before final readiness 09.

Owner clarification Dec 6 2026: the gates surround the Cloudflare production migration. The owner confirmed Dec 6 2026 that 08 is the migration; Clan Command Center follows it with a number to be approved.

Their content lives in the private Secret Sauce record; this file records only where they sit. If the private record differs from this wording, the private record wins and this file is corrected.

## Context that shapes priorities

Destiny 2 Update 9.7.0 (Monument of Triumph, June 9 2026) is Bungie's final live service content update; Bungie says the API and Companion App remain available and supported, and on Sep 17 2026 announced the return of vaulted campaigns, destinations and raids. Expect a stable API and manifest with occasional restorations, not new features. Details and sources: `docs/deep-scan-api-audit.md`, finding 0.

## 05L follow through

Deep Scan changed no code. Its error code 38 finding was fixed by PR 90. Its one 05L release safety finding (`docs/deep-scan-05g-artifact-loadout-risk.md`) was addressed in PR 86 before release: approved warnings on native in-game loadout actions and an Unconfirmed read back for the artifact perk selection. What Bungie's live data carries is still unverified (status note at the top of `docs/deep-scan-05l-artifact-correction-plan.md`). The temporary diagnostic trace was removed before release.

## Milestone 08 and Clan Command Center (owner approved Dec 6 2026)

- **Milestone 08 is the Cloudflare production migration.** Secret Sauce gate **07A** runs before it; gate **08A** runs after it and before milestone **09** final readiness. Both gates are kept as the owner stated them.
- **Clan Command Center belongs after the migration.** Its final milestone number is not assigned until the owner approves one. Until then it is listed as "Clan Command Center (number pending)".
- The owner approved this interpretation. The register rows above are corrected accordingly. No other milestone is renumbered.
- API Security Hardening and the IP review items were recorded as "before milestone 08". With 08 now meaning the migration, that reads as "before the migration", which matches the owner's order. They stay placed as recorded.

Sequence: 06, 07, 07A, 08 (Cloudflare production migration, after API Security Hardening), 08A, 09 (final readiness), then Clan Command Center (number pending).
