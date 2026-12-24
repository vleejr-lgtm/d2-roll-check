# Issue #175: proposed amendment to its acceptance criteria

Status: **proposal for the owner. The issue and its criteria are not changed by this document.** Written Dec 23 2026.

## Why

The owner decided on Dec 23 2026 that no inventory reading may lift a hold after an unknown outcome; only the player's Review
may. Criterion 1 of the issue says the opposite: that a reading which shows the change lifts the hold. Both cannot be met.

A reading that shows the wanted state does not prove the change happened. The item may have been in that state before, the
answer may be old, or the game or DIM may have done it (`05m-verification-evidence.md`).

## Current and proposed

| # | Now | Proposed |
|---|---|---|
| 1 | On a built cloud site, a later read that shows the requested change lifts the hold. | On a built cloud site, a later full read of the same account, whether or not it shows the change, **lets the player open Review. No read lifts the hold.** |
| 2 | A read that does not show it leaves the item blocked, and Review then works with its confirmation. | **Review, with its confirmation, is the only thing that lifts a hold after an unknown outcome.** It also works when there was no earlier answer to compare with. Allowing sends nothing. |
| 3 | No older, other-account or public read lifts a hold. | No older, other account, public, partial or single item read **unlocks Review**. |
| 4 | Nothing is ever resent. | Unchanged. |

"Older" in criterion 3 means: asked for before the outcome became unknown, or with a time no newer than the newest answer the
page had seen before the change.

## What it costs the player

Every unknown outcome needs a Review, also when the change plainly worked. The owner's staging run on
Dec 23 2026 had none in 40 attempts (35 accepted, 1 refused by Bungie, 4 not sent).
The card says so: Outcome unknown or Shown by Bungie, with a pointer to Review.

## Evidence for the proposed wording

| # | Automated | Live |
|---|---|---|
| 1, 2 | `tests/e2e_verify_evidence.py` H1 to H5, H7, H8; `tests/e2e_cloud_txn_reconcile.py` section 2 (built site, app server) | not yet: needs a deployment, and an unknown outcome cannot be made on purpose safely |
| 3 | H2, H6 and H8; `tests/e2e_cloud_write_safety.py`; `tests/e2e_write_retry.py` | not observed |
| 4 | every test above counts the changes sent | not checked separately |

## If it is not accepted

The code in this pull request then fails criterion 1 as written, and #175 cannot be closed on it. The choice is the owner's.
The issue stays open either way.
