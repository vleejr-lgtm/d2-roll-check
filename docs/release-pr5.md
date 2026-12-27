# Release report: Prompt 05 (Loadouts, interoperability, optimizer, apply) and Task 05F

Task 05F is integration QA, production fixes and the release report for Prompt 05. It is stabilization, not a new
feature milestone. Branch `feature/integration-qa-release`, started from `origin/main` at `02128f8` (PR #67, 05E,
deployed as build `02128f82`). Draft PR C: see section 11. Nothing here is merged or deployed.

Versions on this branch: apply engine `applylo-1.0.0`, optimizer engine `opt-1.0.1`, armor rules `armor-rules-1.0.1`.
The engine files `armoroptimizer.js`, `armoroptimizer.worker.js`, `modrules.js`, `applyloadout.js`, `applyplan.js` and
`loadoutio.js` are **not changed** by 05F. The changes are in the optimizer page (`optimizerview.js`), the settings
model (`buildopt.js`), one limit in `loadouts.js`, the Loadouts page and the weapon detail view (`index.html`).

## 1. Architecture (unchanged, one of each)

| Concern | One implementation | Used by |
|---|---|---|
| Build model and storage | `loadouts.js` (`d2rc.loadout` v1, IndexedDB `loadouts:<owner>`, Web Lock, read back, protection mirror `loIds:<owner>`) | Loadouts, optimizer, every inventory page (protection) |
| Imports, exports, sharing, DIM | `loadoutio.js` (`resolve`, `toSave`, `toDim`, share codec, privacy checks) | Loadouts, optimizer (copy resolution) |
| Armor rules | `modrules.js` | engine, worker, Build Creator |
| Optimizer engine | `armoroptimizer.js` + worker (exact branch and bound, per account cache) | optimizer page only |
| Settings and request glue | `buildopt.js` (no scoring) | optimizer page, Build Creator |
| Optimizer page | `optimizerview.js` (read only) | Loadouts `#optimizer` |
| Item writes for builds | `applyloadout.js` (05E: plan, signature, one write at a time, read back) | Apply dialog `#loApply` |
| Weapon perk writes | `applyplan.js` + `perkpanel.js` (PR 3) | weapon pages, Apply loadouts perk steps |
| Account, auth, requests | `core.js` (`bungie`, `bungieAction`, tickets, `accountReset`) | every page |

05F adds no second engine, store, resolver, evaluator, auth path or executor.

## 2. Production defects fixed (Priority 1)

Observed on production `02128f82` with the imported DIM template `VERNON PVP - Outbreak Perfected` (Warlock).

| Observation | Root cause (code) | Fix |
|---|---|---|
| Optimize on a card opened the optimizer without searching | 05D design: "only Optimize starts a search" | `fromBuildOpen` sets `autoOnce`; `maybeAuto` starts one search as soon as the armor read, mod definitions and the build's required mods are in (after `ingest`, after `fromMods`). Auto optimize setting (on by default, off = manual) re-searches 400 ms after settings stop changing |
| Original gear not shown; arms, chest, class item and kinetic unresolved (2 / 4 / 3 / 15 candidates) | DIM links and dim.gg shares never carry instance ids into a mapping (05B rule, kept), so a template is resolved by item definition; `baseline()` only took a slot when exactly one copy was owned and the text said "pick one when you apply", but nothing on the optimizer let you pick | Copy picker `#opResolver` per unresolved slot (search past 4 copies, power, tier, base stats and archetype, location, equipped, perks matched), never chosen for you. Picks live in `O.from.picks` (memory only) and flow into the baseline, Compare, Save as My Build and Apply |
| "Resolved to your copies" while slots were unresolved | label keyed on `form === 'template'` | Original build card says how many slots have a known exact copy, how each was resolved (exact, picked by you, the only copy you own) and names every unresolved slot with its reason and a Resolve button |
| Results compared with equipped armor (475 total) | no baseline without all five armor copies; it fell back to equipped (documented) | Kept, but now explicit: "Template optimization" note, Compare original disabled with the reason, Compare equipped is a separate action. Original stats are calculated from the build's own copies, planned mods and its own subclass fragments, never equipped values (`baseEval`, `evalBuild(lo, {modifiers})`) |
| Card: 20 armor mods; optimizer: 10 required and 5 unreadable | the card counts every entry of the build's mod list; `fromMods` collapsed duplicates (`new Set`) and capped at 10, left stat mods to the automatic stat mods without saying so | `modReport`: every listed mod is counted once as kept (duplicates kept), automatic stat mod, unreadable, not an armor mod, or not required now, with the reason (`#opModRep`). Limit 15 (three sockets on five pieces) in settings and the model. Unreadable and unsupported mods are kept when a result is saved. **Not checked against the production build's data**: the owner check in section 10 compares the new list with that template |
| No Update Current Build for the imported source | by design: templates are never updated | Private builds: **Update Current Build**. Templates: **Save as My Build**, with the reason Update Template is not offered (a template holds item definitions, not your copies). See section 3 |
| Apply shown on theoretical results | label only: 05E already refused them (`resultCheck` → `statBlock` → `canRun` false) | Results that cannot be applied say **Review plan** with the reason; the dialog's plan still cannot run |
| Power-10 Solipsism, average power 436 / 442 | not a calculation bug: average power is the mean of the five pieces ((4 × 550 + 10) / 5 = 442); minimum power is a filter that defaults to any power, and power is not a stat goal | Per result warning when the average drops 10+ below the original (else equipped) or a piece is 50+ below (`powerNote`, names the piece); Min power gets one click values: the original build's lowest piece, the equipped lowest piece, any power (`#opPow`). Nothing is changed for you |
| "Inventory read again" warning on results | the page re-reads every 90 s (`tickRefresh`) and `ingest` moved the read time on | A re-read that changes nothing the search uses keeps the results (fingerprint `itemsFp`); a real change marks them out of date and `resultCheck` refuses them (also for an older search or changed settings: `gen`, `resultSig`); Auto optimize searches again |
| Weapon Lookup: exotic New Land Beyond had no Reset to default; Action Item had one | `#dReset` rendered only when the preview differed from the starting state (`changed.length || extraChanged`), not by rarity or masterwork: a fixed roll exotic, or a recommended roll equal to the defaults, had none | Always shown next to Save as My god roll, disabled at the defaults. Clears perk, mod and masterwork picks and the roll selection (`D.preview`, `D.extra`, `D.roll`) only. Defaults: the copy's current plugs for an owned copy, the definition's defaults in Lookup |

Added on owner request (05F UX): **Clear all** (six stats 0 to 200, not ignored; no exotic, set, required mod, pin,
exclusion, search, tier, archetype or power requirement; order, ranking, upgrades, locations and Auto optimize kept) and
**Reset defaults** (the documented defaults of `BuildOpt.defaults(cls)`, after a confirmation; Auto optimize keeps your
choice), next to Clear filters (`#opClearAll`, `#opReset`; `BuildOpt.clearAll` / `resetDefaults`). Both cancel the search
in flight, drop its results, save the new settings for this account and class at once, then Auto optimize runs once.
The class and account stay; the source build stays attached and is never written (the old Reset all also detached it).
On a linked build a note says so (`#opResetNote`); Detach is the separate action that stops using the source.

Also fixed while auditing: a class switch during a search could adopt the old class's result (`setCls` now cancels;
`go` drops a result whose class or account changed); a replaced run cleared the newer run's progress timer.

## 3. Result actions by source

| Source | Update | Save | Compare | Apply |
|---|---|---|---|---|
| Private saved build | **Update Current Build**: preview (old and new armor with power, stats, average power, mods, tuning to change, theoretical assumptions), confirmation naming the build and revision; account, build and revision checked again in storage right before the write (another tab's save stops it: no last write wins). Armor, per piece planned stat mods, mods and optimizer goals change; name, notes, tags, weapons, subclass, exotic and every other field stay; unreadable mods kept. Disabled until the armor is resolved | **Save as New**: editor draft named `<build> - Optimized`, new id and revision, source unchanged byte for byte; one record per click | original (default when calculable), equipped, two results | Apply when fresh and not theoretical, else Review plan |
| Imported template | not offered (reason shown); the template never changes | **Save as My Build**: private build with the result's exact armor; weapons you picked become exact copies, others stay definitions (protect nothing) | as above once resolved | as above |
| Unsaved draft (editor) or standalone optimizer | none | Save as New / Save as build | equipped, two results | as above |
| In-game slot | no slot writes (05G) | save a copy as a private build (05A flow) | | |
| Signed out / shared viewer | sign in first (05B rules unchanged) | | | |

Saving never changes gear and never sends a Bungie request. After a save or update the optimizer shows a confirmation
with **Open in Loadouts**.

## 4. Capability matrix (Prompt 05 as a whole)

Evidence: **F** = fixture automation (mocked Bungie, Chromium), **P** = public data or contract checked, **L** = live,
signed in. Nothing in this table is L: no signed-in production check was made for this report.

| Capability | Status | Evidence |
|---|---|---|
| 05A model, IndexedDB store, revisions, cross-tab Web Lock, protection mirror across Weapons, Armor, Vault, Characters | pass | F (`e2e_loadouts`, `e2e_loadout_protect`, unit 65) |
| 05B portable JSON, backup round trip, share link viewer signed out, DIM JSON / link / D2ArmorPicker link / DIM backup import, dim.gg read | pass (import and export directions in `docs/loadout-interoperability.md` section 1) | F, P (DIM's own test links and type package) |
| Open in DIM, fields as DIM shows them | **not verified** (needs the live DIM app) | parser only |
| dim.gg link creation, DIM backup restore file | unavailable by design (DIM key; DIM restore replaces everything) | |
| 05C engine exactness against an exhaustive oracle | pass | F (unit 106) |
| Same inputs compared with DIM / D2ArmorPicker | **not done** (needs their apps and sign in) | owner check 5 |
| 05D optimizer page, presets, filters, pins, suggestions | pass | F (`e2e_build_creator`) |
| 05F one click search, Auto optimize, manual mode, debounce, cancel, stale results, class and account switch | pass | F (`e2e_opt_source`) |
| 05F copy picker, Original build card, mod reconciliation, Update Current Build, Save as New / as My Build | pass | F (`e2e_opt_source`, `e2e_opt_workflow`) |
| 05E Apply: opt in per account, review, confirmation, fresh signature, one write at a time, read back, retry, restore, partial failure, cross tab lock | pass | F (`e2e_apply_loadout`, unit 78) |
| Live mutation (transfer, equip, mods) on a real account | **blocked** until owner approval: production only OAuth, no authenticated preview | owner check 7 |
| PR3 Apply god perks: still opt in, still needed for perk steps of Apply loadouts | pass | F (`e2e_apply`, `e2e_perk_pages`) |
| Weapon Lookup Reset to default (exotic and legendary, signed in and out, phone) | pass | F (`e2e_lookup_reset`) |
| DIM Export (read only CSV), Tower, Armor Triage, filters | pass (unchanged) | F (`e2e_dim`, `e2e_tower*`, `e2e_armor*`, `e2e_vault*`) |
| Operations health (Prompt 04), six hour roll sync | unchanged; not re-validated live for this report | `ops-monitor.yml`, `roll-intelligence-sync.yml` |

## 5. Test evidence

See section 11 for the run on the final commit. Suites kept at or above the earlier baselines: 76 page tests (now 78
with `e2e_opt_source.py` and `e2e_lookup_reset.py`), 78 apply engine checks, 106 optimizer, 155 interoperability, 65
loadout, 67 buildopt (now 73 with six 05F checks). Two existing page tests were updated for the intended changes, not weakened:

- `e2e_opt_workflow.py`: "nothing runs on its own" became "one search ran on its own after Optimize on the card";
  labels (Original build, Compare original, Update Current Build, Save as New, Save as My Build, `- Optimized`);
  unresolved slots are now objects (slot, candidates, reason); the confirmation must also show armor, stats and power.
- `e2e_build_creator.py`: runs its manual flow with Auto optimize off for every class (its checks are about manual
  mode), compares results through `OptView.sig` (the result signature leaves out Auto optimize and the sort), and the
  compare text now includes power and slot rows.

New: `e2e_opt_source.py` (62 checks) and `e2e_lookup_reset.py` (29 checks). Both use mocked Bungie answers only; the
route records every `/Actions/` request and both assert none was made.

Screenshots (fixtures, identical data, `docs/screenshots/05f/`): before (`origin/main`):
`05f_before_template_optimizer_desktop.png` / `_mobile.png` (opened from a template with two copies of the helmet: no
search, nothing to pick). After: `05f_after_template_optimizer_desktop.png` / `_mobile.png` (searched on its own,
Original build card, template optimization note), `05f_after_copy_picker_desktop.png`,
`05f_after_resolved_compare_desktop.png` (helmet picked: original stats, Compare original with icons and power). Weapon
Lookup at phone width: `tests/out/lookup_reset_mobile.png` (test output, not committed).

## 6. Performance

Engine unchanged. Page measurement, before (`origin/main` 02128f8) and after (this branch), same machine (Windows 11,
Chromium headless), same fixture workload (Warlock, 40 pieces, Grenade 10 to 35, four workers), 12 searches each:

| | before | after |
|---|---|---|
| combinations covered / branches / sets evaluated | 32,768 / 1,800 / 435 | 32,768 / 1,800 / 435 |
| search wall time, cold (median) | 40.2 ms | 41.0 ms |
| search wall time, engine cache hit (median) | 7.8 ms | 8.0 ms |
| optimizer redraw with 10 results (median / max of 20) | 4.2 / 5.7 ms | 2.4 / 4.2 ms |
| long tasks (over 50 ms) during the runs | 0 | 0 |

A first version of the Original build card cost 6.0 ms per redraw (the baseline was evaluated once per result row);
it is now memoized per read, resolution and definitions. Auto optimize adds at most one search per settings burst
(400 ms debounce, superseded searches cancelled by the engine) and none for an unchanged re-read. No new Bungie read,
manifest download or request per settings change. The production observation (90,288,000 combinations, 0.20 s, four
workers) is one workload on the owner's machine and was not repeated here; not a DIM parity claim.

## 7. Security and privacy review (diff of this branch)

- No new network host, request, permission scope, storage key, dependency or license. One additive settings field
  (`optSettings` → `autoRun`) and a higher limit for required mods (10 → 15).
- No Bungie write added. Saving, comparing, resolving and auto optimizing send nothing (asserted). Apply still goes
  only through 05E with every gate; `resultCheck` is stricter (older search, read or settings refused).
- Every new string drawn into the page goes through `esc()`; ids in selectors through `CSS.escape`.
- Account isolation: picks, the source build and results are dropped on `d2rc:account`; Update rechecks the owner
  before and after the confirmation and right before the write.
- No personal data in logs, notices or Discord. Secret scan: 0 findings (section 11).

## 8. Storage model, migration and backup

Private builds stay in this browser (IndexedDB `loadouts:<bnetId>:<membershipId>`), never deleted by sign out, a
switch or Clear my cached account data. Public sharing is the URL fragment only. No migration: `d2rc.loadout` v1 is
unchanged; older builds without `optimizer.requiredMods` get their mods sorted as before. Back up all (`#loBackupBtn`)
before trying Update Current Build on an important build; Update keeps the same id and the previous revision is not kept.

## 9. Limitations (not done in 05F)

- Exotic class item perk pair picker (05H), subclass picking, artifact, fashion (05H); in-game slot writes (05G); cloud
  storage (05I); full mobile pass (05J); manifest edge caching (05K); universal mod management (06).
- Copy picks are not saved; an Update Template for portable templates is not offered.
- After Update Current Build the result's theoretical status is disclosed in the preview, not stored on the build.
- Not compared with DIM or D2ArmorPicker; no live signed-in run; mod reconciliation not checked on the production
  template.

## 10. Rollout, rollback and owner acceptance

> **Out of date since Dec 21 2026:** a merge or a revert no longer changes the live site. Use `disaster-recovery.md`, "Roll back a release".

Rollout: merge only after owner approval; Pages deploys `main`. Apply loadouts stays off for every account by default.
If production only OAuth prevents a preview, deploy with writes left off (the default) and run the checklist below.
Rollback: turn Apply loadouts off (Settings, General), then revert the merge commit with approval. Saved builds and
backups stay; a revert does not undo anything already changed in game.

Owner checklist (production, signed in; none of these were done for this report):

1. Sign in, open Loadouts, inspect the in-game slots; confirm old builds are untouched.
2. Save a native build from equipped gear, edit a copy, reload, confirm it shows for the same account only.
3. Import the known DIM share link and a sanitized DIM JSON or backup; compare fields and warnings with DIM.
4. Export portable JSON and a share link; open it signed out and in another browser or account; check no private ids;
   import as new and optimize the recipient's gear. Open in DIM and check the fields before saving there.
5. Optimize Warlock, Hunter and Titan; compare one result with in-game stats and with DIM / D2ArmorPicker using the
   same assumptions; confirm planning changed no materials or equipment.
6. For `VERNON PVP - Outbreak Perfected`: one click on Optimize searches; pick the arms, chest, class item and kinetic
   copies in the picker; the Original build card shows icons and stats; the mod list accounts for all 20 mods.
7. Confirm native and Bungie loadouts protect their exact copies on Vault, Characters, My Weapons and Armor Triage;
   DIM Export stays read only.
8. With approval, on a spare build in orbit: turn Apply loadouts on, review the plan, cancel once (nothing changes),
   apply only free changes, check equipment, perks and mods in game and the read back; review a restore plan; never an
   important in-game slot.
9. Turn Apply loadouts off and confirm nothing can be sent; sign out and check other tabs, sharing and account
   isolation; check a phone.

## 12. Pre-merge review (Nov 30)

Independent review of the whole diff against `origin/main` on `e0ef163`. Two defects found and fixed:

- **Mods could be dropped on save.** The build's own mod list has no cap (DIM imports keep up to 120), but Save as New
  and Update Current Build wrote back only automatic stat mods, required mods (15 at most) and unreadable or unsupported
  ones. Mods over the 15 limit, or ones removed from the required list, were lost from the saved build. Now every mod
  the search does not use is kept (`modReport` categories `over` and `dropped`), shown in the mod list and the Update
  preview. Check: 18 listed mods give 15 kept, 2 over, 1 automatic, and the 2 are kept for saving.
- **A due search could stall.** An Auto optimize search that came due while Loadouts was shown (or before the read
  finished) never ran on return. It is now marked pending and starts once when the optimizer is shown and ready
  (`autoWait`, `kick`), never while a search runs and never after a Cancel. Check: one search on return.

Reviewed and kept as designed:

- An optimizer result from a template whose weapons are not resolved still applies its armor (always exact copies).
  The unresolved weapon slots are left untouched and listed as an issue in the plan. Theoretical, stale, tuning and
  mismatched results cannot run (`statBlock`).
- A switch to another character of the same class during a search is not detected by the result signature; Apply then
  re-checks the totals with the current fragments and refuses a mismatch. Display only, no write risk.
- Changed test waits: the old "click Optimize, then wait" became "wait for the result the card's own search produced"
  (it times out if no search runs), `e2e_build_creator.py` runs its manual flow with Auto optimize off, and one wait in
  `e2e_opt_source.py` accepts a result without sets for a search that is meant to find none. None of them can pass
  without the behavior they check.

## 11. Commits, PR and CI

Draft PR C: https://github.com/vleejr-lgtm/d2-roll-check/pull/68 (branch `feature/integration-qa-release`, from
`02128f8`). Code commit `b041aa6`; this report section is filled in by the commit after it.

Local run on the code commit (Windows 11, Python 3.13, Playwright Chromium, `run_all.py -j 4`): **78 page tests, 0
failed, nothing passed on retry**. Node suites: optimizer 106, interop 155, loadout 65, apply engine 78, buildopt 73.
Secret scan: 265 tracked files, 0 findings. Earlier runs during the work: one runner crash from Windows' default code
page decoding a test's output (fixed by running with `PYTHONUTF8=1`, not a test failure), and three detail tests that
failed only when run from the wrong folder (file:// paths need the `C:\home\d2cwd` working folder described in
CLAUDE.md). CI (Ubuntu) is reported on the PR.
