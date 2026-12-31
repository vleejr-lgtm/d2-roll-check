# What proves a change, and what lifts a hold

Approved by the owner on Dec 23 2026 as step 1 (draft pull request; not merged or deployed by this document). It replaces
the older rules in `cloud-write-phase1.md` where they differ. The effect on issue #175 is a separate proposal:
`05m-175-amendment-proposal.md`.

## Why

On staging, Autumn Wind and Better Devils were equipped in turn. Cards said **Verified** for equips that an old answer could
have shown just as well, and **Unconfirmed** for equips that had worked and were then replaced. The cause: a single item read
has no time from Bungie, and a profile answer can be newer than the last one seen and still be older than the change. When an
item goes A, B, A, the state before and the state after look the same. The same answers also lifted the hold on an item whose
last change had an unknown outcome.

## The rule for Verified

An answer proves a change only if all of these hold (`core.js` `reconcileTxns`, `inventory.js` evidence part):

1. It is the signed in account's own **complete** profile answer (vault, inventories, equipped items) **with Bungie's time**,
   asked for after Bungie accepted the change.
2. It is newer than the newest answer seen when the change was accepted, in any tab.
3. Right before the change was sent, the newest answer seen was complete, had a time, and **showed the item in a different
   state**. And no earlier change made through the app, that such an answer may not contain yet, could have put it there.

Point 3 is decided before the change is sent and kept on the card as `ev`:

| `ev` | Meaning | Can become Verified |
|---|---|---|
| `new` | the item was shown in a different state | yes |
| `repeat` | it was, or may have been, in this state already | no |
| `slot` | an in-game loadout was equipped in the last hour and may have moved it | no |
| `none` | nothing usable to compare with | no |

**Earlier changes** are remembered in the existing `invMint` record, also ones without a card (Make room, the Postmaster
panel, Apply Loadouts, equipping an in-game loadout), across tabs and pages. One is dropped when an answer proves it, when
Bungie refuses it, or after an hour. An in-game loadout equip stays the full hour, also after a refusal, because it can move
several items: locks can still be Verified, places cannot. If a change cannot be saved because the storage is full, nothing
is Verified for an hour. After a sign out or account switch with changes still open, no ids are kept, only a
time: nothing is Verified for up to an hour. Cards saved before this change are never Verified.

**Two tabs.** What one tab writes to `localStorage` can reach another late. So the same list is also kept in IndexedDB
(`evChg:<owner>`), with the time of the newest answer behind it, and each change is judged inside the transaction that takes
its write mark, against both copies: a tab that has not seen an answer that new proves nothing. An
in-game loadout equip takes no mark and is recorded in its own transaction. Proven and refused entries leave both copies;
sign out and account switch delete it. If the database cannot say, no item change is sent (as before), and after a
loadout equip nothing is Verified for an hour. No request and no server work is added.

This covers changes made through this app in this browser only. A change made in Destiny itself, in another app or on
another device is not in the list. Nor is a newer answer that only another tab has read and that proved nothing there.

## Holds are lifted only by Review

- No read lifts a hold, whatever it shows. This covers equips, locks, moves, Postmaster pulls, perks and mods.
- A full read of the same account, started after the outcome became unknown, **unlocks Review**. It does not have to show the
  change, and it also works when there was no earlier answer to compare with, so an item cannot get stuck.
- Review is the existing dialog. Allowing sends nothing. With several held items, one that can be reviewed comes first, and one
  the player keeps blocked goes to the end, so it cannot keep another out of reach.
- "Full" means the vault, inventories and equipped items are all in the answer.
- Unchanged: Bungie's own clear yes or no to the change itself still ends its hold. A change is sent once and never resent
  after an unknown outcome. The storage key, the account binding and the server's item check are the same.
- The notice names the item and where the last read shows it (several: the one Review opens next, and how many more). Review
  names the same copy, what was asked, when, and what this page knows about it. A copy the read does not show is said to be
  missing from it; no place is guessed and no id is shown.
- The held copy carries one mark on Vault, My Weapons, Characters and Armor Triage: a red no entry sign with the word Blocked and
  a solid red line (`core.js` `markHolds`). A change that only waits for Bungie keeps its dashed amber line. The mark goes by exact
  copy, or item and character for a stack, and follows a hold set or lifted in any tab without the list being drawn again.
  It is display only.

## Cards

| Label | When | Color |
|---|---|---|
| Sending | on its way | neutral |
| Accepted | Bungie accepted it; the text says what it waits for, or why it cannot be proven | neutral |
| Accepted, not shown yet | no newer answer showed it within 3 minutes | amber |
| Verified | proven by the rule above | green |
| Replaced | accepted, then an accepted change sent later to the same item, or a later equip in the slot | neutral |
| Outcome unknown | no clear answer, or the page was closed while sending | amber |
| Shown by Bungie | outcome unknown, and a newer answer shows the state. Not proof; the hold stays | neutral |
| Rejected, Could not send, Not sent, Partly done | as before | as before |

- A lock and a move of the same item no longer cancel each other's cards. A refused later change replaces nothing.
- Moving an item to where it already is now reads Not sent. It used to read Verified although nothing was sent.
- Cards from before the change that were still open read Not confirmed.
- An accepted change that repeats an earlier state says so. If a newer answer shows the state, it stays Accepted and does not
  turn into "not shown yet".

Differences from the approved wording: "It was in this state **recently**" instead of "moments ago", because it can be up to
an hour; one extra text for "no earlier answer to compare with"; the hold sentence is left out once the item was reviewed.

## Reads

The single item read after an equip or lock is gone. The follow up reads that exist already (5, 15, 30, 60, 120, 170
seconds, at most 6 in 3 minutes) take over. One full read is made right after an equip or lock only when no follow up would
start: with the display model off, or for an item whose slot is unknown. A move or a pull keeps its one full read. A change
that used to be verified by the item read now usually needs one or more full reads instead.

## What it still cannot do

- **Changes made outside this browser.** If the player changes an item to the wanted state and back in the game, DIM, or this
  app in another browser or device between the
  last answer and the app's own change, an answer from in between still counts. Closing this needs Bungie's time on the write
  answer (step B of the proposal, not approved). It no longer affects holds.
- **Bungie's own time.** The rule trusts that an answer with a later time does not hold older contents than one with an earlier
  time. If Bungie ever sends that, a card can be Verified wrongly and the browser cannot notice. Whether it happens is not
  known. It cannot lift a hold.
- **Who did it.** Verified says Bungie's inventory showed the change after it was asked for, not that this app did it.
- **Quick repeats stay Accepted.** Equip A, B, A within seconds: the last card is not Verified, also when it worked. Both items
  then stay unprovable in that slot for up to an hour, so alternating two weapons mostly shows Accepted and Replaced.
- **Stacks** (materials pulled from the Postmaster) are never Verified: a quantity proves nothing.
- **Full storage.** If not even the small marker for "nothing is proven" can be saved, other tabs and the next page do not know
  about the lost change. A card could then be Verified wrongly. It cannot lift a hold.
- **Two marks for one change.** The mark that keeps an item from being sent again is saved in localStorage and, since Dec 28 2026,
  in IndexedDB (`writeMark:`), taken under the item's Web Lock. On a very busy machine WebKit handed over the lock before the
  other tab saw the localStorage mark, and a change with an unknown outcome was sent twice (0 to 8 of 100 made up items in a
  test with 28 to 40 busy processes; never without them). With the database mark: none. If the database does not answer,
  nothing is sent.
- **Two tabs.** If another tab saw a newer answer, a change made here before the next read cannot be Verified. Two tabs that
  save at the same instant could lose one remembered change. `tests/e2e_two_tabs.py` (built cloud site, Chromium and WebKit):
  from 100 ms after the other tab's change none of 10 rounds per browser was Verified too early; 20 and 0 ms are measured and
  printed, not promised. Both tabs also save one list of cards, so now and then a card is saved over by the other tab: it
  is then missing, never wrongly Verified.
- **An answer more than an hour old** served by Bungie after the remembered changes are dropped would not be recognized.
- **Two equips at once.** If Bungie answers them in the other order, the cards are right, but the page can draw the first one as
  worn for up to 3 minutes. That is how the display already worked.
- **Not covered, same class:** the read back in Apply Loadouts, perk and mod changes (`applyloadout.js`, `applyplan.js`,
  `perkpanel.js`, `stream.js`, `armor.html`) still uses single item reads for its own report. Their holds do follow the new
  rule. The protection of copies in an overwritten in-game loadout slot (`gameLoHold`) is a different thing from a write hold
  and still ends with a complete read of that slot.

## Tests

| What | Where |
|---|---|
| V1 to V8 of the proposal, and H1 to H8 for Review only holds | `tests/e2e_verify_evidence.py` |
| Which copy is blocked: notice, Review and mark, among identical copies and across tabs | `tests/e2e_held_item.py` |
| The evidence rule by itself, with tabs, sign out and time limits | `tests/inventory_model_tests.js` |
| The same on the built cloud site with the app server | `tests/e2e_cloud_txn_reconcile.py`, `tests/repro/inventory_sync.py` |
