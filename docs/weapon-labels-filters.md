# Weapon labels, search and filters (Task 02C)

`weaponview.js` (`window.WeaponView`, `view-1.0.0`) is the one place every page gets an owned weapon's label, search,
filters, counts, badge row and popup summary. It contains no scoring: it reads the `weaponeval.js` result (the full
result on My Weapons, its compact copy in `verdicts:weapons` by item instance id on every other page).

## Root causes fixed

- **Vault "trash" search without Trash labels:** the Vault search matched the PvE / PvP split text ("Trash in both",
  "Keep for PvE", per mode calls from rating.js), not the weapon's verdict, and Vault rows never showed a verdict badge.
  Now rows show the shared badge row and the search uses the verdict.
- **Two meanings of Trash and Keep:** rating.js gave each mode its own Keep / Maybe / Trash call and said "Weak in both
  modes. Safe to dismantle." The per mode words are now Strong / Fair / Weak (never a verdict word), and nothing says
  safe to dismantle.
- **Two scorers:** the PvE / PvP bars used the older v2 split score while the verdict came from the unified evaluation.
  The bars now show the unified score per mode (`WeaponView.alignSplit`), on cards and live in the detail view.
- **Hard coded chips and separate searches:** My Weapons had four verdict chips, the Vault and Characters had their own
  search words. All use one record, one search and one filter set now.
- **DIM export:** any unprotected Trash was suggested as `junk`, including low confidence Trash.
- **Duplicate chip:** one overall rank ("Copy 2/2") even when each copy is best for a different activity.

## Record (`fromItem` / `fromSaved`)

Live row facts (name, type, rarity, tier, location, character, lock, equip) plus the evaluation: verdict, god kind
(`selected` / `achievable`), PvE and PvP `[score, selected, confidence, activity]`, best activity, activities the copy
is good for (`ac`), confidence, recommendation type, protection (status and reasons), saved loadout status, cleanup
state, perks to select, missing perks, Aegis tier, duplicate role, element, enhanced / crafted / adept, your call. When a
page passes the live lock state, it replaces the saved one (a copy locked since the scan is protected and can't stay a
cleanup candidate). A copy the Weapons page has not rated yet has no label (never a guess).

## Filters

| Category | Chips | Inside the category |
|---|---|---|
| Verdict | All weapons, God roll, Keep, Close roll, Review, Trash, Not rated | OR |
| Rarity | Exotic, Legendary | OR |
| Lock | Locked, Unlocked | OR |
| Inventory | Equipped, Crafted, Enhanced, Adept, Duplicates, Favorites, Protected, Cleanup candidates, Your call | AND (each narrows) |
| Activity | PvE, PvP, Trials, Competitive, Control, Raids, Dungeons (disabled: no dungeon profile in the curated data), Grandmasters, Boss DPS, Add clear | OR |
| Recommendation | Community verified, Expert curated, Engine generated, High confidence, Needs review, Awaiting research | OR |
| Selects | Type, Element, Tier, Location, Character | one value each |

Categories combine with AND. A weapon counts for an activity when its score there is 70+ or that activity is behind
its verdict. "Needs review" = Review verdict or low / no confidence. Counts are facet counts over every weapon in the
page's scope (never only the rendered page): each chip counts what would show if it were added to the other active
categories. The verdict chips and "Showing" pills with **Clear filters** are always visible; the rest folds under
**More filters**. Filters are kept for the browser session (sessionStorage `wFilters`) and shared by My Weapons and the
Vault. On the Vault, weapon filters and weapon keywords show weapons only.

## Search

Case-insensitive. Keywords map to the same predicates as the chips, so a search and the matching chips give the same
list; the remaining words must all appear in the name, type, element, perks, location, character or perks to select
(partial names work: `fate`). Keywords: `god roll` `god` `keep` `close roll` `close` `review` `trash` `dismantle` (alias
of Trash) `not rated` `unrated` `exotic` `legendary` `locked` `unlocked` `equipped` `crafted` `enhanced` `adept`
`duplicate(s)` `dupe(s)` `favorite(s)` `protected` `cleanup` `pve` `pvp` `trials` `competitive` `comp` `control`
`raid(s)` `grandmaster(s)` `gm` `boss dps` `boss` `dps` `add clear` `adds` `low confidence` `high confidence`
`needs review` `kinetic` `arc` `solar` `void` `stasis` `strand` `vault` `postmaster` `titan` `hunter` `warlock`
`tier 1`..`tier 5` `t1`..`t5`. Longer terms win (`unlocked` is never read as `locked`). A keyword in the same category
as an active chip must also hold (AND). Searching trash or dismantle only finds a verdict; it authorizes nothing.
`cleanup` is its own filter: protected, low confidence or loadout-unknown Trash is never a cleanup candidate.
`dungeon` is not a keyword (no data) and is matched as a word.

## Sorting by letter grade

The Sort menu on My Weapons has a group "Letter grade on the card": PvE grade, PvP grade and Weapon tier (Aegis), each S to F or
F to S (Aegis also uses E). It orders by the letter the card shows, never by the score or the verdict
(`WeaponView.cardGrade`, `compareGrades`). PvE and PvP use the grade chip, which every layout shows; a copy without a
chip uses the letter on its PvE / PvP bar. The Aegis tier is the letter in the card header: it rates the weapon, not the
roll, so all copies of a weapon share it. Copies without a letter come last both ways. Ties go by weapon name, then
item instance id. Test: `tests/e2e_grade_sort.py`.

## Badges and summary

Every owned weapon row and card shows, without hovering: the verdict badge with the activity behind it, `Selected` or
`Select perks` for a god roll, PvE and PvP grades, `Low confidence` (on Trash: `not safe to dismantle`), `PROTECTED`
(reasons in the tooltip), `Loadout` or `Loadout use unknown`, `Cleanup candidate` or `Manual review` on Trash, and
`Your call: …` next to the computed verdict. Character tiles use the same short tags (GOD, KEEP, CLOSE, REVIEW, TRASH,
N/R). The roll popup (Vault, Characters, Postmaster, Activity) starts with the same summary: badges, reason, perks to
select, perks that need another copy, weapon standing (Aegis is the weapon, not this roll), protection, confidence and
type, copies. The full detail view uses `WeaponEval.whyHtml`: verdict, your call, a low confidence warning, grades,
selected / best on this copy / best possible rolls, perks to select, perks that need another copy, standing, saved
loadouts, protection, cleanup, confidence, versions.

## Your call (personal override)

Detail view of an owned copy → Your protection → **Your call** (none / God roll / Keep / Close roll / Review / Trash),
stored in `rollPrefs.override` per Destiny account. It is shown next to the computed verdict (`Your call: Keep`), never
instead of it; filters and counts use the computed verdict, with a separate "Your call" inventory filter. Keep or God
roll as your call protects the copy (never a cleanup candidate). Nothing leaves the browser.

## DIM export (its own view, `index.html#dim`)

The DIM Export view (sidebar Account & Tools → DIM export) holds the tag settings, CSV export and DIM searches; it is
read only and says so. Its summary reads the same evaluation as every page: how many weapons per verdict, which tag
each verdict gets, how many Trash weapons are cleanup candidates and why the others get no tag (protected, low
confidence, saved loadout use unknown). My Weapons keeps only compact controls beside the filters: **Export to DIM**
(opens the view) and **Bulk actions** (Lock all god rolls, Lock everything tagged favorite, Copy DIM search for shown
weapons, and the "Tag Apply also locks favorite and keep" option). Every bulk lock asks first. The tag lock option is
off unless you turn it on, asks before turning on, and never unlocks: no tag (junk included) changes a lock. Bulk
unlock (selected cards only) asks first and skips favorites, equipped copies, copies in a saved loadout and copies you
protected. CSV export, every DIM search, the recommended tags and the DIM Export view call no Bungie inventory endpoint
(tested). Individual Copy DIM buttons on cards are unchanged.

Tags agree with the screen: God roll → the god roll tag, Keep → `keep` (new `#tagKeep`), Close → the close tag, Trash →
`junk` **only for cleanup candidates** (protected, low confidence or loadout-unknown Trash gets no tag). "Copy DIM
search: trash" copies cleanup candidates only; "weaker duplicates" uses the shared duplicate roles. Notes carry the
same verdict words. Your own tags still win. DIM still has to import the CSV (Settings → Spreadsheets); the app never
claims a tag was applied in DIM.

## Public Weapon Lookup

No sign-in, no inventory. The detail preview shows **Theoretical rolls** (best possible roll, grades, confidence, type,
standing) and no verdict, protection, cleanup, your call, Apply, Lock or Pull. Filters from data the page keeps: Rarity
(Exotic / Legendary), Slot (Kinetic / Energy / Power), Adept, Activity (from the curated lists' mode and role tags).
Element, Ammo, Source and Craftable are shown disabled and labelled "not available": the lite manifest the page keeps
does not carry them, so they are not guessed. Filters work without typing (up to 60 results).

## Verdict, roll score and grades

They answer different questions. The verdict says what curators recommend and how strong the evidence is; the roll
score (0..100) weighs curator agreement, perk synergy, stats and how reliably the perks activate; the PvE / PvP grades
are that score per mode. When they point different ways (a God roll or Keep under 70, or Review / Trash / Close at 70+)
the result carries a `ratingNote` that says why, shown on My Weapons cards, in the roll popup and in the detail view,
and in the grade tooltip.

## Images

Weapon and perk icons come from `https://www.bungie.net` + the manifest icon path. Checked against the live public
Lookup (24 of 24 manifest icons loaded). Any Bungie image that fails to load gets one neutral placeholder on every page
(core.js, class `imgfail`, original path kept in `data-failed`); images a page hides on purpose (own `onerror`) are left
alone.

## Notices on small screens

Under 700 px the notice stack is a slim full width bar at the bottom; an info notice or toast hides on the next tap
anywhere else (errors stay until dismissed), so it never covers the control you reach for.

## Surfaces

My Weapons (cards, filter bar, search, detail, DIM), Vault (rows, filter bar, search, popup), Characters (tiles,
search, item card, popup), Postmaster panel and Activity stream (`savedLabel`), Home (counts include Keep and Review),
Lookup (theoretical only). Vendors and Xûr keep their own purchase words (Buy / Maybe / Skip): vendor stock is not an
owned copy, so it gets no owned verdict or inventory action. Tower keeps the community pick per vendor weapon.

## Tests

`tests/view_tests.js` (node, 41 checks, run by `tests/e2e_view.py`): aliases, compound searches, search = filters,
OR / AND, cleanup vs Trash, counts over 640 records, badges, saved results with and without live state, aligned bars,
no conflicting words, session filters. `tests/e2e_parity.py` (page): the same copy on My Weapons, the Vault, the
Characters page, the roll popup and the DIM CSV; filters and search agree; 450 rated weapons on the Vault (Trash count
75 of 450, every Trash row shows its badge, cleanup subset, "trash t5" = Trash + Tier 5); public Lookup boundaries and
filters; desktop and mobile screenshots `parity_weapons_*`, `parity_vault_*`, `parity_lookup_desktop`.
