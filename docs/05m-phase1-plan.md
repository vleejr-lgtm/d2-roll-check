# Phase 1 implementation plan: one inventory state

Status: **merged as `126703e4` (PR #180) and deployed to staging 2026-12-22. Conditional owner acceptance on staging;
one scenario failed and one observation is open (section 11). Not approved for production.** Follows
`05m-inventory-reliability-proposal.md` (revision 2) and `05m-phase0-baseline.md`. Section 0 records what was built;
where it differs from the plan below, section 0 is right.

## 0. As built

Not approved and not built: verification of a transfer by a single item read (section 5), part 1S (section 4).

| Plan said | Built | Why |
|---|---|---|
| Store the last accepted answer in IndexedDB | kept in page memory only | design review: no mixing of answers, no stored inventory. Only the pending changes (`invLedger`) are stored |
| Equal or missing mint is ignored | drawn as it is, never kept as the baseline when missing | only a strictly older answer can undo anything |
| Drop an entry when Bungie shows it | kept until 3 minutes, not applied to answers from then on | a page or tab still holding an older answer would undo it |
| Remove success messages | each says it is waiting for Bungie | about 30 places, and screen readers and one test rely on them |
| Changes in `cloud/cloudmode.js`, `timing.js`, `adminpage.js` | none | both read paths already report to `reconcileTxns`; the per cache word measurement is not built |
| Make room counts a slot as taken if either view says so | counts the drawn view, never picks a pending or displaced item | otherwise it moves items for nothing; Bungie's "no room" stays authoritative |

Rules added by the two advisor reviews:
- **Freshness (independent review of 5b9fd734).** A profile answer settles or drops a change only if it is newer than
  every answer seen before the write and no older than the newest seen since (`invMint`: the starting point is kept
  an hour, older answers are refused for 5 minutes). An older or
  replayed answer can show the very state the write asks for and proves nothing. Before this, such an answer settled
  a transfer, lock, equip or pull and the item jumped back. With nothing seen to compare against, no profile answer
  settles the change: verification or the 3 minutes end it. Card verification is unchanged; it already ignores
  answers not newer than the one seen before the write.
- An item missing from an answer is not treated as moved elsewhere.
- Another weapon in the slot counts as an outside change only 30 s after the equip, so a swap made in game just
  before it is not mistaken for a later one.
- A change that ends where it started (lock then unlock, A to B to A) proves nothing by matching; it is held until
  3 minutes.
- Postmaster stacks are never in the ledger; a redraw keeps what the page already knows about them, waits while a
  Postmaster run or a move is going on, and keeps each character's record so a Make room holding one is not misled.
- An equip replaced by a later one settles with it, and its card stops waiting.
- Follow-up reads stop as soon as every change is verified or shown.

**Files.** New: `inventory.js`, `tests/inventory_model_tests.js`, `tests/e2e_inventory_unit.py`,
`tests/e2e_cloud_sync.py`, `docs/05m-phase0-baseline.md`, this file. Changed: `core.js`, `stream.js`,
`character.html`, `vault.html`, `index.html`, `armor.html`, `loadouts.html`, `armorview.js`, `weaponview.js`,
`theme.css`, the script tag in `migrate.html`, `shaders.html`, `today.html`, `tower.html`, `vendors.html`,
`tools/deploy/site-inventory.js`, `CLAUDE.md`, `docs/privacy.md`, `docs/progress.md`, `docs/05m-backlog.md`,
the proposal (one pointer line), tests (`cloud/harness.mjs`, `repro/*`, `e2e_cloud_api_compat.py`,
`e2e_cloud_write_safety.py`, `e2e_cross_tab_refresh.py`).

**Requests.** No new write and none resent. Extra reads: at most 6 profile reads (components 102, 201, 205) per
account in any 3 minutes, at 5, 15, 30, 60, 120 and 170 s after the latest acknowledgment, only while a change is
unverified. Page refreshes are unchanged.

**Limitations.**
- A change made in DIM or the game back to where the item was, before Bungie ever showed ours, is hidden for up to
  3 minutes.
- After moving to another page, an older answer can show an outside change late (nothing is stored to compare with).
- Character to character and Vault to equipped still fail until Phase 3.
- Bungie does not answer sooner. After 170 s the only reads are the ordinary 60 s refresh.
- My Weapons and Armor Triage move and relock their cards; duplicate ranking updates at the next scan.
- The Loadouts page and optimizer draw Bungie's answer as it is.
- Nothing here has run against real Bungie; no live test has been done.
- The fixes from the focused review have tests that fail without them, and the suite, not a further review.
- An answer made before the write but newer than anything this browser had read (moved away and back elsewhere,
  unseen) can still settle it: Bungie's write answer carries no time to compare with.
- If Bungie's timestamps jumped ahead and then back, an outside change could stay hidden for up to 5 minutes.
- No page test runs the full 3 minutes with Bungie never showing a change; the 6 read cap is tested in the model
  and by J2.

**The 3 minute rule.** A pending change is what this browser remembers, never Bungie's state.

| Situation | What is drawn |
|---|---|
| Bungie has not shown it yet | the accepted change, marked waiting until verified |
| Verified by a read | the accepted change, no mark; still protected from older answers |
| Bungie has shown it | Bungie's answers from then on; older answers still show the change in that page |
| A newer answer shows a third place | that place, at once; the card says it changed elsewhere |
| A newer answer shows the place it came from, before ours was ever seen | **the accepted change, for up to 3 minutes**, then Bungie's (G3) |
| 3 minutes pass without Bungie showing it | Bungie's answer; the card says it was never shown; never marked verified |
| Sign out or account switch | pending changes are deleted |

Follow-up reads end when nothing is unverified and no card is open, when 6 have been made in 3 minutes, when the
account changes, or at 170 s.

**Deferred.** The cache measurement in section 3 step 2 (mint order per cache word, per read and body time) is not
built. It needs `worker/app/src/timing.js`, is measurement only, and is listed in `05m-backlog.md`. The source of
old answers stays undetermined.

**Advisor (Opus, as a subagent).** Design review before building: eight correctness and two safety findings, all
adopted. Diff review: seven findings, all fixed. A check of those fixes: three more (one could have
sent an unneeded Make room move), all fixed. A focused review of those three before the pull request: two more
defects (a background scan during a Postmaster run could still cause an unneeded Make room move; verifying an equip
also marked a later move of the displaced item verified) and one wrong card note, all fixed, each with a test.

## 1. What the live run changes in the proposal

| Proposal item | Live run | Now |
|---|---|---|
| D1, D2 two step moves | still open | cause unchanged; Phase 3 |
| D3 equipped weapon flips | reproduced as A | mechanism now shown (below) |
| D4 lock icons flip | not reported this run | still reproduces locally; Phase 1 |
| D5 slow verification | 68 to 72 s for transfers | cause found (below) |
| D6 "done" with "unconfirmed" | reproduced in C | Phase 1 |
| D7 to D10 interface | not tested | stay in Phase 4 |
| Counters | new (B) | Phase 1 |
| "Cache at Cloudflare's edge not verified" (section 5) | HIT and EXPIRED seen | provenance still open (section 3) |

## 2. Why each defect happens

**A. Verified, but the old weapon is shown.** Two different reads feed the card and the page.
`confirmWrite()` checks an equip with a **single item** read and marks the card verified. The page does not take
anything from that read: it redraws from its own **profile** read 2.5 s later (`refreshSoon`), and a late profile
overwrites the optimistic change. A verified card is final, so nothing looks again. Reproduced (A2). A second
route is visible in code, not reproduced: a read already in flight when the write is accepted replaces the page's
state with older data, and `scan()` then skips the follow-up because one is running.

**C. Items come back.** Each page replaces its inventory with whatever it last read. The accepted change lives
only in that page's arrays. Buttons and drag behave the same (E1, E2).

**B. Counts disagree.** Item lists are edited at once; vault slots (`readSpace`) are only computed from a read.

**Why about 70 s.** After acceptance there are exactly two early looks: the confirmation read and the 2.5 s page
refresh. If both are late, nothing reads again until the 60 s automatic refresh (checked every 5 s). That sum
matches 68 to 72 s. So 70 s is when the app **next looked**, not how long Bungie was late: that lies somewhere
between a few seconds and 70. Lock and equip verified in 1.4 to 2.1 s using the single item read; transfers use
the profile read. With 6 writes this suggests, but does not prove, that the item read catches up sooner.

| Moment | What it means | Today |
|---|---|---|
| Acknowledgment | Bungie accepted the write | 1.7 to 6 s |
| Correct tile and counts | what the player sees | at once, then can revert |
| Verification | an independent read shows it | 1.4 s, or about 70 s |
| Background refresh | 2.5 s once, then every 60 s | the gap above |
| Snapshot order | `responseMintedTimestamp` | recorded, never used to draw |

The render figure from Phase 0 times a frame after a redraw. It does not show the right item was drawn, and is
not used as an acceptance measure.

## 3. Cache provenance (separate investigation)

The words are `CF-Cache-Status` on Bungie's answers **as the Worker received them**, the last signed-in read of
each request (profile or item). Cloudflare's documentation says a Worker's `fetch` to another zone reads through
that zone's cache, otherwise through the Worker's own, and that a request with `Authorization` is cached only if
the answer says `public`, `s-maxage` or `must-revalidate` (Free, Pro, Business). So some Cloudflare cache holds
these answers. **Which one is not established**, and nothing shows our Worker asked for it: it sets no cache
option. HIT could serve an old profile; this is not shown either.

Steps, in order, each measured: (1) from the owner's screenshot, the `server.*.cacheage` and `.cachemax` rows;
(2) in Phase 1, record mint newer, same or older **per cache word**, and `Age`, separately for profile and item
reads; (3) only if stale answers line up with HIT, propose `cache: 'no-store'` on signed-in Worker reads as its
own reviewed change. Cloudflare documents that the option exists, not its effect here, so it is an experiment.

## 4. Preflight reads and database round trips

### Bungie, before each write (`actions.js` `preflight`, one after another)
| Read | Purpose | Needed? |
|---|---|---|
| Profile `components=200` | the named character is on this account | needed for Vault to character and lock. For equip, to Vault and pull, the item read already has to show the item on that character, so it is a second proof there |
| Item `components=307` | this exact copy is on this account, hash matches, where it is now | essential |
| Item definition | non transferable, `allowActions`, Postmaster side effects | essential rule, public data. Cached per isolate for an hour, but the median of 3 reads shows it is usually cold |

### D1, per write (10, matching the measurement)
| # | Statement | Purpose | Could change |
|---|---|---|---|
| 1 | session | who is asking | no |
| 2 | consent | Allow In-Game Changes | no |
| 3 | rate limit upsert | 120 a minute | no |
| 4 | grant | Bungie token | no |
| 5 | claim `opId` | no duplicate dispatch | no |
| 6 to 8 | session, consent, grant again | nothing changed during the preflight | one `batch`, same statements: saves 2 trips |
| 9, 10 | outcome, audit | record | one `batch` would tie them: a failed audit would also lose the outcome. Keep, or decide separately |

(A "last seen" update adds an eleventh now and then.) D1 is 0.16 to 0.3 s. Preflight is the larger part.

### Optional part 1S (server speed, its own pull request and approval)
1. Run the character, item and (for transfer and pull) definition reads in parallel, judged in today's order.
2. Cache the **public** definition read across isolates for the same hour.
3. Batch statements 6 to 8.

No check is removed, no write rule changes. Gain not estimated: Phase 0 sums the three reads and stops its clock
before the answer body is read. Phase 1 adds per read and body timing first. **Not recommended:** dropping the
character read, or caching sessions, consent or character lists.

## 5. Architecture

As proposal sections 7 to 9 and 13, with one concrete shape: the model is a function over Bungie's profile
answer, so the pages' existing parsers keep working.

```
bungie() answer (raw) ──> reconcileTxns, releaseHolds            (verification: raw only, unchanged)
        │
        └─> InvModel.effective(raw) ──> readChars / readSpace / trackDrops ──> pages
                 = newest accepted snapshot + ledger of accepted changes
bungieAction() accepted ──> ledger entry ──> "d2rc:inventory" event ──> redraw
```

- **Order.** Snapshot rules of proposal section 7: newer replaces, equal is ignored, older is discarded, missing
  mint never becomes the baseline, partial reads never replace.
- **Ledger.** One entry per accepted write, from the one place every write passes, so buttons, drag, Postmaster
  and Apply behave alike. Keyed by item instance, so several changes live side by side. Applied whole or not at
  all.
  - Equip records the weapon that was equipped and returns it to the inventory in the same entry: one equipped
    item per slot, else the entry is dropped and Bungie is shown.
  - Counts need no code of their own: the entry moves the item inside the raw lists that are counted.
- **Outside changes.** A newer answer showing a third place, or a return after Bungie had shown ours, is accepted
  at once (G1, G2). Unresolved after 3 minutes: Bungie wins and the card says so. No entry lives longer.
- **Waiting is visible.** Tiles with an open entry carry a "waiting for Bungie" mark. One message per action: the
  success toasts that duplicate a card go.
- **Follow-up reads.** 5, 15, 30, 60, 120, 180 s after the latest acknowledgment, at most 6, one scheduler per
  account (Web Lock), primary components only, stopping when nothing is open. When only one card is open, a
  round may read that single item instead of the profile, and a transfer may then be verified by it, under the
  same rules as other cards. This changes what counts as verification and is called out for approval.
- **Unknown outcomes** never enter the ledger, are never resent, and keep today's hold and Review button.

## 6. Files

| File | Change |
|---|---|
| `inventory.js` (new) | `InvModel`: ordering, ledger, effective view, expiry, storage. No requests, no DOM |
| `core.js` | ledger entry on accepted write (wrapped so it cannot affect the write); follow-up scheduler; delete on sign out, account switch, clear data |
| `cloud/cloudmode.js` | the same read handling on the built site, which replaces `bungie()` |
| `character.html`, `vault.html`, `index.html`, `armor.html` | draw from the effective view; redraw on the event; waiting mark; drop duplicate toasts |
| `stream.js` | Postmaster and tap to move use the model; card wording |
| `theme.css` | waiting mark |
| `worker/app/src/timing.js`, `adminpage.js` | measurement only: per read and body time, mint order per cache word |
| `tools/deploy/site-inventory.js`, `CLAUDE.md`, `docs/privacy.md` | new file, new keys (`invLedger`, stored snapshot) |
| tests | `tests/inventory_model_tests.js` (new) with its `e2e_` wrapper; the Phase 1 checks move to `tests/e2e_cloud_sync.py`; the 5 Phase 3 checks stay in `tests/repro/` |

`loadouts.html` keeps planning and applying from raw reads. No D1 schema, route or `wrangler.toml` change.

## 7. Test plan

1. Model, in node: every row of the stale or external table; equip pair; several items; expiry; partial read;
   equal, older and missing mint; account switch.
2. Built site with the late Bungie: the 16 Phase 1 failures pass, the 18 checks that pass now still pass, and only
   the 5 Phase 3 checks fail (33 of 38; the 39th line of the baseline was a wait that timed out).
3. To add: two reads resolved in reverse; a read in flight across a write; verification never taken from the
   ledger; follow-up count and stop; Make room never chooses from the ledger alone; storage deleted on sign out;
   two tabs; the `file://` pages (no cloud) behave the same.
4. Fault injection: a broken model or full storage never changes a write and falls back to today's drawing.
5. Full suite once before review; `mutation_audit` counts unchanged.
6. Owner on staging: repeat A, B and C without touching refresh.

## 8. Acceptance criteria

- A, B, C do not happen: the tile and both counts are right at acknowledgment and stay right.
- "Verified" only from a read made after the write, never from the ledger.
- No older or equal snapshot changes what is shown.
- A change made in DIM or the game appears at the next newer read.
- No pending state outlives 3 minutes; no write is repeated; no new write path.
- At most 6 extra reads in a 3 minute window per account.
- Live: card verified within one follow-up step of the first read that shows the change.

Phase 1 does **not** make Bungie answer sooner. A transfer may still say "waiting" for a minute; it will not
jump back.

## 9. Security considerations

- The ledger and stored snapshot are display only. They never feed verification, hold release, write preflight,
  Apply Loadouts or cleanup advice.
- Decisions that read page state need care, because that state is now the effective view: Make room must count a
  slot as taken if Bungie **or** the ledger says so and never pick an item on the ledger's word; for protection,
  an item locked or equipped in either view counts as protected.
- Session, CSRF, origin, consent, allowlist, `WRITES_ENABLED`, rate limits, audit and `opId` are untouched.
- Stored data is per account, deleted on sign out and switch, never synced, exported or sent in telemetry
  (proposal section 13).
- The Opus advisor the project policy asks for was not available when this was written. A review of the ledger
  and of the verification step in section 5 is recommended before merge.

## 10. Phase boundaries

| Phase | In | Not in |
|---|---|---|
| 1 | shared state, ordering, ledger, follow-up reads, counts, waiting mark, one message, measurement | write order, server checks |
| 1S (optional) | parallel reads, definition cache, one D1 batch | any check or rule |
| 2 | superseded by `05m-phase2-plan.md`: a queue alone does not fix the live refusal | |
| 3 | server held transaction and database migration (two step moves) | needs its own review and approval |
| 4 | floating cards, hover, messages, masterwork | |

Risk to name: the model sits under four pages. Release it behind a local switch (`invModel`, on by default on
staging) so it can be turned off without a redeploy.

## 11. Staging acceptance (2026-12-22)

Staging Worker version `66c8d3bd`, read back and verified. Full results and diagnostics:
`05m-phase0-baseline.md` section 5.

- **Passed:** accepted changes stayed shown; verification of equip, transfer, lock and unlock; a lock made in DIM
  appeared by itself; final Vault count equal to DIM.
- **Failed:** returning a just moved weapon to the Vault was refused twice, nothing sent. A stale single item preflight
  answer is the reproduced local cause and the likely live cause, not a confirmed live root cause. The same refusal is
  behind all five Phase 3 failures. The server check involved is unchanged by Phase 1. See `05m-phase2-plan.md`.
- **Open:** a temporary Vault count discrepancy, not explained.
- **Ordering:** confirmed by code inspection as fixed sorting on every draw, not first in, first out.
- **Not run live:** character to character, Vault to equipped, Postmaster pull, an item moved in DIM, account switch.
- The limitations in section 0 stand.
