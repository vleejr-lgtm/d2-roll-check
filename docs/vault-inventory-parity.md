# Task 03D: Vault inventory intelligence and filter parity

Branch `fix/vault-inventory-parity`, from main `1bc3521` (build `1bc35214`). Scope: inventory accuracy and filter parity.
No Loadout Manager (Prompt 05), no new scoring engine, no automatic unlocking, dismantling, transferring or equipping.

## Root causes

### 1. Riptide: Tier 5 in the header, Tier 4 in the evaluation and its protection reasons

Two different sources for the same number.

- Every page header and the roll card read the tier from Bungie's instance component (`instances[id].gearTier`, component 300).
- My Weapons (`index.html` `buildItems`) did not read that field. It parsed socket plug names for `^Tier N` and kept the
  **last** match. That value went into `WeaponEval.evaluate` (`item.gearTier`), so the evaluation, its protection
  reason (`Tier 4 (harder to get again)`) and the saved copy (`verdicts:weapons` → `mt[1]`, `pw`) carried it.
- Other pages showed the saved reason text as is (`WeaponView.fromSaved` kept `pw` from the scan), next to a header that
  read the live instance value.

Fix: `buildItems` uses `inst.gearTier` first and the plug name only as a fallback when Bungie sends no tier.
`WeaponView.fromSaved` rewrites the tier reason from the tier the page reads now, drops it under Tier 4, and marks the
verdict out of date when the saved tier differs (`Item tier changed since it was rated`), which also keeps it out of
cleanup.

### 2. Riptide: God Roll, "the complete recommended roll is selectable", and "another copy with Overflow is needed"

Reproduced in node with the real evaluator (`tests/eval_tests.js` section 14). Two separate causes in `weaponeval.js`:

1. **Different activity.** `rolls()` (selected / best selectable / best possible, and `missing`) ran before
   `classify()` and picked its activity on its own: your preferred activity, else the best scoring profile (often
   `Add clear` or a PvP profile). The verdict came from `classify()`'s god roll activity (PvE). With a PvP preference
   the card said God Roll (PvE) and listed two PvP traits as "needs another copy"; by default it listed the Add clear
   pick's trait.
2. **Optional reported as required.** `missing` was "traits of the best possible roll this copy can't select", with no
   check that the copy already has a complete recommended roll. A better backed pick (Overflow + X, 3 curators) next
   to the copy's complete pick (2 curators) showed as "Needs another copy" under a God Roll.

Fix (`eval-1.1.0`): `classify()` runs first; `rolls()` uses the verdict activity (a preferred activity only when it
is the same mode and, for a God Roll, complete there too). `missing` is only filled when the copy has no complete
recommended roll for that activity; otherwise those traits go to `upgrade` and show as **Optional upgrade** (best
possible roll, another copy). The saved copy carries `up` and the item hash `h`. Evaluations saved by `eval-1.0.0`
read as "Rated by an older evaluator" (out of date, never a cleanup candidate) until My Weapons scans again.

### 3. Vault shows 200 of 780 weapons and 200 of 372 armor

The Vault drew the first 200 rows of the filtered, sorted list and offered a "Show more" button below them. Filters,
counts and search already ran over the whole list, but nothing else said more existed, the button sat under a long
grid, and the count read `Showing 200 of 780` with no way to get there other than that button.

Fix: the same full list, drawn 200 rows at a time; the next 200 load by themselves when the end of the list comes
near (IntersectionObserver, 800 px ahead), plus `Show N more` and `Show all N`. The count says `(scroll for more)`.
Records are built once per draw. Measured on the fixture: 1,507 items, filter + sort + draw in about 9 ms per render.

### 4. Armor on the Vault, Characters and roll cards

- The Vault showed no armor classification at all, only type, rarity and tier.
- `verdicts:armor` held `[verdict, reason, legacy, exotic]`: no hash, tier, archetype, loadout or lock state, so no page
  could tell a changed or different copy, protection or loadout use.
- The signed-out Armor Triage lookup of another player's name (`lookupScan`) wrote `verdicts:armor` too, so another
  player's verdicts could label your own pages by instance id.
- The roll card showed weapon evaluations only.

Fix: Armor Triage stays the only armor evaluator. `triage()` now saves a 5th element per instance with the facts it
used (`h` hash, `t` tier, `a` archetype, `x` tertiary, `s` set, `sl` slot, `c` class, `tot`, `st` base stats, `mw`
masterworked or modded, `lo` saved loadout, `rk` rank in its duplicate group, `eq`, `lk`) and stamps the map with the
owner (`acctOwner`). A read only lookup never writes it. The new `armorview.js` reads it, adds the live facts (lock,
equipped, saved loadouts from component 206, tags) and gives one record, the same words (Keep, Review, Get newer,
Trash, Not rated) and the same badges on the Vault, Characters tiles and item card, roll cards, Postmaster and Activity
(`savedLabel`).

### 5. Location accuracy

- The Vault read no saved loadouts. It now requests component 206 and marks loadout use by exact instance id.
- After a Pull from the Postmaster the row kept `postmaster: true` (it still said Postmaster). Fixed: Pull sets the
  character, clears postmaster and equipped; Vault clears them too.
- Pull offered to move class armor to a character of another class (Bungie refuses). The button is disabled with the
  reason.
- Two characters of the same class had the same name in Where and every location line. They are numbered.
- Every evaluation is looked up by instance id and now also checked against the item hash it was saved for; maps
  saved by another account (owner stamp) are not read (`rating.js` `verdictMap`, used by `WeaponEval.saved`,
  `savedSplit`, `savedLabel`, `ArmorView`, the Characters page).

## Safety follow-up: one cleanup decision, loadouts only from the current read

Two limits found during verification are fixed in the same PR.

1. **Armor Triage protection and DIM export parity.** Armor Triage marked equipped, locked, protected and saved loadout
   Trash as plain Trash and suggested `junk` for it (`tagFor`, the CSV export, the trash search). Now every surface uses
   one decision, `ArmorView.eligibility` (armorview.js): Armor Triage cards, its default tag, CSV notes and trash search,
   the Vault, Characters, roll cards, Postmaster and Activity. The Trash verdict and its quality stay; the card shows
   PROTECTED and Manual review, and the "Dismantle this one." advice is shown only for a cleanup candidate. A junk tag
   is suggested only for a cleanup candidate. Your own tags, locks and loadouts are never changed (a tag you set is
   exported as you set it). My Weapons: without a unified evaluation a Trash weapon no longer gets junk unless it is
   unprotected, not equipped and this read shows it in no loadout; a "weaker duplicate → junk" tag needs the same.
2. **Missing or stale loadout data.** Loadout membership counts only from the current read's component 206. When
   Bungie does not send it (or the page does not read it), membership is unknown: a membership seen before still
   protects ("In a saved loadout at the last read"), an absence seen before never makes an item safe, and nothing is
   a cleanup candidate or gets a junk suggestion until a read with loadouts. Same rule for weapons (weaponview.js
   `liveLoadout`) and armor. Characters now reads component 206 too; roll cards use their page's read.

## Classifications and filters (armor)

| Shown | From | Cleanup candidate |
|---|---|---|
| Keep, Review, Get newer, Trash | Armor Triage verdict for that instance | only Trash |
| Protected (overlay) | equipped, locked, saved loadout, favorite or keep tag (live) | never |
| Rescan to update (overlay) | saved by an older Armor Triage, tier changed, or older than 7 days | never |
| Not rated | no saved verdict, another item hash, another account | never |
| Cleanup candidate | Trash, fresh, nothing protects it, this read's saved loadouts show it in none | manual review only |

Armor filters (shown with What = Armor): Classification, Class, Slot, Tier, Rarity, Lock, Inventory (Equipped,
Saved loadout, Protected, Duplicates, Masterworked, Cleanup candidates, Out of date), selects Archetype, Tertiary stat,
Top base stat, Set bonus. Pieces Armor Triage has not rated are counted and labelled ("archetype, stats, masterwork and
duplicates are unknown"), never guessed. Search keywords are the chip predicates (`trash hunter` = Trash + Hunter).
Weapon filters (What = Weapons, and All as before) are unchanged. Sort options and search examples follow What.

## For a later Loadout Manager (not built)

`window.vaultInventory()` on the Vault returns one plain read only record per item of the last read (`inv-1`): id,
hash, kind, bucket, slot, class, where, character, equipped, postmaster, locked, saved loadout, tier, power, rarity, set
and the shared evaluation (rated, verdict, protection reasons, cleanup, out of date, archetype, tertiary, total).

## Tests

- `tests/e2e_vault_parity.py` (new): 1,507 items (903 weapons, 603 armor), reachability past 200 (scroll and Show all),
  chip counts over everything, two Riptides with the same name and different tiers and perks, held vs equipped vs vault
  vs postmaster, armor classification counts, cleanup candidates, `trash hunter` = chips, protected and loadout pieces,
  out of date entries, class restricted Pull, armor roll card, `vaultInventory()`, render time, desktop and mobile,
  another account's maps.
- `tests/eval_tests.js` section 14 (Riptide contradiction, default and with a PvP preference; tier).
- `tests/view_tests.js` Task 03D section (live tier, foreign hash, owner, loadouts, ArmorView classification, stale,
  protection, counts, search).
- `tests/e2e_account.py`: Armor Triage saves the owner stamp and per instance facts.
- `tests/e2e_armor_elig.py` (new): equipped, saved loadout, locked, favorite and protected Trash armor, DIM export junk suppression, your own tags kept, no loadout data, refresh restoring eligibility, account reset.
- `tests/shots_vault_parity.py` (by hand): before / after screenshots in `docs/screenshots/03d_*`.
