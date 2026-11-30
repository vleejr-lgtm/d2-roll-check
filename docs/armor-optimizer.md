# Armor Optimizer engine (Task 05C)

Branch `feature/armor-optimizer-engine`, from main `58d6bed` (05B deployed). Scope: the solver, its rules and tests.
The optimizer interface is 05D; nothing here changes the page, writes to Bungie, or moves an item.

| File | Role |
|---|---|
| `modrules.js` (`window.ModRules`) | Versioned armor rules (`armor-rules-1.0.1` since 05D) with sources, plug classification, mod energy fitting, automatic stat mods. Meant to be reused by Prompt 06 (mod management) |
| `armoroptimizer.js` (`window.ArmorOptimizer`) | Request contract, candidates, pruning, branch and bound search, ranking, explanations, profile reader, browser controller (workers, cancel, cache) |
| `armoroptimizer.worker.js` | One shard of a search off the page |
| `tests/optimizer_tests.js` (+ `e2e_optimizer_unit.py`) | 101 checks (05D: +5 energy regression checks): rules, request, exhaustive oracle, independent reference solver, properties, stat model, Bungie plug shapes, edge cases, owner goals, cache keys, profile reader |
| `tests/e2e_optimizer_worker.py` | The engine in Chromium: workers, progress, responsiveness, cancel, account switch, cache, fallback |
| `tests/bench/optimizer_bench.js`, `tests/bench/optimizer_report.md` | Benchmark and its last report |
| `tests/fixtures/optimizer_gen.js` | Seeded synthetic inventories (mod costs in it are test values) |

## 1. Stat model and rules

Six Armor 3.0 stats (Weapons, Health, Class, Grenade, Super, Melee), each 0 to 200. Rule constants live in
`ModRules.RULES` with the revision they were checked against; values Bungie publishes per definition are never hard
coded and are read from the manifest by the caller.

| Rule | Value | Source |
|---|---|---|
| Stat range | 0 to 200 (above 200 is wasted) | DIM `MAX_STAT` (`src/app/loadout/known-values.ts`), D2ArmorPicker caps at 200 |
| Armor 3.0 roll | archetype primary and secondary stat, one tertiary, the other three 0 | Armor Triage audit (03D), DIM `calculateAssumedMasterworkStats` |
| Armor 3.0 masterwork | +1 per level (5 levels) to the three stats with no base roll | DIM `loadout-utils.ts` (`isArmor3`, "+1 per MW tier"), D2ArmorPicker `applyMasterworkStats` |
| Legacy (Armor 2.0) masterwork | +2 to every stat at full energy (10) | DIM `MASTERWORK_ARMOR_STAT_BONUS`, D2ArmorPicker |
| Energy | Armor 3.0: Bungie's read capacity (at most 11, rules 1.0.1), else Tier 5: 11, other tiers: 10 (they drop at max); legacy: its own capacity, 10 once masterworked | DIM `maxEnergyCapacity`, `calculateAssumedItemEnergy` |
| Stat mods | +5 / +10, one general socket per piece, energy cost from the manifest | DIM `minorStatBoost` / `majorStatBoost`, D2ArmorPicker `MAXIMUM_STAT_MOD_AMOUNT = 5` |
| Artifice (legacy) | +3 to one stat per artifice piece, no energy | DIM `artificeStatBoost` |
| Tuning (Tier 5) | the piece's own plugs: +5 tuned stat / -5 one other, or Balanced +1 to the three zero stats | DIM `tuningStatBoost`, `balancedTuningStatBoost`, `buildTuningVariants`; values read from the plugs |
| Exotics | at most one per set | DIM process worker, D2ArmorPicker |
| Set bonuses | 2 and 4 piece goals by `DestinyEquipableItemSetDefinition` hash | DIM `SetBonusCounts`, manifest `setPerks.requiredSetCount` |
| Subclass fragments and other modifiers | their `investmentStats`, bonuses and penalties, conditional ones apart | manifest (`ModRules.modifiersFromPlugs`) |
| Plugs that only count in part | Armor 3.0 masterwork plugs and Balanced Tuning (3122197216) list stats on all six but count only on the stats with no base roll; Echo of Persistence (2272984671) and Spark of Focus (1727069360) give -10 only to the wearer's class stat (Hunter Weapons, Titan Health, Warlock Class; no class given = not counted); Elemental Capacitor (3511092054, 711234314) stats never count | DIM `stats-conditional.ts` (`archetypeArmorMasterwork`, `classType`, `never`), `d2-known-values.ts` `ModsWithConditionalStats` |

Pinned references: `DestinyItemManager/DIM@b14bb3ef6a06` (`loadout-builder/` process worker, mappers, types, set
tracker, auto stat mod utils), `Mijago/D2ArmorPicker@74d906c476d1` (`results-builder.worker.ts`, constants),
`DestinyItemManager/d2-additional-info@d8d18b0e` (mod data layout). Not hard coded: mod energy costs, which stat mods
you own, tuning plug values, fragment values, set piece counts. Hidden effects are not modelled.

How a piece's numbers are built (`fromProfile` reads Bungie's own stats, component 304, the same way Armor Triage does):

- raw roll = Bungie's stat minus what plugged mods, masterwork, tuning and artifice add (their `investmentStats`).
  A plug with stats the rules can not place, a missing plug definition or a missing stats read marks the piece
  `statsKnown: false`: such a piece can be in a result, but the result is never "ready".
- + masterwork: the current level, or the assumed maximum when you ask (counted as an assumption).
- + tuning: off, the plug in it now, or every plug it can take (a change from the current plug is listed).
- the set: + required mods + subclass and other modifiers (+ conditional ones only when asked) = **T**.
- automatic stat mods close the gap from T to your minimums with the least energy (exact, see below).
- final = T + automatic mods, each stat 0 to 200. Desired (min, max), scored, achieved and wasted points are reported
  per stat, with armor, required mods, modifiers, conditional and automatic mods apart.

Legacy armor is only used when asked (`includeLegacy`); Armor 3.0 rules are never applied to it.

## 2. Request and result contract (v 1)

Request (`ArmorOptimizer.normalize`): `cls`; `stats.{stat}: {min, max, ignore, strictMax}` and `order` (priority);
`objective` `priority` (default) / `total` / `balanced`; `exotic.mode` `optional` / `none` / `any` / `hash` (+`hash`);
`requirePerks` (exotic class item perks); `pinned`, `excluded`, `onlyIds` (a page's search filter); `locations`,
`minTier`, `minPower`, `archetypes`, `setFilter`, `sets` (`{setHash: 2|4}`, `-1` = any one set); `includeLegacy`,
`onlyEquipped`, `excludeInLoadouts`, `onlyProtected`, `onlyFavorite`; `upgrades.masterwork` `current` / `assume` /
`assume-legendary`, `upgrades.tuning` `off` / `current` / `optimize`; `autoMods`, `modTable` (from the manifest,
`{stat: {minor, major, artifice: {hash, cost, unlocked}}}`), `requiredMods`, `modifiers`, `includeConditional`;
`prefer` `fewest-changes` / `fewest-upgrades`; `limit {results (1..50), ms, nodes}`; `snapshot {owner, at, minted,
manifest}`. Contradictions (min above max, pinned and excluded, more set pieces than five) are refused with a reason;
a newer request version is refused. Nothing is relaxed silently.

Result: `status` `optimal` / `best-found` (a limit was hit: not optimal, limits shown) / `infeasible` / `incomplete` /
`invalid` / `cancelled`; `sets[]` with items (exact instance ids, tuning, assumptions), per stat breakdown, automatic
mods with their placement and energy, `status` per set (`ready`: everything known and current; `actionable`: needs mod
or tuning changes you can make; `theoretical`: assumed upgrades, unknown stats or ownership, conditional stats, an old
read) with the reasons, score keys, equivalent sets (`alternatives`), `pareto`, `counts` per slot, `dropped` (every
filter and how many it removed), `work` (combinations represented, piece combinations, nodes visited, sets evaluated,
prunes by reason, ms, workers), `why` when nothing is found, `bestAttainable` per stat, `closest` (labelled: they do
not meet your minimums), `sources`.

## 3. Ranking

Sets are scored on T (before automatic mods), each stat counted up to your maximum (an ignored stat counts 0):

- `priority`: the stats in your order, compared one after another (first stat maximized first).
- `total`: the capped total, then the priority order.
- `balanced`: the lowest stat as a share of its maximum, then the total, then the priority order.

Then, in order: your preferences (fewest changes, fewest upgrades), fewer assumed upgrades, less energy for automatic
mods, a higher total of all six stats (each up to 200), higher average power, and finally a fixed order of the pieces
(stable ids). Total stat points alone never decide. Points above a maximum or above 200 are reported as wasted.

Why automatic mods are not in the score: a set whose armor already reaches a minimum needs fewer mod points, so its
final number can be lower than a set that needed a +10 to get there. Scoring the final numbers would make a better
piece rank lower, which breaks every safe pruning rule. Scoring T keeps every key monotone, and the energy key still
prefers sets that need fewer mods.

## 4. Algorithm and why it is exact

1. **Filters** (counted by reason), pinned pieces (only that piece in its slot), duplicate instances counted once.
2. **Candidates** per piece: masterwork and tuning choices. Required slot mods remove candidates that can not hold them.
3. **Pruning** (`prepare`): candidate B is dropped only when another candidate of the same piece dominates it, or when
   at least N candidates of N different pieces dominate it (N = results asked for). A dominates B when it is at least as
   good in every stat (equal on stats with a strict maximum), energy, assumptions, power, readability of its stats,
   and the same in everything a constraint looks at (exotic, set when sets are asked, perks, activity socket,
   artifice). Every set with B then has N distinct sets at least as good on every key and every constraint, and
   earlier in the fixed order on a full tie (dominators sort first), so no set with B is among the best N.
4. **Branch and bound** over the five slots (smallest first), resumable in steps. At each partial set:
   - stat minimums: each stat's best remaining value, plus what automatic mods can add (+10 per free general socket,
     +3 per artifice piece), must reach the minimum; the summed shortfall must fit in the best remaining pieces'
     combined minimum stats plus the mod budget; without mod data a shortfall ends the branch;
   - strict maximums: the lowest remaining values must stay under the maximum;
   - exotic: at most one, and a required exotic must still be possible; sets: enough pieces of the set must remain;
   - score: once N results are kept, a branch whose best possible score (per stat best remaining, and for `total` and
     `balanced` the best remaining pieces' own totals) is below the worst kept result is cut.
   Every bound only overestimates what a completion can reach (admissible), so no valid set that could be among the
   best N is cut.
5. **Each complete set**: exotic, set and perk rules, then automatic stat mods (`ModRules.autoStatMods`: every minimal
   number of +10 / +5 / +3 per stat, least energy then fewest mods, each candidate checked by `ModRules.fit`: one
   general mod per piece, largest cost to the piece with the most energy left, slot and activity mods on their pieces).
   Results are kept by distinct pieces (the best tuning of the same pieces wins).

Two independent checks:

- **Search completeness** (`exhaustive oracle`): enumerates every combination of every candidate with no pruning or
  bounds and ranks them with the same keys: 17 curated requests and 20 randomized ones (25 to 34 pieces, or 10 pieces
  with every tuning; random minimums, strict maximums, ignored stats, objectives, exotic modes, sets, result counts)
  give the same sets, in the same order and the same count.
- **Stats and ranking** (`independent reference`): written from the documented rules only, sharing no engine code
  (own candidates, masterwork and tuning arithmetic, energy, brute force over every stat mod assignment, own ranking):
  12 generated requests with minimums, fragment bonuses and penalties, assumed masterwork and every tuning give the
  same scores and totals, in the same order and the same count.
- Automatic mods alone: brute force over every assignment in 120 random cases.

Workers split the first slot by candidate. That is exact even though two tunings of one piece can land in different
shards: inside a shard results are kept one per piece set, so a set pushed out of a shard's best N has N different
piece sets above it, each at least as good everywhere, and the same holds after merging (tested with 1 to 6 shards).

Theoretical vs simultaneous: `bestAttainable` is each stat on its own (labelled in `bestAttainableNote`: not reachable
together, and "withMods" assumes every stat mod on that one stat). Only `sets` are combinations that reach their
numbers together.

Limits: `limit.ms` (60 s by default) and `limit.nodes`. When one is hit the result is `best-found` (or `incomplete`
with nothing found), `approximate: true`, with the limit shown; counts are the real ones.

## 5. Running in the browser

`ArmorOptimizer.run(request, {onProgress, workers})`: the first slot is split over up to min(4, cores - 1) Web
Workers (one core left for the page); each worker runs its shard in 25 ms slices and reports progress about every
150 ms. Merging shards is exact (each shard is searched completely). Without workers (old browsers, `file://`) the same
search runs on the page in 8 ms slices. A newer run, `cancel()`, an account switch (`d2rc:account`) or a different
signed-in owner when it finishes ends a run, terminates its workers and drops its result. Results are cached in
memory only (10 entries, optimal results only, never a limited or cancelled one), keyed by account, read time,
manifest, rules and engine versions and the whole request (inventory, subclass modifiers, required mods, mod data,
upgrade choices: each tested to change the key), and the cache is emptied on an account switch. A time limit is
enforced inside each worker (tested: 150 ms limit stops in under 200 ms, labelled best found). Nothing is stored in localStorage or IndexedDB. The worker reads nothing and
sends nothing anywhere but back to the page.

## 6. Benchmarks

Node, one thread, synthetic inventories (`tests/bench/optimizer_report.md` has the full table). Machine: AMD Ryzen 7
7800X3D, 16 logical cores, Windows, Node 26.

| Inventory (Warlock optimized) | PvE goals (Grenade 150, Health 100, Class 70), every tuning | PvP priority | Total, every tuning | Any exotic + set + Weapons 100 |
|---|---|---|---|---|
| 100 pieces, 3 classes | 12 ms (infeasible, explained) | 3 ms | 6 ms | 6 ms |
| 400 pieces, 3 classes | 250 ms, 1.1M nodes of 1.5B combinations | 6 ms | 5 ms | 114 ms |
| 1,500 pieces, 3 classes | 2.5 s, 17M nodes of 1,954B | 21 ms | 29 ms | 193 ms |
| 1,500 pieces, all Warlock (300 per slot) | 7.7 s, 33M nodes of 523,120B | 62 ms | 652 ms | 818 ms |

In Chromium (`e2e_optimizer_worker.py`), 1,500 pieces with demanding minimums and every tuning finished in about
1.5 s with two workers, and the page's 16 ms timer never waited more than 25 ms (no long task). Misses: the
all-Warlock PvE case is several seconds on one thread; demanding minimums over very large single class inventories are
the slow case (most work is proving that most branches can not reach the minimums). A pairwise or meet in the middle
bound for the last two slots is the next improvement if 05D needs it. Not compared against DIM or D2ArmorPicker on
identical inputs: neither runs here without its own app and sign-in. Model differences known from their source: DIM
ranks by the capped total including automatic mods and keeps the first found set on ties (search order dependent);
D2ArmorPicker works in tiers and limits results; both pick tuning per set with heuristics, this engine tries every
tuning plug a piece has when asked.

## 7. Pre-merge review (Nov 30)

Fixed: the profile reader treated Armor 3.0 masterwork plugs and Balanced Tuning as counting on every stat (Bungie
lists them on all six): a masterworked Tier 5 piece read up to 15 points low on its rolled stats and Balanced Tuning
options added +1 to all six. Now they count only on the zero-base stats (DIM's rule), class dependent fragments only
on the wearer's class stat, Elemental Capacitor never. Added the independent reference solver, cache invalidation and
worker time limit checks, and per account card preferences.

Checked, no change needed: pruning and bounds (exhaustive oracle, monotone keys), shard merging, stale and cancelled
runs, worker cleanup (terminated on done, cancel, error, account switch), no inventory or manifest reloads (the engine
reads nothing; cards toggle in place), no Bungie request, write or storage from the engine (only page and worker
messages, same origin scripts), saved build schema and DIM interoperability untouched (`loadouts.js`, `loadoutio.js`
unchanged).

Remaining limits: demanding minimums over very large single class inventories take seconds on one thread (7.7 s for
1,500 pieces of one class; workers divide it); the profile reader decides zero-base stats by value (rolls are far
above a masterwork level, confirmed with the archetype plug when present); crafted dates are not used for matching;
not compared with DIM or D2ArmorPicker on identical inputs.

## 8. Not in 05C

The optimizer page (05D, built: docs/build-creator.md), applying a build (05E), mod management UI (Prompt 06). `modrules.js` is ready for 06:
plug kinds include weapon mods and cosmetics, `fit` and `autoStatMods` are independent of armor sets.

## 9. Task 05D: the interface on this engine, research review, performance

The page (`optimizerview.js`) and its glue (`buildopt.js`) only build requests and draw results: the engine above is
unchanged (no file of 05C's engine or rules changed in 05D). Defaults changed in the interface only: 10 results (20
doubled the slowest case), the 60 s limit shown as Approximate when hit.

### Research review (owner request, Nov 29)

Sources read: D2ArmorPicker README and licence (https://github.com/Mijago/D2ArmorPicker), Mijago's armor gist
(https://gist.github.com/Mijago/7309b1e97ffc2f0f311c22df5d47428b, July 2024), D2-Gear-Calculator README
(https://github.com/Mijago/D2-Gear-Calculator). The Kaggle notebook
(https://www.kaggle.com/code/mijago/destiny-2-armor-stat-investigation) did not render outside a browser: its
content was not read and nothing here relies on it. D2ArmorPicker's `results-builder.worker.ts` was not reachable
(HTTP 503) during this review; the 05C notes on it (pinned revision 74d906c4) stand.

Licences: D2ArmorPicker is AGPL-3.0; D2-Gear-Calculator states no licence (all rights reserved by default); the gist
states none. No code from any of them is in this project, and none should be: only ideas are recorded below, with
attribution.

| Finding | Era | Applies to Armor 3.0 here? |
|---|---|---|
| Rolls as stat "plug" groups, totals in tiers of 10, cap 100 per stat, +10 masterwork to every stat | Armor 2.0 (Mobility ... Strength) | No. Armor 3.0: archetype primary + secondary + one tertiary, three stats at 0, masterwork +1 per level only on the zero stats, 0 to 200, no tiers (checked against the manifest masterwork plugs and Bungie's per stat values, 05C section 7) |
| Exotic intrinsic stat pairs per class and slot | Armor 2.0 | No: Armor 3.0 exotics roll like the rest (archetype), read from their own stats |
| Solving as a mixed integer program (one binary per piece, stat sums as linear constraints, time limited solver) | both | Same problem, different method. A MILP returns one optimum (or a non optimal answer at its time limit); this engine returns the best N sets exactly with a proof (exhaustive oracle), which a ranked list needs. Not adopted |
| Stat weights (1, 0.75, 0.5 ...) and a waste penalty as the objective | both | Partly: our objectives are lexicographic priority, capped total and balanced, plus wasted points reported per stat. Weighted sums are not monotone safe with the current pruning unless weights are non negative; a weighted objective is a possible later option (would need its own key in `primaryKey` and oracle checks) |
| "Theoretical" pieces the solver may add when your armor can not reach a target, as a farming list | both | Useful idea for farming recommendations. Here: the no match view already shows what each stat reaches alone and the closest owned set (labelled). Generating the missing piece (slot, archetype, tertiary) to farm is deferred (05H or a later milestone); it must use Armor 3.0 roll rules (archetype pairs, tertiary, tier totals), not the 2.0 plug table |
| Pre filters: ignored ids, required items, one exotic | both | Already in the request contract (excluded, pinned, exotic modes) |
| "All armor is masterworked" assumption (Gear Calculator) | Armor 2.0 | Here an explicit choice (Masterwork: as now / assume), and every assumed upgrade makes a result Theoretical |

Kaggle notebook, reviewed by the owner (Nov 30): legacy Armor 2.0 generation research and aggregate data over
352,275,361 theoretical roll combinations; no Armor 3.0 optimizer algorithm; the original datasets are unavailable and
its recorded run has an undefined variable error. Its stat generation rules and drop probabilities are not used for
Armor 3.0.

### Monument of Triumph check (Bungie, June 2026)

Read in a browser (the pages render with JavaScript): "Dev Insights: Abilities & Armor Preview"
(bungie.net/7/en/News/article/dev_insights_abilities_armor_preview) and "Destiny 2 Update 9.7.0"
(bungie.net/7/en/News/Article/destiny_update_9_7_0).

| Bungie says | Engine (05C) | Result |
|---|---|---|
| Six new archetypes, 12 in total: Siegebreaker Health / Grenade, Skirmisher Melee / Weapons, Demolitionist Grenade / Class, Colossus Super / Health, Reaver Class / Melee, Powerhouse Weapons / Super, plus the original six | `ArmorOptimizer.ARCH` lists the same 12 with the same primary and secondary stats | Matches. The archetype of a piece is read from its archetype plug name (manifest), stats from Bungie's per piece values, never from the table |
| "All archetypes are available from all sources of Armor 3.0 gear"; exotic class items keep their existing stat roll behavior | Rolls are read per piece (component 304 minus plugs); no source or archetype is assumed | Matches; an exotic class item with no archetype plug is simply a piece with `arch: ''` (archetype filters leave it out, the label says no archetype) |
| All Armor 3.0 exotics have Tier 5 stats and access to every tuning mod, retroactively, except Collections rolls | Tuning options are read from the piece's own socket (310), so exotics get them when Bungie lists them; stats read per piece | Stats and tuning match. **Defect found and fixed:** energy was capped by gear tier (`min(10, read)` for anything not Tier 5), so an exotic Bungie reports with 11 energy but no gear tier counted as 10 and a mod plan needing 11 was refused. Rules 1.0.1 use Bungie's read capacity (at most 11); regression checks in `optimizer_tests.js` section 12 (1.0.0 gives 10, 1.0.1 gives 11; the 11 energy mod plan now fits). Collections rolls keep what Bungie reports |
| Armorer mods on the Ghost: the chosen archetype about 1 in 2 (was 1 in 3); tiered focusing per activity (Vanguard, Crucible, Trials, Iron Banner, Gambit) | Not used by the engine (drops are not simulated) | Recorded for Prompt 08 (farming recommendations). Not implemented |
| Raid Armor 2.0 focusable at Hawthorne (with raid mod slots); raid mods are Armor 2.0 only | Legacy armor only when asked (`includeLegacy`), activity mods by tag | Matches |

Open (needs one live read, not settled by the articles): whether Bungie sends a `gearTier` for Armor 3.0 exotics. If
it does not, the Tier filter (Tier 4+ / Tier 5) leaves exotics out; the page says what each filter removed. To check on
the production site with a real account (Armor Optimizer, Tier 5 filter, then the "Left out by your filters" line).

Search space and exactness: nothing in these sources gives a reduction that is both exact and stronger than the
current dominance pruning and admissible bounds. No correctness defect was found; the exhaustive oracle and the
independent reference (96 checks) still pass.

### Performance (Node, one thread; page numbers with workers in docs/build-creator.md)

Goals Grenade 150 / Health 100 / Class 70, assumed masterwork, every tuning, 10 results (`node tests/bench/optimizer_bench.js`;
the 700 piece row: the same request on `OptGen.inventory(700, 8, { cls: 2 })`):

| Inventory | Time | Note |
|---|---|---|
| 1,500 pieces, three classes (seed 7) | 2.5 s, 17.2M branches (same as 05C) | in the page with workers: 2.8 s, longest page timer gap 26 ms |
| 700 pieces, one class (seed 8) | 11.5 to 13.9 s, 82.6M branches | slow case: more work than 1,500 pieces of one class (data dependent); now a row of `optimizer_bench.js` ("700 pieces, all Warlock") |
| 1,500 pieces, one class (seed 8) | 7.5 s, 33.3M branches (same as 05C) | `optimizer_bench.js` row "all Warlock" |

Engine timings are unchanged from 05C (same branch counts; `node tests/bench/optimizer_bench.js`). Running the engine
inside a Node `vm` context (as the unit tests do) is about 2.5 times slower than these numbers.

Known slow case (not a correctness defect, reproducible with the command above): demanding minimums over a large
single class inventory take several seconds on one thread, and the time depends on the data (700 pieces of one class
can be slower than 1,500). Most of the work is proving that branches can not reach every minimum together; the
per stat bounds are loose for the last two slots. A realistic account holds far fewer pieces of one class (the vault
holds 700 items of every kind), and the page stays responsive (workers, Cancel, the time limit labelled
Approximate). The improvement already named in 05C (a pairwise bound or meet in the middle over the last two slots)
remains the next step and needs its own oracle checks; it is deferred, not done in 05D.

### Pre-merge review (05D, Nov 30)

Fixed:
- **Engine `opt-1.0.1`**: the exotic you ask for by name is never dropped by the Tier or archetype filter. Armor 3.0
  exotics can come without a gear tier from Bungie, and exotic class items keep their old rolls (no archetype), so a
  Tier 4+ filter used to remove the exotic you picked and the search said "no exotic that fits". Other exotics are
  still filtered, counted in "Left out by your filters", and the page says how many tierless exotics a Tier filter
  removed. Regression checks: `optimizer_tests.js` section 13.
- Armor 3.0 energy is Bungie's read capacity and is never raised by an assumption (assumed masterwork changes stats
  only and is listed); legacy armor gets 10 only with "masterwork (legacy)" listed. Checked in section 13; no code
  change needed beyond rules 1.0.1.
- The 12 archetypes are checked against the table Bungie published (section 13).
- Every result's breakdown adds up: armor + required mods + subclass (conditional ones when asked) + stat mods = final,
  clamped to 0..200 (`buildopt_tests.js`).

Performance opportunities (recorded, not done in 05D; each needs its own oracle checks):
1. A pairwise bound over the last two slots (best combined value per stat pair, or meet in the middle over the two
   smallest slots): the minimums bound is loose there, which is where the 700 and 1,500 single class cases spend
   most of their branches.
2. Balance worker shards by estimated subtree size instead of first slot index modulo the worker count (one worker
   often finishes far later than the others).
3. Reuse a run's bounds when only the result count or sort changes (the page already sorts without a new search).
4. Cache automatic stat mod answers across runs of the same account and mod data (today per run).
