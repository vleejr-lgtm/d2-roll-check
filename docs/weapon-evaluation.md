# Unified weapon evaluation (Task 02B)

`weaponeval.js` (`window.WeaponEval`, `eval-1.0.0`) gives one authoritative result per owned weapon instance. It sits on
top of Roll engine v2 (`rollengine.js`, see `docs/roll-engine-v2.md`), which still provides curator consensus,
activity profiles, mechanics tags, synergy rules and perk pool validation. The legacy engine (`rollEngine = legacy`)
is unchanged and stays the fallback.

## Where the result lives

- The Weapons page (it holds the god roll lists) evaluates every copy in `rerate()` and saves a compact copy as the
  6th element of each `verdicts:weapons` entry, keyed by item instance id. Older readers ignore it.
- Other pages read it with `WeaponEval.saved(id)`; `savedLabel()` (rating.js) and the Characters page `verdictOf()`
  map the same verdict keys to the same words. Cross-page badges, filters and cards are Task 02C.
- The detail view evaluates live (preview perks, perk pool check) and shows `WeaponEval.whyHtml()` above the
  curator detail table.

## Result schema (`evaluate(item, ctx)`)

| Field | Meaning |
|---|---|
| `v`, `engine`, `mech`, `rules`, `weights`, `stats`, `sandbox` | evaluation, engine, mechanics, rules, weights, stat priorities and published data versions |
| `data` | lists used, when they were downloaded |
| `id`, `hash`, `borrowed` | instance id (never the name), weapon hash, hash the picks were borrowed from (reissue / adept) |
| `verdict`, `god`, `bestFor`, `bestId` | one of six verdicts; `god` = `selected` or `achievable`; the activity behind the verdict |
| `pve`, `pvp` | per mode: best activity score, selected score, grade, confidence, curators, full match flags |
| `activities[id]` | every profile: score (best selectable), selected score, dimensions, missing dimensions, support, curators, column match |
| `selected`, `achievable`, `theoretical`, `alternatives` | selected roll; best roll this copy can select; best roll the weapon can have (validated against the pool in the detail view); other complete rolls this copy can select |
| `changes`, `changesAdvised` | perks to select on this copy with `socketIndex` and `plugItemHash` (for PR 3, nothing is applied here); whether switching scores higher |
| `missing` | perks of the best possible roll this copy cannot select (needs another copy) |
| `meta` | weapon standing: Aegis tier, PvE / PvP curator coverage, item tier. Never part of the roll score |
| `recType`, `confidence`, `confWhy` | recommendation type and confidence with its reasons |
| `unavailable` | scoring dimensions without data (not counted against the weapon) |
| `protection`, `cleanup`, `cleanupWhy` | inventory protection (separate from the verdict) and the cleanup state |
| `personal` | favorite, protect, override, own god roll for this instance |
| `reasons`, `why` | explanations built from the rules that fired |

## Verdicts and evidence (`T`, `weights-2026.11.1`)

| Verdict | Color token | Rule |
|---|---|---|
| GOD ROLL | `--v-god` gold | A complete roll (both traits pinned by the recommendation, or one trait two curators back) for at least one activity, with 2+ independent curators and medium+ confidence (`godBasis = agreement`), or picked by the only curator who rated the weapon for that activity (`godBasis = sole`, low confidence, said in the reasons). `god = selected` when it is selected now, `achievable` when the copy can select it |
| KEEP | `--v-keep` green | Score 70+ for an activity with curated support (consensus 0.6+) and some confidence; or a complete roll that one of several curators picks (the others rated the weapon and did not); or your own saved god roll |
| CLOSE ROLL | `--v-close` blue | Score 55+ with curated support (consensus 0.3+); or every trait a recommendation names is on the roll; or one of its two traits is. Checked against every recommendation for the weapon that names traits, whatever the barrel and magazine |
| REVIEW | `--v-review` amber | Anything not covered above: thin, low confidence or conflicting evidence, a mode not covered, or mechanically decent with no curator picking it |
| TRASH | `--v-trash` red | Under 45 in every evaluated activity, no activity at 70+ (niche), strong evidence in at least one mode (2+ curators, medium+ confidence), every rated mode weak, and a mode nobody rated only when the lists cover that mode and no curator recommends this weapon in it; or on a curator trash list with a rated mode. A mode rated by a single curator lowers confidence |
| NOT RATED | `--v-none` gray | No curator data for the weapon, or an exotic (fixed perks) |

Missing data never makes Trash. A weapon strong in PvP is never Trash because PvE is weak. A Trash verdict never
authorizes dismantling. Badges always carry the text label (`WeaponEval.badge`).

## Calibration on the real lists (`tests/bench/calibrate.js`, report `tests/bench/calibration.md`)

`python tests/bench/prepare.py` downloads the four public lists the app uses (Community / voltron, Aegis Endgame PvE,
Monument PvE and PvP; gitignored), then `node tests/bench/calibrate.js` evaluates 828 weapons across 17 weapon types,
four copies each: the most backed curated roll selected, one trait swapped off the list, the curated roll owned but
not selected, and both traits off the list. Results after calibration:

| Copy | GOD | KEEP | CLOSE | REVIEW | TRASH |
|---|---|---|---|---|---|
| Curated top roll | 98% | 2% | 0% | 0% | 0% |
| One trait swapped | 0% | 23% | 77% | 0% | 0% |
| Curated roll owned, not selected | 98% (achievable) | 2% | 0% | 0% | 0% |
| Both traits off the list | 0% | 0% | 0% | 64% | 36% |

What calibration changed (from the first fixture-only version):
- Recommendations with no traits (barrel / magazine only, or the whole weapon) were giving off-list rolls full column
  match: 82% of off-list rolls were CLOSE. They now count at 30% (`T.traitless`): they say the weapon is good, which is
  meta, not this roll.
- KEEP by score needs consensus 0.6 (`T.keepCons`, was 0.5): 30% of one-trait-swapped rolls were KEEP.
- Close is trait based and checked against every recommendation that names traits: origin and barrel columns and
  barrel-only picks hid real one-trait matches, 4% of swapped rolls became TRASH. Now 0%.
- Trash evidence: weak off-list rolls on weapons with 3 to 5 PvE curators stayed REVIEW because one PvP curator also
  rated them. A mode rated by one curator is thin evidence, not missing data: Trash is allowed and confidence drops,
  which keeps the cleanup candidate out of reach.
- Two curators for GOD ROLL: 25% of curated top rolls are backed by one curator and 23% of weapons have one curator in
  their main mode. A strict rule would turn 24% of good curated rolls into KEEP only because few curators cover the
  weapon. Rule now: the only curator who rated the weapon for an activity is enough for GOD (low confidence, said so);
  when several rated it and one picks the roll, it is KEEP.

Limitations: without a Bungie API key the bench names perks from the lists' comments (278 of 565), so unnamed perks
have no mechanics tags and there are no instance stats; synergy, activation and stats dimensions are partly
unavailable there (in the app every perk is named from the manifest and stats come from the profile). No weapon in
the current lists has PvP-only coverage; that case is covered by the fixture suite only. Copies are synthetic (no
real inventory), and the swapped and off-list traits may not roll on the weapon.

## Scores: dimensions and weights

Each activity score is built from dimensions (0..1), weighted per mode:

| Dimension | PvE | PvP | Source |
|---|---|---|---|
| Curator consensus | 0.25 | 0.25 | 0.6 x column match + 0.4 x curators backing the pair / min(3, curators) |
| Perk synergy | 0.30 | 0.25 | mechanics model + versioned synergy rules (rollengine.js) |
| Damage and ammo efficiency | 0.25 | | perk effects (damage, ammo, auto reload, reload) times activation reliability; blended 60/40 with PvE stat priorities when stats exist |
| Effective weapon stats | | 0.25 | instance stats against PvP priorities for the weapon type |
| Activation reliability | 0.10 | 0.15 | how reliably each trait's trigger happens in that activity (timed buffs never count as always on) |
| Personal preference | 0.10 | 0.10 | your own saved god roll for this weapon |

These are the brief's starting calibration targets. The v2 engine's own score (45% column match, 30% curator
agreement, 25% mechanics) was audited and kept unchanged as `activities[id].v2`.

**Fallback when data is missing:** the dimension is left out, its weight is spread over the available ones (no value
is invented, nothing is penalized), the result lists it in `unavailable`, and confidence drops one level when fewer
than three dimensions were available. A roll with no curated pair is judged on its own traits by the mechanics model
(marked "mechanically evaluated"); mechanics alone never give a verdict better than Review.

## Weapon stats (`stats-2026.11.1`)

Stats come from component 304 for the copy as configured now (base + selected perks + masterwork + mods). Conditional
perk buffs are not added. Priorities are per weapon type and mode (`STAT_PRIORITY`), e.g. PvP hand cannon: range
0.35, stability 0.2, handling 0.2, aim assist 0.15, reload 0.1; PvE rocket launcher: blast radius 0.4, reload 0.3,
velocity 0.2, handling 0.1. RPM, magazine, charge and draw time describe the archetype and are not scored as "higher
is better". Fewer than two priority stats = unavailable. No TTK, damage falloff or DPS numbers are computed: the
authorized data has no verified formulas for them.

## Recommendation type and confidence

Types: `community` (2+ independent curators), `expert` (one curator), `mechanical` (mechanics only, both perks
tagged), `provisional` (engine estimate from the pool, never a verdict), `insufficient`. Confidence starts from the
curators backing the roll (v2 levels) and drops for: missing dimensions, lists older than 14 days, perk text or
sandbox changes since the picks, activities that disagree with a Trash verdict. Borrowed picks, unchecked pools and
dropped impossible recommendations are listed in `confWhy`.

## Protection and cleanup

Protection is reported apart from the verdict. Protected: locked, equipped, favorite (tag or preference), protected by
you, tagged keep, exotic, crafted, your own god roll, only owned copy, adept / timelost, used in a saved loadout.
Flagged: Tier 4+, strong for a sub-activity while the verdict is weaker, more than one viable selectable roll, not
enough research, saved loadout use unknown.

**Saved loadouts:** the Weapons page reads profile component 206 (`characterLoadouts`). `WeaponEval.loadoutIds(p)`
collects the exact item instance ids in every character's saved loadouts (empty slots, id `0`, skipped).
`protection.loadout` is `yes` (protected), `no` (read, not in any) or `unknown` when Bungie did not send the component
(privacy, or a page that does not request it): unknown is flagged and never treated as safe, so the copy cannot be a
cleanup candidate. A Cleanup candidate needs Trash, high confidence, 3+ curators in every rated mode, no activity at
55+, and no protection or flag; it still says "Manual review required". Everything else Trash is "manual review".

## Duplicates (`compareCopies`)

Copies are grouped by exact weapon hash (reissues and adept versions are other weapons). Per activity the best copy
is named; copies within 5 points are valuable alternatives; an identical roll of a copy that is already best is
potentially redundant; protected copies are never redundant. The Weapons page shows this on cards and the DIM export
only tags potentially redundant copies as weaker duplicates.

## Preferences (`rollPrefs`)

`{ fav, protect, override, activities }`, an account key (put away per Destiny account with the others in
`ACCOUNT_KEYS`). Preferred activities change which roll is shown first, never a score. Favorites and protect add
protection and block cleanup candidacy; the verdict and scores stay the same (tested).

Controls in 02B: the Weapons detail view of an owned copy has **Your protection** (`Protect this copy`, `Favorite`,
`[data-evpref]`); Settings → Roll Intelligence has **Activity to show first** (`#evActivity`).

Presentation requirements for 02C (overrides, stored as `rollPrefs.override[instanceId] = verdict`, no UI yet): show
the user's call next to the computed verdict, never instead of it (e.g. `TRASH` plus `Your call: KEEP`); an override
counts as protection for keep / god / favorite calls; filters and counts use the computed verdict with an extra
"Your call" filter; overrides travel with the account stash and never leave the browser.

## Cache

Keyed by instance (or hash), every selectable perk, the selected perks, stats, protection facts, preferences for the
instance, preferred activities, list freshness, the perk pool (detail view), every version, and the god roll data
set. Any change gives a new key; bounded to 3000 entries; `rollPrefs` changes in another tab clear it.

## Not done here (later milestones)

- Cross-page badges, verdict filters, cards and lookup filters: 02C. Other pages show the new words through
  `savedLabel` / `verdictOf` only.
- New data sources (Clarity etc.), sandbox change detection, calibration against benchmarks: 02D.
- Saved loadouts are read on the Weapons page only (component 206); other pages read the saved status.
- Personal overrides are stored but not yet editable in the UI (requirements above, 02C).
