# Phase 0 benchmark checklist (owner)

Run only after the instrumented build is on staging and you have authorized it. These are real changes to your
inventory. **3 to 5 runs per operation is preliminary**: enough to see where time goes, not to rank the apps.
A comparison is meaningful from about 20 runs each, taken on more than one day.

## Before you start (5 minutes)

1. Admin console shows the new build.
2. One browser profile for everything (timings are stored per browser). Close other D2CC and DIM tabs.
3. Character in orbit. In-game changes on. Automatic refresh on, as you normally have it.
4. Pick and write down: one unlocked weapon (A), one weapon to equip and the one it replaces (B, C), one vault
   weapon (D), and a destination slot with free space. Avoid duplicates of the same weapon.
5. Start a screen recording (Win+Alt+R). It gives "click to visible change" the same way for both apps.

## Runs

Do one operation in D2CC, wait until its card says **Verified** (or 2 minutes), then the same one in DIM, then
wait until both apps agree before the next. Swap which app goes first on each round.

| # | Operation | How | Runs | D2CC result | DIM result |
|---|---|---|---|---|---|
| 1 | Lock A | lock button | 3 to 5 | | |
| 2 | Unlock A | lock button | 3 to 5 | | |
| 3 | Equip B (carried) | drag to the slot, or Equip | 3 to 5 | | |
| 4 | Equip C back | same | 3 to 5 | | |
| 5 | Vault to character, D | Pull | 3 to 5 | | |
| 6 | Character to vault, D | Vault | 3 to 5 | | |
| 7 | Postmaster pull | only when an eligible item is there | as available | | |
| 8 | Character to character | **known to fail until Phase 3**: at most once, D ends in the vault | 1 | | |
| 9 | Vault to equipped | **known to fail until Phase 3**: at most once | 1 | | |

For each run note only what is unusual: needed a reload, wrong state shown, flipped back, error text.

## What to send back

1. Command Operations, Browser Diagnostics, **Inventory operation timing**: both tables (screenshot).
2. The notes above, and the screen recording if you are willing.
3. For DIM (optional): browser developer tools, Network, filter `Actions/Items`, the Time column for a few writes.

DIM does not verify, so there is no DIM figure for verification: compare "click to visible" and the write round
trip only.
