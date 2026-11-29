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
| GOD ROLL | `--v-god` gold | A complete roll (both traits pinned by the recommendation, or one trait two curators back) for at least one activity, with 2+ independent curators and medium+ confidence. `god = selected` when it is selected now, `achievable` when the copy can select it |
| KEEP | `--v-keep` green | Score 70+ for an activity with curated support (consensus 0.5+) and some confidence; or a complete roll from one curator; or your own saved god roll |
| CLOSE ROLL | `--v-close` blue | Score 55+ with curated support (consensus 0.3+), or every column of a curated roll matches except one trait |
| REVIEW | `--v-review` amber | Anything not covered above: thin, low confidence or conflicting evidence, one mode not covered, or mechanically decent with no curator picking it |
| TRASH | `--v-trash` red | Under 45 in every evaluated activity, no activity at 70+ (niche), and each mode that could matter is rated by 2+ curators with medium+ confidence or has no curator coverage at all; or on a curator trash list with a rated mode |
| NOT RATED | `--v-none` gray | No curator data for the weapon, or an exotic (fixed perks) |

Missing data never makes Trash. A weapon strong in PvP is never Trash because PvE is weak. A Trash verdict never
authorizes dismantling. Badges always carry the text label (`WeaponEval.badge`).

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
you, tagged keep, exotic, crafted, your own god roll, only owned copy, adept / timelost, used in a saved loadout (when
known). Flagged: Tier 4+, strong for a sub-activity while the verdict is weaker, more than one viable selectable roll,
not enough research. A Cleanup candidate needs Trash, high confidence, 3+ curators in every rated mode, no activity at
55+, and no protection or flag; it still says "Manual review required". Everything else Trash is "manual review".

## Duplicates (`compareCopies`)

Copies are grouped by exact weapon hash (reissues and adept versions are other weapons). Per activity the best copy
is named; copies within 5 points are valuable alternatives; an identical roll of a copy that is already best is
potentially redundant; protected copies are never redundant. The Weapons page shows this on cards and the DIM export
only tags potentially redundant copies as weaker duplicates.

## Preferences (`rollPrefs`)

`{ fav, protect, override, activities }`, an account key (put away per Destiny account with the others in
`ACCOUNT_KEYS`). Preferred activities change which roll is shown first, never a score. Favorites and protect add
protection. Overrides are stored for the UI in 02C; they never change the global verdict.

## Cache

Keyed by instance (or hash), every selectable perk, the selected perks, stats, protection facts, preferences for the
instance, preferred activities, list freshness, the perk pool (detail view), every version, and the god roll data
set. Any change gives a new key; bounded to 3000 entries; `rollPrefs` changes in another tab clear it.

## Not done here (later milestones)

- Cross-page badges, verdict filters, cards and lookup filters: 02C. Other pages show the new words through
  `savedLabel` / `verdictOf` only.
- New data sources (Clarity etc.), sandbox change detection, calibration against benchmarks: 02D.
- Saved loadout usage is supported in the result (`item.loadout`) but nothing reads loadouts yet.
- Personal overrides are stored but not yet editable in the UI.
