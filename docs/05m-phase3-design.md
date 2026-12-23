# 05M Phase 3: two step inventory operations (design proposal)

Status: **proposal only. Nothing is implemented or approved.** Written 2026-12-23 against `main` `037b7d2f`. No code,
test, database or configuration change is made by this document.

## 1. The rule this design follows

Bungie's observed state is the source of truth. **A previous successful write never authorizes the next step by
itself.** It may only make a check stricter (for example: only a read newer than that write counts).

For transfer and equip of an instanced copy the app server already reads that one item from Bungie before sending and
refuses when the answer disagrees (`actions.js` `preflight`). This design keeps that check as it is.

**Unknown outcomes are unchanged:** the item is held and the request is never sent again by the app. Only the existing
Review, or a read that shows the change, releases it.

**The check is narrower than the rule, today.** Recorded here as existing gaps, not changed by this design:

- it compares only which character holds the copy, never the bucket, so a Postmaster item and a carried item look
  the same. The move after a Postmaster pull can pass on a read that predates the pull;
- stacks skip the item check, and lock and unlock accept any place;
- a late read can also show an old place that happens to match the request. Bungie's own refusal is then the only
  guard, and its behavior is not established here.

## 2. Scope

Every step below is already awaited before the next is sent (`core.js` `pullSteps`, `character.html`, `index.html`
and `armor.html` `unequip`).

| Operation | Steps | Can step 2 be refused by a late read? |
|---|---|---|
| Character to character | to the Vault, then to the target | **yes** |
| Vault to equipped | move to the character, then equip | **yes** |
| Postmaster item to another character | pull, to the Vault, to the target (plus Make room) | **yes**, on the last leg |
| Unequip (the app pulls a replacement, then equips it) | move to the character, then equip | **yes**, same as Vault to equipped. Moving the unequipped item afterwards is not refused: the check ignores equipped state |
| Make room, then the requested move | move another item away, then move | no: the steps are different copies |
| Postmaster to the Vault | pull, then move | no: the check ignores buckets (section 1) |

Bulk Pull calls the same `pullTo`, so a waiting step must be something each caller opts into; bulk runs keep stopping
as they do today.

Not in scope: Apply Loadouts and in-game loadout slots (their own reviewed runs), perk and mod changes, server speed
work, dependency updates.

When Bungie's reads are current, step 2 passes and nothing here applies. With a late read it is refused with
`item_moved` (or `item_not_found`), nothing is sent, and the item stays where step 1 put it.

## 3. A consequence for the five expected failures

`tests/repro/inventory_sync.py` P3-1 to P3-5 require step 2 to be **sent while every Bungie read still shows the
starting place**, and then to be shown as done. Under the rule in section 1 that cannot happen: the only thing that
could justify sending is the app's own memory of step 1.

So these five cannot pass as written without one of:

- relying on the earlier write (ruled out), or
- dropping or loosening the server's item check and relying on Bungie to reject a wrong place (a weaker safeguard;
  Bungie's behavior there is not established in this repository).

**The five tests and their expected failure stay unchanged until revised acceptance criteria are explicitly
approved.**

### Proposed revised acceptance criteria (not approved)

| Replaces | Criterion |
|---|---|
| (today, unchanged) | With current reads both steps are sent one after the other, with no added request |
| P3-1 | Character to character with a late item read: step 1 is sent once; step 2 is submitted once, the app server refuses it, nothing reaches Bungie, and the operation is Waiting. Nothing further is submitted without a press |
| P3-2 | After an eligible answer (section 4 step 4) shows the copy in the Vault, Continue appears; with the item read current, one press sends step 2 once and the copy is shown on the target, even while later reads do not show step 2 yet |
| P3-3 | After step 2 is accepted, a half way answer does not draw the copy back in the Vault (within the Phase 1 limit) and sends nothing |
| P3-4 | Vault to equipped with a late item read: the move is sent once; the equip is refused with nothing sent, and the operation is Waiting |
| P3-5 | After Bungie shows the copy on the character, with the item read current, one press sends the equip once and the copy is shown equipped, even while later reads do not show the equip yet |

## 4. Proposed design: a waiting second step

No change to the server check, no database change, no new server route. **It does need a browser change in
`cloud/cloudmode.js`**, which today turns every not sent 409 into the same error and drops the code and `itemRead`.

1. Step 1 and step 2 are sent as today.
2. If step 2 is refused **and known not sent** (`sent: false`, `item_moved` or `item_not_found`, item read
   `answered` or `not_found`), the operation becomes **Waiting**: "Moved to the Vault. Bungie has not shown it there
   yet." The plan (copy, target, the account binding of the first click, what was known before step 1) is held in the
   tab's memory only.
3. The app watches the profile reads it already makes. It reads the **raw** answers, never the Phase 1 display
   overlay. No new polling.
4. **Continue** is offered only for an answer that is all of: the signed in account's own full read; newer than the
   newest Bungie mint time seen before step 1 (`minted > baseline`; with no baseline, never offered); showing the
   copy at the intermediate place; and only if the copy had not been at that place recently (the Phase 1 entry's `was`
   list), since an older answer could show it there again. With no Phase 1 entry (`invModel` off, or the slot unknown)
   Continue is never offered. Client clocks are not compared with Bungie's. **Cost of this rule:** Vault to a
   character, then on to another within about 3 minutes, never gets Continue, because the Vault is a recent place.
5. **This observation only enables the button. It does not authorize the write.** The player presses it, and step 2
   goes through the whole existing path, the server's own item check included, with the first click's binding. As today,
   a full target slot means a Make room move first.
6. Continue can be refused again. Nothing is sent. The follow up reads stop once the intermediate place has been
   shown, so after a second refusal usually **only the player's own refresh** brings a newer answer. The card says so.
7. The plan ends after 3 minutes, on sign out, account switch, page close, changes turned off, a newer operation on
   that copy (also from another tab), or an eligible newer answer showing the copy at a **third** place. A newer
   operation means a newer card **or** a newer Phase 1 entry, since some moves make no card (the Postmaster panel,
   Make room, Apply); the operation's own equip card does not count. Seen at the target, the operation is done. The
   starting place does not end it (that is what a late read shows), nor does a copy missing from one answer. The card
   then says where step 1 left the item. It is never resumed.

Because the follow up reads are capped at 6 in 3 minutes, shared by all tabs and operations, and skipped in hidden
tabs, Continue may not appear without a manual refresh.

### Alternative for step 5 (needs its own approval)

Send step 2 automatically, **once**, when the same observation arrives. The authorization is identical (the server's
item check), but it is an automatic second submission, which the app has avoided so far. Recommendation: start with
Continue, and decide from live evidence.

## 5. Outcomes

| Step 1 | Step 2 | Card | Item | Next |
|---|---|---|---|---|
| refused or not sent | not attempted | Rejected or Not sent | unchanged | player may repeat |
| unknown | **never attempted** | Unconfirmed | held (existing rules) | refresh, then Review |
| accepted | accepted | accepted, then Verified from a read | target | none |
| accepted | refused by the app, not sent, late read | **Waiting** (new) | intermediate | Continue, or leave it |
| accepted | refused by the app, other reason | Partly done, with the reason | intermediate | ordinary buttons |
| accepted | refused by Bungie (for example no room) | Partly done, with Bungie's answer | intermediate | ordinary buttons |
| accepted | unknown | **Unconfirmed** (as today, so a later read can still verify it) | held | refresh, then Review |
| Make room accepted | requested move refused | the requested item's card, with the reason; the other item has moved | requested item unchanged, another moved | ordinary buttons |
| Make room accepted | requested move unknown | **Unconfirmed**; the other item has moved | requested item **held** | refresh, then Review |
| Make room unknown | **requested move never sent** | Unconfirmed | the other item **held** | refresh, then Review |

Vault to equipped uses **two cards** today: the equip card supersedes the move card and ends "Not sent". A waiting step
needs one card for the operation, or the move card left standing.

**Recovery** never needs a special action: after a partial operation the item is in a real place and the normal Move
and Equip buttons work on it (the grid may still be drawn from the Phase 1 overlay for up to 3 minutes). A held item
uses the existing Review. Nothing is moved back automatically.

If the tab closes while Waiting, the plan is lost. The saved Activity card must then read Partly done, not Waiting.

## 6. Database

**None.**

A server held transaction (`05m-inventory-reliability-proposal.md` section 11) is **not proposed**. Its location rule
accepted a place the transaction itself had moved the item from (`was`), which section 1 rules out. Without that rule
a transaction does not make a late step 2 pass. It would still give one order across devices and a record that
survives a closed tab. If the owner wants those, it needs migration `0004`, a line in `ops/post-restore.sql`, a
retention period and about two or three more row writes per operation, and its own review.

## 7. Cloudflare free tier

| Limit (`capacity-and-cost.md`) | Staging, 24 h to 2026-12-23 | Effect of this design |
|---|---|---|
| D1 rows written 100,000 a day | 907 | the refused attempt happens today already; each Continue adds about 4 writes |
| D1 rows read 5 million a day | 20,783 | each Continue about 6 statements that read |
| D1 storage 500 MB | 0.39 MB | nothing stored |
| Worker requests 100,000 a day | not read | each Continue, its verification read and any restarted follow up reads; no polling |
| Subrequests 50 per request | | unchanged |
| **CPU 10 ms per request** | **not read** | no new processing per request |

Staging figures are from `wrangler d1 info` and are one owner's use, not a load forecast.

**CPU is the open question.** The only figures are local, not Cloudflare's billed CPU: 7.8 ms for a live change
(`worker-cpu.md`), and for a refused transfer as it is today (no profile read) a p99 of 13 to 20 ms
(`05m-phase2-plan.md` section 0), above the project's bar of p99 under 8 ms. A request that runs out of CPU gets no
readable answer, which the page treats as unknown and holds the item. **No added Worker processing should be
proposed, and this design should not be approved for implementation, before the staging CPU percentiles and error
1102 count are read from the Cloudflare dashboard.**

## 8. Evidence to get first (owner, staging, no code)

1. Worker `d2rc-app-staging` metrics from the Cloudflare dashboard: CPU time p50, p90, p99 and errors (exceeded
   resources), last 7 days. The owner will obtain these.
2. One character to character move and one Vault to equipped, on the current build. Never run live. They show whether
   step 2 is refused in practice and how long Bungie takes to show step 1. A refused move leaves the item in the Vault;
   a refused equip leaves it on the character, not equipped. Use items that do not matter for the next game session.

If step 2 is rarely refused, the smaller change (wording: "it is in the Vault, try again in a moment") may be enough.

## 9. Tests to add with an implementation

- Late item read: step 2 refused, Waiting, no further request without a press.
- Continue appears only under section 4 step 4: not from the overlay, an answer at or before the baseline, a place the
  copy was at before, another account or a public read.
- One press starts one change (the existing throttle resends of up to 3 still apply, and a full target slot adds its
  Make room move); a second refusal sends nothing more, and no press means no request.
- A late read showing the starting place, or missing the copy, does not end the plan; a third place does.
- Bulk runs and callers that did not opt in behave as today.
- Step 1 unknown: step 2 never sent. Step 2 unknown: held, never resent.
- The plan is dropped on account switch, sign out, consent off, expiry, a newer action, and reload.
- Make room and Postmaster runs stop as they do today.
- No added request or database statement when Bungie's reads are current.

## 10. Decisions for the owner

1. Accept section 3: the five Phase 3 checks cannot pass as written under the rule of section 1, and approve or change
   the revised criteria.
2. Continue button (recommended) or one automatic second attempt.
3. Whether cross device order and recovery are wanted enough for a database migration (recommended: no).
4. Run the two checks of section 8 before any approval to implement.
