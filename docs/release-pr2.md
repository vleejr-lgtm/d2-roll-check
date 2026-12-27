# PR 2 (Roll Intelligence v2): release readiness report

Draft PR #54, branch `feature/roll-intelligence-v2`, Tasks 02A to 02D. Not ready for merge until the owner approves and
the live validation checklist below is done. Everything here was validated with **fixtures and public data only**: no
live authenticated session was run by Claude.

## Executive summary

- **02A** Signed-in account resolution on every personal page (shared resolver, read only chip, no name typing),
  account isolation (stash per owner, reset on sign out / switch / another tab, late answers dropped), Characters
  inventory unified across both modes with one slot counting rule, Activity stream privacy, `:root{` CSS cleanup.
- **02B** One authoritative evaluation per owned instance (`weaponeval.js`): six verdicts with written evidence rules,
  PvE / PvP grades, every activity, selected vs best selectable vs best possible roll with sockets for PR 3, weighted
  versioned dimensions with a documented fallback, stat priorities, meta kept out of the roll score, confidence and
  recommendation type, protection and stricter cleanup, duplicates by hash, saved loadout protection, per account
  preferences; calibrated on the real public lists.
- **02C** One label, search and filter system on every weapon surface (`weaponview.js`), Trash badges on every Vault
  row, counts over the whole scope, readable cards, DIM Export as its own read only view, no automatic unlocking,
  public Lookup filters with unavailable ones labelled, Lookup previews without owned verdicts.
- **02D** Sync and source registry audit and gaps (authorization status, categories, error history, permission
  required sources never synced), browser side last-known-good for wishlists and published data, stale verdicts after
  perk changes, unknown protection blocks bulk unlocking, legacy settings can't enable mutations, cross-tab tests on a
  real http origin, 73 weapon benchmark, performance numbers, full diff review.

## Root causes

**Missing labels and filter inconsistencies (02C):** the Vault search matched the PvE / PvP split text ("Trash in
both", "Keep for PvE") instead of the verdict, and Vault rows had no verdict badge, so "trash" found about 105 weapons
with no Trash label. rating.js reused the verdict words for per mode calls and said "Safe to dismantle". The bars used
another scorer than the verdict. My Weapons had four hard coded chips; every page had its own search words; v2
results were squeezed into the old keys (Keep shown as Close, Review as Unrated, Trash as "Dismantle?").

**Armor Triage account loading (02A):** armor.html was never moved to the account chip in PR #51: its name field and
"Scan my armor" were always shown, and it only loaded with a token valid for 60 more seconds, silently. Errors and the
account picker only showed in notices that fade. With an expired token, Refresh and auto refresh looked up the saved
Bungie name (possibly another player). No page except My Weapons cleared personal data on sign out, and none dropped
answers that arrived after a sign out. Route matrix and isolation results: `docs/progress.md`, Task 02A.

**Characters inventory (02A):** two render paths (All + vault never drew the inventory grids) and two counting rules
(1048 instanced items vs 1,049 vault slots).

## Architecture

```
Bungie API ──► page scan (index.html My Weapons) ──► RollEngine v2 (rollengine.js: curators, profiles, mechanics, pools)
                                                  └► WeaponEval.evaluate (weaponeval.js: one result per instance, cached)
                                                       └► compact copy in verdicts:weapons[id][5] (account key, stashed per owner)
every page ──► WeaponView (weaponview.js: record, search, filters, counts, badges, summary) ──► cards, rows, tiles, popups, DIM
GitHub Actions (6 h) ──► tools/intel/sync.js ──► intel-data branch (versioned snapshots) ──► loadIntel (core.js) ──► RollEngine.setIntel
```

Shared helpers stay in `core.js` (account resolver, tickets, reset, readSpace, image fallback, loadIntel guard).

## Rules (details in the linked docs)

- Shared evaluation structure, scoring methodology, verdict rules, protection rules, stat evaluation, activity
  profiles: `docs/weapon-evaluation.md`. Calibration: `tests/bench/calibration.md`.
- Perk synergy rules: `docs/roll-engine-v2.md` (versioned `RULES`, `MECH` tags), explained per roll in "Why this roll?".
- Labels, search, filters, DIM export, Lookup: `docs/weapon-labels-filters.md`.
- Sync pipeline: `docs/roll-intelligence-pipeline.md`.

## Source registry, licensing and attribution (`intel/sources.json`)

| Source | Category | Authorization | Enabled | Attribution |
|---|---|---|---|---|
| DIM Community (voltron) | curated-wishlist | authorized (MIT) | yes | curator names kept with their picks; only derived picks published |
| Aegis Endgame PvE | curated-wishlist | authorized (published for DIM import) | yes | credit Aegis |
| Giggletwig Monument PvE / PvP | curated-wishlist | authorized (published for DIM import) | yes | credit Giggletwig |
| Bungie manifest | game-data | authorized (API terms, repo secret key) | yes | names and pools only |
| Bungie news | patch-notes | authorized | yes | links only, flagged for a human, never rules |
| Clarity perk research | mechanics-research | **permission required** | **no** | written permission from the Clarity team (d2clarity.com/partnerships) |
| godroll.tv | community-ratings | **permission required** | **no** | no public API, export or data terms found |
| light.gg | usage-popularity | **permission required** | **no** | no public API or data terms for popularity data found |

A permission-required source is never downloaded even if `enabled` is flipped (tested). Wishlist frequency is never
shown as player usage. Curator agreement counts each curator once (duplicates merged, tested since PR #47).

**Clarity status:** adapter exists (`syncClarity`, registry entry, engine `SOURCES` entry) and stays disabled.
**Owner action required:** request permission through https://www.d2clarity.com/partnerships, then set the
registry's `authorization` to `authorized` and `license.ok` to true. Roll Intelligence works fully without it.

## Synchronization (audited, extended)

Kept: six hourly schedule (`17 */6 * * *`), manual run (force, rollback, unpin), concurrency queue, ETag and
If-Modified-Since, checksums, versioned snapshots (last 20), history (60 runs), incremental rebuild by fingerprints,
last good copy per source, refuse to publish when weapons or picks halve, read-back check before the pointer moves,
rollback and pin, stale after 72 h, HTML / undersized / shrunken / jumped downloads rejected. Added in 02D: per source
error history (last 10), `category`, `authorization`, `modes` per source, permission-required never synced; in the
browser, a wishlist download that is empty, a web page or more than 40% shorter keeps the cached copy, and a published
snapshot whose weapons or picks fell by half is not used (last good stays, dashboard says so); Settings shows one status
word per source (Healthy, Updating, Stale, Failed, Permission required, Disabled) and an overall status. Issue alerts
from the existing workflow stay; new operational automation is PR 4.

## Before and after

Before: the owner's production screenshots (Armor Triage name field, Characters All + vault without inventory, Vault
"trash" without labels) and `docs/screenshots/02c/char_inv_before_*.png` (the old Characters code on the same fixtures). After: `docs/screenshots/02c/`
(My Weapons, Vault, DIM Export desktop and mobile, Lookup, detail).

## Legacy vs improved, benchmark (`tests/bench/benchmark.md`)

73 weapons, 18 types, 292 copies (21 of the brief's named weapons; Gjallarhorn, Calus Mini-Tool, Ikelos SMG and
Sunshot are not in the current lists by those names or are exotics with fixed perks). Curated top roll: legacy god
100%, unified GOD 99%. One trait swapped: unified CLOSE 96%. Owned but not selected: 99% GOD (achievable). Off-list:
unified REVIEW 51% / TRASH 49% (legacy called them Close). False positive god rolls 0; incorrect Trash 0; incorrect
cleanup candidates 0; curated roll not GOD 1 (Brigand's Law, Close: its most backed pick names fewer columns). 24
curated rolls have no activity at 70+ in the bench because perk mechanics are unknown there (no manifest names).

## Tests (complete regression)

Local (Windows, Playwright 1.63 Chromium) and GitHub CI (Linux): 58 page tests, node suites tower 86, engine 42,
intel 41, eval 102, view 44, worker 12. New in PR 2: e2e_account (http origin), e2e_char_inv, e2e_stream_privacy (http
origin), e2e_eval, e2e_view, e2e_parity, eval_tests.js, view_tests.js, localserver.py; e2e_intel extended. Updated for
moved DIM controls: e2e_dim, e2e_lock, e2e_tags, e2e_detail, e2e_notes, e2e_retry; e2e_stream and e2e_pin for "a
signed-out lookup records nothing". No test was deleted or weakened to pass.

## Performance

1500 owned copies: evaluation 418 ms (0.28 ms each), 3 ms from the cache; facet counts for every chip 4 ms; search plus
combined filter 8 ms. Four lists parse in about 1.2 s (unchanged). Earlier measurements (CLAUDE.md Speed) unchanged:
the evaluator runs inside the existing rerate, other pages read the compact copy (no evaluation work).

## Security

- No new Bungie action endpoints. Writes stay explicit clicks: Apply perks, lock, pull, transfer, equip. DIM export,
  DIM searches, recommended tags and the DIM Export view call no inventory endpoint (tested).
- No automatic unlocking: tags never unlock; bulk unlock asks first and skips favorites, equipped, saved loadout,
  loadout-unknown, not-rated and protected copies; Armor bulk unlock refuses without loadout data.
- A legacy saved `tagLockSync` alone never enables locking on tag Apply (needs `tagLockSyncOk`, set only by the new
  confirmation).
- External text (curator notes, list names, weapon and perk names) is escaped wherever it is drawn; CSV cells that look
  like formulas are neutralised.
- Account isolation: personal keys stashed per owner, cleared on sign out, late answers dropped, Activity history hidden
  signed out. No tokens or inventories logged; diagnostics stay sanitized.
- Privileged sync stays in GitHub Actions; the worker's `/sync` checks the Bungie token server side (unchanged).

## Operational cost

No new services. GitHub Actions minutes for the six hourly sync (unchanged), GitHub Pages hosting, optional Cloudflare
Worker free tier. No paid APIs, databases or AI calls.

## Known limitations

- Fixture and public data only; no live authenticated validation by Claude.
- Calibration and benchmark name perks from the lists' comments (no API key used): mechanics and stats partly missing
  there.
- Element, ammo, source and craftable Lookup filters are labelled unavailable (not in the lite manifest kept).
- No dungeon activity profile in the curated data (chip disabled).
- Saved loadouts are read on My Weapons and Armor Triage; other pages use the saved status.
- Make room (postmaster panel, default on) can move one unlocked item to the vault during an explicit Pull; it never
  unlocks or dismantles. Documented, unchanged.
- Personal overrides are shown next to verdicts; they never change computed verdicts by design.

## Files created and modified

Created: `weaponeval.js`, `weaponview.js`, `docs/weapon-evaluation.md`, `docs/weapon-labels-filters.md`,
`docs/release-pr2.md`, `docs/screenshots/02c/*`, `tests/e2e_account.py`, `tests/e2e_char_inv.py`,
`tests/e2e_stream_privacy.py`, `tests/e2e_eval.py`, `tests/e2e_view.py`, `tests/e2e_parity.py`, `tests/eval_tests.js`,
`tests/view_tests.js`, `tests/localserver.py`, `tests/bench/calibrate.js`, `tests/bench/calibration.md`,
`tests/bench/benchmark.js`, `tests/bench/benchmark.md`.
Modified: `index.html`, `armor.html`, `vault.html`, `character.html`, `vendors.html`, `today.html`, `shaders.html`,
`tower.html`, `core.js`, `stream.js`, `rating.js`, `rollengine.js`, `shell.js`, `theme.css`, `intel/sources.json`,
`tools/intel/sync.js`, `CLAUDE.md`, `docs/progress.md`, and the tests listed above.

## Deployment and rollback

Deploy: owner marks PR #54 ready, reviews, merges to `main`; `pages.yml` deploys and stamps `__BUILD__` (new scripts
`weaponeval.js`, `weaponview.js` are copied by `*.js`). The intel-data branch and sync workflow need no change.

> **Out of date since Dec 21 2026:** a merge or a revert no longer changes the live site. Use `disaster-recovery.md`, "Roll back a release".

Rollback at that time: revert the merge commit on `main` (Pages redeploys the previous build); saved data stays compatible
(new keys `rollPrefs`, `charInvOpen`, `tagLockSyncOk` and sessionStorage `wFilters` are ignored by the old build;
`verdicts:weapons` entries keep their first five fields). Intel data rollback: run the sync workflow with
`rollback <version>` (pins the snapshot), `unpin` to resume.

## Acceptance criteria (Phase 30)

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | Same evaluation for one instance on every page | Met (fixtures) | e2e_parity: My Weapons, Vault, Characters, popup, DIM CSV |
| 2 | Trash badges visible on Vault and My Weapons | Met (fixtures) | e2e_parity: all 75 Trash rows of 450 show the badge |
| 3 | Dedicated verdict filters | Met | filter bar on My Weapons and Vault |
| 4 | Trash search = Trash filter | Met | view_tests, e2e_parity |
| 5 | Counts over the full inventory | Met | 450 weapon Vault, 640 record node test |
| 6 | Combined searches and filters | Met | "trash t5" = Trash + Tier 5; Locked + Tier 5 + Trash |
| 7 | Meta separate from roll quality | Met | eval_tests: Aegis never in the score; standing line |
| 8 | Current vs best achievable distinguished | Met | Selected / Select perks; detail rolls |
| 9 | Missing data never Trash | Met | eval_tests, benchmark (0 incorrect Trash) |
| 10 | Protected excluded from cleanup | Met | eval_tests, view_tests, DIM junk only for candidates |
| 11 | Tier 5 evidence based | Met | tier never in the score; flagged as harder to get again |
| 12 | Activity-specific recommendations | Met | 11 profiles, activity filters, bestFor |
| 13 | Meaningful synergy explanations | Met | rules that fired, per roll, grouped by activity |
| 14 | Public Lookup separate | Met (fixtures) | e2e_parity: theoretical preview, no actions |
| 15 | Inventory actions keep working | Met (fixtures) | existing action tests pass |
| 16 | DIM functionality intact | Met (fixtures) | e2e_dim, e2e_parity, read only verified |
| 17 | Sync workflows functional | Met (CI dry run + node) | intel_tests 41, Roll intelligence sync checks green |
| 18 | Clarity disabled | Met | registry permission-required, tested |
| 19 | Readable desktop and mobile | Met (fixtures) | e2e_pin_layout, e2e_shell, screenshots |
| 20 | All tests pass or failures documented | Met | 58 page + 6 node suites, CI green |
| 21 | No new destructive actions | Met | diff review: no new action endpoints |
| 22 | No unauthorized sources | Met | three sources permission-required and off |
| 23 | No unrelated features broken | Met (fixtures) | full regression |
| 24 | Shared account resolver on every personal route | Met (fixtures) | e2e_account route sweep |
| 25 | Armor Triage loads the right account with the chip | Met (fixtures) | e2e_account |
| 26 | Switching / sign out never expose cached data | Met (fixtures, real http origin) | e2e_account, e2e_stream_privacy |
| 27 | Signed-out lookup independent, clear states | Met (fixtures) | e2e_account, e2e_nav |

**Unmet / not verifiable here:** live authenticated validation (owner checklist below); invalid perk combination
measurement in the benchmark (needs manifest perk pools; the app validates in the detail view); external permissions
(Clarity, godroll.tv, light.gg).

## Live validation checklist (owner, signed in on the hosted site)

1. Open Armor Triage directly while signed in: chip with your name and platform, no name field, armor loads.
2. Sign out in one tab with another tab open: both clear; Activity stream says sign in; sign back in: your history returns.
3. My Weapons: verdict chips and counts; search "trash", "trash t5", "god roll pvp" match the chips.
4. Vault: every weapon row shows a verdict badge; Trash count equals the "trash" search; rows of Trash say Manual review or Cleanup candidate.
5. Characters: One character and All + vault both show the account inventory; Vault count equals the capacity bar.
6. A weapon in a saved loadout shows Loadout and PROTECTED; bulk unlock of it is skipped.
7. Change a perk from the roll popup on the Vault page: that weapon shows "Rescan to update" until My Weapons rescans.
8. DIM Export view: summary numbers match My Weapons; Export CSV, the DIM searches; nothing changes in game.
9. Weapon Lookup signed out: filters, preview shows Theoretical rolls, no Lock / Pull / Apply.
10. Settings → Roll Intelligence → Sync status: per source status words, last sync, next sync.
11. Mobile (phone): My Weapons and Vault filters wrap, notices don't cover controls, names readable.
12. If anything differs, note the page, the weapon and what it showed (no tokens or ids needed).

## Deferred

- **PR 3:** Apply God Perks for This Weapon (uses `changes` with socket index and plug hash; no write actions added here).
- **PR 4:** Autonomous operations: system wide recovery, issue automation beyond the existing sync alert, dependency
  monitoring, operational Discord alerts.
- **Owner permissions:** Clarity, godroll.tv, light.gg (disabled until written permission).
