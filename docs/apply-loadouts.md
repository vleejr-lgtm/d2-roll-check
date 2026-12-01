# Safe Apply Loadouts (Task 05E)

Branch `feature/safe-apply-loadouts`, from main `4eb1f838` (05D merged, optimizer `opt-1.0.1`, rules `armor-rules-1.0.1`).
Draft PR only. Fixtures and mocks only: no live inventory mutation was made during development or in any test.

Files: `applyloadout.js` (`window.ApplyLoadout`: opt-in, targets, plan, executor, restore, request bodies, sanitized
log; no DOM, no requests of its own), the Apply dialog in `loadouts.html` (`#loApply`, `applyOpen`, `apPlan`, `apGo`),
the opt-in in `index.html` Settings, General (`#applyLoOn`). Tests: `tests/applylo_tests.js` (node, via
`e2e_applylo_unit.py`), `tests/e2e_apply_loadout.py`, `tests/e2e_opt_workflow.py`, fixture `tests/applylo_world.py`.

## 1. Bungie API capability matrix

Checked against Bungie's published OpenAPI spec (`Bungie-net/api` `openapi.json`, v2.21.9) on Nov 29 2026.

| Action | Endpoint | Scope | Preconditions | Cost | Read back | Used |
|---|---|---|---|---|---|---|
| Vault to character, character to vault | `POST /Destiny2/Actions/Items/TransferItem/` (`itemReferenceHash, stackSize, transferToVault, itemId, characterId, membershipType`) | MoveEquipDestinyItems | room in the destination; not equipped; not in the Postmaster | none | `GET .../Item/{id}/?components=300,305,307,310`: `characterId`, `location` 2 = vault | Yes |
| Equip one item | `POST /Destiny2/Actions/Items/EquipItem/` (`itemId, characterId, membershipType`) | MoveEquipDestinyItems | on that character; orbit, social space or offline; one exotic weapon and one exotic armor piece | none | item `transferStatus & 1` (ItemIsEquipped) on that character | Yes |
| Equip several | `POST /Destiny2/Actions/Items/EquipItems/` (returns `equipResults[]` with `equipStatus` per item; "items not found on your character will be ignored") | MoveEquipDestinyItems | as above | none | per item results | **No**: silently ignored items make a bulk answer ambiguous; one EquipItem per item, each read back |
| Free socket change (weapon perks, armor mods, shaders) | `POST /Destiny2/Actions/Items/InsertSocketPlugFree/` (`plug {socketIndex, socketArrayType, plugItemHash}, itemId, characterId, membershipType`) | MoveEquipDestinyItems (preview endpoint) | "free and reversible" socket actions only; orbit, social space or offline | none (the app also refuses any plug whose definition has a material requirement) | the item's socket list | Yes: weapon perks (applyplan.js rules) and armor mods |
| Paid socket change | `POST /Destiny2/Actions/Items/InsertSocketPlug/` | AdvancedWriteActions (needs an AWA action token from the account owner) | | may spend | | **Never** (no AWA workaround) |
| Postmaster | `PullFromPostmaster` | MoveEquipDestinyItems | | | | **Never** from Apply: a Postmaster copy is a manual step |
| In-game loadout slots | `Loadouts/EquipLoadout`, `SnapshotLoadout`, `UpdateLoadoutIdentifiers`, `ClearLoadout` | MoveEquipDestinyItems | | | component 206 | **Not in 05E** (05G). Never written, never a side effect |
| Subclass abilities, aspects, fragments | InsertSocketPlugFree on the subclass item (supported by the API) | MoveEquipDestinyItems | aspect / fragment socket counts depend on each other; plugs come from plug sets | none | | **Manual in 05E**: listed as exact instructions. The subclass item itself is equipped when the build names it |
| Armor tuning, masterwork, artifice | | | tuning may be free; masterwork costs materials | unknown / material | | **Manual** |
| Artifact | no write endpoint | | | | | Unsupported |
| Shaders, ornaments | InsertSocketPlugFree | | | | | **Skipped** (cosmetics come later) |

No new OAuth scope is requested: the app already uses MoveEquipDestinyItems for moves, equips, locks and perks.

## 2. What is applied, and in what order

Sources: a saved build (only `res: exact` references), an imported template (only copies you pick in the dialog;
the app pre-selects one only when it is the exact copy the source named or the only copy you own; otherwise the slot is
"No copy chosen" and nothing is guessed), an optimizer result (its pieces and planned mods; from a source build its
weapons and subclass, exact copies only). Slots the build does not name are never touched.

`ApplyLoadout.plan()` from one fresh profile read (`100,102,200,201,205,206,300,305,310`) produces, in this order:

1. **To vault**: a copy on another character (not equipped) goes through the vault.
2. **Move**: vault to the target character.
3. **Equip**: subclass first, then non exotic items, then exotics (so swapping which slot holds the exotic works).
4. **Weapon perks**: `ApplyPlan.build` rules (free, selectable, reversible; needs Apply god perks on as well).
5. **Armor mods**: owned (socket reusable plugs or the account's plug sets, component 305), zero material cost, known
   energy cost, fits the piece's read energy capacity; per piece the changes run in ascending energy change so no step in
   between goes over capacity.

Blocked (never sent, with the reason): missing copy, another hash, wrong class, subclass on another character, slot full
on the target, vault full when a move goes through it, two exotics (an equip that would make two), a dependency that
cannot run, perks while Apply god perks is off. Manual: equipped on another character (the app never unequips or swaps a
donor), Postmaster copy, subclass plugs, tuning, masterwork, mods with a material or unknown cost, mods not owned,
energy over capacity. Skipped: shaders and ornaments, and a socket the build has empty (the app never removes a mod you
plugged). Readiness: **Ready** (everything sendable), **Needs changes** (something manual or blocked), **Theoretical**
(gear not owned or not chosen), **Unsupported** (wrong class for the character, partial read).

Optimizer results are checked again before they can be applied (production feedback: speed is not proof of accuracy):
the result must not be `theoretical` (assumed upgrades, unread stats or energy, unconfirmed mod ownership, an old read) and
must need no tuning change (tuning is manual); a result whose only changes are mods is allowed, since Apply inserts them.
`BuildOpt.evaluatePieces` on the same pieces and planned mods must give the same totals as the result. Any difference blocks Apply with the reason. The engine is
unchanged.

The dialog shows every step, what each equip replaces, the impact on other characters and their in-game loadouts,
expected armor stats (optimizer rules, labelled), counts, and asks for one confirmation naming the character and the
number of changes.

## 3. Safety guarantees

- **Opt in per Destiny account**, off by default for every account and every older setting: localStorage
  `applyLoadouts = {v: 1, owners: {"<bnetId>:<membershipId>": 1}}`, written only by the Settings checkbox (with its own
  confirmation). `applyPerks` does not enable it. Checked when the dialog draws, before the run, before every step and
  inside the write call itself.
- **Reviewed plan only**: opening the page, a refresh, an import, an optimizer run, a shared link and the review itself
  send nothing. The public shared build viewer has no Apply.
- **Confirmed plan = sent plan**: right before the first write the app reads again and rebuilds the plan; if its
  signature (character, account, Bungie's minted time, every step) differs, nothing is sent and the new plan is shown for
  a new confirmation. A plan older than 5 minutes must be reviewed again.
- **One change at a time**, at least 500 ms between starts, `bungieAction` throttle retries (a throttled refusal was not
  applied), 20 s bound per write, 15 s per read. Before each step the item is read and must still be where the plan
  expects it; after each step it is read back (up to three reads for a cached answer). Only the read back counts.
- **A timed out or ambiguous write is never resent**: if the read back shows it, Applied; if not, Unconfirmed and the
  run stops. Any failure, mismatch, unexpected socket change, cancel, account switch, short sign-in (5 minutes to
  start, 90 s per step), opt-in turned off or a perk run on the same weapon stops the run before the next write.
- **Concurrency**: one run per account per tab (in memory) and across tabs (Web Lock `d2rc-apply:<owner>`,
  `ifAvailable`); a double click cannot start a second run.
- **Never**: material spend, dismantle, purchase, upgrade, masterwork, craft, enhance, lock or unlock, Postmaster pull,
  moving other gear to make room (the shared `transfer()` Make room path is not used), unequipping on another
  character, in-game loadout slots, a substitute copy, writing a build.
- Account isolation: every read and the run carry the account ticket and owner; an account reset closes the dialog and
  stops the run at the next step.

## 4. Results, recovery and rollback limits

Statuses: Applied, Already done (unchanged), Failed, Unconfirmed, Blocked, Manual, Skipped / Not tried / Cancelled.
The report is kept as a sanitized summary per account in localStorage `loApplyLog` (`{v: 1, owners: {owner: [last 10]}}`:
time, build name, class, counts, step kinds, slots, item names, reasons; no instance, character or membership ids, no
tokens).

- **Review the rest**: a new read and plan; what landed now shows as already done. Confirmed again.
- **Review a restore**: a new plan from the captured pre-state of every item the run touched: perks and mods back where
  the socket still shows what the app set, the item equipped before equipped again (when it is still on the character),
  moved items back to the vault or their character. Anything changed since is left alone and listed. It is not a
  transactional rollback: the vault order, a slot that filled up meanwhile, a mod you can no longer insert for free, or
  anything done in game in between can make parts manual.
- After any applied or unconfirmed change: perk-changed copies are marked out of date (`WeaponEval.markStale`), the roll
  card cache dropped, optimizer results and armor records invalidated (`OptView.invalidate`), and the page reads once.

## 5. Controlled production validation (owner, not run)

The OAuth redirect is production only and tokens are never copied between origins. Validation plan on the deployed
site, after approval to deploy: leave Apply loadouts off and check that Apply only reviews; then turn it on for your own
account, in orbit, and apply a small build (one vault weapon, one armor piece, one free mod) on a character with free
slots; confirm each step's status against the game; run Review a restore; turn it off again. Report any Unconfirmed or
mismatch with the sanitized summary (Settings never shows ids).

## 6. Loadout to Armor Optimizer to Loadout (05D integration fix)

Production finding: Optimize on a saved or imported build loaded its stat targets but not the build as the baseline.
Now (`optimizerview.js`):

- `O.from` carries the build id, revision, class, source and a copy of the whole structured build (weapons, armor,
  subclass with abilities, aspects and fragments, exotic, mods, set goals, targets, unknown fields kept inert). Nothing is
  read from notes.
- Required mods: stored in the additive model field `optimizer.requiredMods` (kept by `optimizerRef`); older builds get
  their non stat mods as required once mod definitions are read (stat mods are left to the automatic stat mods). The
  build's exotic armor piece is the exotic goal when the build never stored one.
- Templates are resolved against exact owned copies (`LoadoutIO.resolve`: the named copy, else the only copy you own);
  anything else is listed as unresolved, never guessed.
- **This build** (`#opBase`) shows the build's stats apart from **Equipped now** (`#opEq`). Result differences are
  against the build. **Show only improved builds** (`#opImproved`): no stat you did not ignore lower than the build's and
  at least one higher.
- Per result: **Compare loadout** (`data-opcmpb`, against the build), **Update loadout** (`data-opupd`, owned builds
  only: revision check, then a confirmation listing each armor change; weapons, subclass, name, notes and other fields
  stay), **Save as new** (a new draft keeping the build's weapons and subclass; a template's weapons stay definitions, so
  a template never becomes exact private references unless you pick them), **Apply** (`data-opapply`, the pipeline above).
- An account switch drops the source build (`OptView.clear`).

## 7. Known limits

- Subclass plugs, tuning, masterworks, artifact and cosmetics are manual or skipped.
- Expected stats use the optimizer rules from the last armor read; Bungie's own numbers can differ by effects not
  modelled.
- The Web Lock needs a browser with `navigator.locks` (every current one); without it only the in-tab guard applies.
- Not validated against a live account. Throttle limits beyond `bungieAction`'s three retries stop the run (Rate).

## 8. Pre-merge review (Nov 30)

Defects found and fixed, each with a regression check (`applylo_tests.js` 69 to 78 checks, `e2e_opt_workflow.py`):
- Optimizer results needing only mods were refused (the engine marks any result with stat or required mods `actionable`).
  The check now refuses `theoretical` results and results needing a tuning change; mods only results can be applied.
- Optimizer mod placement was lost when a result was saved (Save as new, Update loadout): the mods were only a flat
  list, so applying the saved build never inserted them while its expected stats counted them. Each piece now keeps its
  placed mods as desired plugs without a socket index (`BuildOpt.placedPlugs`); Apply picks the socket of that mod's
  plug category.
- Mods are only planned into a socket of the same plug category (a helmet mod never goes to a general socket), and only
  when the plugged mods add up to the energy Bungie reports as used.
- An unread slot or vault size blocks the move (it was treated as free).
- Exotic checks run on what will really be equipped once blocked steps are taken out, then dependencies again.
- The plan signature also covers what each equip replaces and the energy numbers.
- A socket that already shows the planned plug right before its step is reported Already done, not written again.
- Restore checks room on the character an item goes back to (manual when full or unread).
- A template copy you pick of another version is planned with its own hash (it was blocked as a mismatch).
- After an account switch the finished run's summary is kept for its own account and no verdict of the new account is touched.

Reviewed and unchanged: endpoint contracts and bodies, exact instance and owner checks, the read back reuse (only the
read back of the step just done on the same item, with no app write in between, ever stands in for a fresh read),
cancellation (stops after the request in flight is read back), timeouts (never resent), cross-tab lock and double
click, subclass / tuning / artifact never reported applied, unresolved templates get no stat totals.

## 9. Task 05F

No change to the apply engine (`applylo-1.0.0`). The optimizer's gate in front of it is stricter: `OptView.resultCheck`
also refuses a result from an older search, an older inventory read or other settings, and such results say Review
plan instead of Apply. Copies you pick in the optimizer's copy picker flow into Apply as exact targets. See
`docs/release-pr5.md`.

## 10. Task 05G

In-game loadout slots are now their own reviewed operations (`gameloadouts.js`, `docs/in-game-loadout-management.md`),
never a side effect of Apply. Two additions use this dialog: Prepare equip (targets with `equip: false`, so only vault
and move steps are planned; `#laPrep`, then `#laEquipGl`) and Save to an in-game slot after a complete apply (`#laSnap`).
The apply engine (`applylo-1.0.0`) is unchanged.

05G pre-merge review: the executor's writes are sent with `bungieAction(..., { once: true })`, so a failed connection or
an unreadable answer is never resent and reads back as Unconfirmed unless Bungie shows the change; `classify` treats
`e.ambiguous` as network. Only explicit throttle codes are retried.
