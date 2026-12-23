# Phase 2 proposal: a second change to the same item

Status: **the proposal was approved and merged (PR #181, `609bc9c4`). Part 2A was merged as `037b7d2f` (PR #182), is
on staging, and passed the owner's staging acceptance for the operations tested (below). The refusal that failed in
Phase 1 is not fixed. 2B, 2C and Phase 3 are not approved; production is unchanged. Section 0 records what was built;
where it differs from the proposal below, section 0 is right.** Code read at `main` `126703e4`. Follows
`05m-phase1-plan.md` and replaces the Phase 2 row of its section 10.

## 0. As built: 2A

### The profile comparison is left out

Measured locally before writing it, with a temporary prototype that was removed: a refused transfer in the bundled
worker under workerd (Miniflare), V8 profiler busy time per request, 120 requests each, inventory of 1,300 in the
vault, 400 other stored items and three characters (563 kB for components 102, 201, 205). Ryzen 7 7800X3D.

| Refused transfer | p50 ms | p95 ms | p99 ms |
|---|---:|---:|---:|
| as today, run 1 | 6.48 | 16.65 | 19.60 |
| as today, run 2 | 4.87 | 11.91 | 13.17 |
| with the profile read, run 1 | 9.57 | 21.15 | 29.90 |
| with the profile read, run 2 | 9.66 | 26.97 | 31.29 |
| with the profile read, 600 in the vault (290 kB) | 8.68 | 13.40 | 24.44 |

Parsing and searching the 560 kB answer alone, in Node, takes 0.6 ms (p99 1.3 ms); the rest is receiving the answer
and local overhead. The project's bar is p99 below 8 ms (`worker-cpu.md`). **Adequate margin is not demonstrated, so
there is no profile read**: no `agrees` or `disagrees`, and no profile answer age with a refusal. This is not
Cloudflare's billed CPU time. It also shows that today's refusal is already above the bar at p99 in this local
measure, which 2A does not change; only staging figures from the Cloudflare dashboard can settle that.

### What was built

- The server adds one fixed word, `itemRead`, to a refusal from the single item read (`answered`, `not_found`,
  `throttled`, `auth`, `unavailable`, `other_error`). Status, code, decision, reads and database statements are as
  before.
- The page says "nothing was sent" only on `sent: false` or a refusal known to come before dispatch, **including a
  409**. Everything else that is not Bungie's own answer is unknown: held, never resent.
- Each refusal group has its own words. A code outside the list is `unknown`, and server text is never shown or kept.
  They do not say "try again", which the perk and Apply reports read as rate limiting; `applyplan.js` `classify` shows
  the app's own refusal as it is, with the same report code as before.
- A sign-in refusal's count is saved at once, because the page signs out right after it.
- Refusals are counted as `refused.<code>`, with `.read.<word>` and `.cache.<word>` for an answered item check;
  open outcomes as `unknown.<word>`: `bungie_unclear` (the server got no readable answer from Bungie), `bad_answer`
  (a success or refusal without a usable Bungie code, or one that contradicts it), `no_answer` (the app server did not
  answer), else the answer's code or `unknown`. No cache word is kept when the item read could not be read, since the
  header may be an earlier read's.
- Per action, only an answer that carries Bungie's own code counts as a Bungie error, except the codes that do not say
  what happened (`UNKNOWN_OUTCOME`), which count as `bungie_unclear`. `bungie_unclear` and `bad_answer` count as
  "Outcome unknown" and `no_answer` as "No app answer", with their time in p50 and p95 as before. The operations monitor
  keeps both counts from a pasted report and does not count them among Bungie's answers.
- Not changed: on the direct-to-Bungie path (the GitHub Pages build, which is retired) a missing or unreadable answer
  still counts under Errors; its item hold was already right. Throttle refusals through the app server still count as
  errors, not as throttled, as before 2A.
- A success or refusal counts only with a whole Bungie `ErrorCode` that agrees with it. Before this, one without a code
  was read as a rejection, which released the item's hold; it is now unknown: held, never resent. An answer that
  reports an outcome is also never read as "nothing was sent".
- Snapshot order (newer, same, older) and age are also kept per Cloudflare cache word of the profile answer.
- Browser Diagnostics has a "Refused by the app" table and a separate "Outcome not known" table, and the perk history
  note no longer says in-game changes are off.
- Committed reproduction: `tests/repro/inventory_sync.py` Q1 to Q6 (your live sequence) and S1, S2 (an unclear 409).
  Exactly the five Phase 3 checks still fail.


### Staging acceptance (2026-12-23)

Build `037b7d2f`, independently confirmed by the owner. **Passed for the operations tested:** six transfers, one unlock, one lock and one equip, 9 of 9
verified. No new refusal, unknown outcome, error, throttle, retry or timeout; no item seen to snap back and no wrong
final count. Full record: `05m-phase0-baseline.md` section 6. Limits of this result:

- The refusal of section 1 **did not recur**. Its cause is still unconfirmed and nothing here fixes it. This run did
  not exercise 2A's new refusal or unknown outcome paths. A follow up the same day did (`05m-phase0-baseline.md`
  section 7): two second steps of a move were refused with `item_moved`, and a request blocked in the browser was held as
  unknown. Other refusal codes and unclear Bungie answers still have automated evidence only.
- A Postmaster pull was not run (no eligible item).
- Still open: the refusal of section 1, the Vault count discrepancy, the five Phase 3 failures in the reproduction
  (expected), #175 and #178.
- One account, a small number of operations, on staging. Not a production approval.
- **Functional acceptance only, not performance acceptance.** Cloudflare's figures for the whole Worker, supplied by
  the owner the same day, are in `worker-cpu.md`: their CPU P99 is above the 8 ms target, the gate for each route is
  still open, and no 2A regression is established.

## 1. What failed live

Staging `126703e4`, 2026-12-22. One weapon was moved from the Vault to the Warlock and verified. Two later attempts to
move the same copy back were refused: "What this app knew about that item changed. Nothing was sent." Another weapon
moved to the Vault in between. After a manual refresh the return transfer worked.

### Why

Before each write the app server reads that one item from Bungie (`/Item/{id}/?components=307`,
`worker/app/src/actions.js` `preflight`) and refuses with 409 when the answer disagrees with the request, **or when
Bungie answers that read with any error** (throttled, signed out, maintenance), which is also reported as
`item_not_found`. The page turns every 409 into that one message and discards the reason (`cloud/cloudmode.js`).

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
  `item_not_found` (the copy briefly missing from the answer, or Bungie returning an error to that read), a real move made elsewhere, and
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

**1. Outcome first, then reason.** Whether something was sent is decided by the server, never by the page guessing
from a code it does not know.

| Outcome | Only when |
|---|---|
| **Not sent** | the server answered `sent: false`, or a known pre dispatch refusal guarantees nothing left (today's browser side checks, and `csrf`, `cross_site`, `origin_not_allowed`, `wrong_host`, `account_mismatch`, `signin_required`, `reauth_required`, `writes_disabled`, `changes_off`, `operation_not_enabled`) |
| **Unknown** | everything else that is not a definite answer from Bungie: an unexpected server error, a network failure, an unreadable answer, `duplicate_operation`, any unrecognised code without `sent: false` |

Today's 409 branch in `cloudmode.js` says "nothing was sent" from the status alone. It will require `sent: false`
(every 409 the server sends today has it, except `duplicate_operation`, which is handled first), so a real answer
behaves as now. Retry, write holds, account binding and the error properties the rest of the app reads (`readonly`,
`stale`, `ambiguous`, `lost`, `skip`, `code`, `wait`) stay exactly as they are; only wording and counting change.

**Reason codes are an allowlist, with one fixed `unknown`.** A code outside it is counted and shown as `unknown`,
whatever its outcome. Arbitrary error text and response payloads are never stored.

| Group (all with `sent: false` or known pre dispatch) | Codes | What the player is told |
|---|---|---|
| Item check disagrees | `item_moved`, `item_not_found`, `item_mismatch` | Bungie's item check shows something else; nothing was sent; try again shortly |
| Bungie did not answer the item check | `item_not_found` with an error from Bungie (see 3) | Bungie could not be asked about this item; nothing was sent |
| Item or character not allowed | `not_your_character`, `not_transferrable`, `actions_not_allowed`, `pull_needs_game` | why this item cannot be changed |
| Account and session | `signin_required`, `reauth_required`, `account_not_selected`, `account_mismatch`, `csrf` | sign in or reload |
| Setting | `writes_disabled`, `changes_off`, `operation_not_enabled` | changes are off |
| Could not check | `preflight_failed`, `refresh_busy`, `rate_limited`, `storage_unavailable`, `signin_unavailable` | nothing was sent; try again |

**2. Local refusals apart from Bungie errors.** Diagnostics counts "refused by the app", by code. A Bungie error is
only an answer from Bungie that is not a success. An item check that Bungie answered with an error is counted as "could not
check" with its fixed category, since no change was attempted. Today a refusal is recorded as an error of `action:TransferItem`,
so the "2 errors" in the latest report are the two refusals.

**3. What the item read actually said.** Today a throttled or failed item read and a truly missing copy are both
`item_not_found`. The refusal keeps its status, code and decision, and gains one fixed word for that read:
`answered`, `not_found` (Bungie's item not found code, 1623 in the fake; to be confirmed on a real answer),
`throttled`, `auth`, `unavailable` or `other_error`.

**Profile against single item.** A profile read (components 102, 201, 205) is added only for an **eligible**
refusal: the item read `answered` and the place differs (`item_moved`), or the copy is really absent (`answered`
with no item, or `not_found`). Never for a throttled, signed out, unavailable or otherwise failed read, never for
`item_mismatch`, never for another refusal. It reports `agrees` (the copy is exactly where the request says),
`disagrees`, `missing` or `unavailable`, and:

- is at most one read, for that one refused request;
- uses the account and the token the request already has; it never refreshes a token, and a rejected token is
  `unavailable`;
- stays inside the existing limit of 120 actions a minute per account, which already counted the request. It is not
  counted against a second limit, since that would be a new D1 statement;
- has its own short time budget (about 3 s, not the 15 s of other reads). The browser does not cut off a change
  request, so the server's budget is the bound;
- **never changes the refusal**: a failed, slow or unreadable profile read gives the same answer as before, with
  `unavailable`;
- adds no D1 statement and stores nothing on the server.

**Condition before building it: CPU.** Reading the profile to compare it means parsing it in the Worker, where other
reads are streamed. The last local measurement of a live change was 7.8 ms, in a benchmark where writes were off,
against a 10 ms limit on the free plan (`worker-cpu.md`, not Cloudflare's billed figure). Going over ends in error 1102: the page would get no readable
answer and treat a refused change as **unknown**, holding the item. So 2A measures this with a vault sized profile
first, and **ships without the profile read if it does not fit with margin**.

**4. Freshness and cache.** With the refusal: the item read's `CF-Cache-Status` word, `Age` and `max-age` (kept
before the profile read, since `timing.js` holds only the last read), and the age of the profile answer from its
mint time. Whether a single item answer carries a mint time is to be checked on a real answer; none is assumed.
Across ordinary reads, the deferred measurement: mint newer, same or older per cache word.

**5. Retention and privacy.** Counts under fixed names in this browser's existing diagnostics (7 days, removed by
Clear). Never an id, an item name, a place, a path or a payload. **Nothing new is stored on the server.**

**6. No extra polling or D1 use.** At most one added Bungie read, only for an eligible refusal. No retry, no follow
up read, no new D1 statement, no persistent server side diagnostic record.

**Not in 2A:** receipt based authorization, operation queuing, capacity changes or performance work.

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

The live refusal reproduction (section 1's table) is committed as part of 2A, as a check of today's refusal. Every
existing assertion stays, and `tests/repro/inventory_sync.py` keeps exactly the five expected Phase 3 failures
(`tests/e2e_cloud_sync.py`).

1. The live sequence: move, verified by the profile, item read late, move back. Still refused, with reason
   `item_moved` and profile `agrees`.
2. **Uncertainty after dispatch can never become "not sent":** an error after the request reached Bungie, a lost
   connection, an unreadable answer, `duplicate_operation`, a 409 and an unknown code without `sent: false`, and a
   failing outcome record or audit. Each stays unknown, holds the item and is not resent.
3. Every allowlisted code shows its group's words and count; anything else is `unknown`; no error text or payload is
   stored.
4. Refusals are not counted as Bungie errors.
5. In every mismatch case no request reaches Bungie's action endpoint, also when the profile agrees.
6. Eligibility: a throttled, signed out, failed or unreadable item read causes **no** profile read; `item_moved` and
   a truly missing copy cause exactly one; success causes none.
7. The added read: `agrees`, `disagrees`, `missing`, failed, over budget and token rejected. The refusal is the same
   each time, in time, with no token refresh.
8. Stored diagnostics hold only fixed names and numbers; the D1 statement count of a refused and of an accepted
   change is what it was.
9. CPU of an eligible refusal with a vault sized profile, measured before the read is kept.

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
- 2A's added read makes an eligible refusal slower (not an accepted change), is one more Bungie request, and may not
  fit the Worker's CPU budget (2A.3).

## 5. Decisions asked for

1. After review: approve implementing **2A only**.
2. After the live reason is known: whether 2C is designed further at all.

Advisor (Opus, as a subagent) reviewed the first draft from the code. Its points are included: a browser queue would not
have prevented the failure, B alone fails the two step cases, account refusals share the wrong message, the signed
receipt, the send deadline for a waiting change, and the Phase 3 boundary. The owner's review direction of 2026-12-22
(diagnostics first; a receipt is not proof of place) and the independent review's two corrections (unknown outcomes,
read eligibility) came after and were not reviewed by the advisor.
