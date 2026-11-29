# Roll engine v2

Branch `feature/roll-intelligence-v2`. Not merged. Engine version `2.0.0`, mechanics tags `mech-2026.11.1`, synergy rules `rules-2026.11.1`.

## What changed and why

The old engine counted wishlist lines. Voltron writes every curator pick as the full cartesian product of its barrels, magazines and traits, so one pick becomes dozens of lines. On the 67 weapons in the benchmark a weapon averages 574 list lines but only 33 distinct recommendations, and the curated top roll collects about 11 "full matches" in the old engine when it is really backed by 3 or 4 people. Line counting rewarded whoever wrote the most lines, not how many people agree.

v2 rebuilds each curator's pick from the lines, counts people instead of lines, scores each activity separately, says how sure it is, and never pushes you to dismantle something it isn't sure about.

## Architecture

```
wishlist text ──► parseWishlist (index.html, vendors.html)
                    adds per entry: b = block id, c = curator note index, list name
                          │
                          ▼
              RollEngine.prepare(hash)        rollengine.js
                rebuild recommendations per block
                columns: barrel, mag, trait 1, trait 2, single trait, origin
                dedupe by curator + mode + trait sets
                          │
              RollEngine.validate(prep, pool) drop picks whose traits can't roll (detail view)
                          │
              RollEngine.rate(item, ctx)
                11 activity profiles ─► scoreProfile ─► score, selected score, confidence
                bestRolls per profile ─► best and alternative rolls
                verdict + reasons + protections
                          │
         ┌────────────────┼──────────────────────────┐
         ▼                ▼                          ▼
 index.html rerate   RollEngine.split()          RollEngine.whyHtml()
 (cards, sorts,      legacy modeSplit shape,     "Why this roll?" panel
  DIM export)        so rating.js graphs,        in the weapon detail view
                     Vault, Character, Vendors,
                     Tower, stream keep working
```

`rating.js` `modeSplit` calls `RollEngine.split` first when v2 is on, so every page that already showed PvE/PvP bars gets v2 numbers with no page changes.

### Feature flag

localStorage `rollEngine`. Missing or `v2` means v2. `legacy` switches every page back to the old line counter. Settings has a select for it (`#rollEngine`) and a drawer listing every source and its status (`#v2Sources`).

## Data sources

| Source | Status | Why |
|---|---|---|
| Voltron (48klocs/dim-wish-list-sources) | Used | Public DIM wishlist, many named curators in notes and section titles |
| Aegis Endgame PvE | Used | Public list, every line carries its own tier note |
| Giggletwig Monument PvE / PvP, trash list | Used | Already presets |
| Bungie manifest | Used | Perk names, plug types, weapon types, perk pools. Bungie API terms |
| DIM d2-additional-info `trait-to-enhanced-trait.json` | Used | MIT. Enhanced and base traits count as the same pick |
| Mechanics tags | Used, labelled as estimates | Hand tagged from in-game perk text, about 110 perks |
| Clarity | Not used | The database repo has no license file; use is governed by their partnerships page. Needs their permission |
| godroll.tv | Not used | No public API, export or data terms published |
| deepsight.gg package | Not used | MIT, but adds nothing the manifest doesn't already give |
| Post Game Carnage Reports | Not built | Usage data needs a server collecting many matches. Never presented as popularity |

Nothing in v2 calls an undocumented endpoint or a site without published terms. Wishlist frequency is never described as player usage anywhere in the UI.

## Scoring

For each activity profile, on the perks this copy can have (selected plus selectable) and again on the selected perks:

```
score = 100 × (0.45 × column match + 0.30 × curator support + 0.25 × mechanics fit)
```

- **Column match**: weighted share of the closest pick's columns this copy covers. Weights: trait 1 and 2 0.35 each, barrel 0.10, magazine 0.10, origin 0.05, a single-trait pick 0.35.
- **Curator support**: distinct curators who back the best trait pair this copy can make, divided by min(3, curators who rated the weapon for that profile). Three agreeing curators is full marks.
- **Mechanics fit**: how well the pair's triggers and effects suit the activity (profile factors for kill, precision, sustained fire, crowd control, uptime and effect weights), plus synergy rules. Unknown perks score 0.45.

### Synergy rules (rules-2026.11.1)

Each rule returns a delta and a plain sentence shown in the panel.

| Rule | What it rewards or flags |
|---|---|
| S1 kill chain | Kill-triggered reload plus kill-triggered damage, where kills come easily |
| S2 sustained damage | Two perks that keep working during long damage phases |
| S3 two kill gates | Both perks need kills: weak where kills are rare (boss, duels) |
| S4 verb + reload | Ability or elemental verb perk paired with reload |
| S5 PvP neutral game | Range, handling or stability perks that help the first shot |
| S0 no precision | Precision perk on a weapon type with no precision hits |

### Activity profiles

PvE general, Grandmaster, Raids, Boss DPS, Add clear, Champions, PvP general, Control 6v6, Trials 3v3, Competitive, Dueling. A profile first uses picks whose notes carry its role tags (PvE-Boss, PvE-Minor, PvP-Duel and so on). When none exist it falls back to the mode's general picks and drops confidence one level.

### Confidence

- For a roll curators back: high with 3+ curators, medium with 2, low with 1.
- For a roll nobody backs: based on how many curators rated the weapon, since three curators covering a weapon and none picking this roll is a confident no.
- One level lower when the profile fell back to general picks, or when picks were borrowed from a reissue or adept sibling.

### Verdicts

| Verdict | When |
|---|---|
| Keep, god roll | Selected or switchable perks fully match a pick that pins both traits (or a single-trait pick with 2+ curators), confidence not none |
| Keep | Score 80+ and 2+ curators back the pair |
| Review | Score 55+, or fewer than 2 curators rated the weapon, or no curator rated it |
| Dismantle? | Everything else, or on a trash list |

Then protections turn any Dismantle into Review: locked, matches your own god roll, DIM favorite or keep tag, crafted, adept or timelost, your only copy. The app never dismantles anything; Dismantle? is a label and a filter for the DIM CSV export, and protected items are removed from the trash export and duplicate suggestions.

### Special cases

- **Enhanced perks** fold into their base trait through d2-additional-info, so an enhanced copy matches the same pick.
- **Reissues and adept versions**: when a weapon hash has no picks, picks for other hashes with the same base name are borrowed and confidence drops a level. The reasons say so.
- **Crafted** copies are protected and scored on their current perks.
- **Exotics** skip roll scoring and show as Exotic.
- **Pool validation**: in the detail view picks whose traits can't roll on this weapon are dropped and counted (`invalid`).

## UI

- Weapon detail view: "Why this roll?" panel with verdict and reasons, a table per activity (best here, selected, confidence, backed by), best and alternative rolls for PvE, Boss DPS, Add clear, PvP and Trials 3v3 with chips for perks you own, best and alternative perks, curator counts, synergy lines, standing (Aegis tier, curator counts), data counts and freshness, and the protections that apply.
- Perk grid: perks in the best roll get a gold ring, perks in alternatives a blue ring, with a tooltip.
- Cards and sorts use the v2 score. Unrated reads Review instead of nothing; trash reads Dismantle?.

## Tests

`tests/engine_tests.js` (node, run by `tests/e2e_engine.py` in the suite): 42 checks in 13 groups.

1. Duplicate curator entries don't inflate confidence (8 lines, 2 blocks → 1 pick)
2. Exact god roll match
3. Partial match and multiple selectable perks
4. Conflicting recommendations per activity
5. Perk synergy rules
6. Missing data
7. Enhanced perks
8. Reissue and adept borrowing
9. Invalid perk pool
10. Standing (Aegis, curator counts)
11. Personal override and inventory safety (locked, only copy, favorite, crafted, exotic)
12. Curator names (podcast hosts merge, section owners, list name fallback)
13. Partial picks never count as a full god roll (barrel only picks, one curator's single-trait pick)

Group 13 came from the benchmark: an Aegis pick with only a barrel, and single-trait picks, were letting off-list rolls through as god rolls.

## Benchmark

`tests/bench/prepare.py` downloads the four live lists and derives names, `tests/bench/bench.js` rates synthetic copies of 67 weapons (238 copies) with both engines and writes `tests/bench/report.md`. Run: `python3 tests/bench/prepare.py && node --max-old-space-size=4096 tests/bench/bench.js`.

| Copy | Copies | Legacy keep (god) | v2 keep |
|---|---|---|---|
| Curated top roll (most curators) | 67 | 100% | 91% |
| One trait swapped off the list | 67 | 1% | 0% |
| Both traits off the list | 67 | 0% | 0% |
| Pair with the most lines | 37 | 95% | 73% |

- Off-list copies: legacy Trash 1%, v2 Dismantle 18%, Review 82%. v2 only says Dismantle when 2+ curators rated the weapon and the roll is far from all of them.
- Duplicate inflation: 574 lines vs 33 picks per weapon; 10.8 legacy full matches vs 3.5 distinct curators for the same roll.
- Confidence on curated rolls: high 15, medium 36, low 11, none 5.

### Discrepancies, explained

17 rows differ in verdict. They fall into three groups:

- **Single-curator weapons** (Rose, Matador 64, Austringer, Fixed Odds, Chroma Rush, Cataclysmic): legacy calls the top roll a god roll from one line; v2 says Review because one curator, and the activity fell back to general picks. This is the intended change.
- **Many lines, few people** (Mint Retrograde, Igneous Hammer, The Messenger, Albedo Wing and others): the pair legacy likes best is written on the most lines but backed by one curator. v2 ranks the pair most people back.
- **Legacy false positive** (Insidious swap): legacy matched a single line that isn't a whole pick; v2 says Review.

One v2 upgrade (Brigand's Law): 3 curators back a pair this copy can switch to.

## Performance

- Parsing all four lists: about 1.6 to 2.0 s, same parser as before plus two small fields.
- v2 rating: about 0.35 ms per copy across all 11 profiles; `prepare` results are cached per weapon in a WeakMap.
- A 600 weapon inventory adds roughly 0.2 s to a rescan.

## Limitations

- Mechanics tags cover about 110 perks and are estimates from perk text. No TTK, damage falloff or exact numbers.
- Curator names come from note text and section titles. A curator who writes no name is grouped by list.
- Pool validation runs in the detail view only, where the full perk pool is loaded.
- Benchmark names come from list comments (278 of 565 perks named), so some synthetic swaps use unnamed perks and some weapon names carry list annotations. In the app every perk is named from the manifest.
- Vault, Character, Postmaster, Activity stream, Vendors and Tower get v2 through `modeSplit` and saved verdicts. They don't show the Why panel.
- No separate duplicate comparison view. Duplicates are compared through the weaker copy rules that already existed, now excluding protected copies.
- Not separately protected: "niche" rolls. They mostly land in Review through the low curator count rule.

## Community contributions (design only, not built)

Optional, off by default, opt in per device.

- **What is sent**: weapon hash, the two trait hashes, the activity profile id, and the user's own keep/dismantle choice. Nothing else.
- **What is never sent**: OAuth tokens, Bungie name or membership id, item instance ids, full inventories, IP-derived location.
- **Endpoint**: a small worker (for example Cloudflare Workers with KV or D1) with a per-device random id rotated monthly, rate limited to a few hundred submissions a day per id.
- **Publishing**: counts are only published for a weapon and pair once at least 25 distinct ids have contributed, rounded, and shown separately from curator picks with the label "D2 Roll Check users chose", never as "popular" or usage.
- **Separation**: curator consensus, mechanics estimates and community choices stay three separate numbers. Community data never changes the verdict until reviewed.
- GitHub Pages can't host the endpoint; it needs its own small service and the user's explicit go ahead.

## Deployment

1. Unzip over the repo on `feature/roll-intelligence-v2`, commit, push, open a PR. Don't merge yet.
2. The `page-tests` check runs the full suite including `e2e_engine.py`.
3. Test on the PR branch locally (`start-server-https.ps1`) with a real sign-in: open a few weapons, read the Why panel, compare with Settings → Roll engine → Legacy.
4. Merge when happy. Users switch back any time with the Legacy setting; no storage keys changed, and `wlSig` gained a `p2|` prefix so cached parsed lists rebuild once.
