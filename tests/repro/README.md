# Reproduction of the live inventory failures

**Since Phase 1:** 49 pass and only the 5 Phase 3 checks fail, P3-1 to P3-5 (both legs of a character move, shown
on the target, not sent back half way, Vault to equipped sent, shown equipped). Counts are reconciled in
`docs/05m-phase0-baseline.md` section 4. `tests/e2e_cloud_sync.py` runs this file in CI and
passes only when exactly those fail. The history below is from before Phase 1.

`inventory_sync.py` drives the built cloud site against a fake Bungie that lags after writes, as the real one did.
It **fails on purpose** until Phases 1 to 3 are done, so `tests/run_all.py` does not pick it up (it only runs
`tests/e2e_*.py`). Phase 1 moves it back. Run: `python tests/repro/inventory_sync.py` (needs `npm ci` in
`worker/app`).

Recorded result for the first 20 checks on `main` 02be3113 and again with the Phase 0 instrumentation
(identical): **7 pass, 13 fail** (plus the page-error check, which passes).

With the cases from the owner's staging run added, on `main` 11e2ca26, two identical runs: **18 pass, 21 fail**
of 39. Which phase fixes which: `docs/05m-phase0-baseline.md`. The added checks:

| Result | Check |
|---|---|
| ok | A1 the card says Verified: the equipped tile shows the new weapon |
| FAIL | A2 and still does after the follow-up read answers late |
| ok | C1 two quick button transfers send one write each |
| FAIL | C2 neither item goes back to the character when reads answer late |
| FAIL | C3 a read showing only one transfer keeps the other one |
| ok | C4 and verifies only the one it shows |
| ok | D1 the same snapshot twice changes nothing and logs nothing |
| FAIL | D2 an older snapshot arriving afterwards is not applied |
| ok | D3 and creates no drop or dismantle entries |
| FAIL | E1 button: the transfer survives a late read |
| FAIL | E1 drag: the transfer survives a late read |
| ok | E2 button and drag end in the same place |
| FAIL | F1 as soon as Bungie accepts, the vault count includes the item |
| FAIL | F2 and still does after a late read |
| ok | G1 a later move made in DIM or the game is shown |
| ok | G2 a newer answer with a third place is accepted even before ours was seen |
| ok | H1 an unknown outcome is not drawn as moved |
| ok | H2 asking again sends nothing |

The first 20:

| Result | Check |
|---|---|
| FAIL | a stale answer after Lock: the locked copy still shows locked, its duplicate does not |
| ok | and nothing is called Verified from the app's own memory of the click |
| FAIL | the item is marked as waiting for Bungie |
| FAIL | timed out waiting for JSON.parse(localStorage.getItem('stream')\|\|'[]').filter(e=>e.kind==='txn')[0].status === 'verified' |
| FAIL | once Bungie shows it, the card verifies by itself |
| ok | the waiting mark goes |
| FAIL | an older answer arriving later does not undo it |
| FAIL | the same on another page after navigating there |
| ok | a genuinely newer change from the game or DIM still comes through |
| FAIL | a stale answer after Equip: the new weapon stays in the slot |
| FAIL | and an older answer later does not bring the old weapon back |
| ok | a newer external equip is shown |
| FAIL | both legs of a character to character move are sent while the reads still show the start |
| FAIL | and the item is shown on the other character |
| FAIL | a half way answer does not send it back to the vault |
| FAIL | Vault to equipped: the move and the equip are both sent |
| FAIL | and it is shown equipped |
| ok | a change from outside is still seen and stops the move |
| ok | unknown outcome: not shown as locked, not resent |
| ok | no indefinite override: if Bungie never shows it, Bungie's answer wins after the limit |
