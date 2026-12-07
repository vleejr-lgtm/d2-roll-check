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
| `picker.js` (`window.Picker`) | The selection sheet. No requests, no storage. Full list search (every word must match), chunked rendering (60 options per chunk, IntersectionObserver, at most 600 options in the DOM, End included; search or filters reach the rest), handles bound to their own sheet (an old handle cannot change or close a newer one), a pending search cleared on close, filters, single and multi pick, keyboard (search focused on open; arrows, Home, End, Enter; Escape closes; Tab stays inside), focus returns to the opener, `refresh` keeps search, filter, scroll and focus, `perf()` timings |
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
| Gear chooser warm open, 96 helmets, p50 / p95 | 6.1 / 9.3 ms | 4.0 / 5.1 ms (cold 7.8 ms) | p95 ≤ 100 ms |
| Search to visible result, p50 / p95 | 4.2 / 5.8 ms | 0.7 / 1.3 ms | p95 ≤ 150 ms |
| Pick to updated summary, p50 / p95 | 1.8 / 2.3 ms (old editor, no summary) | 5.6 / 7.2 ms (full workspace, summary with the draft's fragments) | p95 ≤ 100 ms |
| 1,200 cosmetics: open p50 / p95 (15 samples) | n/a | 2.1 / 3.0 ms | p95 ≤ 100 ms |
| 1,200 cosmetics: search to visible p50 / p95 | n/a | 88.5 / 91.1 ms (includes the 80 ms debounce for lists over 400) | p95 ≤ 150 ms |
| DOM size, 1,200 options | n/a | 60 at first; 600 at most after scrolling to the end or pressing End | bounded |
| Studio open, p50 / p95 | n/a | 2.8 / 4.5 ms | |
| Build list render, 60 builds | | 8.4 / 9.6 ms | |
| Profile, item or action requests from selections | | 0 | 0 |

All five targets met. The harness reports, it does not fail on wall clock time (CI machines vary). Heap is reported but not compared (garbage collection timing makes before / after values noisy).

## 8a. Engine parity with main (pre-merge review, Dec 1 2026)

Same fixture read, six settings sets (defaults; minimums with Require an Exotic; assumed masterwork with tuning optimized and highest total; strict maximums with No Exotic and automatic stat mods; a specific exotic with no fragments, conditional bonuses and Tier 3+; a reordered priority, balanced ranking and an any set 2 piece goal) through `OptView.request` and `ArmorOptimizer.solve` on main `6a33330f` and on this branch: normalized settings, the full engine request (items included) and the top 10 results (piece ids, totals, status, mod placements) are **identical** in all six. The redesigned controls are checked to produce the same request as the old selects (`e2e_opt_compact.py`).

## 9. Tests

| Test | What |
|---|---|
| `tests/studio_tests.js` (60 checks, `e2e_studio_unit.py`) | subclass sections and unlock evidence, capacity transitions, setPlug, checks, stat effects, artifact model / live / prerequisites / capacity / season changes, fashion sockets / options / compatibility, private / template / DIM round trips |
| `tests/e2e_studio.py` | workspace and sections, summary and action bar stay in view, Needs review and Resolve, sheet keyboard / Escape / focus, Fill from equipped and undo, subclass edits and capacity, reset with confirmation, mods and placement, fashion, artifact read and perks, save, account change, phone |
| `tests/e2e_opt_compact.py` | 100 marker and legend, icons from a real fixture image, dual track pointer (nearer thumb, push, coincident, cancel), one search per change, keyboard (no snapping), segmented controls equal to the selects (same request), exotic picker, set and mod pickers, toolbar, constraint chips, no requests from selections, phone and touch |
| `tests/shots_studio.py` (by hand) | before / after screenshots at 1920 to 375 px (`tests/out/shots/<label>/`) |
| `tests/perf_studio.py` (by hand) | section 8 |
| Updated | `e2e_opt_layout.py` (the two thumbs of one track are one control; short window 400 px since the compact rows fit 560 px), `e2e_build_creator.py` (Advanced opens by itself while it holds goals) |

## 9a. Pre-merge review corrections (Dec 1 2026)

- Selection sheet: handles bound to their own sheet; pending search timer cleared on close; IntersectionObserver reset on every redraw; at most 600 options in the DOM (End included) with a note; focus returns to the opener even when the editor redrew it (found again by id or data attribute).
- Fashion: Copy a shader to every piece only copies to pieces whose own shader plug set (read from Bungie) lists it; pieces not read or that do not take it are skipped and named. Shaders are now checked like ornaments (a shader outside the piece's plug set is an error; unread sockets are a warning "Not checked", never a confirmation). The sockets are read again when the armor in a slot changes (keyed by the armor hashes), and the old plan is checked against the new piece.
- Subclass: a draft that names Super, aspects and fragments without socket indexes (older or imported) is placed on the sockets before an edit, so nothing is dropped; plugs that fit no socket stay as unresolved; unknown subclass fields are kept through edits.
- Mods: adding to a plan that already holds 40 mods is refused with the reason (it used to cut the list to 40, which could have dropped imported mods).
- Planned stats count the draft's own fragments through ModRules (labelled "fragments of this draft"), never the equipped character's; a fragment whose definition is not read leaves fragments out, labelled; conditional bonuses are not counted.
- Artifact: perks Bungie hides for the character are not offered and are flagged when planned; perk chips say active now (live) or planned.
- Optimizer exotic picker: a pick made after the class changed is ignored.
- Phone action bar keeps Open in optimizer (two rows); the bar is opaque.
- The validation note no longer says the optimizer is "not built yet".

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

## 11a. Production hotfix (Dec 1 2026, branch `fix/05h-optimizer-roundtrip`)

Owner reports from signed-in production (five briefs), fixed on one hotfix branch:

- **Round trip.** Open in optimizer no longer closes the Studio draft: it waits (`#loStudioHeld`, Back to Studio) with its unsaved changes. Results from a Studio draft offer **Use This Armor** (app dialog preview: exotic before and after, armor, stats, power, upgrades, "nothing is saved now"; one undoable edit). Private builds: **Update Current Build** (since 05L it opens the Studio with the proposal as an unsaved draft, see 11c; revision checked at save) and **Save as New** (now a full copy: weapons and perks, subclass, fragments, artifact, fashion, notes, tags kept). Templates: **Save as My Build** (your own build with exact armor; the template unchanged and still free of ids). Result actions are grouped **Save plan** (never needs in-game changes) and **In game** (Apply, reviewed).
- **Allow In-Game Changes.** One per account setting replaces the three default-off opt ins (owner decision), the three switches driven by it so every write path keeps its own check. Migration (pre-merge review): the browser wide `applyPerks` value from before the first migration is kept once and is the only browser wide evidence used, never another account's later value; an account with any earlier state keeps exactly the switches it had (nothing it had off is turned on; all off = read only, enforced on every read); only an account with no earlier state gets the new default, all on. A choice in Settings sets all three. Perk and mod writes are now single dispatch (no resend after a lost connection). Slot name / icon / color: one Save (read, send once, read back), Review first optional. Apply, perk and mod changes, overwrite and clear keep their review and confirmation.
- **Energy.** One projection for Apply, the optimizer and the Studio (`ApplyLoadout.modProjection`): mods already plugged in sockets a plan does not fill stay plugged (never removed for you) and count. The Iron Battalion Robes case (optimizer feasible at 11, Apply needing 12) is the engine counting the whole capacity while Apply keeps a plugged mod: such a result now reads **Needs changes in game** with the mod named, and is not offered as Apply.
- **Studio.** Per copy perk (weapons, only perks the copy can select) and mod (armor, owned mods, energy) plans; empty Prismatic sockets never count and a fragment has its own remove button; "Use equipped fashion" no longer raises false errors (the copy's own sockets and options count as evidence; the plug in a socket proves only itself); the shader and ornament each piece wears now are shown; artifact points never show 0 with active perks (point progression level, else unknown); Change artifact explained; picker overflow fixed; exotic intrinsic perk names instead of hashes; a definition without display properties no longer breaks the Studio; the stale "Artifact: not supported yet" chip removed; app dialogs instead of the browser's.
- **Inventory UI.** The roll card on every page stays open once used (✕, Escape or a click outside closes it), follows its item while the page scrolls, fits the viewport with its own scroll; armor tuning is shown, never a switch; the "recommended perks already selected" line names traits the copy cannot select; vault copies get Move buttons in the perk panel (one click each; nothing moves on its own). Vault filter panel flush under the header (cards no longer show above it), advanced filters fold, armor rows name their class and locations read "On <character>". No page scroll behind a sheet or confirmation.
- **In-game slots.** "20 unlocked of 10": Bungie listed more slots than the manifest constant; Bungie's answer is used and the footer says so.
- **Confirmations.** One app confirmation at a time (`uiConfirm`): a second one cancels the first through its own cleanup (resolved false, key listener removed, page lock released).
- **Status of the reported items.** Done and fixture tested: everything above. Verified in code only: item power is the copy's instance power on every Studio and optimizer surface; the roll card lists only the copy's own selectable plugs (component 310, canInsert). Partial: vault and Postmaster weapons get Move buttons in the perk panel, then the reviewed perk change (a single reviewed transfer-and-change flow is recorded for 06); the Vault separates armor class from location and the existing parity tests pass, but the signed-in DIM inventory count comparison is pending (recorded for 06). Pending owner validation: all of it signed in, notably the Iron Battalion Robes energy case, artifact points and the in-game slot count.
- Tests: `e2e_hotfix_roundtrip.py`, `e2e_gamechanges.py`, `e2e_hotfix_ui.py`, additions to `e2e_studio.py`, `studio_tests.js`, `gamelo_tests.js`, updated read only setups in the opt-in tests.
- Not in this hotfix (recorded for 05J and 06 in docs/progress.md): the universal inventory card design system and DIM style grid; universal perk, mod, tuning and cosmetic management; a full DIM inventory count comparison (needs a signed-in session).

## 11b. Read only enforcement (acceptance failure #01 and finding #02, branch `fix/05h-readonly-enforcement`)

Signed-in production acceptance, Armor Optimizer, imported template, Warlock: picking an armor mod on the item card showed
"Sign in and read your own inventory first. Nothing was sent." Nothing was sent; the safety check was right.

- **Root cause (#01).** The shared roll card (stream.js `rollHtml`) drew the mod editor for any socket that takes mods and
  never asked whether the page allows changes. Loadouts (with the Studio and the Armor Optimizer) is read only by design
  since 05A and never fills `state.gear`, so the write handler refused every click with a message that named the wrong
  cause. Weapon perk buttons on the same cards hit the same refusal. Present since 05A; 05F and 05H added many more
  tiles that open the card, and the 05H hotfix pinned card made it easier to reach.
- **Fix (#01).** A page capability in markup, `<html data-cards="readonly">` on loadouts.html, read by `cardsReadOnly()`
  (core.js), not by what `state.gear` happens to hold. On such a page the card shows perks, mods (`.rp-mod.ro`), tuning,
  stats and details, draws no `[data-modpick]` / `[data-modset]` / `[data-swap]`, and says where live changes are made
  (`CARDS_RO_NOTE`). The perk and mod click handlers refuse on their own as well (a card drawn earlier sends nothing).
  `state.gear` is still never filled on Loadouts; the Studio's draft perk and mod plans, mod placement, optimizer
  calculations, private saves and the reviewed 05E Apply are unchanged.
- **Finding #02.** The Settings text says Allow In-Game Changes controls every change, but the two mod write paths (roll
  card `[data-modset]`, Armor Triage `#mApply`) did not check it. Owner decision: the setting controls all live Bungie
  changes. Fix: `modChangesOn(owner)` (signed in and the account's record says on; no record = off) when the editor is
  drawn, at the click and right before each write (after the material cost confirmation and the fresh read in the roll
  card; before the vault pull and before every socket write in Armor Triage), with the account checked again. An open
  roll card or Armor Triage piece follows a change of the setting at once (`d2rc:gamechanges` here, `storage` from
  another tab): an open mod list closes, staged Armor Triage changes are dropped, nothing can be sent. Migration and the
  per account records are unchanged; writes stay single dispatch and an ambiguous write is never retried.

Write path audit (source at `ed9f4274` plus this branch):

| Bungie mutation | Where | Gated by Allow In-Game Changes |
|---|---|---|
| Weapon perks (panel, `#dApply`, card, bulk, roll card `[data-swap]`) | perkpanel.js, applyplan.js, stream.js | Yes: `applyPerks`, driven by the setting, checked at the click, in the plan and in the write call; read only cards refuse |
| Weapon and armor mods, roll card | stream.js `[data-modset]` | Yes (this branch): `modChangesOn` at draw, click and right before the write |
| Armor Triage mods | armor.html `#mApply` | Yes (this branch): at the click, before the vault pull and before every write |
| Loadout apply (TransferItem, EquipItem, InsertSocketPlugFree), Prepare equip | applyloadout.js via loadouts.html | Yes: `applyLoadouts` per account, driven by the setting |
| In-game slots: equip, save (snapshot), name / icon / color, clear | gameloadouts.js via loadouts.html | Yes: `gameLoadouts` per account, driven by the setting |
| Item transfers (Pull, To vault, Move to, drag and drop, Activity stream Pull, bulk Pull / To vault, Pull trash) | core.js `transfer` / `pullTo`, stream.js `moveBar` / `actOther`, vault.html, character.html, index.html, armor.html | Yes (this branch): `gcAssert` in `transfer` / `pullTo` before anything (Make room included), `needAuth` and every step of `bulkRun`, no Move bar while off, dispatch guard |
| Postmaster pulls, to vault, Make room | core.js `pullFromPostmaster`, stream.js `pmPull` / `makeRoom` / `pmToVault` | Yes (this branch): `gcAssert`, `pmPull` checks before every item and stops, dispatch guard |
| Equip outside Apply (Characters equip and drop on equipped, Unequip swap on Weapons and Armor) | character.html, index.html, armor.html | Yes (this branch): the moves inside go through `pullTo` / `transfer`; the EquipItem call is refused at dispatch |
| Lock and unlock (cards, bulk lock / unlock, `tagLockSync`) | core.js `setLock` and callers | Yes (this branch): `gcAssert` in `setLock`, `needAuth`, `bulkLock` checks after its confirmation and before every item, tag lock sync saves the tag and leaves the lock |

One guard for every path: core.js `bungie()` refuses any `/Destiny2/Actions/` request while `gameChangesOn()` is false
(`e.readonly`, message `GC_OFF`), whichever page, control, retry or future path asks; the handler checks above give the
reason before anything starts and stop multi-step runs. `html.gc-ro` (core.js `syncGcClass`, after every account
resolution, a change of the setting, another tab or an account change) dims the write controls (theme.css); a click still
reaches its handler, which says why and sends nothing. Reads, optimizing, planning, tags, notes and private build saves
are unchanged.

Account binding (review of this PR): every write is bound to the account that started it. `gameChangesOn()` also needs
the token to carry a nonempty Bungie id equal to `acctOwner`'s (`mutIdentity`, fail closed: `auth.valid()` checks only
the token and its expiry, and the read side `historyVisible` / `ticketLive` stay tolerant of a missing id), so the
previous account's setting never authorizes a new token, or a token with no id, before this tab resolves it; the
binding (`actBind`) carries that id and `actLive` requires it unchanged. `bungieAction` takes `actBind()` (`acctTicket` + `acctOwner`) at its start, or the
caller's `opts.bind`, and checks it (`actLive`) before every attempt, so a throttle retry (the only kind there is) is never
sent after a sign out or for another account (a renewal of the same account continues). Multi-step runs take one
binding at their start and check it before each step: `transfer` (Make room, then the move), `pullFromPostmaster`,
`pullTo` (up to three moves), `bulkRun`, `bulkLock` (taken before its confirmation), `pmPull`, Armor Triage mods and
the roll card mod change (bound to the ticket taken at the click). Apply loadouts and in-game slots keep their own
ticket checks before every step (loadouts.html `apContext`, the slot review) and now also get the per attempt check.

Tests: `tests/e2e_readonly_enforce.py` (Loadouts and Optimizer cards with the setting on and off, stale buttons, the
shared editor allowed with exactly one write and blocked when off, a list open when the setting changes here or in
another tab, the setting turned off during the material cost confirmation, two accounts, a migrated read only account,
Armor Triage allowed, blocked and turned off after Apply was drawn, a private build saved with the setting off;
transfers, locks, Postmaster pulls, Make room and equips refused with zero requests leaving the page, allowed with exactly
one request when on, cross tab changes, stale controls, two accounts, a bulk run stopped when the setting goes off).

## 11c. 05L corrections (second round)
- **Update Current Build is a Studio draft.** On an optimizer result it opens the Studio with the proposed armor, exotic, mods and goals as an unsaved draft (`openProposal`, `state.draft.proposal`, `.ls-prop` panel: what changes, old and new armor, stats, power, mods). The saved baseline stays the stored build, so the proposal shows as Unsaved changes. No native confirm; Cancel discards (own question) and leaves the build untouched. Update Current Build is the primary action, Save as New the secondary one. The stored revision and the account are checked again at save (`mode: 'update'`, `baseRev`); a stale revision or another account is refused, never last write wins.
- **Planned stats calculate on their own** (`autoStats`, no Optimize click) and are labelled **Achievable now** (the copies you own, current upgrades) or **Theoretical** (not reachable with your copies). While reading, or when Bungie sends no armor stats, the panel says so plainly instead of showing zeros. The explanation sits in a closed "How these are calculated" disclosure (`.ls-how`).
- **Subclass** sockets are grouped (super, class ability, movement, melee, grenade, aspects, fragments, Prismatic Transcendence and its grenade). Saved selections stay in `plugs` / `other`; grouping only decides where they are drawn, so a socket with no plug set keeps its choice. A subclass never shows a power number (0 or otherwise).
- **Artifact** choices are the current artifact's items (bucket 1506418338) with their perk sockets; the older artifact table is only a fallback.
- **Fashion**: default shader and ornament plugs ("Restore Defaults") are never reported as incompatible. While the plug sets are loading, or when they could not be read, no piece is called incompatible (the read is not retried in a loop); a problem names the piece and the cosmetic.
- **Needs review clears for good.** Resolving a template's slots and then saving as your own build writes exact copies; after navigation and a browser reload the slots stay resolved (`tests/e2e_template_resolve.py`).
- **Mutation audit.** `tests/mutation_audit_tests.js` lists every file that names a Bungie write path with its class; see `docs/05l-workflows.md`.

## 12. Owner live validation checklist (pending)

1. Sign in on the hosted site; open Loadouts, edit a private build: sections draw, no console errors, Save as new creates a copy.
2. Subclass: Change Super, an aspect and a fragment; check the fragment slot count matches the game; Undo; Cancel discards.
3. Use current artifact: the perks match the game's artifact screen; edit perks; prerequisites and points match the game.
4. Fashion: Use equipped fashion matches the gear; pick a shader you own and one you do not (locked, not usable).
5. Mods: Show mod placement energy matches the game for the equipped armor.
6. Optimizer: drag a minimum thumb, a maximum thumb, coincident thumbs; Reset defaults; pick a specific exotic copy; an exotic class item perk pair; compare results with the previous release on the same settings (equal engine request).
7. iPhone Safari and Android Chrome at 390 px: Studio, sheet full screen, sliders by touch, no sideways scroll.
8. Confirm no Bungie write happened (Activity stream, game).
