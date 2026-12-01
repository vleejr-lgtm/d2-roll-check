# Loadout Studio, artifact management and optimizer redesign (Task 05H)

Branch `feature/loadout-studio`, from main `6a33330f` (PRs #72 and #73). Design system: [`DESIGN.md`](../DESIGN.md).

## 1. What changed

| Area | Before (05G) | After (05H) |
|---|---|---|
| Build editor | A modal box: name, tags, notes, one inline list per slot, 18 stat fields, mods and artifact as read only chips | **Loadout Studio**: a full-height workspace (`#loEditor`) with sections for Subclass, Weapons, Armor, Mods, Fashion, Artifact, Stat goals and Notes, a summary column that stays in view (readiness, six stats with goals, gear), a sticky action bar |
| Choosers | Native selects and inline filtered lists | **One selection sheet** (`picker.js`) for gear, exotics, subclass sockets, mods, shaders, ornaments, artifact perks and set bonuses |
| Optimizer stats | Tall cards, two stacked range inputs per stat | **One row per stat**: handle, Bungie icon, min field, one track with two thumbs, max field; fixed marker at 100 with one shared legend |
| Optimizer settings | Four folded sections, long native dropdowns, Clear all / Reset at the bottom | Toolbar with **Clear all / Reset defaults** at the top; basic settings open (stats, exotic, masterwork, tuning); Advanced folded with **active constraint chips on the header**; segmented controls; visual exotic, set and mod pickers |
| Exotic | One long dropdown | **No Exotic / Require an Exotic / Best Available / Specific Exotic...**; the picker groups by slot, shows intrinsic perks, owned copies and power, keeps reissued versions apart (never merged by name), and drills into any copy, an **exotic class item perk pair**, or one exact copy (pinned) |
| Artifact | Not supported | Plan an artifact and its perks (tiers, prerequisites, points), read the current one, save, export, share, DIM round trip. **Saved for planning**: no app can apply artifact perks |
| Fashion | Read from copies only | Plan a shader and ornament per armor piece, use equipped, copy a shader to every piece, clear (a plan change only) |

## 2. Architecture

| File | Role |
|---|---|
| `picker.js` (`window.Picker`) | The selection sheet. No requests, no storage. Full list search (every word must match), chunked rendering (60 options per chunk, IntersectionObserver), filters, single and multi pick, keyboard (search focused on open; arrows, Home, End, Enter; Escape closes; Tab stays inside), focus returns to the opener, `refresh` keeps search, filter, scroll and focus, `perf()` timings |
| `studio.js` (`window.Studio`, tested in node) | Pure data layer: `subclassModel` (sockets by category from the subclass definition and its plug sets; unlock evidence), `fragmentCapacity` / `fragmentCost`, `setPlug` (keeps socket indexes), `checkSubclass`, `statEffects` (through `ModRules.modFromDef`), `artifactModel` / `fromLive` / `checkArtifact`, `fashionSockets` / `fashionOptions` / `checkFashion` / `setFashion` |
| `studioview.js` (`window.StudioView`) | The workspace: draws `#loEditBox`, opens the sheet, loads definitions on demand (`entMany`, cached in IndexedDB `ent:<Type>/<hash>`; plug sets and artifact definitions in memory), every change through the page's `edit()` (one undo step) |
| `optimizerview.js` | Compact rows (`statRows`), toolbar, segmented controls (`seg`), mirrors (`.op-mirrors`), `exoticFamilies`, `openExoticPicker`, `pickExotic`, `openSetPicker` (bonus text from the shared `armorSetInfo` cache), `openModPicker`, `basicChips` / `advChips`, dual track pointer handling |
| `buildopt.js` | Settings: optional `exotic.perks` (perk pair, only with a specific exotic) → request `requirePerks`; `optimizerField` / `fromBuild` carry `exoticPerks`. Settings saved before 05H normalize and reach the engine unchanged (tested) |
| `loadouts.js` | `optimizer.exoticPerks` in the model; templates keep `artifact.hash` |

Rules kept from earlier milestones: no new scoring or stat arithmetic outside the engine (subclass effects use `ModRules`, placement and totals use `OptView.evalBuild` → `BuildOpt.evaluatePieces` → `ArmorOptimizer.solve`); no new mutation path (Apply stays 05E, slots stay 05G); every id and `data-*` hook kept (the native selects the visual controls replaced stay as hidden mirrors in `.op-mirrors`, so scripts, tests and keyboard fallbacks keep working).

## 3. Loadout Studio behavior

- **Draft only.** Picking, previewing, filling, resetting and clearing change the draft. Save as new and Update use the 05A store (revision checked at commit). The workspace says "nothing is saved or sent until you choose Save" and shows Unsaved changes.
- **Bound to the account.** The draft keeps its owner; async loads check that the draft and account are still the same before drawing; an account change closes the sheet and the editor (`clearPersonal`, `d2rc:account`).
- **Gear.** Every copy in the read (characters, equipped, vault) for the slot and class, searchable by name, type, perks, verdict and location, filters All / Matching / Equipped / On characters / Vault. A reference with no exact copy (template, copy not in the read) is drawn from its **definition icon with a Needs review band** (no question mark when the definition is known) and **Resolve** opens on the matching copies. Nothing is chosen for you. **Fill empty from equipped** fills only empty slots (undo takes it back).
- **Subclass.** Sockets come from the subclass definition (`sockets.socketEntries`, plug sets) and are sorted by the plug category of their options: Super, Class ability, Movement, Melee, Grenade, Aspects, Fragments, then anything else under Bungie's own type name (for example Prismatic extras). **Unlock evidence**: a plug in the copy now, a live socket option (component 310), or the account's plug sets (component 305) when that plug set is in the read; otherwise **unknown** (never inferred from a definition). Fragment slots = the aspects' `energyCapacity` (unknown when an aspect has none). Changing an aspect never removes fragments or changes the Super: the draft is marked Needs changes with "N fragments chosen for M slots: remove K". Stat effects (permanent and conditional apart) use `ModRules`. Use equipped (asks before replacing), Copy from the original build, Reset section (asks first), Undo.
- **Mods.** Add from the mods you own (cost, unlocked, slot or general), repeats kept, remove one, Clear = an explicit empty plan (not "not specified"). **Show mod placement**: each exact armor piece, the mods placed on it and energy used / capacity, from the optimizer rules with the real current capacity (no assumed upgrades). Mods that do not fit stay in the plan with the reason. Live mod changes stay with 05E (Apply) and Prompt 06.
- **Fashion.** Per armor piece a shader and an ornament button; choices come from that piece's own plug sets (so an ornament for other gear cannot be chosen), with Usable / All filters when ownership was read (unknown otherwise; locked ones browse only). Use equipped fashion, Copy a shader to every piece (skips pieces without a shader socket, keeps ornaments), Clear planned fashion (plan only). No live fashion apply in 05H: 05E does not send cosmetics; apply them in game.
- **Artifact.** See section 5.
- **Stat goals** stay the 05A fields (`data-lestat*`), with the 05D breakdown under them.
- **Summary column**: readiness (Ready to save / Needs review / Needs changes), the six stats (planned totals from the optimizer rules when armor stats are read; goals and "now" equipped values labelled apart; a planned total under its goal is amber), the gear strip, validation issues.

## 4. Optimizer redesign details

| Old label | New label |
|---|---|
| Exotic: any or none | Best Available (exotic optional) |
| Exotic: must have one | Require an Exotic |
| No exotic | No Exotic |
| (specific exotic in the dropdown) | Specific Exotic... (visual picker, copy drill down, perk pair) |
| Masterwork: As they are now | Current Masterwork |
| Assume every piece / legendaries masterworked | Assume All Masterworked / Assume Legendaries Masterworked (hypothetical, labelled) |
| Tuning: As plugged now / Try every tuning / Ignore tuning | Keep Current Tuning / Automatically Optimize Tuning / Do Not Use Tuning |
| Count fragments equipped / Armor and mods only / Fragments of the build | Use Equipped Subclass / Armor and Mods Only / Use the Build's Fragments |
| Count runtime (conditional) fragment bonuses | Include Conditional Stat Bonuses (theoretical, not guaranteed) |
| Strict maximums | Enforce Maximum Stat Limits |
| Add stat mods to reach minimums | Automatically Add Stat Mods (least energy) |
| Pin or exclude a piece | Pinned Armor / Excluded Armor (always / never include these exact copies) |

- **Dual track.** Two native range inputs share one track (keyboard: arrows by 5, screen readers read "X minimum" / "X maximum"); the pointer is handled on the track: a press grabs the nearer thumb (left of both = minimum, right of both = maximum, so coincident thumbs stay reachable), the value follows the pointer, the minimum pushes the maximum and never passes it, **one change on release** (or on pointer cancel, keeping the shown value). The panel is not redrawn while a pointer holds it (05F `O.hold`), so Auto optimize still debounces 400 ms and runs once per completed change. `touch-action: pan-y` keeps vertical page scrolling on phones.
- **Marker at 100.** A fixed tick and a small "100" label on all six tracks, decorative (`aria-hidden`, not interactive, under the thumbs). One legend (`#opMidNote`) explains it: the Armor 3.0 breakpoint, primary benefit up to 100, enhanced above. No snapping, no change to defaults or calculations (tested: arrows stop at 95, a typed 101 stays 101).
- **Unachievable bounds** show guidance on the row ("Super 150 is above the 120 this stat reaches on its own with your filters") instead of a silent clamp.
- **Exotic versions.** Entries are per definition hash. When two definitions share a name (a reissued exotic, like the reported Getaway Artist pair), each gets a version label from the intrinsic perks that differ, or "Another version (item N)". A specific exotic is never dropped by tier or archetype filters (05D rule, unchanged).
- Mirrors: `#opExo`, `#opSet`, `#opModAdd`, `#opMw`, `#opTune`, `#opSub` are now hidden mirrors (`.vh-mirror`, `tabindex -1`, inside an `aria-hidden` holder). The visual control sets the mirror and fires its change; `onChange` and `commit` are unchanged, so the same choice gives the same engine request either way (tested).
- Unchanged: engine, worker policy, scoring, clamps, strict maxima, defaults, 05F hotfix layout (container query, sticky toolbar row only), Apply / Review plan gating, Update Current Build checks, account and character guards.

## 5. Artifact support (audit, Nov 30 2026)

Sources checked: Bungie.net API OpenAPI spec **v2.21.9** (`Bungie-net/api`, master), DIM API shapes `api/shapes/loadouts.ts` (`DestinyItemManager/dim-api` master `8510ede5`), DIM app master `b30d041e` (reference only; nothing copied).

| Question | Answer |
|---|---|
| Discovery and active configuration | Component **104** `profileProgression.seasonalArtifact` (`DestinyArtifactProfileScoped`: `artifactHash`, `pointsAcquired`, `pointProgression`, `powerBonus`) and component **202** `characterProgressions[cid].seasonalArtifact` (`DestinyArtifactCharacterScoped`: `artifactHash`, `pointsUsed`, `resetCount`, `tiers[].items[] {itemHash, isActive, isVisible}`) |
| Perks, rows, prerequisites | `DestinyArtifactDefinition.tiers[] {tierHash, displayTitle, items[].itemHash, minimumUnlockPointsUsedRequirement}`; perk names, icons and descriptions from `DestinyInventoryItemDefinition` |
| Capacity | `pointsAcquired` (points earned) when read; otherwise unknown. No fixed perk cap is assumed (the Tablet of Ruin screenshot is a test scenario only) |
| Prerequisite rule | A perk in tier t needs `minimumUnlockPointsUsedRequirement` perks chosen in the tiers before it (checked per draft) |
| Writes | **None.** The spec has no artifact endpoint; the only item actions are TransferItem, PullFromPostmaster, EquipItem(s), SetLockState, SetTrackedState, InsertSocketPlug(Free); artifact perks are not item sockets. 05E has no artifact step. The Studio says **Saved for planning: choose them in game**. No new scope or endpoint |
| DIM | `parameters.artifactUnlocks { unlockedItemHashes, seasonNumber }`. DIM has no artifact definition field: a DIM export carries perks and season, not `artifact.hash` (reported as a loss); a build without a season is not exported to DIM (DIM needs it) and the loss is listed |

- **Model.** `artifact: { hash?, season?, unlocked: [perk hashes] }` (already in v 1 since 05B; 05H adds `hash`). Private builds keep it as is; templates keep `hash`, `season` and `unlocked` (definition hashes only); share links and backups carry it with the rest of the build. Old builds are never changed: a plan for an older artifact is kept and labelled "Saved for another artifact", never substituted or cleared.
- **Reads.** "Use current artifact" makes **one** profile read with components 104 and 202 after the click (not on load, never during routine edits). "Choose artifact" downloads the `DestinyArtifactDefinition` table once per page (memory only) and labels the current one; others are "Not the current artifact (older or inactive)".
- **Effects on armor planning**: no verified artifact cost discount or stat effect is applied in 05H (none is assumed without evidence); planned effects are not mixed with active account effects.

## 6. Interoperability

- Private build: subclass (with socket indexes), mods (repeats), cosmetics `bySlot`, artifact, optimizer settings (incl. `exoticPerks`) are kept; unknown fields stay in `ext`.
- Portable template (`Loadouts.toTemplate`): definition hashes only (no account, character or instance id), artifact `hash` / `season` / `unlocked`, fashion `bySlot`.
- DIM: fashion → `modsByBucket` by armor bucket; artifact → `artifactUnlocks` (season required); subclass → socket overrides (unchanged); perk pair → not part of DIM's format (kept in `optimizer.exoticPerks`, listed as a loss).
- Tests: `tests/studio_tests.js` section 6 (private, template, DIM out and back).

## 7. Safety and privacy

- No Bungie write from the Studio or the optimizer controls (every e2e test fails on an `/Actions/` request; the perf harness counts Profile / Item / Action requests from selections: 0).
- Reads added: definitions on demand (cached) and the one artifact read after a click. No new secret, service, font, runtime library or telemetry. Impeccable is a design aid only; nothing of it ships (DESIGN.md is a repo document; Pages copies only html, css and js).
- Protection rules unchanged: only exact owned copies of saved builds protect; templates and Needs review references protect nothing.
- Notes stay notes (never parsed); drawn as text.

## 8. Performance (measured Nov 30 2026)

Harness: `python tests/perf_studio.py 30` (writes `tests/out/perf_studio.json`); before numbers from the same method on main `6a33330f`. Environment: Windows 11 (AMD64 Family 25), headless Chromium 153, Playwright, fixture account enlarged to **1,524 inventory records**, **60 builds** with long notes, **1,200 cosmetic options**. Times are `performance.now()` inside the page (network and the optimizer excluded), 30 samples unless noted.

| Measure | Before (05G editor) | After (05H) | Target |
|---|---|---|---|
| Gear chooser warm open, 96 helmets, p50 / p95 | 6.1 / 9.3 ms | 3.5 / 4.5 ms (cold 8 ms) | p95 ≤ 100 ms |
| Search to visible result, p50 / p95 | 4.2 / 5.8 ms | 0.6 / 1.3 ms | p95 ≤ 150 ms |
| Pick to updated summary, p50 / p95 | 1.8 / 2.3 ms (old editor, no summary) | 5.0 / 5.5 ms (full workspace and summary) | p95 ≤ 100 ms |
| 1,200 cosmetics: open p50 / p95 (15 samples) | n/a | 2.2 / 2.7 ms | p95 ≤ 100 ms |
| 1,200 cosmetics: search to visible p50 / p95 | n/a | 88.6 / 90.7 ms (includes the 80 ms debounce for lists over 400) | p95 ≤ 150 ms |
| First render DOM size, 1,200 options | n/a | 60 options (chunked); grows only as you scroll, to the match count | bounded |
| Studio open, p50 / p95 | n/a | 2.6 / 3.7 ms | |
| Build list render, 60 builds | | 7.6 / 10.3 ms | |
| Profile, item or action requests from selections | | 0 | 0 |

All five targets met. The harness reports, it does not fail on wall clock time (CI machines vary). Heap is reported but not compared (garbage collection timing makes before / after values noisy).

## 9. Tests

| Test | What |
|---|---|
| `tests/studio_tests.js` (51 checks, `e2e_studio_unit.py`) | subclass sections and unlock evidence, capacity transitions, setPlug, checks, stat effects, artifact model / live / prerequisites / capacity / season changes, fashion sockets / options / compatibility, private / template / DIM round trips |
| `tests/e2e_studio.py` | workspace and sections, summary and action bar stay in view, Needs review and Resolve, sheet keyboard / Escape / focus, Fill from equipped and undo, subclass edits and capacity, reset with confirmation, mods and placement, fashion, artifact read and perks, save, account change, phone |
| `tests/e2e_opt_compact.py` | 100 marker and legend, icons from a real fixture image, dual track pointer (nearer thumb, push, coincident, cancel), one search per change, keyboard (no snapping), segmented controls equal to the selects (same request), exotic picker, set and mod pickers, toolbar, constraint chips, no requests from selections, phone and touch |
| `tests/shots_studio.py` (by hand) | before / after screenshots at 1920 to 375 px (`tests/out/shots/<label>/`) |
| `tests/perf_studio.py` (by hand) | section 8 |
| Updated | `e2e_opt_layout.py` (the two thumbs of one track are one control; short window 400 px since the compact rows fit 560 px), `e2e_build_creator.py` (Advanced opens by itself while it holds goals) |

## 10. Capability matrix

| Capability | Status |
|---|---|
| Studio sections, summary, sticky actions, undo / redo, unsaved warning, revision safe save | Done (fixtures) |
| Gear from the whole inventory, Needs review with definition icon, Resolve, Fill from equipped | Done |
| Subclass: all categories, unlock evidence, capacity, stat effects, use equipped, copy original, reset | Done (fixture subclass); live Prismatic sockets: pending live check |
| Mods: plan, repeats, explicit empty, placement view | Done; live apply through 05E only |
| Fashion: plan per piece, equipped, copy, clear | Done; live apply: not supported (manual) |
| Artifact: read current, choose, perks by tier, prerequisites, points, save, share, DIM | Done (planning only; Bungie has no write) |
| Optimizer: compact rows, 100 marker, toolbar, segmented, exotic / set / mod pickers, perk pair, chips | Done |
| Optimize armor from the Studio | Done (Open in optimizer / Optimize armor, 05D path) |
| Artifact cost discounts in planning | Not applied (no verified data) |
| Real iOS Safari / Android Chrome | Pending (owner) |
| Signed-in production parity | Pending (owner) |

## 11. Limitations

- Fashion and artifact choices are plans; apply them in game. Mods apply only through the reviewed 05E Apply.
- Subclass unlock state is unknown when Bungie's read has neither the copy's socket options nor the plug set.
- Fixture coverage stands in for live data: Prismatic subclass sockets, real artifact tier rules and exotic class item perk names are checked against Bungie's definitions only after the owner's live pass.
- The 1,200 option search includes an 80 ms debounce by design (fewer renders while typing).
- Duplicate exotic definitions are labelled by differing intrinsic perks; when the perks are identical the label is the item hash.

## 12. Owner live validation checklist (pending)

1. Sign in on the hosted site; open Loadouts, edit a private build: sections draw, no console errors, Save as new creates a copy.
2. Subclass: Change Super, an aspect and a fragment; check the fragment slot count matches the game; Undo; Cancel discards.
3. Use current artifact: the perks match the game's artifact screen; edit perks; prerequisites and points match the game.
4. Fashion: Use equipped fashion matches the gear; pick a shader you own and one you do not (locked, not usable).
5. Mods: Show mod placement energy matches the game for the equipped armor.
6. Optimizer: drag a minimum thumb, a maximum thumb, coincident thumbs; Reset defaults; pick a specific exotic copy; an exotic class item perk pair; compare results with the previous release on the same settings (equal engine request).
7. iPhone Safari and Android Chrome at 390 px: Studio, sheet full screen, sliders by touch, no sideways scroll.
8. Confirm no Bungie write happened (Activity stream, game).
