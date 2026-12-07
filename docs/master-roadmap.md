# Master roadmap and task tracking

One place that lists every milestone and tracked project, its state, and where its details live. It records scope and status only; each milestone document stays the source of truth for its own rows. Dated Dec 6 2026, statuses refreshed Dec 7 2026 (through main `10b83af`). Update this file in the same change that opens, advances or closes a milestone.

Rules: no milestone number is assigned without the owner; proposals are labelled Proposed; nothing marked Proposed may be started before owner approval; Deep Scan slices reuse existing features instead of duplicating them.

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
| 05L.1 | Studio redesign | Proposed. 05L has closed; not started, needs owner approval | private proposal, not yet committed |
| 05M | Release findings backlog (build stamp, strict deploys, staging key storage) | Requirements only | `docs/05m-backlog.md` |
| API Security Hardening | Credential and data handling for the Bungie API (details private) | Owner approved, before milestone 08 | private record |
| 06 | Universal Equipment Management | Requirements only, `WRITES_ENABLED` stays false | `docs/prompt-06-equipment-management-requirements.md` |
| 07 | Crucible Intelligence | Not started. Deep Scan proposes adding PvE raid and dungeon history | this file, `docs/deep-scan-api-audit.md` |
| 08 | Cloudflare production migration (owner confirmed Dec 6 2026), after API Security Hardening, between Secret Sauce gates 07A and 08A | Not started | this file |
| Pending number | Clan Command Center and Discord presence, after the migration | Not started, number to be approved by the owner | this file |
| 09 | Final readiness: name, trademark, artwork, privacy notice, licences | Not started, gated by Secret Sauce 08A | `docs/05j-cutover-and-cleanup.md` |
| Secret Sauce | Pre launch IP, provenance and monetization limits. Two owner stated gates, recorded here for the first time (they were not in this file before): **07A** before migration 08, **08A** after the migration and before final readiness 09 | In the pipeline | private record |
| Clean House | Scope recorded privately, owner to confirm | In the pipeline | private record |
| Exotic Class Item Intelligence v1 | Cited research, verified combinations, confidence ratings | Proposed, held outside 05L | private proposal |
| **Deep Scan** | Bungie API and Manifest intelligence audit | **Research delivered with stated gaps, awaiting advisor and owner review** | `docs/deep-scan-api-audit.md`, issue 87 |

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

Owner decisions pending: final milestone numbers and order (none assigned here), DS-4 in or out, running the one time read only live probe (`docs/deep-scan-live-probe-plan.md`, not executed), sending the written question to Bungie (`docs/deep-scan-bungie-question-DRAFT.md`, not sent) before any server side storage.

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
