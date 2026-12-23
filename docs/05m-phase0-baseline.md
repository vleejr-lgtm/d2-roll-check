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

## 4. After Phase 1 (local, not deployed)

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

All five come from the app server refusing the second step while Bungie's read still shows the old place.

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
