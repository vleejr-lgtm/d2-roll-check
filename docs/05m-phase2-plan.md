# Phase 2 proposal: a second change to the same item

Status: **investigation and proposal only. No product code is changed. Awaiting owner and independent review.**
Code read at `main` `126703e4`. Follows `05m-phase1-plan.md` and replaces the Phase 2 row of its section 10.

## 1. What failed live

Staging `126703e4`, 2026-12-22. One weapon was moved from the Vault to the Warlock and verified. Two later attempts to
move the same copy back were refused: "What this app knew about that item changed. Nothing was sent." Another weapon
moved to the Vault in between. After a manual refresh the return transfer worked.

### Why

Before each write the app server reads that one item from Bungie (`/Item/{id}/?components=307`,
`worker/app/src/actions.js` `preflight`) and refuses with 409 when the answer disagrees with the request. The page
turns every 409 into that one message and discards the reason (`cloud/cloudmode.js`).

Reproduced on the built site with the fake Bungie (a scratch run of the `tests/repro` harness, not committed):

| Step | Page sent | Result |
|---|---|---|
| 1. Vault to Warlock; then the profile read shows it there and the card verifies | correct character | accepted |
| 2. Back to Vault while the single item read still shows the Vault | correct character | 409 `item_moved`, the live message |
| 3. Same again after a manual refresh, item read still late | correct character | 409 `item_moved` |
| 4. Item read now shows the Warlock | correct character | accepted |

The page was right each time. The server's one read was behind the app's own accepted write.

### Proven and not proven

**Reproduced local cause, and the likely live cause: a stale single item preflight answer. It is not a confirmed live
root cause.**

- **Proven locally:** a late single item read produces exactly this message, with a correct request.
- **Not proven:** that this is what happened live. The live reason code was not recorded. Also possible:
  `item_not_found` (the copy briefly missing from the answer), a real move made elsewhere, and
  `account_not_selected` or `account_mismatch`, which are also 409 and get the same wrong message (`account.js`,
  `requireOwner`; unlikely here, since the other transfer went through).
- A manual refresh reads the **profile**, never the item read the server uses. Live it most likely only let time pass.
- "Verified" comes from a full profile read. It says nothing about the single item read.
- The source of the late answer is not established. Bungie's answers allow 5 s of caching and HIT was seen, which
  alone does not explain two spaced refusals. The first transfer's own preflight read the same address just before
  its write, so an early copy of the old answer is possible.

### One cause behind all five Phase 3 failures

`tests/repro/inventory_sync.py`, run 2026-12-22 on `126703e4`. Two steps are refused with this message; the other
three results follow from those refusals.

| Check | What happened | |
|---|---|---|
| P3-1 character to character | the second step was refused; reported as partly done | refused |
| P3-2 shown on the other character | the item is in the Vault | follows P3-1 |
| P3-3 a half way answer does not send it back | the item is in the Vault | follows P3-1 |
| P3-4 Vault to equipped | the move was accepted, the equip was refused | refused |
| P3-5 shown equipped | the old weapon is still equipped | follows P3-4 |

Whether P3-3 passes once the second step is sent has not been shown.

### What else it affects

Lock and unlock are not affected (the server accepts any place), which matches the live run. Phase 1 did not change
the server, so this is not a Phase 1 regression. Phase 1's acceptance on staging stays conditional.

The Phase 1 plan had Phase 2 as a browser write queue with no server change. **A queue alone would not have
prevented this:** the failed move was started after the first one was verified.

## 2. Proposed order

**Diagnostics come first. No write authorization or safety check changes until the live reason is known.**

### 2A. Diagnostics and honest wording (recommended next; not yet approved for implementation)

No write is allowed, refused, repeated or delayed differently. What is added is what a refusal says.

**1. Refusal reason classification.** The server's code reaches the page, and each group has its own plain words.

| Group | Codes (`actions.js`, `account.js`, `app.js`, `limits.js`, `grants.js`) | What the player is told |
|---|---|---|
| Item check disagrees | `item_moved`, `item_not_found`, `item_mismatch` | Bungie's item check shows something else; nothing was sent; try again shortly |
| Item or character not allowed | `not_your_character`, `not_transferrable`, `actions_not_allowed`, `pull_needs_game` | why this item cannot be changed |
| Account and session | `signin_required`, `reauth_required`, `account_not_selected`, `account_mismatch`, `csrf` | sign in or reload |
| Setting | `writes_disabled`, `changes_off`, `operation_not_enabled` | changes are off |
| Could not check | `preflight_failed`, `refresh_busy`, `rate_limited`, `storage_unavailable`, `signin_unavailable` | nothing was sent; try again |
| Not known | `duplicate_operation` | stays **unknown**, never shown as "not sent" |
| Anything else | a code not listed here (bad request, wrong origin or host) | nothing was sent, with the code under Details |

**2. Local refusals apart from Bungie errors.** Diagnostics counts "refused by the app", by code. A Bungie error is
only an answer from Bungie that is not a success. Today a refusal is recorded as an error of `action:TransferItem`,
so the "2 errors" in the latest report are the two refusals.

**3. Profile against single item.** On `item_moved` or `item_not_found` only, the server reads the profile
(components 102, 201, 205) once and reports `agrees` (the copy is exactly where the request says), `disagrees`,
`missing` or `unavailable`. **The decision does not change**, whatever it says, and a failed or slow read (bounded)
leaves the refusal as it is.

**4. Freshness and cache.** With the refusal: the item read's `CF-Cache-Status` word, `Age` and `max-age` (kept
before the profile read, since `timing.js` holds only the last read), and the age of the profile answer from its
mint time. Whether a single item answer carries a mint time is to be checked on a real answer; none is assumed.
Across ordinary reads, the deferred measurement: mint newer, same or older per cache word.

**5. Retention and privacy.** Counts under fixed names in this browser's existing diagnostics (7 days, removed by
Clear). Never an id, an item name, a place, a path or a payload. **Nothing new is stored on the server.**

**6. No extra polling or D1 use.** At most one added Bungie read, only for a refused item check. No retry, no follow
up read, no new D1 statement.

**Also in 2A:** correct the sentence "in-game changes are off on this server" in the perk history of Browser
Diagnostics (`adminpage.js`). It is fixed text. Perk and loadout changes are refused by the server; moves, equips
and locks are on in staging.

Then one live staging run by the owner to capture the reason, before anything in 2C is decided.

### 2B. Browser behaviour

- **Same item:** overlapping writes to one copy are already refused locally. A waiting second change (visible,
  cancellable) is worth building only together with 2C. Rules: memory only, never stored; dropped on account switch,
  sign out, consent off, or an unknown result of the change before it; a clock deadline of about 30 s checked at
  dispatch, so a sleeping computer never sends an old click; identical requests collapse; the source place is worked
  out again at dispatch. Nothing is ever resent.
- **Different items:** already independent (shown live). No change.
- **Counts:** show "includes N not yet shown by Bungie" on the capacity meter. Draw counts in the same pass as the
  items: `redrawInventory` on Vault and Characters draws items first and the counts after a second step. That is a
  candidate for the temporary discrepancy seen live, **not a shown cause**.
- **Verification reads:** each accepted write starts its own read. Writes made before a queued read is sent may share
  it; a read already in flight never speaks for a later write (`reconcileTxns` already requires this). The follow-up
  limit (6 in 3 minutes) stays.

### 2C. The app's own accepted write as input to the item check (not approved; do not implement)

This would change a safety check. It is recorded for design only.

**Principle: an earlier successful operation is not proof of where the item is now.** A receipt can explain why
Bungie's item read might be late. It cannot show that it is late: a late read and a real move back made in DIM or
the game look the same.

| Option | What it does | Fixes | Weakness |
|---|---|---|---|
| A | The browser reads the same item address until it shows the new place, then sends | eventually; may wait minutes | more reads; the item could move away and back during the wait |
| B | On a mismatch, proceed if a profile read shows the copy where the request says | a separate later move; not an immediate second step | the profile may be the old one |
| C | Proceed on the one mismatch a receipt of the app's own write explains | both | **the receipt outweighs Bungie's read, which the principle above does not allow** |
| D | B, but only when a receipt explains the mismatch | a separate later move; not an immediate second step | narrower than B; the profile may still be older than a later outside move |

**Preferred for further design, not approved:** D, with a signed receipt (HMAC with its own key purpose, `util.js`
has the helper). C is not acceptable as first drafted.

| Requirement | Design direction | Still open |
|---|---|---|
| Changes made in DIM or the game | the receipt is never evidence of place; a profile read must show the copy where the request says, and must be minted after the receipt | a move made after that profile answer is invisible to both reads |
| Expiry and replay | about 3 minutes by server time; single use by a conditional update of the original `action_ops` row (`ok` to used; the column takes any text, no migration), one D1 statement only when a receipt is used | confirm the update is atomic for two devices in a test |
| Binding | owner, session, item instance, item hash, the original `opId`, from, to, issued time | whether a renewed session should keep a receipt (default: no) |
| Tabs and devices | per item browser lock as today; single use on the server | a newer move from another device does not revoke an older receipt without stored item state |
| Conflicting or out of order answers | a third place, missing copy, other hash, or a profile older than the receipt refuses | clock difference between Bungie and the server needs a margin |
| Existing safeguards | `WRITES_ENABLED`, session, CSRF, origin, owner, consent, allowlist, `opId` claim, rate limit, definition rules, `stillAllowed`, one send, no retry: all unchanged | |
| Bungie rejects a move from the wrong place | the last guard in every option | **not established**, see below |

**Can Bungie's rejection be relied on?** This repository holds no verified statement of it, and the fake Bungie
does not model it. A design may depend on it only after controlled, owner run staging observations of each case
(transfer each way, equip) with the error codes recorded; for example, repeating an accepted move from a second tab
that still shows the old place, which today's check already lets through when the item read is late. An observation
shows behaviour on that day, not a guarantee. If it cannot be established, the receipt is not built and A remains.

Receipts, if ever built: only after Bungie's success for an instanced transfer; never after a refusal or an unknown
result; transfer and equip only; never stacks (they skip the place check, and a duplicate would move a second
quantity) and never Postmaster pulls.

**Phase 3 boundary:** C would also let the second step of a two step move go through, and any option must not do so
by accident. Phase 3 is excluded: the page attaches a receipt only to a new action by the player.

### Server speed (parallel reads, definition cache, D1 batch)

A separate pull request (part 1S in the Phase 1 plan), after 2C. Both change `preflight`, and a speed change should
not be reviewed together with a rule change.

## 3. Regression tests

The fake Bungie never moves anything. It first needs true item state, profile and single item reads that lag
separately, and refusal of a move from the wrong place.

**2A**

1. The live sequence: move, verified by the profile, item read late, move back. Still refused, with reason
   `item_moved` and profile `agrees`.
2. Every code in the table shows its group's words and count; `duplicate_operation` stays unknown.
3. Refusals are not counted as Bungie errors.
4. In every mismatch case no request reaches Bungie's action endpoint, also when the profile agrees.
5. The added read: `agrees`, `disagrees`, `missing`, failed and timed out; at most one; none on success.
6. Stored diagnostics hold only fixed names and numbers; the D1 statement count of a refused and of an accepted
   change is what it was.

**2C, only if ever approved**

7. Receipt expired, used twice (two tabs, two devices), forged, or for another owner, session, copy or hash: refused.
8. Item read shows a third place, nothing or another hash; profile older than the receipt: refused, no request sent.
9. Moved back elsewhere inside the window: at most one request, Bungie's refusal shown, no hold left.
10. An unknown first result issues no receipt. Stacks, Postmaster pulls and two step moves never use one.

**2B:** a waiting change past its deadline, tab closed, account switch, consent off, cancel; counts after an
accepted, a refused and a late move on Vault and Characters.

## 4. Risks

- The live cause may not be `item_moved`; 2A is there to find out before anything changes.
- Any form of 2C loosens a check, and depends on behaviour of Bungie that is not established.
- Bungie's lag and caching are not controlled by us and may differ per endpoint and over time.
- 2A's added read makes a refusal slower (not an accepted change) and is one more Bungie request each time.

## 5. Decisions asked for

1. After review: approve implementing **2A only**.
2. After the live reason is known: whether 2C is designed further at all.

Advisor (Opus, as a subagent) reviewed the first draft from the code. Its points are included: a browser queue would not
have prevented the failure, B alone fails the two step cases, account refusals share the wrong message, the signed
receipt, the send deadline for a waiting change, and the Phase 3 boundary. The owner's review direction of 2026-12-22
(diagnostics first; a receipt is not proof of place) came after and was not reviewed by the advisor.
