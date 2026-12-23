# Phase 0 baseline (before any Phase 1 change)

Recorded 2026-12-22. Staging build `11e2ca26`, Worker version `e5eef521-7afa-47ed-a2cc-10135f83f27e`. Production
untouched, live writes off there. Two sources, kept apart: the owner's live run, and the local reproduction.

## 1. Live measurements (owner's run)

Preliminary. Very small samples, one day, Bungie itself was reported slow by DIM. Medians of different measures
do not add up. Not a comparison with DIM and not a production figure.

| Measure | Lock and unlock | Equip | Transfer |
|---|---:|---:|---:|
| Samples | 2 | 1 | 3 |
| Acknowledgment p50 (ms) | 6053 | 1699 | 2962 |
| Worker p50 (ms) | 5943 | 1520 | 2831 |
| D1 round trips | 10 | 10 | 10 |
| D1 duration p50 (ms) | 297 | 242 | 161 |
| Bungie preflight reads | 3 | 3 | 3 |
| Bungie preflight p50 (ms) | 5249 | 1205 | 1642 |
| Bungie write p50 (ms) | 795 | 73 | 230 |
| Verification p50 (ms) | 2104 | 1446 | 68119 |

Totals: lock 6074, unlock 4243, equip 1707, transfer p50 2986 ms. Render figure (frame after redraw, not proof
of a correct tile): equip 198, transfer 207 ms. Six writes accepted and all verified. No errors, throttling,
retries or timeouts.

Snapshots: newer 9, same 8, older 1. Mint age p50 6503 ms (19 samples). Cache words on signed-in reads: EXPIRED
21, HIT 5, DYNAMIC 5, MISS 2. Profile reads: 19 samples, p50 1602 ms, p95 8257 ms (under the 20 samples at which
p95 means much).

### Later reading of the same run (owner, same build)

Accepted by the owner as the Phase 0 preliminary diagnostic baseline.

| Measure | Samples | p50 | p95 |
|---|---:|---:|---:|
| `server.read.cacheage` | 5 | 6 s | not shown |
| `server.read.cachemax` | 23 | 5 s | 5 s |
| `server.setLockState.cachemax` | 2 | 5 s | not shown |
| `server.equipItem.cachemax` | 1 | 5 s | not shown |
| `server.transferItem.cachemax` | 3 | 5 s | not shown |
| `mintage.complete` | 20 | 6503 ms | 119598 ms |
| `server.read.worker` | 29 | 1231 ms | 3859 ms |
| `server.read.read` | 29 | 1185 ms | 3765 ms |
| `server.read.d1` | 29 | 61 ms | 397 ms |

Cache words: DYNAMIC 5, EXPIRED 22, HIT 5, MISS 2. Snapshots: newer 10, same 8, older 1. After both transfers
settled, D2CC and DIM agreed that Autumn Wind and Chattering Bone were in the Vault, both showing 1270/1300. All six
operations eventually verified, with no API errors, retries, throttles or timeouts.

What this does and does not show: the answers allow caching for 5 s, and a complete answer was up to about 120 s
old when it arrived (p95 of 20). **Neither figure says whether a cache of ours, one of Bungie's or Bungie's own
data is the source of an old answer.** That stays open.

## 2. Live defects (owner's run)

| | What happened | Manual refresh |
|---|---|---|
| A | Drag to the equipped kinetic slot: card VERIFIED, slot still showed the old weapon. DIM showed the new one | fixed it |
| B | Vault to character: item moved and stayed; character count updated at once, vault capacity only after a refresh | updated the count |
| C | Two button transfers to the Vault in quick succession: success messages with UNCONFIRMED cards, both items came back, verified after 72 and 70 s | temporarily inconsistent |
| D | Still open from before: character to character stops in the Vault; Vault to equipped moves but does not equip; old equipped weapons return after automatic refresh | |

## 3. Local reproduction

`python tests/repro/inventory_sync.py` on `main` `11e2ca26`, run twice with identical results: **18 pass, 21
fail** of 39 checks. The 20 checks recorded before are unchanged (7 pass, 13 fail). Fake Bungie, built cloud
site, nothing leaves the machine.

| Check | Result | Live defect | Fixed by |
|---|---|---|---|
| 8 of the 13 earlier failures: lock flips back, not marked waiting, no self verification, older answer undoes (lock, equip) | fail | D | Phase 1 |
| The other 5: both legs of a character move, shown on the target, not sent back half way, Vault to equipped sent, shown equipped | fail | D | **Phase 3** |
| A1 card says Verified and the tile is new | pass | | |
| A2 still new after the late follow-up read | fail | A | Phase 1 |
| C1 two writes, C4 only the shown item verified | pass | | keep |
| C2 neither item returns, C3 a half caught-up read keeps the other | fail | C | Phase 1 |
| D1 repeated snapshot, D3 no false drop or dismantle | pass | | keep |
| D2 older snapshot not applied | fail | older snapshot | Phase 1 |
| E1 button transfer survives a late read; E1 drag the same | fail, fail | C | Phase 1 |
| E2 button and drag end in the same place | pass | | keep |
| F1 vault count right at acceptance, F2 after a late read | fail, fail | B | Phase 1 |
| G1, G2 later and third place changes from outside are shown | pass | | keep |
| H1 unknown outcome not drawn, H2 no second send | pass | | keep |

So 16 of the 21 failures belong to Phase 1 and 5 to Phase 3.

The fake Bungie's single item read can now carry the lock bit and equipped flag (`tests/cloud/harness.mjs`),
only when a test sets them. Limits of the reproduction: it controls which reads are late; it does not show how
long the real Bungie stays late, or which cache answers.

## 4. After Phase 1: reproduction (merged as `126703e4`)

`tests/repro/inventory_sync.py`. `tests/e2e_cloud_sync.py` runs it in CI and passes only when exactly the five Phase 3
checks fail.

### Counts

| Stage | Lines reported | Pass | Fail | What the lines are |
|---|---:|---:|---:|---|
| Baseline, `main` 11e2ca26 | 39 | 18 | 21 | 38 checks and 1 line printed by a wait that timed out |
| First implementation | 41 | 36 | 5 | the same 38 checks (the timeout line is gone because the wait succeeds) and I1, J1, K1 |
| Draft PR at 5b9fd734 | 51 | 46 | 5 | those 41 and L1, L2, L3, M1, M2, M3, G3, J2, K2, K3 |
| After the freshness correction | 54 | 49 | 5 | those 51 and R1, R2, R3 |

So 18 + 15 checks that went from fail to pass + 3 added = 36, and 36 + 10 added = 46. The 16 targeted failures are
those 15 checks and the timeout line. **No check was removed, replaced or merged**, and every assertion line that
was on `main` is unchanged in the four existing test files (compared line by line). The five that remain only gained
an id in their name.

### Remaining failures (Phase 3)

| Id | Check |
|---|---|
| P3-1 | both legs of a character to character move are sent while the reads still show the start |
| P3-2 | and the item is shown on the other character |
| P3-3 | a half way answer does not send it back to the vault |
| P3-4 | Vault to equipped: the move and the equip are both sent |
| P3-5 | and it is shown equipped |

All five come from the app server refusing the second step while Bungie's read still shows the old place: P3-1 and P3-4
are the refused steps, P3-2, P3-3 and P3-5 follow from them (`05m-phase2-plan.md` section 1).

### Added checks

I1 same items in another order draw the same. J1, K3, L3 follow-up reads stop (verified, signed out, replaced
equip). J2 no more are made once the 3 minute budget is used. K1, K2 sign out and account switch delete pending changes. L1, L2 a replaced equip is not left waiting and
is never called verified. M1, M2, M3 a pending item is not a cleanup candidate. G3 a move back made elsewhere before
Bungie showed ours is held, then drawn after the 3 minutes. Elsewhere: `tests/e2e_inventory_makeroom.py` N1 (no
extra Make room move), N2 (a pending item is never picked) and N3 (a scan in the middle of a Postmaster run adds
no move), and `tests/inventory_model_tests.js`. The tests for the last review's fixes (N1, N3, replaced equip,
verified equip against a later move, ordering, J2) were each run with their fix removed and failed.

R1 to R3: an older answer showing the requested state neither settles nor undoes a transfer or a lock, and a newer
one settles it. At 5b9fd734 R1 and R3 fail, as do 10 of the new model checks.

### Setup and timing adjustments

| Test | Change | Why |
|---|---|---|
| `repro/inventory_sync.py`, `e2e_cloud_api_compat.py`, `e2e_cloud_write_safety.py` | clear the pending changes before loading the next scenario's page | pending changes survive navigation by design, so the previous scenario's change hid the item the next one waits for |
| `e2e_cross_tab_refresh.py` | wait for the other tab's read before counting it | that tab now shows the lock before its own 400 ms refresh |
| `cloud/harness.mjs` | a single item read can carry the lock bit and equipped flag, when a test sets them | the fake could not express a fresh item read over a late profile |
| `repro/inventory_sync.py` | also clears the newest-seen mint between scenarios | a new scenario rewinds the fake timestamps, which real Bungie does not do |
| `repro/inventory_sync.py` | item 555 and a second carried weapon added for the new cases | original scenarios do not include it |

## 5. After Phase 1: live run on staging (2026-12-22)

Build `126703e4`, Worker version `66c8d3bd-76fb-4ee1-8f5c-571d78cb441c`, read back and verified (served build read by
the owner in the admin console). Owner's run against DIM on one account. Production untouched.

### Acceptance

| Scenario | Result |
|---|---|
| Equip on the Warlock: stays shown and verifies | passed |
| Drag Vault to Warlock: shown at once, verified after 13 s | passed |
| Warlock to Vault (second weapon), verified | passed |
| Return the dragged weapon to the Vault | **failed twice** (refused, nothing sent); passed after a manual refresh |
| Lock, verified after 31 s; unlock, verified | passed |
| Lock made in DIM appears by itself (about 9 s, from screenshot times) | passed |
| No accepted item jumped back | passed |
| Final Vault count equals DIM (1272/1300) | passed |
| Vault count while working | **a temporary discrepancy**, corrected by the next refresh; not explained |
| Character to character; Vault to equipped | not run (Phase 3, still expected to fail) |
| Postmaster pull; item moved in DIM; account switch or sign out | not run |

The refused return: a stale single item preflight answer is the **reproduced local cause and the likely live cause,
not a confirmed live root cause** (the live reason code was not recorded).

Vault ordering: by code inspection the Vault list and the Vault column of Characters are sorted on every draw by fixed
keys with the instance id last, so it is not first in, first out. The temporary count discrepancy stays **open**.

Result: **conditional owner acceptance on staging. Not a production release approval.** DIM also showed old data for a
while (its tooltip gave ages of 2 m 5 s and 1 m 42 s).

### Diagnostics (cumulative, two days, includes pre Phase 1 samples)

**Not a benchmark of Phase 1.** The samples are mixed and small, and a median over both builds cannot be split.

| Measure | Phase 0 | Cumulative after |
|---|---:|---:|
| Transfer verification p50 (ms) | 68119 (n=3) | 1737 (n=7) |
| Transfer acknowledgment p50 | 2962 | 2962 |
| Transfer total p50 | 2986 | 2986 |
| Transfer render p50 | 207 | 220 |
| Transfer Worker p50 | 2831 | 2074 |
| Transfer Worker write p50 | 230 | 173 |
| Lock acknowledgment p50 | 6053 | 6297 |
| Profile read p50 | 1965 | 2492 |
| Profile read p95 | 8257 | 20546 |
| D1 read p50 | 61 | 79 |
| Snapshot age p50 | 6503 | 5173 |
| Snapshot age p95 | 119598 | 154894 |

The verification median must not be read as a speed up: the times seen on screen for the new build were 13 s and 31 s.
The higher profile read and snapshot age p95 show Bungie answers can still be late by minutes.

Outcomes: accepted and verified equip 2/2, lock and unlock 4/4, transfer 7/7; transfer not sent 2. Snapshots newer 64,
older 11, same 22. Profile reads 99, Worker read observations 140. No throttles, retries or timeouts. Cache words
DYNAMIC 33, EXPIRED 101, HIT 10, MISS 10; `server.read.cacheage` p50 6 s (n=9), `server.read.cachemax` 5 s (n=106),
`server.transferItem.cacheage` 2 s (n=1), `server.transferItem.cachemax` 5 s (n=9). For a transfer these describe the
server's last private read before the write (the item check).

"Bungie answers" shows nine TransferItem observations and two errors. **The two are the app server's own refusals**, not
errors from Bungie: the page records any answer that is not a success as an error (`cloud/cloudmode.js`), and 7
accepted + 2 not sent = 9. The note "in-game changes are off on this server" in that view is fixed text in the perk
history section and is out of date; see `05m-phase2-plan.md` 2A.

## 6. After 2A: live run on staging (2026-12-23)

Build `037b7d2f` (PR #182), Worker version `5ce5cca0-39cb-400b-8601-c374abf148e7`. The served build was independently
confirmed by the owner in the admin console, with the STAGING badge and live in-game changes on; the deployment was
then read back and verified.
Page tests on the merged commit: 179, 0 failed. The figures below are the owner's run as reviewed from screenshots and
Browser Diagnostics by the independent reviewer; the screenshots are not in this repository. Production untouched.

### Acceptance

| Scenario | Result |
|---|---|
| Six transfers in two rounds | passed, all verified |
| Unlock and lock of one weapon | passed, both verified |
| Equip on the Warlock | passed, verified |
| Repeat of the refused sequence | **the refusal did not recur** (not shown to be fixed) |
| No item snapping back, final inventory counts | passed |
| Postmaster pull | not run (no eligible item) |

9 of 9 live operations succeeded, with no new refusal, unknown outcome, recorded error, throttle, retry or timeout.

Result: **passed on staging for the operations tested. Not a production release approval.** The owner reports it now
feels similar to DIM; that is an impression, not a controlled comparison.

### Diagnostics (cumulative, includes samples from earlier builds)

**Not a benchmark of 2A**, and none of these medians shows a change in speed.

| Measure | Value |
|---|---|
| Transfer accepted / verified | 13 / 13 |
| Lock and unlock accepted / verified | 6 / 6 |
| Equip accepted / verified | 3 / 3 |
| Transfer refusals and errors | 2, both from the Phase 1 run (before 2A they counted as errors) |
| "Refused by the app" and "Outcome not known" tables | empty |
| Transfer total p50 (ms) | 2986 |
| Equip total p50 | 3258 |
| Lock total p50 | 6074 |
| Unlock total p50 | 5200 |

Confirmation delays of 11, 49, 96 and 114 seconds were observed. Each accepted change was confirmed by a later read,
including reads made with the app's own refresh. Older snapshots arrived with both `EXPIRED` and `HIT` cache words, so
the word alone does not tell an old answer from a new one.

### Cloudflare CPU figures (separate from the acceptance above)

The figures above are functional results and browser wall clock timings. **They are not performance acceptance.** The
owner also supplied Cloudflare's Worker figures on 2026-12-23, recorded in `worker-cpu.md`: CPU P99 25 ms for the
current version alone, and 17 ms (overview panel 15 ms) over seven days and all versions, against a target below 8 ms.
The CPU gate for each route remains open. No 2A regression is established. Passing the operations above is neither
performance acceptance nor production approval.

## 7. Live follow up on staging (2026-12-23)

Build `037b7d2f`, Worker version `5ce5cca0`. Run by the owner and reported from the browser's network log, the app,
and DIM. The logs and screenshots are not in this repository. Browser Diagnostics counts were not reported for this
run. Production untouched.

### Unknown write and recovery (issue #175)

Chrome "Request conditions" blocked the exact `/api/actions/setLockState` URL of the staging site (Chrome rejected the
wildcard pattern first suggested). A blocked request never leaves the browser.

| Step | Observed |
|---|---|
| Two lock attempts with blocking on | both blocked (zero bytes transferred), both items held; a further attempt was refused as Not sent |
| Blocking off, refresh in the app | both holds remained |
| Review, "I checked, allow it", for each | both holds released; no further lock request. The second item's name and its independent state check were not captured |
| Barrow-Dyad (550, Vault) unlocked normally | HTTP 200 in 3.19 s, Verified after 36 s |
| Blocking on, one Lock attempt | blocked; Unconfirmed, held; still held after a refresh |
| Blocking off, confirmed unlocked in DIM, then locked in DIM | the app saw the locked state and released the hold, with no Review and no further request. The card read Verified, "Bungie showed it after 249 s" (measured from the blocked attempt, not the DIM change). The original locked state was restored |

Network log: three blocked `setLockState` attempts and one successful unlock; no other lock request. A full browser
reload was not reported as tested.

**The card said Verified for a change this app did not make.** The request was blocked, and the lock was done in DIM.
A matching state is not proof that the app's write ran (backlog).

### Issue #175 against its acceptance criteria

| Criterion | Seen live | Automated |
|---|---|---|
| 1. A later read showing the change lifts the hold | yes, once (a lock) | `e2e_cloud_api_compat.py`, `e2e_cloud_txn_reconcile.py` |
| 2. A read not showing it leaves the item blocked, and Review works | yes; accepted for two items | `e2e_cloud_api_compat.py` opens Review but declines it; accepting is tested only on the direct build (`e2e_write_retry.py`) |
| 3. No older, other account or public read lifts a hold | **not observed** | older and other account: `e2e_cloud_write_safety.py`. Public: no test names holds; `cloudmode_tests.mjs` checks that public reads never reconcile cards, and `releaseHolds` sits behind the same condition in `cloudmode.js` |
| 4. Nothing is ever resent | yes, in the network log | yes |

Assessment: closing is defensible if the owner accepts criterion 3 on the automated evidence and that shared condition.
Limits to state with it: only locks were tested live; the second item's details were not captured; no full browser
reload was tested live (automated in `e2e_cloud_write_safety.py`); the blocked requests never reached the app server.
Closing it would not approve production writes. Whether to close it is the owner's decision.

### Two step moves

| Operation | First request | Second request | App | Checked after |
|---|---|---|---|---|
| Ace of Spades, Warlock to Titan | `transferItem` to the Vault, 200, 3.15 s | `transferItem` to Titan, **409**, 299 ms | Partly done | refreshed app and DIM: in the Vault. Warlock 78 to 77, Titan 18 unchanged, Vault 1272 to 1273 |
| Autumn Wind, Vault onto the Warlock's equipped Kinetic slot | `transferItem`, 200, 2.97 s | `equipItem`, **409**, 293 ms | moved but not equipped; equip Not sent | refreshed DIM: carried by the Warlock, Festival Flight still equipped. Vault back to 1272 |

Both second requests answered exactly `{"error":"item_moved","sent":false,"itemRead":"answered"}`. The app server
refused them, nothing was sent to Bungie for the second step, and neither was retried.

This reproduces both Phase 3 second step refusals live. It does **not** establish why the item read disagreed, and it
does not reproduce the Phase 1 refusal, which was a later, separate action.
