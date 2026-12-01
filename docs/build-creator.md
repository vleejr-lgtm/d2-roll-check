# Build Creator and Armor Optimizer interface (Task 05D)

Branch `feature/build-creator-optimizer-ui`, from main `9c6fec2` (05C merged and deployed). Scope: the optimizer page,
the Build Creator additions on the Loadouts page and the glue between them. The search, the stat model and every number
come from the validated 05C engine (`armoroptimizer.js`, `modrules.js`); nothing here scores armor on its own.
Read only: no item action, no Bungie write, nothing moved, equipped or locked.

| File | Role |
|---|---|
| `buildopt.js` (`window.BuildOpt`) | Pure glue, node tested: settings model v1, presets, settings to engine request, settings to and from builds, a result to a new build, stat breakdown of five pinned pieces through the engine, comparisons, sorting, energy per piece, mod data from manifest definitions, no-match suggestions |
| `optimizerview.js` (`window.OptView`) | The `#optimizer` page and the Build Creator stat panels. Uses the Loadouts page's own state and helpers at call time |
| `loadouts.html` | Loads modrules.js, armoroptimizer.js, buildopt.js, optimizerview.js; card actions Optimize and Compare; `#loCompare`; editor Redo, Open in optimizer, stat goals with min / max / priority, stat breakdown |
| `loadouts.js`, `loadoutio.js` | Additive v1 model field `optimizer` (enums, stat names, small numbers); portable exports carry it |
| `tests/buildopt_tests.js` (`e2e_buildopt_unit.py`) | 59 checks |
| `tests/e2e_build_creator.py` | The page end to end on a realistic mocked profile (see its docstring) |

## 1. Data the page reads

The Loadouts page keeps its light read (`100,102,200,201,205,206,300,305`). Opening the optimizer, a Compare, or
"Read armor stats" in the editor adds `304` (stats) and `310` (the plugs each socket can take: tuning options) to that
one read, for this tab. Then, once, after the first draw:

1. Full definitions of every plug on your armor and of the tuning options (`entMany`, cached in IndexedDB `ent:`).
   Shaders and ornaments are recognized from the lite manifest and not downloaded.
2. `ArmorOptimizer.fromProfile` turns the read into armor records (exact instance ids, raw roll, masterwork, tuning,
   archetype, set, energy, location).
3. Mods you own: the armor item definitions name the plug set of their mod socket (the socket whose default plug is a
   general or slot mod socket); component 305's plug sets list what this account unlocked. Stat mods are the general
   mods whose only stat is +5 or +10 to one of the six; costs come from each definition (`plug.energyCost`), unknown
   stays unknown. "Empty Mod Socket" is never counted as a mod.
4. Fragments of each character's equipped subclass (`ModRules.modifiersFromPlugs`, class dependent ones only for that class).
5. The equipped armor of each character through the same engine (five pieces pinned, plugged mods as required mods,
   fragments): the "Equipped now" line and every "vs equipped" difference.

## 2. Optimizer page (`loadouts.html#optimizer`)

Desktop: settings on the left (sticky, sections fold), results on the right with a sticky Optimize bar. Under 1100 px
the two stack; under 640 px the Optimize / Cancel bar is fixed at the bottom of the screen and nothing scrolls
sideways (tables scroll inside their own box).

Settings (localStorage `optSettings` = `{v: 1, owners: {owner: {cls: settings}}}`, per Destiny account and class;
nothing remembered signed out):

- Class (Warlock, Hunter, Titan: the classes you have), compared with that class's selected or last played character.
- Six stats in priority order: drag a row, ▲ ▼ buttons, or Alt + arrow keys on a focused row. Per stat: minimum and
  maximum (number and range, 0 to 200), Ignore. "now" (equipped) and, after a run, "max" (best on its own) per row.
- Rank by priority order, highest total, or most balanced. Strict maximums: off = points above a maximum only count as
  wasted; on = sets above it are left out. Either way it is said above the results.
- Presets (Control, Competitive / Trials, Raid, Raid high tier / Grandmaster, Boss DPS, Solo high tier, Add clear):
  starting points with their reason shown, from the community priorities recorded with Armor Triage. Add clear is
  labelled an assumption. A preset only sets the order and minimums; every value stays editable.
- Exotic: optional, must have one, none, or a specific exotic you own for the class.
- Set bonus goals (sets you own two or more pieces of, or any set) at 2 or 4 pieces.
- Stat mods on or off, required mods from your unlocked mods (cost shown).
- Masterwork as now / assumed (all or legendaries), tuning as plugged / every option / off, fragments equipped / none
  / the build's, runtime (conditional) fragment bonuses.
- Filters: search (name, archetype, set, tier), tier, power, locations, legacy armor, archetypes; pins and exclusions
  (from a result or the piece picker). Clear filters keeps goals and pins; Reset all asks first.

Nothing runs while you type: only Optimize starts a search (Web Workers through `ArmorOptimizer.run`). While it runs:
progress bar, elapsed time, branches checked and worker count; Cancel stops it at once. Results:

- Status in words: Exact (optimal), Approximate (a limit was hit), no match, invalid, cancelled; combinations covered,
  branches checked, sets evaluated, time, workers, what your filters left out.
- Each row: rank, readiness (Ready / Needs changes / Theoretical, with the reason), final stats with the difference
  from equipped and wasted points, the five pieces (icons, tier, power, tuning change, assumed masterwork; pin and
  exclude buttons), exotic and set effects, stat mods and their energy, average power. Breakdown: per stat armor,
  asked mods, subclass, conditional, stat mods, final, wasted and your range; per piece energy used / cap, tuning and
  assumptions; mod placement; why it ranks there.
- Sort by your ranking (the engine's order), highest power, fewest changes from equipped, least mod energy: a reorder
  of the same results, labelled.
- Compare: two results side by side, or one with equipped. Ten rows at a time with Show more.
- Save as build: opens the editor with a new draft (the five exact pieces, optionally the character's equipped weapons
  and subclass, planned stat mods, your goals and these settings). Nothing is saved until you press Save; Save as new
  is the default. Export: the same draft in the Export dialog (portable JSON, DIM link, share link).
- No match: the engine's reasons, a table of what each stat reaches on its own (labelled: not together), ranked
  suggestions (lower a minimum to what is reachable alone, or to what the closest set reaches together; soft
  maximums; optional exotic; drop set goals; every tuning; assume masterwork; clear filters; unpin; legacy armor).
  Apply changes the setting only; Apply and optimize runs once with it. The closest sets are shown labelled "Short of
  your minimums" and cannot be saved. An impossible set is never shown as valid.

## 3. Build Creator additions (Loadouts)

- Card actions: **Optimize** (opens the optimizer with the build's goals, exotic, set goals, pins, upgrades and
  optimizer choices; a template is optimized with your own gear) and **Compare** (two builds, or one with equipped:
  stats and slot by slot pieces, `#loCompare`).
- Cards show planned stats calculated with the optimizer rules once armor stats are read; a piece missing from the read
  means no totals ("not calculated", with the slot named).
- Editor: stat goals with minimum, maximum and priority; a stat breakdown of the draft (armor, mods, subclass,
  conditional, final, wasted, vs equipped, energy per piece) and per slot state (equipped, planned, missing, not
  specified: an unspecified slot stays unspecified, never an empty command); Undo and Redo; Open in optimizer.
- Optimizer side: **Update "<build>"** writes the goals and choices into the opened revision only after a confirmation
  (gear, name and notes kept; a newer revision is refused); **Save settings as new build** makes a goals only build.
  Existing builds are never overwritten by default.

## 4. Model and interoperability

`stats.targets` (min, max, priority), `exotic.armor`, `setBonuses`, `pinned` / `excluded` (owned builds only),
`upgrades.masterworkArmor` / `tierAssumption` keep their 05A meaning. The other choices go to the new additive v1 field
`optimizer` = `{v, objective, order, ignore, strict, exoticMode, masterwork, tuning, autoMods, conditional, minPower,
includeLegacy, archetypes, sets}` (enums, stat names, numbers; unknown keys dropped by `loadouts.js`). Portable exports
and share links carry it; pins and exclusions (instance ids) never travel. Tested: export, import as a template, open
in the optimizer gives the same settings. DIM links are unchanged (05B `toDim`).

## 5. Tests and results

- `tests/buildopt_tests.js`: 67 checks (settings, store per account and class, request equals a hand built one, no
  silent relaxing, round trip through portable JSON, result to a new build, breakdown of pinned pieces equals the
  search result, missing piece = no totals, unknown mod cost named, comparisons, sorts, mod data, suggestions only on
  request, no item action and no stat arithmetic outside the engine).
- `tests/e2e_build_creator.py`: every item in the 05D acceptance list on a realistic mocked profile (120 Armor 3.0
  pieces over three classes with masterwork, tuning, plugged mods, sets, a fragment and unlocked mods), plus a 1,500
  piece run in the page.
- Screenshots: `docs/screenshots/05d_*.png` (fixtures).

Performance (page, Chromium, workers): 1,500 pieces over three classes, Grenade 150 / Health 100 / Class 70, assumed
masterwork and every tuning: about 2.8 s, the page's 16 ms timer never waited more than 27 ms. The fixture profile
(120 pieces) is ready in under a second with cached definitions; the first visit downloads plug definitions once
(one request per definition, 8 at a time, then cached). Engine timings and the slow cases: docs/armor-optimizer.md
section 9.

## 6. Not done here (gaps, listed for later milestones)

- Subclass ability, aspect and fragment picking from manifest eligibility, weapon perk editing, artifact and fashion
  editing: 05H (Loadout Studio). The editor keeps subclass and perks as read from a copy you pick.
- Exotic class item perk pairs (`requirePerks`) are supported by the engine but have no picker yet: recorded for 05H.
- Slot specific and activity mod pickers: only mods in the armor's general and slot mod plug sets are listed.
- Total count of all feasible sets: the engine returns the best N exactly, not how many exist (said on the page).
- Not compared with DIM or D2ArmorPicker on identical inputs: both need their own apps and sign in. Owner check below.
- Build intelligence (section 3 of the brief): presets only. No weapon recommendations per activity yet.

Owner check (production, real account): open Armor Optimizer, pick the same goals in DIM's Loadout Optimizer and
D2ArmorPicker (same class, exotic, masterwork and tuning assumptions), compare the first results' stats. Known model
differences are in docs/armor-optimizer.md section 6.

## 7. Pre-merge review (Nov 30)

- Optimizer reliability: the cancel and newer run checks in `e2e_optimizer_worker.py` cancelled after fixed 80 / 50 ms
  sleeps on a request that finishes in about 15 ms, so they raced the result. They now synchronize on the worker
  lifecycle: cancel right after start (workers created, no message yet), on the first progress message, and after
  completion; a newer run started while the older one is searching; an account switch while searching. Every Worker
  created and every terminate() is counted (12 of 12). Run five times in a row: no failure. On the page, a newer
  Optimize while one runs replaces it and the older result never lands (`e2e_build_creator.py`).
- Armor accuracy: see docs/armor-optimizer.md section 9 (pre-merge review): engine `opt-1.0.1` keeps an exotic you
  ask for by name through the Tier and archetype filters; energy is the read capacity, never an assumption; the 12
  archetypes match Bungie's table; breakdowns add up.
- Build Creator: Save as build leaves the original build byte for byte unchanged; a result with assumed upgrades is
  Theoretical (never labelled Ready) and says so in the saved notes; DIM imports keep "no exotic" / "any exotic" and the
  masterwork assumption level, old tier targets are named as not applied.
- UI: an opened settings section stays open when a change redraws the panel (it used to close); touch taps (move,
  ignore, Optimize) at phone width; no horizontal overflow at 390, 768 and 1440 px.
- `e2e_build_creator.py`: 81 checks.

## 8. Loadout to optimizer to loadout (Task 05E fix)

Optimize on a saved or imported build now keeps the whole build as the baseline: its stats (`#opBase`) apart from
Equipped now, results compared with it, Show only improved builds, and per result Compare loadout, Update loadout
(owned builds, revision checked and confirmed), Save as new (keeps the build's weapons and subclass) and Apply (05E).
Details: `docs/apply-loadouts.md` section 6. The engine is unchanged.

## 9. Task 05F: production fixes

One click search from a build card, Auto optimize (manual mode, debounce), the Original build card with the copy
picker, mod reconciliation, Update Current Build / Save as New / Save as My Build, Review plan for results that cannot be
applied, power warnings and Min power shortcuts. Root causes, tests and performance: `docs/release-pr5.md`.

## 10. 05F hotfix: slider and priority drag, toolbar, responsive layout, stat icons

Production finding (signed in, build `d06d43c4`): dragging a stat slider dragged the whole stat card, and the optimizer
overlapped and clipped when the window was resized.

- **Priority drag**: the stat cards are no longer `draggable` (an HTML5 drag on the card took over slider drags). A
  drag starts only from the handle `[data-opgrip]` (28 px target), only after the pointer moves 6 px (near the top or bottom edge the panel or page scrolls, so a row out of view can be reached), and reorders once
  on release (one Auto optimize search). Pointer events cover mouse, pen and touch; only the handle has
  `touch-action: none`, so a swipe elsewhere on a card scrolls the page. ▲ ▼ and Alt + arrow keys are unchanged.
- **No redraw under the pointer**: while a pointer holds a slider, number box, select or the handle, a redraw (a search
  finishing) waits until release. Sliders only commit on release, so the 400 ms debounce still gives one search.
- **Toolbar**: only the Optimize / Cancel / Auto optimize row and progress stay sticky; the read details and notes
  (`#opBarMeta`) scroll with the page. Anything scrolled into view in the results stops below the toolbar
  (`scroll-margin-top` from the toolbar's measured height `--opbar`); on phones the results keep room for the fixed bar.
- **Layout**: the two columns follow the width the optimizer really has (a container query on `#loOptimizer`, so the
  sidebar, a pinned Activity panel and browser zoom count), stacking under 940 px. Warnings, trade-offs and long button
  labels wrap inside their cards; copy picker rows wrap. No `overflow: hidden` was added.
- **Stat icons**: Bungie's own icons (`DestinyStatDefinition` for the six hashes in `modrules.js`, read with the
  character stats through the shared definition cache) next to the stat names in the stat rows, Equipped now, Original
  build, results, breakdowns and comparisons. 16 px (14 px in tables), decorative (`alt=""`), never inside the handle; an
  icon that fails to load is hidden, not replaced by a generic one.
- Tests: `tests/e2e_opt_layout.py` (64 checks: mouse and touch slider drags, number input, card text drags, the handle
  threshold and one reorder, keyboard, toolbar, Clear all / Reset defaults, 1920 to 375 px, collapsed sidebar, 125 % and
  150 % zoom as their CSS viewport and pixel ratio, icons and no extra definition request). Against the deployed code the
  slider, card text, handle and icon checks fail. Engine, Bungie writes and saved build data unchanged.

## Task 05H redesign

The controls were redesigned without changing the settings model or the engine request (old settings normalize the same): compact dual handle rows with a marker at 100, toolbar Clear all / Reset defaults, segmented controls over hidden mirror selects, visual exotic / set / mod pickers, the 05H labels and an optional exotic class item perk pair. Details, label table and tests: `docs/loadout-studio.md` section 4.
