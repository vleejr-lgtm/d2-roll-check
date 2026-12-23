# Inventory reliability: investigation and design proposal

Live results after Phase 0 and the Phase 1 plan: `05m-phase0-baseline.md`, `05m-phase1-plan.md`.

Status: **revision 2, for owner approval of Phase 0 only. Nothing is implemented.** No product code changed, no
commit, merge, deployment or configuration change. Production is untouched and its writes stay off.

Dotty accepted the direction in principle. Where each required revision is answered:

| Required revision | Section |
|---|---|
| 1. Stronger receipts, compared with a server transaction | 11 |
| 2. Queue first; not only browser locks | 10, 18 |
| 3. Three minutes is a maximum; say when it expires | 7 |
| 4. Equipment changes atomic | 7 |
| 5. Partial reads; missing, equal and older mint times | 7 |
| 6. Stored inventory privacy | 13 |
| 7. Verification apart from the display ledger | 8 |
| 8. Bounded follow-up reads that block nothing | 9 |
| Owner decisions | 14 |
| Performance baseline and DIM comparison | 15 |
| Delivery order and Phase 0 scope | 18, 19 |

- D2CC examined: `main` `02be3113` (the staging build).
- DIM examined: `DestinyItemManager/DIM` at `6d19cdf86972abba25f12e870bad1aea3c973c03` (8.155.0), read only,
  cloned outside the repository. Nothing from it was run.

## 1. Summary

The live failures come from two shared defects, not from each operation separately.

1. **D2CC treats every Bungie answer as current.** Each page replaces its inventory with whatever it last
   read. Nothing compares Bungie's `responseMintedTimestamp`, and nothing remembers a change Bungie accepted.
   A late answer undoes what the player just did. DIM refuses any profile that is not newer than the one it has.
2. **The app server rejects our own second step.** Before every write the Worker reads where the item is. Right
   after step one, Bungie's read still shows the old place, so the Worker refuses step two as "changed". DIM
   does not re-read between steps; it trusts its own accepted step and lets Bungie refuse the write.

A third cause explains the slow confirmations: after a write D2CC reads **once**, and if Bungie has not caught
up, nothing looks again until the page's own 60 second refresh.

Why automated tests passed: the fake Bungie in them was instantly consistent, and in one test I moved the item
in the fake between steps, which hid defect 2. `tests/e2e_cloud_sync.py` (new, uncommitted) makes Bungie lag.
On `02be3113` it reproduces both defects, including your two exact messages.

## 2. License and attribution

DIM is MIT licensed (`LICENSE.md`, Copyright (c) 2018 Destiny Item Manager). MIT requires the copyright and
permission notice in "all copies or substantial portions of the Software". This proposal adapts approaches,
not code. Recommendation: credit DIM under Settings, About & Credits; if any code is ever copied, keep the MIT
notice with it. DIM's interface, icons and assets are not to be copied.

## 3. How the two apps work

| Concern | DIM | D2CC today |
|---|---|---|
| Inventory model | one store per tab; all views draw from it | each page holds its own copy, rebuilt on each read |
| After Bungie accepts a write | edits the store at once (`reducer.ts` `itemMoved`, `itemLockStateChanged`) | edits the page's copy, then a re-read can overwrite it |
| Older or equal answer | dropped (`d2-stores.ts` `loadProfile`, `reducer.ts` `profileLoaded`: `mint <= current`) | applied |
| Survives reload | last profile kept in IndexedDB and compared | nothing |
| Writes | one queue, in order (`utils/action-queue.ts`); item re-located when its turn comes (`move-item.ts`) | a hold per item only; different operations overlap |
| Between move legs | no re-read (`executeMoveItem`) | server re-reads the item and refuses on mismatch |
| Other tabs | `BroadcastChannel`: the move itself, or "reload from cache" (`cross-tab.ts`, `store/hooks.ts`); one tab fetches under a Web Lock | a "something changed" marker; each tab reads Bungie again |
| Independent verification | none | yes (keep this) |

DIM has no verification and applies its change before any read shows it, so it can be wrong until the next newer
profile. D2CC should not copy that part: it should show the accepted change at once **and** say until it is
verified that it is not.

## 4. Findings, defect by defect

Root cause status: **Confirmed** = shown in code and reproduced; **Code** = shown in code, not reproduced;
**Hypothesis** = not established.

### D1. Character to character stops in the Vault (B-7 Pistol)
- **DIM:** `item-move-service.ts` `executeMoveItem`: checks vault room, moves to vault, checks target room,
  moves to target, no re-read between.
- **D2CC:** `core.js` `pullTo()` / `transfer()`; `worker/app/src/actions.js:88-90` `preflight()`.
- **Difference:** the Worker requires Bungie's item read to show "in the vault" for leg two.
- **Cause: Confirmed.** Bungie's read still shows the old character, so 409 `item_moved`: "What this app knew
  about that item changed."
- **Fix:** server-managed transaction (section 11).
- **Security:** touches the server write boundary; needs explicit approval.
- **Tests:** lagging item reads; a real third-place change still refused; repeated, superseded, other-session
  and other-item steps refused (section 11).
- **Expected:** one move, ends on the target; if it cannot, the card says exactly where the item is.

### D2. Vault to equipped: moved, not equipped (Autumn Wind)
- **DIM:** `moveToStore`: equips right after the transfer call succeeds.
- **D2CC:** `character.html:782` `moveItem()`; `actions.js:32,89` (equip requires "on that character").
- **Cause: Confirmed**, same as D1. Fix, security and tests as D1, plus equip after transfer.
- **Expected:** moved and equipped in one gesture.

### D3. Equipped weapon flips between old and new (Bold Endings)
- **DIM:** drops answers that are not newer; applies the equip to the store.
- **D2CC:** scans assign state wholesale (`character.html:398`, `vault.html:348`, `index.html:1070`,
  `armor.html:786`); `refreshSoon()` (`character.html:419`) re-reads 2.5 s after a move.
- **Cause: Confirmed** that a late answer reverts the slot (reproduced). **Hypothesis** that older answers
  arriving after newer ones produced your second flip; the mint times were not captured.
- **Fix:** ordered inventory model and accepted-change ledger (section 7).
- **Security:** the ledger must never feed verification, write preflight, Apply Loadouts or cleanup advice.
- **Tests:** stale, older-than-seen and newer external answers, on grid, slot, counts and after navigation.
- **Expected:** the new weapon stays; a real later change still appears.

### D4. Lock icons appear and disappear (Autumn Wind, two copies)
- **DIM:** `setItemLockState` edits the store after success. It also re-asserts lock state after a move when
  the source holds duplicates of the same item (`moveToStore`), citing Bungie-net/api issue 764: a move can
  leave the wrong lock state on duplicates.
- **D2CC:** `core.js` `setLock()`; page scans as D3. Items are matched by instance id (correct).
- **Cause: Confirmed** late reads remove the icon. **Hypothesis** that issue 764 also applies here; it fits
  "two copies of Autumn Wind" but is not shown.
- **Fix:** ledger as D3. For issue 764: **detect and tell**, do not auto-write. D2CC never changes a lock the
  player did not ask to change, so after a move of a duplicate, compare the lock on the verification read and
  offer one click to restore it.
- **Tests:** duplicates; lock then stale read; lock lost by a move is reported, never silently rewritten.
- **Expected:** the icon changes once and stays; "waiting for Bungie" until verified.

### D5. Slow verification (11 s, 29 s, 35 s, 80 s) and Command+R
- **DIM:** does not verify; its speed is the optimistic update.
- **D2CC:** `core.js:937` `confirmWrite()` (one read, line 951); `REFRESH_SECS = 60`. It updates the card only,
  never the page.
- **Cause: Code.** One read then a 60 s wait bounds how soon confirmation can be seen. **Not established:** how
  much of each delay is Bungie. Your numbers cannot separate the two.
- **Fix:** bounded follow-up reads while a card is open (proposed 5, 15, 30, 60 s, then stop); pages draw from
  one model, so no reload is needed; record dispatch, acknowledgement, confirmation and render times.
- **Security:** extra reads only, within existing limits; no extra write.
- **Tests:** card verifies with no click or reload; reads stop; rate limit respected.
- **Expected:** the change shows within a moment of Bungie's acknowledgement; verification follows.

### D6. "Unconfirmed" card while a toast says "unlocked"
- **D2CC:** toasts fire on Bungie's acceptance (`vault.html:647`, `index.html:2020`, `character.html:914`).
- **Cause: Code.** Two messages with two standards of proof.
- **Fix:** one message per operation, the card. Remove the success toasts that duplicate it.
- **Expected:** never "done" and "unconfirmed" together.

### D7. Cards stay and obstruct
- **D2CC:** `stream.js:119-124` `renderTxnFloat()` removes only verified cards; `txnDismiss()` (`:62`) deletes
  the Activity record too.
- **Cause: Code.** Proposal in section 14.

### D8. Hover panel blocks Pull and Lock
- **DIM:** its item popup trigger is wired to click; I found no hover delay there.
- **D2CC:** `stream.js:1355`: opens after 140 ms; moving onto a button returns early **without cancelling** the
  pending timer, so the panel opens over the buttons.
- **Cause: Code.** **Fix:** section 14.

### D9. Postmaster skip message needs Details
- **D2CC:** `theme.css:401` clamps a notice to two lines. **Cause: Code.** **Fix:** section 14.

### D10. No masterwork indicator
- **DIM:** `d2-item-factory.ts`: `item.state & ItemState.Masterwork` (not for subclasses), plus a rule for
  enhanced crafted weapons (Bungie-net/api issue 1662).
- **D2CC:** no code reads the masterwork state bit.
- **Cause: Confirmed** (never implemented). **Fix:** section 14.

### Safeguards that passed; keep as they are
- **Second exotic:** DIM moves the other exotic aside automatically (`equipItems`, `canEquipExotic`). D2CC
  rejects. Keep the rejection; no automatic substitution.
- **Distorted Engram:** both use `doesPostmasterPullHaveSideEffects`. Keep.

## 5. Other areas you listed

| Area | Finding |
|---|---|
| Mint time vs fetch time | D2CC records Bungie's mint time only for transaction cards, write holds and a freshness label, never to order what pages draw. Note Bungie also sends `secondaryComponentsMintedTimestamp` for item components |
| Caching | The Worker answers `no-store`, the browser client asks `no-store`, the service worker never handles `/api`. The Worker's outbound `fetch` to Bungie sets no cache directive: whether Cloudflare's edge can serve it is **not verified**; test by logging mint times |
| Bungie's own caching | DIM's guard exists because Bungie can answer with older data. D2CC must assume it |
| Request variety | D2CC asks for several different component sets; each may age differently. One canonical component set per page read is proposed |
| Capacity and Smart Moves | DIM checks vault and target room before each leg and picks items to move aside, excluding non transferable ones. D2CC checks the target (and now definitions). Proposed: also check vault room before leg one |
| Equipped item as a source | DIM equips a substitute automatically. D2CC refuses. Keep refusing |
| External changes | Accepted when Bungie's answer is newer and matches neither the old nor the requested value |
| Tabs | Today each tab re-reads. Proposed: share the accepted change and the newest snapshot |

## 6. Architecture in one picture

Two paths that never feed each other: what the screen shows, and what is called verified.

```mermaid
flowchart LR
    subgraph browser
      Q[Write queue] --> L[Accepted-change ledger]
      R[Full reads] --> S[Accepted snapshot]
      S --> M[Inventory model = snapshot + ledger]
      L --> M
      M --> UI[Characters, Vault, My Weapons, Postmaster, Activity]
      F[Follow-up reads] --> V[Verification]
      V --> C[Card and hold state]
    end
    Q --> W[App server: transaction record]
    W --> B[Bungie]
    B --> R
    B --> F
```

The ledger is never an input to verification, hold release, write previews, Apply Loadouts or cleanup advice.

## 7. Inventory model

### Which answers may replace what
A **complete place snapshot** holds `profileInventory`, `characterInventories` and `characterEquipment`
(components 102, 201, 205). Item details (instances, sockets, stats) are separate sections.

| Answer | Effect on the accepted snapshot |
|---|---|
| full read, mint newer than accepted | replaces the sections it carries in full |
| full read, a section absent or privacy hidden | that section is kept, never erased |
| partial read (verification, single item) | **never replaces anything** |
| mint equal to accepted | duplicate: ignored |
| mint older | discarded |
| mint missing, and a minted snapshot is accepted | cannot be ordered: ignored for display, counted as a diagnostic |
| mint missing, nothing accepted yet | drawn, not saved as the baseline |

Place, equip and lock come from the primary components, so ordering uses `responseMintedTimestamp`; item details
keep their own `secondaryComponentsMintedTimestamp`. One canonical component set for full reads.

### The ledger: whole changes, not single fields
One entry per accepted step, grouped by operation, applied **all or nothing**:

- **Move:** item leaves its place, arrives at the next one.
- **Equip:** the new item is equipped **and** the previously equipped item (captured at acknowledgement) returns
  to that character's inventory, in the same entry. If the snapshot lacks either item, neither is changed.
- **Lock:** one item's lock bit.

After applying: exactly one equipped item per slot and character, else the entry is dropped and Bungie's answer
shown. Counts are always derived from the items, never stored. For planning a next step, a destination slot
counts as taken if **either** Bungie's answer or the model says so; Bungie's "no room" stays authoritative. A
second exotic is refused by Bungie, so it never enters the ledger. Unknown outcomes never enter it.

### Stale answer or real external change

| # | Snapshot | Item in it | Action |
|---|---|---|---|
| 1 | not newer | anything | discard the snapshot |
| 2 | newer | the accepted value | draw it; remember Bungie has shown it |
| 3 | newer | an earlier value, never shown ours, inside the limit | stale data: keep ours, marked "waiting" |
| 4 | newer | an earlier value after Bungie had shown ours | real revert: accept it |
| 5 | newer | neither | changed elsewhere: accept it, say so in Activity |
| 6 | newer | anything, limit passed | accept Bungie and report the discrepancy |

**Three minutes is the longest the app will prefer its own record, not proof that it is right.** It ends sooner
under rows 4 and 5. When it expires the app says what it knows: "Bungie accepted Lock for Autumn Wind at 10:02
but still shows it unlocked. Check in game, then Refresh." The item keeps an unresolved mark and the Activity
entry stays. A change made elsewhere back to an earlier value before Bungie ever showed ours cannot be told
apart from a stale read until then.

## 8. Independent verification stays separate

- "Verified" only when a read made after the write, newer than any seen before it, shows the value. Never from
  the ledger, the write's own answer or a cached snapshot.
- Separate code paths: the model takes reads and ledger entries; verification takes reads only.
- A test asserts that a card stays open while the screen shows the change from the ledger.

## 9. Follow-up reads

- **One scheduler per account per browser** (the tab holding a Web Lock); other tabs receive the result.
- **Coalesced:** one read of components 102, 201, 205 serves every open operation. Profile items carry the lock
  bit, so no per item read is needed.
- **Bounded:** 5, 15, 30, 60, 120 and 180 s after the latest acknowledgement, at most 6 reads in the window, then
  only the normal refresh. Paused in a hidden tab and while a full read runs; Bungie throttle waits are obeyed.
- **Blocks nothing:** verification is outside the write queue. Unrelated actions run at once.

## 10. Concurrency

| Layer | Job |
|---|---|
| Browser queue (per account) | runs this player's actions in order, finds the item again when its turn comes, drops a request already satisfied, shows progress. A Web Lock shares it between tabs |
| **Server account lease** | the protection: one write transaction per account at a time, whatever tab, browser or device asks |

The browser lock is a convenience and may be absent; the server must be correct without it. A second caller gets
"busy, nothing was sent" and may safely ask again. The game and other apps are outside both: the server's
preflight refuses an unexpected place and Bungie validates every write.

## 11. Server transaction versus signed receipt

Dotty's requirements (bind intent, destination and next step; single use; cancel superseded ones; work across
devices) each need server state. A stateless signed receipt cannot cancel or order anything without a table, and
with a table the signature adds a token that can leak but no benefit.

| | Signed receipt + state | **Server-managed transaction** (recommended) | Server runs all steps in one request |
|---|---|---|---|
| Single use | nonce row | step counter in the record | inherent |
| Intent and next step bound | inside the token, checked against state | the record itself | inherent |
| Cancel superseded | needs the same table | update the row | inherent |
| Concurrency | needs a separate lease | the row is the lease | needs a lease |
| Secret held by the browser | yes | **no**, only an id | no |
| Progress, throttle handling | per step | per step | poor; one unknown request hides several writes |
| Storage | migration or reuse of `action_ops` | **one new table (migration)** | migration |

A Durable Object per account would serialize naturally without a lease, but adds a binding and configuration
change; its availability on the current plan is not verified. Not recommended without that check.

### Record

```
item_txn(id, owner, sid, membership_type, item_id, item_hash, intent, steps, step, state, was,
         expires_at, version, created_at)
state: open | sending | done | refused | ambiguous | superseded | expired
UNIQUE (owner) WHERE state IN ('open','sending')        -- the account lease
```

### Rules

| Rule | How |
|---|---|
| Bound | owner, this session, membership type, item instance and hash, intent (from, to, equip), ordered steps. A Make room move is a step with its own item |
| Next operation | the server takes it from the record; the request names only the transaction and step number |
| **Atomic single use** | a conditional update claims step n (`open` to `sending`, matching step, version, owner, session, expiry). Zero rows changed = nothing sent |
| Location check | the step's required place, **or** a place in `was`, which holds only places this transaction itself moved the item from. Anything else is refused |
| Superseding | a new transaction for an item marks its earlier rows superseded; their `was` is never used again. Every write, single step ones included, goes through a transaction |
| Ambiguous | the row becomes `ambiguous` and **that step is never dispatched again**; a repeat returns the recorded outcome. The browser's existing hold and release rules are unchanged |
| Expiry | a step 60 s, a transaction 3 minutes. An expired `sending` step is `ambiguous`, never retried |
| Unchanged | session, CSRF, origin, `WRITES_ENABLED`, consent (rechecked before every dispatch), allowlist, definition checks, one dispatch, audit |

Operational cost: a migration (0004), a line in `worker/app/ops/post-restore.sql` (the table holds authority),
and a retention period for old rows. This is a change to the server's write boundary and needs its own review.

```mermaid
sequenceDiagram
    participant U as Browser
    participant W as App server
    participant D as Database
    participant B as Bungie
    U->>W: begin (item, to Hunter)
    W->>D: create record (takes the account lease)
    W-->>U: transaction id, steps
    U->>W: step 1
    W->>D: claim step 1
    W->>B: preflight, then write (to Vault)
    B-->>W: accepted
    W->>D: outcome, was = [Warlock]
    W-->>U: ok (grid updates, not yet verified)
    U->>W: step 2
    W->>D: claim step 2
    W->>B: preflight (may still show Warlock: in was)
    W->>B: write (to Hunter)
    B-->>W: accepted
    W->>D: done (lease released)
    W-->>U: ok
    U->>B: follow-up reads through the server, until verified
```

A refused or unknown step 2 ends with "Partly done" or "Outcome unknown", the item shown in the Vault, and the
recovery action. Nothing is resent.

## 12. Database queries and Bungie calls

Counted from `app.js`, `actions.js`, `sessions.js`, `grants.js`, `limits.js`, `audit.js` (not measured in time).

**One write** (instanced item, `POST /api/actions/*`):

| Database statement | Reads | Writes |
|---|---|---|
| session lookup (a "last seen" write now and then) | 1 | |
| consent (`game_changes`) | 1 | |
| rate limit upsert | | 1 |
| grant (token) | 1 | |
| claim `opId` | | 1 |
| re-check after preflight: session, consent, grant | 3 | |
| record outcome, audit event | | 2 |
| **Total: 10 statements, sent one by one** | **6** | **4** |

Bungie: profile `components=200`, item `components=307`, the definition (cached an hour per isolate), then the
write: 3 reads and writes, 4 when the definition is cold.

**One read** (`/api/bungie/*`): 3 statements (1 write) and 1 Bungie call. A public definition read: 1 write.

**A character to character move today** (no Make room): 2 writes = 20 statements (8 writes) and 6 Bungie calls,
plus the verification read. The same three character reads happen again for each leg and each Make room move.

Documented Free plan limits (`docs/05i-preflight.md`): 50 queries per request, 100,000 rows written a day, 10 ms
CPU a request. A write is well under the first. Follow-up reads add at most 4 reads per operation (4 writes);
one follow-up serves all open cards, not one each.

The transaction record adds about one write to begin and one or two per step. The plan's documented limits (50
queries a request, 100,000 rows written a day) leave room at clan scale, to be confirmed by the measurements.

Safe to investigate (no security change): batch the three re-check reads; batch outcome and audit; run the
character read and the item read in parallel. Not recommended: reusing the character list, or skipping the item
read when the server's record already knows the place.

## 13. Privacy and stored inventory

| Item | Rule |
|---|---|
| Stored | the accepted snapshot (item ids and hashes, places, equip and lock bits) and open ledger entries, keyed by account |
| Never stored there | tokens, cookies, API keys, transaction ids or any receipt. A transaction id lives only in memory |
| Isolation | read only while that account is the loaded one; never for a signed-out lookup of another player |
| Expiry | snapshot 24 h; ledger entries 3 minutes |
| Sign out, account switch, "Clear my cached account data" | **deleted**, not set aside with other account data |
| Elsewhere | never synced, exported, backed up or sent in telemetry |
| Storage full or evicted | treated as a first load |

`docs/privacy.md` gets the new entry.

## 14. Interface (owner decisions adopted)

| Card state | Floating card | Activity Stream and item |
|---|---|---|
| Sending, verifying | while active | kept |
| Verified | gone after 4 s | kept |
| Unconfirmed | collapses after 10 s; checking continues | kept until resolved |
| Rejected, not sent | 10 s | kept, with the reason |
| Partly done, unknown | persistent | unresolved mark on the item, recovery steps; not deletable while open |
| Later verification | brief "Verified" | updated |

Dismiss hides the floating card only. Timers start on a state change and do not restart on redraw.

- **Duplicate lock problem:** detect on the verification read and offer a repair; never an automatic write.
- **Masterwork:** gold inner outline and an explicit "Masterworked" line, from the item's state bit (plus the
  enhanced crafted rule), separate from power, tier, rarity and verdict.
- **Hover:** 600 to 800 ms delay, cancelled by moving onto a control, placed clear of the buttons.
- **Messages:** wrap in full; "1 item skipped: Distorted Engram must be collected in-game."
- **Kept:** second exotic refusal and Postmaster restriction.

## 15. Measurement and the DIM comparison

| Measure | From, to |
|---|---|
| Queue wait | click to request sent (today: eligibility reads and Make room; later also the queue) |
| Database round trips and time | counted by the server per request |
| Preflight | server time spent reading Bungie before the write |
| Write | server time of Bungie's write; and the browser's request to answer |
| Acknowledgement to render | answer received to the next frame after redraw |
| Verification | answer received to the first independent read showing it, with the number of reads |

Times within a page use `performance.now()`; verification may cross pages and uses `Date.now()`; Bungie mint
times are another clock and are reported apart. p50 from 10 samples, p95 only from 20 or more.

**Against DIM, under equal conditions:** same account, item, operation, network and device; character in orbit;
one app acting at a time, order alternated, a pause to settle between runs. DIM is measured from the outside
with the browser's network and performance panels: request to answer, and answer to redraw. DIM does not verify,
so that figure has no counterpart; report "time until the screen shows it" and "write round trip" for both.
These are live changes to the owner's inventory: the owner runs them, with their authorization.

Targets are set **after** the baseline, not before.

## 16. Performance beyond correctness

| Change | Effect | Adopt |
|---|---|---|
| Draw the accepted change on acknowledgement | feels immediate | yes |
| Draw the saved snapshot at once on page load, then refresh (DIM does this) | no empty page on navigation; bigger perceived gain than any server change | yes |
| One refresh per account across tabs (Web Lock), others reuse it | fewer reads and database writes | yes |
| Follow-up reads ask only for places and locks (102, 201, 205, or one item) | smaller, faster than a full read | yes |
| One canonical full read; sockets and stats (304, 305, 310) not re-fetched for a follow-up | less transfer and parsing | yes |
| Load definitions for visible items ahead of the first action | removes a delay on the first move | yes, within the public read limit |
| Redraw only changed tiles | matters for a 1,300 item vault | measure first |
| The fixed 300 ms pause after Make room | 300 ms per full slot | remove only if measurements show no new "no room" refusals |
| Queue writes per account | adds wait for a second, unrelated action; the screen still updates on each acknowledgement | yes, for correctness |

## 17. Regression tests

The fake Bungie must be able to hold an answer, repeat one and deliver two in the reverse order.

| Case | Expected | In `tests/e2e_cloud_sync.py` now |
|---|---|---|
| Delayed: read lags after lock, equip, both move legs | change stays; second step sent | yes |
| Out of order: older mint arrives after newer | discarded | yes |
| Out of order: two reads in flight, resolved in reverse | newest wins | to add |
| Duplicated: the same snapshot twice, same mint | second ignored; no repeated events or drops | to add |
| Duplicated: two follow-ups and a manual refresh together | one card, one "Verified" | to add |
| External change, newer mint, third place | shown; move stops | yes |
| External revert after Bungie showed ours | shown | yes (lock, equip) |
| External revert before Bungie showed ours | ours until the limit, then Bungie | limit only |
| Transaction: repeated step, two tabs, two sessions, second device | one dispatch per step; others refused, nothing sent | to add |
| Transaction: superseded, expired, other session, other item | refused, nothing sent | to add |
| Transaction: throttle refusal then retry; ambiguous step | retried; never resent | to add |
| Equip patch: both items, a partial snapshot, the invariant | both or neither | to add |
| Partial read, missing or equal mint | never replaces the snapshot | to add |
| Expiry after 3 minutes | discrepancy stated | to add |
| Stored inventory on sign out and account switch | deleted | to add |
| Follow-ups: coalesced, bounded, unrelated actions not blocked | as section 9 | to add |
| Unknown outcome | not drawn, not resent, held | yes |
| Partial completion and recovery from the Vault | card and place correct | partly |
| Navigation and reload while pending; two tabs | same view everywhere | navigation only |
| Verification never taken from the ledger | card stays open | yes |
| Latency records | three separate figures | to add |

Plus the card timers, hover, masterwork, Postmaster wording, and the existing exotic, capacity, authorization,
write disabled and Make room tests.

## 18. Delivery order

| Phase | Content | Fixes |
|---|---|---|
| 0 | Performance instrumentation | nothing; gives the baseline |
| 1 | Shared inventory state and reconciliation | flipping locks and equips, Command+R, late answers |
| 2 | Transaction queue and concurrency | overlapping actions |
| 3 | Reviewed server transaction and optimization | **stops in the Vault, moved but not equipped** |
| 4 | Interface remediation | cards, hover, messages, masterwork |
| 5 | Full regression and live staging acceptance | |

**Consequence of this order:** your two most visible failures stay until Phase 3. Phases 0 to 2 do not change the
server's location check. Production writes stay off throughout.

## 19. Phase 0 scope (the only thing to approve now)

**Goal:** today's numbers, with no change in behavior. The number and content of requests to Bungie stay the same.

| Where | Change |
|---|---|
| `worker/app/src/actions.js`, `bff.js` | count database statements and time them, time the preflight and the write or read; return a `Server-Timing` header (durations and counts only), on success and refusal |
| `cloud/cloudapi.js`, `cloud/cloudmode.js` | pass that header to telemetry |
| `core.js`, `stream.js` | record the click, send, answer, redraw and verification times; no visible change |
| `core.js` `opsReport`, `opsTelemetry` | keep the last 50 samples per operation; p50, p95 and the sample count. Numbers only: no ids, names, paths or payloads |
| `worker/app/src/adminpage.js` | a latency table in Command Operations, Browser Diagnostics (owner only) |
| tests | percentile math; a built-site test that each figure is recorded and holds no identifiers; the existing suite unchanged |

**Not in Phase 0:** any fix, the model, queue or transaction, a database migration, player-facing changes,
production, or the reproduction test (it fails on purpose and would break CI; it joins the repository in Phase 1).

**Risks:** timing code on the write path must never alter or fail a write (guarded, tested). Durations are shown
only to the signed-in player who made the request and to the owner.

**Release:** one draft pull request from `main`, reviewed. Merging and deploying to staging each need your
separate approval. Then you run the baseline: lock, unlock, equip a carried item, Vault to character, character
to Vault and a Postmaster pull, at least 10 of each (20 for lock and unlock), and the same in DIM. The two
two-step moves are recorded as failing. No automated or agent-run change to your inventory.

## 20. Still to decide (later phases)

1. The server transaction with a database migration (section 11), before Phase 3.
2. Whether the Durable Object option should be checked first.
3. How long finished transaction records are kept.
