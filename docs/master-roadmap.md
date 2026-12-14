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
| 05M | Application Reliability & Release Quality, Revision 2.1 (M01–M30) | **Partial.** Phase 1 (M01–M08) implementation complete and in production (PR 92/93). Phase 2 (M11–M18, M25) implementation complete and in production except M17, deferred (PR 104). Phase 3a/3b (M27) implementation complete and in production (PR 106). M09, M10, M26 implementation complete and in production (PR 116, 117, 119/120). **M28 partial**: Batches A, B, C (WebKit write-safety and cross-tab/account-transition coverage) implementation complete and in production (PR 121, 122, 123); Firefox coverage and the real-account acceptance procedure below remain open. M29 partial (reporting infrastructure done; Activity Stream/performance sub-clause blocked on Phase 4). M15 (overall release gate), M19–M24 (Phase 4), M30 (final evidence package) **not started** — see the M01–M30 sub-table and the Revision 2.1 recovery note below | `docs/05m-backlog.md`, `docs/progress.md`, sub-table below |
| M17 | Staging-secret retrieval: secure storage with a documented, auditable retrieval path | **Not started.** Kept as its own item, separate from API Security Hardening below, until their exact scopes are compared (owner decision Dec 14 2026) — the two may overlap (API Security Hardening's scope includes "shared automation key, browser key, API data redistribution" per private record; M17's own text is narrower, staging credential storage specifically); reuse whichever deliverable covers the other once compared, don't build both | `docs/05m-backlog.md` item 3 |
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

## 05M acceptance requirements, M01–M30 (reconciled Dec 14 2026)

Every row below is backed by a merged PR, an open issue, or an explicit "not started" finding — none is invented. Where only a short gloss of a requirement is found (not its full original wording), that is stated, not treated as the complete acceptance text.

| Id | Short description (as recoverable from repo evidence) | Status | Evidence |
|---|---|---|---|
| M01–M05 | Test runner exit-code correctness, discovery-failure handling, secret scan fail-closed | Implementation complete, production released | PR 92, main `bc57fe6` |
| M06 | Per-test checkout resolution from `__file__`, replacing the machine-wide symlink/junction path | Implementation complete, production released | PR 92 |
| M07/M08 | Named, signature-matched retry allowlist; bounded timeout retry | Implementation complete, production released | PR 92 |
| M09 | WebKit CI coverage: Loadouts persistence, Safe Apply, shared nav | Implementation complete, production released | PR 117 (main `d48e145`); follow-up reliability fix PR 120 (main `eb31a49`) |
| M10 | Browser coverage measurement and documentation (no code change required) | Implementation complete, production released | PR 116 |
| M11/M12 | Service-worker cache ownership scoped to this app's own caches | Implementation complete, production released | PR 104 |
| M13/M14 | Release inventory / build-stamp / asset-reference gate | Implementation complete, production released | PR 104 |
| M15 | "Overall release gate" — **full original acceptance wording not found** in this repository or in project memory; every closure entry since Phase 1 explicitly declines to assume it | Not started (closure undeclared) | See Revision 2.1 recovery note below |
| M16 | Deployment safeguard tooling (`verify-deploy.js`): prints the exact `wrangler deploy` command for the owner to run by hand, refuses on a dirty tree, a build-id mismatch, or `--env production` | Implementation complete, production released | PR 104 body, "M16 — deployment safeguards (tool only)" |
| M17 | Staging-secret retrieval auditability | Not started, deferred | See M17 row above |
| M18/M25 | Live smoke-check expansion and reliability | Implementation complete, production released | PR 104 |
| M19–M24 | "Phase 4" — **no individual description recoverable** beyond the umbrella name; referenced only as a blocking dependency for M29's Activity Stream/performance sub-clause | Not started (not authorized) | `docs/progress.md`, `docs/05m-browser-coverage.md` |
| M26 | Version-pin / runner-stability documentation (no code change required) | Implementation complete, production released | PR 116 |
| M27 | WebKit service-worker route-interception flake fix, real WebKit SW coverage | Implementation complete, production released | PR 106, main `31c5a71` |
| M28 | Write-safety browser compatibility (Workstream 12) | **Partial.** Batch A (ambiguous outcomes, throttle, in-flight protection, persistent record survival, Postmaster stop/Make-room, account isolation during a throttle wait, Web-Locks-unsupported same-tab guard) implementation complete, production released (PR 121, main `4837547`). Batch B (cross-tab account-scoped hold visibility, native Web Locks protection, simulated stale-read reproduction of the known fallback limitation) implementation complete, production released (PR 122, main `e066081`). Batch C (valid-account cross-tab transition: genuinely-valid mocked second identity, architectural finding that two identities cannot coexist in one browser context) implementation complete, production released (PR 123, main `f1d7580`). **Still open**: Firefox coverage (deferred, see row below); the real-account acceptance procedure (see row below); manual-recovery UX limitations (tracked separately, issue #125, untouched by any Batch) | PR 121, 122, 123 |
| M29 | Audit-able reporting infrastructure; Activity Stream and performance regression cases | Partial — reporting infrastructure implementation complete, production released; the Activity Stream/performance sub-clause is blocked on Phase 4 (M19–M24) | `tests/run_all.py`, `docs/progress.md` |
| M30 | "Final evidence package" — **full original acceptance wording not found**, same as M15 | Not started (closure undeclared) | See Revision 2.1 recovery note below |

### Revision 2.1 recovery note (owner decision Dec 14 2026: recover before assigning closure, don't invent)

Searched: `docs/progress.md`, `docs/05m-backlog.md`, `docs/05m-browser-coverage.md`, `docs/acceptance-checklists.md`, `docs/acceptance-traceability-05j-05k-05l-p06.md`, `CLAUDE.md`, every merged 05M PR body (#92 through #123), and project memory (`05m-release-findings`, `05l-start-here`). Found: a short, consistent gloss for M15 ("the overall release gate") and M30 ("the final evidence package"), repeated identically across every closure entry since Phase 1 — never once expanded into actual acceptance criteria. M19–M24 are never individually named at all, only referenced collectively as "Phase 4." `docs/05m-backlog.md` (the pre-numbering original backlog, 5 items, no M-numbers) predates the M01–M30 scheme entirely, confirming the numbering and the full criteria text were assigned in a conversation that was not preserved as a repository or memory artifact. **This is a genuine gap, not a decision this reconciliation can close**: if the owner wants M15, M19–M24 or M30 formally closed, the original wording needs to be supplied again, by the owner, rather than reconstructed from the short glosses above.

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
