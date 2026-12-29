# Moving something that was just moved

Status: built Dec 28 2026, not deployed. The app server is unchanged.

## 1. What went wrong

On staging, 43 of 73 moves in one session were answered "Not sent: Bungie's item check shows something else for this item".
Nothing was sent to Bungie in any of them, and the ones that were accepted were right.

| Step | Page | Bungie |
|---|---|---|
| 1. Vault to character | sent | accepted, the copy is on the character |
| 2. Back to the Vault, some seconds later | right: it knows the copy is on the character | the app server asks for that one item first and still gets "in the Vault" |
| 3. | | the server refuses with 409 `item_moved`; nothing is sent |

Bungie's single item answer stays behind for a while after a move. How long is not published; full profile answers were
seen 8 to 114 seconds behind (`docs/05m-phase0-baseline.md` and the staging acceptance of Dec 28). The refusal came from the app's own check being asked too early, not from the move.

**Proven:** the built site with the real worker and a fake Bungie whose item answer is some seconds behind gives exactly this
refusal with a correct request (`tests/e2e_transfer_settle.py` part 0). **Very likely, not proven for each of the 43:** the
live recording kept status codes only, not the reason or the item. The reason codes are counted, without ids, in the browser
that made the moves (`refused.item_moved.read.answered`).

## 2. What the page does now

Before a move or an equip of a copy **this app itself moved in the last 3 minutes**, the page asks Bungie the same question the
server will ask, and sends when the answer shows the new place.

| Answer | What happens |
|---|---|
| The place the change needs | sent, once. The server then makes its own check, as always |
| A place the copy just came from, or briefly not found | asked again after 6, 6, 8, 10, 15, 15 and 15 s: 8 reads, then "Not sent" |
| Any other place | stops at once: it was moved in game or in another app |
| No answer to the first read | straight to the server's check, as before |
| No answer later, or Bungie is limiting requests | stops: "Not sent" |

- It ends 90 seconds after the click by the clock, checked after every wait and read and again right before sending (also after
  Make room). A sleeping computer or a slowed down tab never sends an old click. Moves, equips and Postmaster pulls that did
  not have to wait get the same look at the clock, also before another item is moved aside for them and after Bungie said it
  was too busy.
- The card reads **Waiting for Bungie** and has a Cancel button, in every tab and also over an open item panel. Nothing is saved as sent and nothing is held meanwhile.
- The write lock of that copy is kept while waiting: a second click, or a click in another tab, is refused.
- The account and the in-game changes setting are checked again after every wait. A closed tab ends it; nothing is sent.
- Room is made only after the wait, so nothing else moves for a change that cannot go.
- In a run over several items Cancel ends the run, and after one wait in vain the others go straight to the server's check.
- At most 24 such reads in 3 minutes per page. Past that a change goes straight to the server's check, as before.

**An accepted move is never a reason to send, only a reason to ask Bungie again.** Every refusal the server gives is final: the
page never sends a refused change again by itself.

## 3. Compared with Destiny Item Manager

Read as a reference at commit `f545090e1243ae189c5bb5cd1573fb4305315e26` (MIT licence). No code was taken over.

| Question | DIM | This app |
|---|---|---|
| Item state after Bungie accepts | changed in its store at once (`updateItemModel`, `itemMoved`) | the same idea: `inventory.js` draws accepted changes over late answers for 3 minutes. Drawing only, never evidence |
| Several moves in a row | one queue per page; every move looks the item up again when its turn comes and does nothing if it is already there | one change per copy at a time, across tabs; a second one is refused, not queued |
| Old answers | dropped unless Bungie's time is newer than the saved one | the same rule, and remembered across tabs for an hour |
| Other tabs | a `BroadcastChannel` message tells them of a move | shared storage and its event; the write lock keeps two tabs apart |
| A check before sending | none: Bungie is the only judge | the app server reads the copy first and refuses on a mismatch |
| Unknown outcome | reported as an error | held, never sent again until the player reviews it |

DIM does not meet this fault because it never asks before it sends. Dropping our check would also end it, but would leave
Bungie's refusal as the only guard, and what Bungie does in every such case is not established. So the check stays and the page
waits for it to be able to say yes.

## 4. What it costs

| | Added |
|---|---|
| A change to anything else | nothing |
| A copy just moved, Bungie up to date | 1 item read (one worker request, two database trips, one counter row written) |
| A copy just moved, Bungie late | 2 to 8 item reads instead of refused changes. A refused change costs one worker request, up to five database trips with writes, and two or three Bungie requests |
| Worker code, database, configuration | nothing |

`opsTelemetry` counts `settle.current`, `settle.waited` (with its time), `settle.late` and `settle.elsewhere`, numbers only.

## 5. Limits

- A move back made in game or in another app looks exactly like a late answer. The page waits and then sends nothing.
- The second step of a two step move (character to character, Vault straight into the equipped slot, a replacement for an
  unequip) is not covered: that is `docs/05m-phase3-design.md`. Perk and mod changes and Apply Loadouts are not covered either.
- Stacks have no item check and are not affected. A move made on another device is not known here and goes to the server's check.
- With the display model switched off (`invModel = '0'`) nothing is waited for: the server's check answers, as before.
- Two reads can disagree: the page may get a new answer and the server then an old one. The server refuses, nothing is sent.
- After several moves back and forth an old answer can show the right place by chance. The server's check has the same limit.
- The times are a choice, not a measured limit. `settle.waited` and `settle.late` will show whether it fits.

## 6. When the page does not know whether changes are on

Allow In-Game Changes and the server's own switch belong to the app server. A page that comes back to the front (a phone
unlocked, another tab, another app) reads its session again and does not know them until the next answer; the same after a
failed read. Until Dec 28 2026 "not known" was treated as "off": a waiting move ended with "Live changes are turned off for
this deployment", and one failed read left every change refused until the page was loaded again.

| State | What happens |
|---|---|
| on | as before |
| off, known | refused at once, with the true reason; a waiting change ends |
| not known | **nothing is sent.** A waiting change pauses ("Checking your settings") and goes on when it is known. Any other change waits up to 20 seconds, then "Not sent" |

- The end of a change is 90 seconds after the click by the clock. Pausing, sleeping or coming back never restarts it.
- A run over several items (buttons on My Weapons and Armor, Pull all in the Postmaster) waits the same way, at most 20 seconds,
  before it starts and before each item. If its time was up, also because the phone slept through it, it does not start or ends
  there. A second click meanwhile starts nothing. A run also ends before its next item when the device slept for more than about
  a minute and a half since it began.
- A failed read is made again after 1, 3 and 8 seconds, then only when somebody needs the answer or the connection comes back,
  and not within 15 seconds of the last try. A refused one (401, 403, 429) is not repeated.
- Only the newest question counts: an older answer never puts back what the player's own switch, a newer read or another
  account has decided.
- Nothing changed on the server. It still checks the setting for every change itself, twice, and has the last word: a change
  switched off in another tab is refused there also when this page has not read it yet.
- Limit: if the page is closed while a change waits for the setting at the very last step (after its mark is saved), the item
  is offered for Review although nothing was sent.

Test: `tests/e2e_write_state.py` (Chromium and WebKit), `tests/cloud/cloudmode_tests.mjs` part 5b.
