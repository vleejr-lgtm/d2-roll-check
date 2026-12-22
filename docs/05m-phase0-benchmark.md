# Phase 0 benchmark checklist (owner)

Run only after the instrumented build is on staging and you have authorized it. These are real changes to your
inventory. **3 to 5 runs per operation is preliminary**: enough to see where time goes, not to rank the apps.
A comparison is meaningful from about 20 runs each, taken on more than one day.

## Before you start (5 minutes)

1. Admin console shows the new build.
2. One browser profile for everything (timings are stored per browser). One D2CC tab and one DIM tab, no others.
3. Character in orbit. In-game changes on. Automatic refresh on, as you normally have it.
4. In the D2CC tab, open the browser console (F12), run `opsClear()`, then close the console. This empties the
   timings so they hold only the benchmark.
5. Pick and write down: one unlocked weapon (A), one carried weapon to equip and the equipped one it replaces (B, C),
   one vault weapon (D), and a character slot with free space for D. Avoid duplicates of the same weapon.
6. Start a screen recording (Win+Alt+R). It gives "click to visible change" the same way for both apps.

## Every measured run: same start in both apps

1. **Set the start state** (table below) **in DIM**. Resets are never timed, and doing them in DIM keeps them out of
   D2CC's timings.
2. **Reload both tabs** and check that both show the start state. If one does not, wait and reload again, and note it.
3. Do the one operation in **one** app. In D2CC wait until its card says **Verified** (or 2 minutes) before touching
   anything else.
4. Go back to step 1 for the other app. Swap which app goes first on each round.

| # | Operation | Start state before every run | Runs per app | D2CC result | DIM result |
|---|---|---|---|---|---|
| 1 | Lock A | A unlocked | 3 to 5 | | |
| 2 | Unlock A | A locked | 3 to 5 | | |
| 3 | Equip B (drag to the slot, or Equip) | C equipped, B carried by the same character | 3 to 5 | | |
| 4 | Vault to character (Pull D) | D in the vault, the slot has space | 3 to 5 | | |
| 5 | Character to vault (Vault D) | D carried, not equipped | 3 to 5 | | |

After the last round put A, B, C and D back as you want them.

**Postmaster pull** cannot be reset, so the two apps cannot start the same. Only when eligible items are there
anyway: pull one in D2CC and a similar one in DIM, and mark those figures as not like for like.

**Known to fail until Phase 3: do not repeat these.** At most once each in D2CC (DIM once, if you like), only if
you want a current record, resetting in DIM afterwards. Character to character, and vault straight to equipped.

For each run note only what is unusual: needed a reload, wrong state shown, flipped back, error text.

## What to send back

1. Command Operations, Browser Diagnostics, **Inventory operation timing**: both tables (screenshot).
2. The notes above, and the screen recording if you are willing.
3. For DIM (optional): browser developer tools, Network, filter `Actions/Items`, the Time column for a few writes.

DIM does not verify, so there is no DIM figure for verification: compare "click to visible" and the write round
trip only.
