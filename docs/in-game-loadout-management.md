# In-game loadout management (Task 05G)

Branch `feature/ingame-loadout-management`, from main `7016361` (production baseline after PRs #68 to #71). Draft PR only.
Fixtures and mocked Bungie answers only: **no live Bungie write was made during development or in any test.**

Files: `gameloadouts.js` (`window.GameLoadouts`: opt-in, manifest constants, component 206 reader, slot states, review,
request bodies, read back, executor, protection hold, sanitized summary; no DOM, no requests of its own), the slot strip,
slot menu and the `#loGameAct` dialog in `loadouts.html`, Prepare equip and Save to an in-game slot inside the existing
Apply dialog (`#loApply`), the opt-in `#gameLoOn` in `index.html` (Settings, General), `loadouts.js` (protection hold
merged into `protectedSet`), `core.js` (`opsClass` per loadout endpoint, `opsGameLo`), `optimizerview.js` (05F
follow-up). Tests: `tests/gamelo_tests.js` (node, via `e2e_gamelo_unit.py`), `tests/e2e_game_loadouts.py`.

## 1. Audit before implementation

| Existing piece | Reused for |
|---|---|
| Profile read on Loadouts (`100,102,200,201,205,206,300,305`) and `Loadouts.snapshot` (206 by slot, exact / missing items) | The strip, details and Save as build. One read, no extra request for the strip |
| `ApplyLoadout.index` (05E) | Where every copy is (character, equipped, vault, Postmaster) and its sockets, for reviews and read back |
| `ApplyLoadout.plan` / `execute` and the Apply dialog (05E) | Prepare equip: targets with `equip: false`, so only `TransferItem` steps are planned and sent, with every 05E guard (opt-in, fresh rebuild, signature, read back, Web Lock, never Make room) |
| `Loadouts.fromGameSlot`, the editor, `openExport` (05A / 05B) | Save as D2 Roll Check build, private backups, Share / DIM export (portable, no ids) |
| Account guards (`acctTicket`, `ticketLive`, `acctOwner`, `accountReset`) | Every review and run is bound to the owner and ticket |
| Operations telemetry (PR 4) | Per endpoint latency, errors, throttles; outcome counts per slot change |
| 05F optimizer `resultCheck` | Same class character fix (section 9) |

Nothing in 05A to 05F wrote an in-game slot. No second equipment mutation engine was written: slot changes are one
Bungie call each; item moves go through the 05E executor.

## 2. Bungie API contract (verified Nov 30 2026)

Checked against Bungie's published OpenAPI spec (`Bungie-net/api` `openapi.json`, v2.21.9, the version 05E audited).

| Operation | Endpoint | Body | Scope | Notes |
|---|---|---|---|---|
| Read | `GET /Destiny2/{type}/Profile/{id}/?components=206` (`CharacterLoadouts`) | | ReadDestinyInventoryAndVault (already used) | Per character `loadouts[]` in slot order; the array index is the `loadoutIndex`. Each slot: `nameHash`, `colorHash`, `iconHash`, `items[] {itemInstanceId (int64), plugItemHashes[]}` |
| Name, icon, color | `POST /Destiny2/Actions/Loadouts/UpdateLoadoutIdentifiers/` | `DestinyLoadoutUpdateActionRequest`: `loadoutIndex, characterId, membershipType, colorHash, iconHash, nameHash` | MoveEquipDestinyItems | "Update the color, icon, and name of a loadout." All three are sent (the two unchanged ones preserved) |
| Save equipped gear | `POST /Destiny2/Actions/Loadouts/SnapshotLoadout/` | same as above | MoveEquipDestinyItems | "Snapshot a loadout with the currently equipped items." Not an arbitrary item list |
| Equip | `POST /Destiny2/Actions/Loadouts/EquipLoadout/` | `DestinyLoadoutActionRequest`: `loadoutIndex, characterId, membershipType` | MoveEquipDestinyItems | "You must ... be in a social space, in orbit, or offline." |
| Clear | `POST /Destiny2/Actions/Loadouts/ClearLoadout/` | same as Equip | MoveEquipDestinyItems | "Clear the identifiers and items of a loadout." |

All four answer `int32` (no state): the app never treats the HTTP answer as proof and always reads the slot back.

Manifest: `DestinyLoadoutConstantsDefinition` (`loadoutCountPerCharacter`: "The loadouts component API response can
return fewer loadouts than this, as more loadouts are unlocked by reaching higher Guardian Ranks"; `loadoutNameHashes`,
`loadoutIconHashes`, `loadoutColorHashes` in index order), `DestinyLoadoutNameDefinition` (`name`),
`DestinyLoadoutIconDefinition` (`iconImagePath`), `DestinyLoadoutColorDefinition` (`colorImagePath`). The page downloads
these four small tables from the manifest content paths once per manifest version (IndexedDB `loGameMan`).

OAuth: no new scope. The app already uses MoveEquipDestinyItems for transfers, equips, locks and perk changes.

Discrepancies and open points (not documented by Bungie, so the app does not assume them):
- Which equipment buckets a slot stores beyond the subclass, weapons and armor (ghost, cosmetics). The read back
  requires the nine core pieces and compares any other saved instance with what was equipped.
- `plugItemHashes` positions are read as socket indexes (2166136261 = no plug); this matches DIM's reading but is not
  documented. Plug comparison is reported per item and never blocks an equip.
- Error codes for the loadout endpoints are not listed. The app maps the generic ones it knows (1671
  CannotPerformActionAtThisLocation, 1634 CharacterNotInTower, 1635 CharacterNotLoggedIn, throttles 31/35/36/37/51/54/
  56/57/1672, 1620/1623 not found) and shows anything else as Bungie's own message.
- Whether EquipLoadout pulls copies from the vault or another character is not documented. The review lists them
  ("The game may move or skip them") and offers Prepare equip; the read back shows what was equipped.
- Whether an empty slot keeps a name, icon or color is not documented. Allowed, labelled, verified by the read back.

## 3. Supported and unsupported

| Field | Shown | Written by the app |
|---|---|---|
| Slot number, name, icon, color | Yes (manifest) | Only Bungie's choices, through UpdateLoadoutIdentifiers or SnapshotLoadout |
| Subclass, weapons, armor (exact instances) | Yes, with where each copy is now | Only as "what is equipped" (SnapshotLoadout); Equip lets the game equip them |
| Subclass abilities, aspects, fragments, weapon perks, armor mods, cosmetics | In details when the plug definitions load (05A rules); plugs compared with the equipped copy | Never directly. Saved as they are on the equipped gear |
| Ghost, emblem, ship, sparrow | Counted, not drawn as slots | Never directly |
| Locked slots | Up to `loadoutCountPerCharacter` | Never |
| Artifact | Named when the read lists it. Whether 206 carries it, and whether Equip, Save or Clear changes its perk selection, is **not verified** (05L, Dec 2026): the page warns before each, and the read back reports the artifact perk selection as Unconfirmed, never Verified. An item the read cannot identify (missing or unplaced) is never called the artifact: it gets a generic uncertainty sentence and an "Unidentified items" Unconfirmed row | Never directly |

## 4. The page

- Strip (`#loGame`): per character, Bungie's slots in order, `.gslot[data-gslot]` (unchanged hook) with the color as
  background of the icon, name, item count, missing count and a status badge (Equipped, Equipped with other plugs,
  Needs transfer, Not equipped), the slot number, then `.glock` tiles for locked slots up to the manifest count. A footer
  says how many are unlocked. No 206 = the existing "did not share" message and no menu. Same class characters each
  show their own slots.
- Menu (`[data-gmenu]` → `#loGameMenu`, `[data-gact]`): Loadout details, Equip, Prepare equip, Edit name, icon and
  color, Save as D2 Roll Check build, Share / DIM export, Save current gear to slot (Overwrite with current gear on an
  occupied slot), Clear slot. Disabled items stay in the list with their reason (`aria-disabled`, `.gm-w`). Arrow keys
  move, Esc closes; on a phone it is a bottom sheet.
- Dialog (`#loGameAct`): setup (identifier picker with names `[data-lgname]`, icon grid `[data-lgicon]`, color
  swatches `[data-lgcolor]`, live preview `#lgPreview`, current values marked; snapshot overwrite tick `#lgOver` with the
  saved contents next to the current equipment `#lgCmp`; private backup `#lgBackup`), Review `#lgReview` (one read,
  nothing sent), review (issues, notes, the per item locations for Equip, the confirmation `#lgOk` naming the character
  and slot, Go `#lgGo`: Update loadout / Equip / Save to slot N / Clear slot N), run (`#lgStage`), report (`#lgReport`,
  Verified / Partly done / Failed / Unconfirmed / Changed since review / Not sent, per check rows, Review again `#lgAgain`).
- Prepare equip: opens the 05E Apply dialog (`#laPrep`) for the slot's own character only. Targets are the slot's
  copies in the vault or on another character (`GameLoadouts.prepareTargets`), with `equip: false`: the planner makes
  only vault and move steps, leaves a copy equipped on another character to you (never unequips it there), blocks a full
  slot (never moves other gear to make room), never pulls from the Postmaster, never moves a subclass, never substitutes
  a copy. After a complete run, `#laEquipGl` opens the reviewed Equip for that slot.
- Save to an in-game slot after Apply (`#laSnap` in the Apply report): only when the apply finished everything it
  was asked (no failed, unconfirmed, blocked, manual or not tried step); otherwise the button explains why. It opens the
  snapshot dialog with a slot picker (`#lgSlot`) and the copies the apply equipped as `expect`: the review refuses the
  snapshot when any of them is no longer equipped, and says that fields the app could not apply are not guaranteed.

## 5. Safeguards

- Opt-in per Destiny account, off by default: localStorage `gameLoadouts = {v: 1, owners: {owner: 1}}`, written only
  by `#gameLoOn` (with a confirmation). `applyPerks` and `applyLoadouts` never enable it; an old or malformed value reads
  as off; signed out it cannot be on. Checked by the menu, the dialog, before the run, inside the write call.
  Prepare equip also needs Apply loadouts (it uses that engine).
- Review bound to the exact target: owner, membership type, character id (string), slot index, the slot fingerprint
  (identifiers, every instance id and plug), what the character has equipped (snapshot and equip), where each slot
  item is (equip), the requested identifiers and the expected copies. `GameLoadouts.review` refuses a partial read, a
  read without 206, an unknown character, a locked or absent slot, identifiers that are not Bungie's choices (or when
  the choices could not be read), a no-op identifier change, an occupied slot without the overwrite tick, an empty slot
  to equip or clear, an apply whose copies are not equipped.
- Fresh preflight: right before the write the slot and character are read again and the review rebuilt; any
  difference (signature) sends nothing and shows the new review for a new confirmation. A review over 5 minutes old is
  refused. The context is checked twice (opt-in, sign-in with at least 5 minutes left, account ticket and owner).
- One write per confirmed operation: `bungieAction(path, body, {timeout: 20000, once: true})` (`glWrite`). Sent once, 20 s
  bound. In `once` mode a timeout, a failed connection or an unreadable answer is never resent (the error carries
  `e.ambiguous` and the caller reads back); only an answer with an explicit throttle code (31, 35, 36, 37, 51, 54,
  56, 57, 1672) is tried again, at most 3 times and never when Bungie asks for more than 10 s. A message that only says
  "try again" without such a code is not retried. Error 38 (`ExternalServiceUnknown`) is not a throttle: no caller
  resends a write answered with it, and it carries `e.ambiguous`, so only the read back can confirm the change. The
  code is checked before any handler that matches on wording, and again on the fallback's answer.
- Open risks outside `once` mode (item moves, locks, equips, Postmaster pulls), left for an owner decision
  ([PR 90](https://github.com/vleejr-lgtm/d2-roll-check/pull/90)); neither applies to a 38 answer:
  - Network retry: after a failed connection ("Could not download") the same write is sent a second time with a plain
    body. If the first request reached Bungie, it is replayed; for a stack this could move more than was asked.
  - Message retry: an answer whose message matches "thrott", "too many", "too quickly" or "try again" is sent again up
    to 3 times whatever its code, so an error that is not a throttle can be replayed.
- Read back decides: up to three reads (0, 1.5 s, 3 s). Verified only when the slot shows what was asked (and, for
  identifiers, the gear unchanged; for equip, every still owned copy equipped with the saved plugs) and no other slot of
  the character changed. Partly done, Failed, Unconfirmed are reported separately. Never resent, never retried on its
  own: Review again is a new read and a new confirmation.
- Concurrency: one change per account in this tab (`GameLoadouts.busy`) and across tabs, shared with Apply loadouts
  (Web Lock `d2rc-apply:<owner>`, `ifAvailable`). A double click cannot send twice.
- Account isolation: every read carries the account ticket; an account reset closes the dialog and the menu.
- Never: dismantle, lock or unlock, purchase, materials, crafting, enhancement, Postmaster pulls, moving gear to make
  room, unequipping on another character, clearing or overwriting a slot as a side effect (import, cleanup, prepare,
  apply never touch slots), writing anything from a page load, a refresh, the public shared build view, an import, a
  background job or a test.

## 6. Protection

- In-game slots keep protecting their copies through the shared resolver (`WeaponEval.loadoutIds`, component 206 of each
  read). After a verified change the page reads once, so My Weapons, Vault, Characters, Armor Triage, Postmaster,
  Activity and DIM Export see the new slot contents on their next read; private builds, archived builds, imported
  templates and other slots are independent and unchanged.
- No release on an unconfirmed overwrite or clear: the copies the slot held are kept in localStorage `gameLoHold`
  (`{v: 1, owners: {owner: {holds: [{at, cid, index, fp, ids}]}}}`, instance ids only) and `Loadouts.protectedSet` adds
  them on every page (reason "In-game slot change not confirmed yet"), even when the build mirror is unreadable. The
  read right after the change keeps the hold; the next complete read of that slot settles it (component 206 is then the
  truth). At most 7 days.
- Missing, stale or partial 206 data is unknown, never "not in a loadout": no cleanup candidate, no junk tag, Armor bulk
  unlock refuses (unchanged 05A / PR #61 / #62 rules). User tags and locks are never changed.
- A private backup (`#lgBackup`) is a normal D2 Roll Check build (tag `In-game backup`): it protects its exact copies until
  you delete it.

## 7. Backups and restore limits

Backups are private builds in this browser, not an in-game rollback. Bringing a slot back means equipping that gear
(Apply the backup build, which only moves and equips exact copies you still own) and saving it again (Save to an in-game
slot after a complete apply). Gear you no longer own, perks or mods that are no longer selectable for free, subclass
setup and cosmetics may not come back exactly. Nothing is restored or retried on its own.

## 8. Operations

`core.js opsClass` names each endpoint (`action:UpdateLoadoutIdentifiers`, `action:SnapshotLoadout`,
`action:EquipLoadout`, `action:ClearLoadout`), so latency, errors, timeouts, throttles and retries show per endpoint in
Settings, Developer diagnostics, This browser. `opsGameLo` counts slot changes sent, verified, failed, partly done and
unconfirmed (numbers only, `#opsGameLo`). The sanitized run summary goes to `loApplyLog` (slot number, operation,
outcome; no account, character or item ids, no loadout content). The slot change counts are in the browser report (Copy report).

## 9. 05F follow-up: same class character switch (optimizer)

`optimizerview.js`: every result records the character whose equipped gear and fragments the search used
(`O.resultChar`). A search that ends after the selected character of the same class changed is dropped (and searched
again when Auto optimize is on); a character tab click cancels a search in flight (`OptView.charChanged`); `fresh()` and
`resultCheck` treat a result for another character as out of date ("Another character is selected since this result"),
so it says Review plan instead of Apply, and the toolbar shows `#opStaleChar`. All 05F behavior (handle-only drag,
slider responsiveness, edge auto-scroll, stat icons, responsive layout, Clear all, Reset defaults, Auto optimize, kept
imported mods, Original build comparison, safe save) is unchanged.

## 10. Tests

- `tests/gamelo_tests.js`: opt-in, constants, identifier validation, 206 reading (string ids, precision loss, empty vs
  locked vs unknown), slot states and equipped match (plugs differ, no socket data, same class), review binding and
  refusals, request bodies, the executor for each operation (verified, stale, old review, refused, account switch and
  token between read and write, double run, blocked, failed read, throttle, activity refusal, timeout landed and not
  landed, cached answers, read back impossible, other slot changed, partial snapshot, incomplete apply, overwrite, equip
  partial and plug mismatch, clear), protection hold and the `loadouts.js` merge, Prepare equip targets through
  `ApplyLoadout.plan` (transfers only, donor manual, no room blocked, Postmaster and subclass never moved), sanitized
  summary.
- `tests/e2e_game_loadouts.py`: see its docstring. Screenshots `docs/screenshots/05g/`.

## 11. Known limitations

- Not validated against a live account. Fixture behavior follows the documented contract; the undocumented points in
  section 2 need the live checklist below.
- EquipLoadout behavior with copies in the vault or Postmaster is the game's; the app reports what the read back shows.
- Pre-merge review (Nov 30): the 05E Apply path, Prepare equip included, now sends its writes with `once` too (see
  section 13). Callers outside Loadouts (the Apply god perks panel, page Pull / Vault / Lock, the Postmaster) keep the
  older `bungieAction` behavior (one plain body resend after a failed connection, retries on "try again" messages).
  They are not part of 05G; a follow-up can switch them to `once` where a read back follows.
- The operations monitor does not read the slot change counts from the report (section 8).
- Identifier choices come from the manifest; if Bungie ever restricts some choices per account, the app would only learn
  it from the read back.

## 12. Manual signed-in production validation checklist (owner, after approval to deploy)

1. Settings, General: In-game loadout editing is unchecked for your account. Loadouts shows the strip read only; the
   menu explains every disabled action. Compare names, icons, colors, slot numbers and locked slots with the game.
2. In orbit, turn it on. On an empty or disposable slot: Edit name, icon and color, change only the color; confirm
   in game that only the color changed and the report says Verified.
3. Save current gear to that empty slot; check it in game (subclass setup, weapons, armor, mods, cosmetics).
4. Equip it from another set of gear; check the report and the game.
5. Only then, on a slot you have backed up (Back up this slot first): Overwrite with current gear, check; then Clear
   a disposable slot, check that your items are all still there and the backup build lists them.
6. Prepare equip with one item in the vault (needs Apply loadouts on): only that item moves; nothing is equipped.
7. Try Equip during an activity: expect Failed with the orbit explanation and nothing resent.
8. Turn the setting off again. Report any Unconfirmed, Partly done or mismatch with the sanitized summary.
Do not claim DIM or in-game parity until these pass.

## 13. Pre-merge review (Nov 30)

Found and corrected, each with regression checks:
- Shared retry behavior (`core.js bungieAction`): after a failed connection it resent the same write once with a plain
  body, and it retried any error whose message said "try again". For a write that may have reached Bungie, that is an
  automatic replay. Correction: an opt-in `once` mode (no plain body resend, retries only for explicit throttle codes,
  `e.ambiguous` on a timeout, failed connection or unreadable answer). Used by every Loadouts write: the 05E Apply
  executor (transfers, equips, perks, mods, Prepare equip) and the in-game slot operations. Other pages are unchanged.
- An unreadable answer (gateway page, HTTP status without JSON) was classified as a refusal. Now `e.ambiguous`: both
  executors read back fully and report Unconfirmed (never Failed, never resent) unless the read back shows the change.
  A run that cannot be verified stops; Review the rest is a fresh plan and a new confirmation.
- Optimizer: the cached result check (`checkOf`, used for the Apply / Review plan button on each result) did not include
  the character, so after a same class switch a cached ok could survive. The key now includes it.
- The flaky template privacy check now walks every value at any depth (stronger than the original substring check),
  exempting only the template's own random id.
- Export privacy is now also checked on the DIM link itself and on the decoded share link of a slot.

Tests: `applylo_tests.js` (81), `gamelo_tests.js` (109), `e2e_game_loadouts.py` (see its docstring). Page tests run on
Chromium (Playwright 1.63, `.github/workflows/tests.yml`).
