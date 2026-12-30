# Prompt 06: Universal Equipment Management, updated requirements (owner finding G)

Requirements only. `WRITES_ENABLED` stays `false`; nothing here authorizes a live Bungie mutation, a new OAuth scope or background write infrastructure. Coordinate with 05L (subclass, armor energy and loadout logic). The owner's DIM comparison screenshots were not available to me as readable files in this session (only their text description reached me), so the DIM parity items below come from the written findings and DIM's documented behaviour; the owner should confirm them against the screenshots at review.

## 1. One editor, every surface
One shared item editor component (the 05J item panel frame: persistent header, bounded height, internal scroll, accessible close) used by My Weapons, Vault, Characters, Armor Triage, Loadouts and the Studio. Surfaces differ only in the actions they offer, never in layout. Weapon and armor have one section order: identity and tier, stats, perks or intrinsic, mods, cosmetics, actions.

## 2. Perk choices come from the exact owned instance
- Choices = Bungie's per instance data (item components 305 sockets and 310 reusable plugs for that `itemInstanceId`), never every perk in the manifest.
- Two groups, always labelled: **Available now on this copy** (in the instance's reusable plugs, `canInsert` true) and **Possible rolls of this weapon** (manifest plug sets, shown for planning only, not selectable on this copy). Crafted and enhanced weapons follow their own rules (enhanced traits from crafting, not sockets).
- Free, selectable, reversible plugs only for writes (existing `ApplyPlan.plugCheck`).

## 3. Mods, shaders, ornaments
Compatibility from definitions (plug category, socket type whitelist, armor slot / class, energy type or Armor 3.0 rules from `modrules.js`) plus the account's unlocks (plug sets from component 305 and collectibles). Unknown = shown as unverified, never assumed available. Material costs and energy are shown and need the existing confirmation.

## 4. Subclass management
Display, and plan (draft only): super, class and movement abilities, melee, grenade, aspects, fragments, and Prismatic transcendence options where Bungie exposes them. Counts and fragment slots follow aspect fragment capacity (`studio.js`). Unlock evidence rules as in the Studio (never inferred from a definition). Transcendence: **unverified** whether the public API can grant or toggle it; it is displayed only if Bungie's profile data shows it, never applied.

## 5. Select, Review, Apply, Verify
Selecting changes only a local draft. Review shows the exact operations, the account, character and item instance each is bound to, costs and what could fail. Apply sends one operation at a time after a confirmation. Verify reads authoritative state (profile read and item read) and reports only what Bungie shows; an unconfirmed operation is "Unconfirmed", never "Applied". No live mutation on a selection, a hover or a page load.

## 6. Secure background operation design (design only, not authorized)
Operation queue in memory plus a journal in IndexedDB: operation id, type, account owner, membership, character id, item instance id, expected before state, planned after state, status (queued, sent, verified, failed, cancelled, unconfirmed). Rules: bound to the signed-in account and re-checked before every step (existing `actBind`); a fresh read and signature check before each send; one in flight at a time with Bungie throttle limits respected (`bungieAction`, `ACTION_RETRY`, never resend a timed out write); progress shown per operation; partial failure stops the run and reports which operations were sent, which were not and which are unconfirmed; the user can cancel unsent operations at any time (sent ones are not rolled back automatically, a restore is a new reviewed plan); the server never holds a Bungie token (cloud mode refuses live changes today); no automatic retries after an ambiguous result. A closed tab stops the run; resuming needs a new review.

## 7. Verified Bungie API support (to confirm before implementation)
I could not fetch the live API documentation in this environment, so this is the project's existing, tested knowledge plus what must still be verified.

| Operation | Support | Status |
|---|---|---|
| Move between vault and character, equip, lock | `TransferItem`, `EquipItem(s)`, `SetLockState` | in use today (05E, Allow In-Game Changes) |
| Change a weapon perk to an owned alternative | `InsertSocketPlugFree` for free, reversible plugs | in use today (Apply god perks); orbit, social space or offline only |
| Insert an armor mod, cosmetic shader or ornament | `InsertSocketPlugFree` (free) or `InsertSocketPlug` (material cost) | free path in use; the cost path and cosmetics need verification per socket type |
| Subclass aspects, fragments, abilities | socket plugs on the subclass item (DIM does this) | **verify** insertion rules, fragment capacity ordering and activity restrictions |
| In-game loadout slots | `EquipLoadout`, `SnapshotLoadout`, `ClearLoadout`, `UpdateLoadoutIdentifiers` | implemented behind opt in (05G) |
| Armor energy upgrade | Armor 3.0 has no energy upgrade steps; legacy armor via `InsertSocketPlug` with costs | **verify** which pieces still use it (05L) |
| Prismatic transcendence | no known endpoint | **unsupported until verified**; display only |
| Artifact perks | no endpoint (05H finding) | unsupported, plan only |
| Weapon crafting and enhancing | in game only | unsupported |
### 7a. Read in Bungie's published material and in DIM's code (Dec 29 2026, nothing sent)

Sources: [Bungie's API specification and readme](https://github.com/Bungie-net/api), [DIM's source](https://github.com/DestinyItemManager/DIM). This replaces the table above where they differ.

- **Subclass aspects and fragments:** supported through `InsertSocketPlugFree` (Bungie staff). DIM also changes abilities and supers that way, sets aspects before fragments and uses only as many fragment sockets as the aspects give.
- **Artifact perks:** the finding "no endpoint, plan only" is doubtful. DIM equips artifacts and sets their perks through the free call. To verify with a real test before anything is promised.
- **`InsertSocketPlug` (material costs):** not available to other apps in practice. It needs a separate permission and an approval in Bungie's own app. So no mods with costs, masterworking or old armor energy.
- **Free call:** a plug without insertion materials that does not replace one with a cost. Weapon mods are excluded. Bungie publishes two block lists in its core settings (plugs and socket types); the check before a change should use them. A shader that cannot be had again can still be overwritten: warn first. Enhanced perks may be refused (error 1663).
- **Where:** perk, mod, subclass and equip changes work in a social space, in orbit or offline. `EquipItems` answers item by item, so a part can fail. Bungie asks for one write after the other (about 0.1 s apart for moves, 0.5 s for sockets, 1 s for loadout slots).
- **No operation:** crafting, enhancing, dismantling. Prismatic Transcendence: nothing found.

Anything marked verify needs a read of Bungie's published API docs and a test on a throwaway item before it is promised. Unsupported operations are labelled "Not available through Bungie's API" in the UI, never hidden or faked.

## 8. Acceptance
Shared editor tests on every surface (no per-page copy), per instance perk list test with a fixture where manifest and instance differ, compatibility and unlock tests, a Select / Review / Apply / Verify state machine test (no write on selection), journal and cancellation tests with a fake Bungie (partial failure, timeout, throttle), account switch mid run, and the existing no-live-mutation rule for every test.

## 9. Replacement player authorization controls (recorded Dec 2 2026, owner decision)
The Settings page no longer has an Equipment Management section or an Allow In-Game Changes box. Today's behaviour is unchanged: the per account `gameChanges` record (default on for a new account, per the Dec 1 decision; an existing record keeps its value), the three switches it drives, the dispatch guard, account binding, confirmations and the server side restriction (staging: no writes at all). Removing the box did not enable anything. With the box gone a player has no off switch in the UI, so Prompt 06 must provide the replacement before any new write surface ships:
- **Per operation consent where the action happens** (equip, move, perk change, mod, loadout apply): the reviewed plan names the character and items, one explicit confirmation per run, never remembered across sessions; no hidden global "on".
- **One read only mode a player can choose**, shown in the account menu or on the equipment surface itself (not a Settings page of developer terms): while on, every write control is off and says why; it is per account and survives sign out. Recommendation: new accounts default to read only until the player enables changes from that control (needs owner approval because it reverses the Dec 1 default).
- **Server side restriction stays authoritative**: staging and any deployment with `WRITES_ENABLED` off show "In-game changes are disabled" and never offer a mutation.
- **Account binding and re-authorization**: a write needs a live sign in for the same Bungie account; after sign out or an account switch the controls are off until the player signs in again.
- Same wording on every surface (shared editor), covered by the shared editor tests in section 8.

### 9a. Binding requirement (owner, Dec 3 2026): resolve before production writes are enabled
- **New accounts default to read only.** This replaces the Dec 1 default (on) for every new account; existing per account records are not changed silently (a migration plan needs its own review).
- **An accessible player write authorization off switch** exists on the equipment surfaces and the account menu: keyboard reachable, labelled in plain words, visible state ("In-game changes: Off / On"), one control to turn every write off immediately, per account, surviving sign out. Turning it on needs an explicit confirmation naming what becomes possible.
- **Gate:** production writes (`WRITES_ENABLED` in the app worker, and the browser side switches) stay off until both items above are built, tested (including keyboard and screen reader checks) and approved. Staging stays write disabled.
- **Built (Dec 29 2026, waiting for review):** both items, as one switch in the account menu and on the five equipment pages. New accounts are read only, existing records keep their value. Turning on asks and needs the server's confirmation; turning off counts at once in every tab, also when the server cannot be reached. `CLAUDE.md`, "The switch for in-game changes"; `tests/e2e_write_switch.py`.
- Until then the legacy rating method stays collapsed under Advanced in Weapon Recommendations (owner decision, Dec 3 2026).

## 8. Added by the 05L mutation audit
- Two direct actions do not yet follow Select, Preview, Apply, Verify: a drop onto an equipped tile on Characters (moves and equips in one gesture) and `unequip` (swaps in another copy). Milestone 06 moves both behind the shared preview and a read back.
- Universal subclass editor: one editor for every surface (Loadouts, Characters, roll card) with the same grouping as the Studio (super, abilities, aspects, fragments, Prismatic Transcendence), reviewed before any write; direct subclass switching is not offered today (Loadouts Apply is the reviewed path).
