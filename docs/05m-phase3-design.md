# 05M Phase 3: two step inventory operations (design proposal)

Status: **proposal only. Nothing is implemented or approved.** Written 2026-12-23 against `main` `037b7d2f` and
recorded by PR #186; live evidence added the same day (section 8). No code, test, database or configuration change is
made by this document.

## 1. The rule this design follows

Bungie's observed state is the source of truth. **A previous successful write never authorizes the next step by
itself.** It may only make a check stricter (for example: only a read newer than that write counts).

For transfer and equip of an instanced copy the app server already reads that one item from Bungie before sending and
refuses when the answer disagrees (`actions.js` `preflight`). This design keeps that check as it is.

**Unknown outcomes are unchanged:** the item is held and the request is never sent again by the app. Only the existing
Review, or a read that shows the change, releases it.

**Throttling is unchanged.** One press is one operation started by the player. Inside it, a write is sent again only
when Bungie itself answers with a known throttle code (`core.js` `ACTION_RETRY`: refused, not run), at most 3 times,
each with a new operation id, and not when Bungie asks for a long wait. Those are bounded transport attempts of the same
press. Never after an unknown outcome (no answer, an unreadable or contradictory answer, a code that does not say what
happened), and never after the app server's own item check refusal.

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
`item_moved` (or `item_not_found`) and step 2 sends nothing. Step 1 was accepted by Bungie.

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
| P3-5 | After Bungie shows the copy carried on the character (not equipped), with the item read current, one press sends the equip once and the copy is shown equipped, even while later reads do not show the equip yet |

## 4. Proposed design: a waiting second step

No change to the server check, no database change, no new server route. **It does need a browser change in
`cloud/cloudmode.js`**, which today turns every not sent 409 into the same error and drops the code and `itemRead`.

1. Step 1 and step 2 are sent as today.
2. **Waiting is entered only when the page's existing classification has already decided that nothing was sent**
   (`cloudmode.js` `nothingSent`), never from the raw fields of an answer. All of these: HTTP 409; the answer reports
   **no `outcome`**; `sent: false`; not `duplicate_operation`; code `item_moved` or `item_not_found`; `itemRead`
   `answered` or `not_found`. A `sent: false` that comes with any `outcome`, or any answer the classification treats as
   unknown, stays unknown: held, never Waiting, never offered again. The code and `itemRead` are passed on only from
   that not sent path.
3. The card says what is known: "Bungie accepted the move to the Vault. Its item check does not show it there yet, so
   the last step was not sent." If Bungie had first refused step 2 for too many requests and the resend then met the item
   check, step 2 did reach Bungie once: the card keeps today's wording (`core.js` `writeAttempts`: Bungie refused it once
   and it was not sent again) and must not say it was not sent. The plan (copy, target, the account binding of the first press, what was known before
   step 1) is held in the tab's memory only. The app watches the profile reads it already makes, reading the **raw**
   answers, never the Phase 1 display overlay. No new polling.
4. **Continue** is offered only for an answer that is all of: the signed in account's own full read; newer than the
   newest Bungie mint time seen before step 1 (`minted > baseline`; with no baseline, never offered); showing the
   copy at the intermediate place; and only if the copy had not been at that place recently (the Phase 1 entry's `was`
   list), since an older answer could show it there again. With no Phase 1 entry (`invModel` off, or the slot unknown)
   Continue is never offered. Client clocks are not compared with Bungie's.
5. **This observation only enables the button. It does not authorize the write.** The player presses it, and step 2
   goes through the whole existing path, the server's own item check included, with the first press's binding. As today,
   a full target slot means a Make room move first.
6. **The press is checked again before anything leaves.** At the press, and again immediately before each write it
   sends (also after a Make room move or a definition lookup): the plan is still live; same account, changes still on;
   the newest of the account's own full reads that are newer than the baseline still shows the copy at the intermediate
   place; no newer operation on the copy. A newer such read showing it anywhere else (the starting place included) or
   not at all withdraws Continue until a still newer one shows it there again. If a check fails, nothing further is
   sent and the card says why. A browser check
   cannot close the gap between checking and sending; **the server's item check stays mandatory** and unchanged.
7. Continue can be refused again. Step 2 is then not sent, though a Make room move made for that press may already
   have been. The follow up reads stop once the intermediate place has been
   shown, so after a second refusal usually **only the player's own refresh** brings a newer answer. The card says so.

### Carried and equipped are different places

For Vault to equipped the intermediate and the target are the same character. They are told apart the way the app
already records places (`inventory.js` `places`): carried on a character, equipped on it, or in its Postmaster.

| Operation | Intermediate | Target |
|---|---|---|
| Character to character | in the Vault | on the target character |
| Vault to equipped, unequip's replacement | **carried** on the character, not equipped | **equipped** on that character |

Carried is never completion of an equip. A "third place" is one that is neither the intermediate nor the target (the
starting place is treated as a possible late read).

### When the plan ends

After 3 minutes, on sign out, account switch, page close, changes turned off, a newer operation on that copy (also
from another tab), or one of the account's own full reads newer than the baseline showing the copy at a third place. A newer operation means a newer card
**or** a newer Phase 1 entry, since some moves make no card (the Postmaster panel, Make room, Apply); the operation's
own equip card does not count. The starting place does not end it, nor does a copy missing from one answer. It is never
resumed.

**Ending a plan says what was accepted, not where the item is.** For example: "Bungie accepted the move to the Vault.
The last step was not sent." The item's current place is whatever a read shows.

**A target seen is not a step done.** If one of the account's own full reads newer than the baseline shows the copy at
the target while step 2 was never sent
(done in another app, for example), the plan ends and nothing is sent. The card says the item is there now and that
this app did not send the last step. It is not marked Verified as this operation, and no write is confirmed or counted.

### When Continue is never offered

The recent place rule of step 4 blocks it, for example, for **Vault to character A, then A to character B within about
3 minutes** (the second operation's intermediate place is the Vault, which the copy just left), or for an equip on a
character the copy left a moment earlier, or when there is no Phase 1 entry. The card says so, and that the last step
was not sent. Normal manual recovery: the player waits a little, refreshes, and uses the ordinary Move or Equip button.
That is a new, separate operation through the same server check. If it is refused, nothing is sent and the player can
try again later. The app may show the item in the intermediate place before Bungie's item check does. No hold is
involved, and nothing needs clearing.

Because the follow up reads are capped at 6 in 3 minutes, shared by all tabs and operations, and skipped in hidden
tabs, Continue may also not appear without a manual refresh.

### Alternative for step 5 (needs its own approval)

Send step 2 automatically, **once**, when the same observation arrives. The authorization is identical (the server's
item check), but it is an automatic second submission, which the app has avoided so far. **Recommendation: the manual
Continue button**, and no automatic continuation.

## 5. Outcomes

| Step 1 | Step 2 | Card | What is known | Next |
|---|---|---|---|---|
| refused or not sent | not attempted | Rejected or Not sent | no change accepted | player may repeat |
| unknown | **never attempted** | Unconfirmed | item held (existing rules) | refresh, then Review |
| accepted | accepted | accepted, then Verified from a read | accepted at the target | none |
| accepted | refused by the app, not sent, late read | **Waiting** (new) | step 1 accepted | Continue, or leave it |
| accepted | not sent; the target then seen without it | Ended: not sent by this app | observed at the target | none |
| accepted | refused by the app, other reason | Partly done, with the reason | step 1 accepted | ordinary buttons |
| accepted | refused by Bungie (for example no room) | Partly done, with Bungie's answer | step 1 accepted | ordinary buttons |
| accepted | unknown | **Unconfirmed** (as today, so a later read can still settle it) | item held | refresh, then Review |
| Make room accepted | requested move refused | the requested item's card, with the reason | the other item's move was accepted | ordinary buttons |
| Make room accepted | requested move unknown | **Unconfirmed** | requested item **held**; the other item's move was accepted | refresh, then Review |
| Make room unknown | **requested move never sent** | Unconfirmed | the other item **held** | refresh, then Review |

"Step 1 accepted" is what Bungie answered to the write. It is not a claim about where the item is now.

**A read that settles an unknown step shows a state, not that this app's write ran.** It releases the hold. Its wording
must not claim the step was done by this app, and after an unknown step 1 it does not start step 2, even when it shows
the intermediate place. Today such a card reads Verified, also for a change made in another app (observed,
`05m-phase0-baseline.md` section 7). Changing that label is outside this design (backlog).

Vault to equipped uses **two cards** today: the equip card supersedes the move card and ends "Not sent". A waiting step
needs one card for the operation, or the move card left standing. **A single card must not keep step 1's expected
result:** for a transfer to a character the app accepts carried or equipped as shown (`core.js` `holdShown`), so a copy
that is only carried would mark the whole operation Verified. Its expected result has to be the equip, **set only once
the equip is accepted or its outcome is unknown**, as `core.js` already does for writes that were not sent. Set while
Waiting, an equip done in another app would mark the card Verified.

**Recovery** never needs a special action: the normal Move and Equip buttons work after a partial operation (the grid
may still be drawn from the Phase 1 overlay for up to 3 minutes). A held item uses the existing Review. Nothing is
moved back automatically, and no hold is ever cleared by hand.

If the tab closes while Waiting, the plan is lost. The saved Activity card must then read Partly done, not Waiting.

## 6. Database

**None.**

A server held transaction (`05m-inventory-reliability-proposal.md` section 11) is **not proposed**. Its location rule
accepted a place the transaction itself had moved the item from (`was`), which section 1 rules out. Without that rule
a transaction does not make a late step 2 pass. It would still give one order across devices and a record that
survives a closed tab. If the owner wants those, it needs migration `0004`, a line in `ops/post-restore.sql`, a
retention period and about two or three more row writes per operation, and its own review.

## 7. Cloudflare free tier

| Limit (`capacity-and-cost.md`) | Staging | Effect of this design |
|---|---|---|
| D1 rows written 100,000 a day | 907 in 24 h to 2026-12-23 | the refused attempt happens today already; each Continue adds about 4 writes |
| D1 rows read 5 million a day | 20,783 in the same 24 h | each Continue about 6 statements that read |
| D1 storage 500 MB | 0.39 MB | nothing stored |
| Worker requests 100,000 a day | about 6,210 invocations in 7 days, all versions | each Continue, its verification read and any restarted follow up reads; no polling |
| Subrequests 50 per request | not read per request | unchanged |
| **CPU 10 ms per request** | **aggregate P99 above it (below)** | no new processing per request |

D1 figures are from `wrangler d1 info` and are one owner's use, not a load forecast.

### Cloudflare CPU figures (supplied by the owner, 2026-12-23)

They are recorded in `worker-cpu.md` (merged with PR #185).

For the whole staging Worker, all routes together. The two sets are kept apart, and neither is mixed with the local
figures or with browser timings.

| Set | CPU P50 | P90 | P99 |
|---|---|---|---|
| Current version only (`5ce5cca0`, build `037b7d2f`), 297 invocations, time window not recorded | 2.7 ms | 5.9 ms | 25 ms |
| 7 days, all versions, about 6,210 invocations, detailed panel | 3.2 ms | 6.3 ms | 17 ms |

- The overview panel showed a 7 day P99 of 15 ms; the difference from 17 ms is unexplained.
- No exceeded resources outcome was displayed for the current version, but **the exact error 1102 count is not verified
  as zero.**
- About 2,810 HTTP 429 responses in the 7 day set, concentrated on December 21, none on the current version; source not
  confirmed.
- **The project's bar (p99 below 8 ms, no 1102) is for each route, and that gate remains open.** The aggregate P99 is
  above the target. No Phase 2A regression is established.

Local figures, not Cloudflare's: 7.8 ms for a live change in a benchmark where writes were off, and p99 13 to 20 ms for
a refused transfer with a vault sized profile as it is today (`05m-phase2-plan.md` section 0).

A request that runs out of CPU gets no readable answer, which the page treats as unknown and holds the item. **No added
Worker processing is proposed, and no plan change, new infrastructure, migration or CPU optimization is authorized.**
How the open gate is treated is the owner's decision before any approval to implement.

## 8. Live evidence (owner, staging, 2026-12-23)

Build `037b7d2f`; full record in `05m-phase0-baseline.md` section 7. One run of each:

| Operation | Step 1 | Step 2 | Left |
|---|---|---|---|
| Character to character | accepted | refused after 299 ms | in the Vault |
| Vault to equipped | accepted | refused after 293 ms | carried on the character, not equipped |

Both refusals were exactly `{"error":"item_moved","sent":false,"itemRead":"answered"}`: no `outcome`, nothing sent to
Bungie for step 2, nothing retried. That is the case section 4 step 2 admits to Waiting. It does not show why the item
read disagreed.

What it means for this design:

- Two of two is not a rate. But if it is typical, **Waiting and Continue would be the normal path for a two step move,
  not an exception.**
- Continue needs a Bungie answer that shows the intermediate place. Confirmation of single changes has taken 11 to 114
  seconds (`05m-phase0-baseline.md` section 6), so the button may take that long to appear, or need a manual refresh.
- Step 2 is still sent once right away, as today: it succeeds when the item read is current, and the server check
  decides. The cost is one refused request when it is not. Whether to skip that attempt is open; it is not proposed.
- The smaller alternative (only say where the item is and ask the player to repeat) remains, with the player finishing
  such moves by hand.

## 9. Tests to add with an implementation

- Late item read: step 2 refused, Waiting, no further request without a press.
- Never Waiting for `sent: false` with any `outcome`, `duplicate_operation`, a contradictory or unreadable answer, or an
  unknown outcome; those stay held.
- Continue appears only under section 4 step 4: not from the overlay, an answer at or before the baseline, a place the
  copy was at before, another account or a public read.
- A newer answer or operation between the offer, the press and the write stops it, also after a Make room move.
- Vault to equipped: carried is not done; equipped is.
- The target seen without a step 2 sent: not Verified, nothing confirmed or counted.
- Ending or expiry words what was accepted, never a current place.
- With Continue never offered, the ordinary button works as a new operation.
- One press starts one operation (bounded throttle resends and a Make room move included); a second refusal sends
  nothing more; no throttle resend after an unknown outcome or an item check refusal.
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
4. Decide how to treat the open CPU gate before any approval to implement.
