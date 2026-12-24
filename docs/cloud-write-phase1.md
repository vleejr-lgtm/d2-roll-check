# Cloud mode Phase 1 live changes (05M)

Scope: the first four live-change operations reachable from the player app when served by the app worker
(`cloud/cloudmode.js`, `worker/app/src/actions.js`) -- gear transfer, equip, lock/unlock, postmaster pull.
Perk and mod application, and every loadout operation, are still refused client side; closing that gap (server
side enforcement of which plugs are free, selectable and reversible for a socket -- the "M2" gap named in
`docs/05i-checkpoint-5-review.md`) is its own, later, separate piece of work.


> **Newer rules (Dec 23 2026, step 1, draft):** `05m-verification-evidence.md` replaces what this document says about how a card
> becomes Verified, the Unconfirmed label, the single item read after an equip or lock, and reads that lift a hold
> (`releaseHolds()`, `holdShown()`). The text below is kept as the record of each earlier round.

## Why this exists

`build-site.mjs`'s `build()` injects `cloud/cloudmode.js` (and the rest of `CLOUD_SCRIPTS`) into every
`.html` file for every Worker build -- production and staging alike, unconditionally. Before this change,
`cloudmode.js` refused every in-game change outright: `root.bungie` threw on any write-shaped call, and
`root.gameChangesOn` / `root.gcAssert` were hardcoded to always report "off". The player's own Settings
toggle (`localStorage gameChanges`) had no effect on either Worker build -- it only ever mattered on a
GitHub Pages build, which never loads `cloudmode.js` at all.

## What changed

**Server (`worker/app/src/actions.js`):** `PHASE1_OPS` is the explicit allowlist -- `transferItem`,
`equipItem`, `setLockState`, `pullFromPostmaster`. Every other name already defined in `OPS`
(`insertSocketPlugFree`, the four loadout operations) is refused with `403 operation_not_enabled`,
unconditionally, independent of `WRITES_ENABLED` -- enabling writes globally never reaches them. Everything
else in `act()` (ownership, CSRF/same-origin via `app.js`, server side consent in `game_changes`, the
`action_ops` idempotent claim, rate limiting, a fresh preflight re-read, single dispatch, audit logging) was
already built and is unchanged by this work.

**Client (`cloud/cloudmode.js`):**
- `root.bungie` recognizes the four Phase 1 paths by their literal Bungie path (matching core.js's own call
  sites exactly, so `transfer()`, `setLock()`, the postmaster pull and every `EquipItem` call site need no
  change at all) and dispatches them through `/api/actions/<name>` via a new `dispatchAction()`. Every other
  write-shaped call still throws the same `NO_WRITES` refusal as before.
- The response is translated back into exactly the shape `bungieAction()`/`writeAttempts()` already expect
  from a direct Bungie call (`e.readonly`, `e.stale`, `e.ambiguous`, `e.code`, `e.wait`) -- the existing write
  hold (`writeHold:<owner>|...`), single-dispatch, retry-on-throttle-only and account-binding logic in core.js
  is untouched and runs exactly as it did for a direct write.
- `root.gameChangesOn` / `root.gcAssert` now read a cached, server-confirmed flag (`M.session.changesOn`,
  refreshed via `GET /api/settings/game-changes` after every session apply) instead of a hardcoded `false`.
  The flag is advisory only -- `act()` checks the real `game_changes` table itself, unconditionally, on every
  dispatch; the client cache only decides whether to attempt a request at all.
- `root.setGameChanges` wraps the original (still-called, for the local UI and other, non-cloud-mode
  features) with `POST /api/settings/game-changes`, updating the cached flag from the server's own confirmed
  response.

**Messages corrected:** the old refusal text, `"In-game changes are disabled in staging..."`, was shown
identically on production (every Worker build loads this script) -- a misleading, staging-specific claim on
a build where it was never true. Three distinct messages now exist, naming no environment: the generic
`NO_WRITES` (a kind of change not attempted at all, e.g. perks), `WRITES_OFF` (the server's own
`WRITES_ENABLED` is not `"true"`), `CHANGES_OFF` (this account's own server side consent is off).

## Testing

- `tests/cloud/actions_tests.mjs` (new): the full `act()` contract against a real worker + local D1 + fake
  Bungie -- a successful operation, writes globally disabled, per-account consent on/off/on/off, account
  mismatch both directions, one opId per logical request (resubmission refused, concurrent different opIds
  both succeed), an ambiguous (timed out) outcome never retried and still blocked by its own opId
  afterward, unknown and not-yet-enabled operation names, item location/stack/character validation, CSRF and
  same-origin enforcement.
- `tests/e2e_cloud_app.py`, `tests/e2e_cloud_gateway_reads.py`: updated for the corrected message text and
  the new dispatch path; both still confirm no live change can actually succeed with `WRITES_ENABLED=false`
  (this feature's own deployed configuration, on both environments, until explicitly changed and approved).

## Rollout

`WRITES_ENABLED` stayed `"false"` on both staging and production through this PR's own merge. A later,
separate, explicitly owner-approved PR (05M Phase 1 staging activation, Dec 21 2026) flips staging's own
value to `"true"` -- production's stays `"false"` and untouched, a different section of `wrangler.toml`
entirely. Enabling production, if it is ever approved, is its own, later, separately reviewed step, only
after the write-test plan has been run and accepted on staging.

## Staging acceptance record (owner, live, Dec 21 2026)

Staging served build `d13410a9` (PR #168 config, PR #169 Settings-toggle fix), confirmed by the owner in the
admin console. The STAGING badge was visible, server-side `WRITES_ENABLED` was confirmed on, and the
player-facing consent toggle (PR #169's `#clGameChanges`) was turned on and saved.

**OAuth scope gap, found and fixed owner side, no code change:** the first live transfer attempt failed
because the staging Bungie application (a separate application from production's) did not have the
`MoveEquipDestinyItems` OAuth scope enabled. The owner enabled that scope on the staging Bungie application
only; `actions.js`'s `transferItem` op was already correct, the scope lives entirely on Bungie's side of the
OAuth grant, and no redeployment was needed.

**Live results so far:** Vault to Warlock transfer PASS, Warlock to Vault transfer PASS (DIM independently
confirmed the item's location both times), lock/unlock PASS, a stale-inventory refusal was correctly
observed, manual refresh works. **Still pending before Phase 1 is accepted:** equip (and restoring original
equipment), postmaster pull, consent-off write protection, live duplicate-write prevention.

**Five findings from this pass, all addressed in this same PR except #3 (no fix needed):**
1. **Lock icon contrast.** The padlock was the literal 🔒/🔓 emoji, an OS-rendered color-font glyph no page
   style could recolor -- not a CSS bug, a wrong choice of character. Replaced with a drawn SVG
   (`rating.js` `lockIcon`), colored through the app's own existing tokens (`--v-keep` green for locked,
   `--dim` gray for unlocked), consistent across Characters, Vault, My Weapons, Armor Triage and item detail.
2. **Cross-tab inventory lag.** No signal existed between two open tabs/pages on the same account; each only
   refreshed on its own next focus event or 60s floor. `core.js`'s `markInventoryChanged()` now writes a
   small `invChanged` marker after a confirmed transfer/lock/postmaster-pull; a `storage` listener on each
   inventory page triggers its own existing silent `scan()`. The "stale" wording the owner saw separately is
   unrelated and correct, working protection (`applyplan.js`/`applyloadout.js`'s own pre-write signature
   check) -- not weakened, not touched.
3. **Postmaster/engram discrepancy -- not a bug.** Postmaster counts only bucket `215593132`; engrams are a
   separate bucket (`375726501`), already shown elsewhere (the Inventory section's Engrams row). Both apps
   agree on the real postmaster truth (0/21); DIM's two engram icons are its own screen-layout choice, not a
   shared fact. No code change. Owner to visually confirm the engrams in the Inventory section.
4. **Misleading item-detail message.** `NO_WRITES` (`cloud/cloudmode.js`) predated Phase 1 and read as
   blanket unavailability next to the now-working transfer/equip/lock controls. Reworded to name perk, mod
   and loadout changes specifically; no logic changed, M2 is unaffected.
5. Scope reminder, not a finding: M2 (field-level perk-plug validation) still gates perk/mod/loadout writes.

Postmaster pull, equip, consent-off protection and duplicate-write prevention remain the open items before
Phase 1 as a whole can be called accepted.

## Second live pass (owner, Dec 21 2026) -- almost all scenarios now PASS

Vault to character transfer, character to vault transfer, lock, unlock, the green/gray lock indicators,
equip (Festival Flight on Warlock), restoring the original equipped item (Modified B-7 Pistol), the exotic
equip restriction ("You can only have one item of this type equipped"), stale-inventory write protection,
consent-off write protection ("In-game changes are off for this account. Nothing was sent."), consent
re-enabled, manual refresh, the reworded unsupported-operation message, and every Postmaster display
(single-character, all-characters-plus-Vault, individual-character-plus-Vault, against DIM) all PASS.
Inventory synchronization convergence PASS with an observed delay (DIM took roughly 60-90 seconds to
reflect two separate equipment changes; a transient "The cloud service could not be reached" message
appeared; both apps eventually agreed exactly, including a final Vault capacity of 1,266/1,300). Recorded
as an observed delay and a transient service error, not a confirmed application defect; owner treats it as
non-blocking. **Only two Phase 1 scenarios remain: duplicate-write verification (reviewing existing
evidence first) and an actual Postmaster retrieval (blocked on the owner generating an eligible item).**

## Three approved UX corrections, implemented this round

1. **Shared transaction cards** (`stream.js` `txnCard`/`txnHtml`, `theme.css`, `core.js`'s `setLock`,
   `transfer`, `pullFromPostmaster`, and the new shared `equipItem`): one card per logical action (a
   character-to-character move across two `TransferItem` calls still gets one card, via `pullTo`'s own
   shared `txnId`), states pending -> verifying -> verified/rejected/failed/unconfirmed, rendered in the
   existing Activity panel, account-scoped for free by the pre-existing `ACCOUNT_KEYS`/`stream` isolation
   (no new isolation mechanism needed), dismissible, never a source of its own verification (it only
   reflects the outcome the existing write path already reached).
2. **Ornament-aware icons** (`rating.js` `ornamentIcon`): reads Bungie's own `overrideStyleItemHash`,
   already present on the same item components every page already fetches, resolved through the same lite
   manifest table every page already holds -- no new request. Wired into the primary tiles on Vault,
   Characters (single/picker), My Weapons, Armor Triage, and the My Weapons item detail header. **Confirmed
   for weapon ornaments** (matches the reported Ace of Spades case). **Not yet confirmed for armor/
   universal/transmog ornaments** -- if Bungie represents those through a socket plug instead of this
   field, the resolver safely falls back to the base icon rather than guessing; this needs checking against
   a real profile response before it can be called complete for armor.
3. **Visible engrams near Postmaster** (`stream.js` `engramsHtml`, `character.html` `pmEngramsHtml`): reads
   the same already-captured character inventory data (bucket `375726501`), shown in a visually distinct
   strip (dashed divider, no Pull/Vault button) in the global Postmaster drawer and every character view
   that has its own Postmaster row. Never counted toward the Postmaster's own `n/21`. `NO_VAULT` already
   listed this bucket as non-vaultable before this change, for the same reason.

New test: `tests/e2e_txn_ornament_engram.py` (card lifecycle including the no-duplicate-across-two-legs
case, ornament fallback, engram/Postmaster separation). `tests/mutation_audit_tests.js`'s own write-path
counts were updated to match the EquipItem consolidation (armor.html/character.html/index.html's direct
calls moved into core.js's new shared `equipItem`) -- not a new write path, the same four operations,
relocated into one place.

## Amendment (owner-identified gaps, same day): floating cards, real verification, wider coverage

An independent source review found four gaps in the above. All four addressed in the same PR, same branch.

1. **Floating card, not just inside the Activity drawer.** `stream.js`'s `renderTxnFloat()` mirrors the same
   `stream` array into a fixed `#txnFloat` node (top right), visible without opening Activity, cleared the
   instant `d2rc:account` fires (even mid-operation -- a stale card from a just-left account is never
   shown). **Found and fixed while testing:** the floating card's fixed position could sit directly over
   the Activity drawer's own controls (a real regression test caught this intercepting a click on
   `#streamClose`) -- fixed by hiding the floating duplicate entirely whenever the drawer is already open
   (the same card is already visible there, so nothing is lost).
2. **Accurate verification.** Confirmed from source: the first version marked a card verified the instant
   `bungieAction()` returned success -- accepting the request and confirming the result are two different
   facts, and this never claimed the stronger one without evidence. Now: `accepted` (Bungie's answer),
   `verifying` (an independent re-read is running), `verified` only once that fresh read actually shows the
   expected state, `unconfirmed` if it doesn't. **Found and fixed while testing:** the first version called
   `scan()` directly, which doubled the read count on pages (Characters) that already schedule their own
   debounced refresh after a move -- a regression test caught this exact count. Fixed: prefers the page's
   own existing `refreshSoon()` (resets the same debounced timer, adds no read of its own) where a page
   defines one, falling back to a direct `scan({silent:true})` only on pages with no such convention.
3. **Engrams in the All + Vault view too**, not just the single-character view -- `character.html`'s
   `renderAll()` (which the same code path also serves for the "one character + Vault" filter) now calls
   the same `pmEngramsHtml(c)` as the single-character view.
4. **Wider ornament coverage**: the Loadouts roll tile (`loadouts.html`) now resolves through
   `ornamentIcon` too. **Limitation, reported rather than guessed around:** Loadout Studio's own generic
   item picker (`picker.js`) is shared by many non-inventory choices (perks, mods, exotics) and isn't the
   right place to assume ornament semantics; wiring it would mean following ornament data through
   `loadouts.js`'s own, separate build-item model, which this amendment does not touch. Armor/universal/
   transmog ornament support remains unconfirmed against a real profile response, as before -- the resolver
   still falls back to the base icon rather than guessing.

Extended `tests/e2e_txn_ornament_engram.py` to 21 checks: the floating card with the drawer closed
throughout, the accepted/verifying/verified progression (genuinely waiting on the page's own re-read, not
an immediate flip), account isolation mid-operation (a card in flight does not survive a simulated switch,
and the stale background confirmation does not repopulate it afterward), and the engram strip in the
Characters page's All + Vault view.

## Second fix within the same amendment: `confirmWrite` redesigned, not just retuned

Running the full suite (not just the affected-area subset) surfaced a second, more serious problem with
calling the page's own `scan()`/`refreshSoon()` for verification: that call replaces `state.items`/
`state.chars` wholesale from a fresh read, and a fresh read that hasn't caught up yet (the mock's static
data in one test, a real Bungie propagation delay in production -- the owner's own observed 60-90 second
DIM lag is exactly this effect) can **clobber an unrelated optimistic UI update**, not just the one just
written. `e2e_uneq.py`'s "swap in another weapon" flow updates a *different* item's equipped flag than the
one actually written to Bungie; the confirmation re-read reverted it before the test could observe it,
failing a pre-existing test outright.

`confirmWrite` now never touches page state at all: it issues one direct, isolated read (a single-item read
for `SetLockState`/`EquipItem`, a scoped profile read for `TransferItem`/`PullFromPostmaster`) and checks it
with `holdShown()` -- the app's own existing, already-trusted comparison function, written originally for
the write-hold ambiguous-outcome recovery path. Only the txn card's own status is ever written from the
result. This is a real, intentional, one extra read per confirmed write (not reused for free) --
`tests/e2e_char_inv.py`'s own request-count assertion was updated from "one read after a move" to "one read
plus one independent verification read" to match, with a comment explaining why.

Full suite re-run clean after this fix (170 tests; two unrelated, pre-existing local-environment failures
not caused by this change: a Firefox binary launch failure in `e2e_write_retry.py`, and one flake in
`e2e_deploy_guard.py` under heavy parallel load that passed standalone).

## Second correction round (owner source review, exact head `927b314064ae811eef29602a2655e8671dff6d5f`)

Three further targeted fixes, each at the owner's exact citation:

1. **`loadouts.js` ornament preservation** -- `snapshot()`'s item builder dropped `overrideStyleItemHash`
   entirely, so a Loadouts item never carried the field `ornamentIcon()` (rating.js) looks for; it silently
   fell back to the base icon for every item, ornamented or not. Fixed by carrying it through as `ornament`.
   `tests/loadout_tests.js` gained a fixture item with a real override and four assertions confirming the
   field survives the snapshot and that `ornamentIcon()` actually resolves it, not just the base icon
   (71/71 passed).

2. **`core.js` same-character Postmaster pull** -- `pullTo(i, target)`'s `i.charId === target` short-circuit
   treated a real `PullFromPostmaster` write (just sent, one line above) the same as a genuine no-op
   (nothing sent, item already where it belongs), because `pullFromPostmaster`'s own success already
   mutates `i.charId`/`i.postmaster` before that check runs, erasing the distinction. Fixed by capturing
   `wasPostmaster` before the inner call: a real write still gets independent `confirmWrite` confirmation;
   only a genuine no-op is marked verified immediately. `tests/e2e_txn_ornament_engram.py` gained a case
   pulling an item from a character's own Postmaster to itself, asserting `confirmWrite`'s own scoped
   profile read (`components=102,201,205`) actually fires for this path -- it previously never did.

3. **`stream.js`/`core.js` account binding for transaction updates** -- `confirmWrite` runs in the
   background after its caller already returned, so a late update could previously land under whatever
   account happened to be signed in by the time it resolved, not the one that started the operation; and
   `txnCard(id, patch)`, given an `id` for an update, would silently *create* a new entry from a bare status
   patch if the original had been wiped (account switch, dismiss), resurrecting a card with no real history.
   Fixed two ways: every write function now passes its own `actBind()` binding into `confirmWrite`, which
   checks `actOk(bind)` before each status transition and abandons silently once the signed-in account has
   changed (the same binding helper `transfer`/`pullFromPostmaster`/`pullTo` already used for their own
   Bungie calls -- `setLock`/`equipItem` did not yet compute one and now do); and `txnCard` no longer
   creates an entry when given an `id` it can't find -- only an explicit `null` id (a genuine creation)
   ever adds one.

   Tested with a *fully authenticated* second account (its own valid token, not just a different
   `acctOwner` value, so `mine()`/`historyVisible()` would pass for it on their own) via the real
   `switchOwner()`: an in-flight operation's late update never lands under the new account, and switching
   back shows the original card intact (never duplicated) but stuck short of verified -- never resurrected,
   never silently completed under the wrong identity. A fresh operation under the account that is actually
   current afterward still completes normally.

Full suite re-run clean (170 tests; one unrelated, pre-existing local-environment failure not caused by
this change: the same Firefox binary launch failure in `e2e_write_retry.py` noted above, previously
confirmed to pass in CI).

## Third correction round (owner-reported staging finding, Dec 21 2026)

A live staging test moved a Power 10 Choir of One from the Vault to Warlock. Bungie accepted the write, the
item genuinely moved (confirmed by a manual refresh, by DIM independently, and by Warlock's own gear count
and Vault's own capacity both changing), but the transaction card stayed **UNCONFIRMED for over 14 minutes**
-- `confirmWrite()`'s own one-shot independent read simply lost a race against Bungie-side propagation, and
nothing watched for the ordinary reads that followed to settle it.

**Fix -- `core.js` `reconcileTxns()`:** every write function now also stamps its card with the exact expected
Bungie body (`bungieOp`/`body`/`hash`), not just a UI label. `reconcileTxns()` is hooked into `bungie()`
right next to the existing `releaseHolds()` write-hold sweep, so it runs on **every ordinary GET read** --
the page's regular scan, a manual refresh, anything -- using the same trusted `holdShown()` comparison
`confirmWrite()` itself uses. It never issues a request of its own; it only ever reads one that was already
happening. Only the single most recently created card per item instance is ever reconciled: an older card
for the same item, superseded by a newer one, is left alone permanently, so a stale read can never flip it
after the fact and a newer operation's own more current truth is never overwritten.

**Floating-card lifecycle (`stream.js`):** a verified card now auto-dismisses from the *floating* view after
~5 seconds -- its Activity record is untouched, so the history and the ability to dismiss it there survive.
An unconfirmed card with no specific error now explains itself ("Bungie accepted this, but an independent
read hasn't shown it yet... nothing was resent") instead of the bare word "Unconfirmed". The drawer-overlap
guard (previously only the Activity drawer) is generalized to any open `.modal` dialog, the Postmaster
drawer, a `uiConfirm()` confirmation, or the mobile nav drawer -- every one of this app's existing dialogs
already toggles the same way, so this needed no per-page special-casing.

**Also in this round (owner request, same day):**
- **Lock icon:** locked now draws as a solid filled body (`rating.js` `lockIcon()`); unlocked stays a thin
  outline. Every existing call site (My Weapons, Armor Triage, Characters, Vault, Postmaster, Loadouts)
  already shared this one function, so no page needed its own change.
- **Personal notes:** My Weapons and Armor Triage already had a complete add/edit/delete notes feature
  (localStorage `notes`, keyed by item instance id, pre-dating this round). This round adds a shared,
  read-only lookup (`rating.js` `noteForShared()`/`noteMark()`) and a discreet indicator to Vault and
  Characters, which had no indicator of their own; the one place to actually write a note is unchanged.
- **Ornament hover-reveal:** `rating.js` `ornAttrs()` adds `data-baseicon`/`data-ornicon` to every `<img>`
  that already renders through `ornamentIcon()`, and one delegated `mouseover`/`mouseout` listener swaps
  between them -- no second image, no extra request. My Weapons and Armor Triage's own item-detail views
  add an explicit "Show original icon" toggle button for keyboard and touch, since a hover-only reveal has
  no reachable equivalent there; the many small inventory tiles elsewhere keep the hover-only enhancement,
  with no established keyboard affordance of their own to extend.

Focused coverage: `tests/e2e_txn_reconcile_p1.py` (19 checks: reconciliation via an unrelated later read,
supersede ordering, auto-dismiss vs. Activity retention, the unconfirmed explanatory note, the generalized
overlay guard, the solid/outline lock shapes, the shared note indicator, and the ornament hover swap).

## Phase 1 live acceptance: all four core operations now PASS (owner, Dec 21 2026)

Live staging testing on build `a018e0a8` completed the previously deferred Postmaster retrieval test:
Nameless Midnight (Power 550, Tier 3) was retrieved from the Warlock's Postmaster (2/21 -> 1/21), confirmed
both in-game (acquisition notification, item in the kinetic inventory) and in D2 Command Center (correct
character inventory); the Distorted Engram and two exotic engrams were left untouched, as required (they
are not eligible Postmaster retrieval items).

**All four core live operations now have successful live acceptance evidence: transfers, equipping,
locking/unlocking, and Postmaster retrieval.** The deferred-Postmaster blocker on Phase 1 acceptance is
lifted. This records basic retrieval as PASS; bulk retrieval and other special engram scenarios remain
unvalidated and are not claimed here.

A follow-up transfer (Nameless Midnight, Warlock to Vault) produced a green VERIFIED card with the correct
operation description, and the item left the in-game character inventory -- direct evidence the existing
verification mechanism works end to end when a timely independent read is available. A later, separate
transaction again showed the card remaining visible while awaiting verification, consistent with the
earlier Choir of One observation. **This delayed-verification observation is from the currently deployed
staging build (`a018e0a8`), not from the reconciliation fix in this correction branch**, and is recorded as
an observed verification delay, not a verdict on work still in progress. A possible Bungie-side response or
caching explanation is noted; the underlying cause is not conclusively established, and no further
synchronization investigation is opened on this basis alone.

## Fourth correction round: reconciliation on the cloud read path (PR #173)

**The third round's fix did not work on staging or production.** `cloud/cloudmode.js` replaces `bungie()`, so
`reconcileTxns()`, hooked only inside core.js `bungie()`, never ran on a Worker build. Its tests ran `file://`
pages, which never load that script. Any claim above that a later read settles a card was true for the GitHub
Pages build only, until this round.

Corrected:

- `cloudmode.js` calls `reconcileTxns()` after the signed-in player's own profile and item reads
  (`/api/bungie/profile`, `/api/bungie/item`), never after a public read. No request is added.
- A read settles a card only if it started after the write's outcome was known, is the loaded account's own
  membership, is not older than or equal to a Bungie mint time already seen (profile reads), and the card is the
  newest one for that copy. A partial profile settles nothing. `verified` is never taken back by a slower read.
- An ambiguous write keeps what it asked for (`bungieAction()` puts it on the error). A character to character
  move keeps it only for its last leg, so reaching the vault never verifies "move to the other character".
- The lock confirmation now asks for component 307. The lock state is in `item`, which the old component list
  does not include, so by Bungie's component definitions a live lock or unlock card could not confirm from that
  read. The old test mock returned `item` regardless. Not observed live either way.
- Ornament toggle: the pressed state is read from the button, so it switches both ways, and hover-out no longer
  undoes "Show original icon".

Tests: `tests/e2e_cloud_txn_reconcile.py` (built site, real worker, fake Bungie; fails with the cloud hook
removed), `tests/cloud/cloudmode_tests.mjs` section 6, `tests/e2e_ornament_toggle.py` (keyboard and touch, both
pages).

**Second amendment (owner review).** `confirmWrite()` still judged its own read with `holdShown()` directly, so
it could mark a superseded card, or one answered by a replayed profile, Verified. Both reproduced in
`tests/e2e_txn_reconcile_p1.py`. It now only makes the read; `reconcileTxns()`, which both read paths call, is
the one place a card is marked verified.

Limits: single item reads carry no mint time, so they rely on the start time and newest-card rules; a stack
(no instance id) is never settled; a move whose earlier leg was ambiguous stays Unconfirmed until dismissed.

## Open finding: a blocked item cannot be released on a cloud build

Separate from the transaction cards, and **not changed here**: write holds and their release conditions are as
before.

- core.js `releaseHolds()` is also called only from `bungie()`, so a cloud build never runs it. It is the only
  thing that lifts a hold from a read, and the only thing that sets `read`, which the Review button requires.
- So after an ambiguous write, the hold never clears by itself and Review always answers "Refresh first". The
  item stays blocked in that browser, even after its card says Verified. Proven by section 2 of
  `tests/e2e_cloud_txn_reconcile.py`.
- Ambiguous includes a request that never reached the app server (for example a click while offline), so nothing
  need have been sent.
- Impact: it fails closed, so there is no double write. But the player has no recovery in the app: the item can
  still be handled in game or in DIM, and clearing the site's data removes the hold along with everything else
  stored only in that browser. It affects staging today and would affect production.
- Tracked as issue #175, a production-write release blocker. It did not block merging PR #173.
- Proposed fix (needs its own review and authorization): call `releaseHolds()` from the same place in
  `cloudmode.js`, with its existing conditions unchanged.

## API compatibility pass (Dec 2026), before production writes

Owner evidence on staging `4d34b0bb`: a vault to Warlock transfer and a lock and unlock reached Verified; the
reverse transfer showed Unconfirmed at first; DIM lagged by several minutes; and a Distorted Engram in the
Postmaster was offered Pull and Vault though only the game can collect it. Nothing else is claimed as accepted.

### The four writes: what Bungie says, what the app did, what it does now

| Field | Meaning (Bungie's published schema) | Before | Now |
|---|---|---|---|
| `doesPostmasterPullHaveSideEffects` | check before transferring from the Postmaster; DIM's only pull test | not read | shared handlers and the Worker refuse the pull; drawer, Characters, Vault and the roll card say why |
| `nonTransferrable` | cannot be moved | not read | refused before Make room and by the Worker; never chosen as a Make room candidate |
| `transferStatus` | known reasons a move would fail | equipped bit only (Apply) | unchanged: `equipped` and the definition flag cover the four writes; no room is answered by Bungie (1642) |
| `lockable` | the copy can be locked | not read | no lock button where the button is drawn per item (Characters, Vault); `setLock` refuses |
| `canEquip`, `cannotEquipReason` | why not | read, unused | Characters disables Equip with the reason; `equipItem` refuses. Reason 2 (unique set) is left to Bungie |
| `allowActions` | BNet may forbid API actions on an item | not read | an explicit `false` is refused for all four writes, page and Worker (see the review section below) |
| instance and stack ids, stack size | | sent as read | unchanged |
| bucket capacity | | Make room, `bucketFull` | unchanged |
| class restriction | | Vault, Characters, roll card | unchanged |

The lite item table every page holds has none of these flags; they are read from the full definition
(`entMany` path), per item, and kept in memory. `slimrules.js` no longer drops the two move flags from plug
definitions. Not every `allowActions` or engram is blocked: only the flags above.

The Distorted Engram's own definition was not read (no key, and staging is behind Access). DIM refuses it, and
DIM's only Postmaster test is `doesPostmasterPullHaveSideEffects`, so the flag is very likely set. Owner
acceptance confirms it.

### Findings verified and corrected

| | Finding | Verdict |
|---|---|---|
| A | A throttle retry reused its `opId`; the Worker answers a used id with 409, shown as stale data | Confirmed. Each request has a new `opId`. The only resend is still `writeAttempts()` after a Bungie throttle refusal; unknown outcomes are never resent; a 409 `duplicate_operation` is now "unknown" |
| B | Characters lock button flipped the state back after `setLock` set it | Confirmed, fixed |
| C | `lockable`, `canEquip` not enforced | Confirmed, see table |
| D | Make room ignored transferability | Confirmed, fixed. It still ignores favourites and saved builds (a move to the vault, never a loss): unchanged |
| E | Refusals made before sending looked unknown and held the item | Confirmed. The Worker marks them `sent: false`; the page shows Not sent. Offline is Not sent |
| F | `Pull trash` reported the whole plan after a partial run; a two leg move that failed second did not say where the item was | Confirmed, fixed. Refused items count as skipped, with the reason |
| #175 | Cloud builds never ran `releaseHolds()` | Fixed: the cloud read path calls it for the player's own reads, same conditions, plus the Bungie mint check (which only makes release stricter, on both builds) |

### Notices

Existing status line, toasts, drawer rows and transaction cards only. New: card state **Not sent**; plain words
for no room, not movable, wrong place, sign-in and maintenance refusals of the four writes; the restriction
reason inline; "Bungie showed it after N s" on a card that took more than 10 s. A global maintenance notice is
not added: there is no evidence to show one from (issue #101).

### Freshness and delay

- **API response time:** recorded for cloud reads and writes now (`opsNote`, `responseTimeOf`), as on Pages.
- **Age of Bungie's data:** `responseMintedTimestamp`, already shown by the Activity stream.
- **Confirmation delay:** shown on the card when over 10 s.
- **Presentation:** pages refresh on focus, their own interval, after a confirmed write (other tabs) and on
  Reload. Polling is unchanged.
- The app worker and the browser client send `no-store` and keep no copy. A card is Unconfirmed after one read
  and settles on the next read that shows the change.
- Why DIM lagged by minutes is **not established**. Both read Bungie independently, and Bungie may answer with
  cached data. No claim of instant agreement between apps.

### Limits

- My Weapons and Armor Triage cards do not hide Pull for a restricted Postmaster copy; the click is refused with
  the reason. Weapons and armor rarely carry the flag.
- If an item's definition cannot be read, every one of the four writes is refused.
- Real `allowActions` values are unverified (issue #178).
- Single item reads carry no mint time.

### Production write release gates

1. #175 fix accepted on staging (close the issue only then).
2. Owner live acceptance of the checklist below.
3. The owner's separate approval to set production `WRITES_ENABLED`, which stays `"false"`.
4. The production migration items in `docs/production-setup.md`, unchanged.

### Staging acceptance checklist for this change

1. Admin console shows the new build.
2. Distorted Engram in the Postmaster: the row says in-game retrieval is required, no Pull or Vault. `Pull all`
   and `All to vault` move the other items and report it as skipped. Nothing else leaves that character.
3. An ordinary Postmaster weapon or armor piece still pulls.
4. Characters: Lock, then Unlock: the button and tile show the state you set.
5. Vault to character and back, one character to another: each card ends Verified, or Unconfirmed and settles
   after Reload.
6. Equip and restore. A second exotic is refused with the slot message.
7. With in-game changes off, nothing is sent.
8. Ordinary weapons and armor still move, lock and equip (the `allowActions` rule must not catch them).
9. A move that fails part way says **Partly done** and where the item is.

Do not try to cause an unknown outcome on your own inventory: #175 is covered by the automated test.

## Pre-merge review of PR #177: five blockers corrected

A targeted review of head `024bbd4` returned NO-GO. Each finding was reproduced on the built cloud site before it
was fixed; `tests/e2e_cloud_write_safety.py` holds the permanent regression tests.

| Finding | Was | Now |
|---|---|---|
| "Not sent" after a write reached Bungie | a Postmaster pull landed, a later step was refused, the card said nothing was sent | every completed step is recorded; the outcome is **Partly done** with what did happen. A throttle refusal whose retry was then stopped is Rejected |
| Equip refused after a move | `canEquip` read in the vault applied on the character | the reason applies only on the character it was read on (`equipAt`) |
| Make room before eligibility | an unreadable definition or `allowActions: false` still moved another item first | the definition is read first; unreadable = refused. Make room only moves a candidate whose definition was read |
| Account not rechecked after waits | a switch during a check left the first account's card in the second's Activity | `mayChange(bind)` (account and in-game changes) after every wait and before every write, with the operation's own binding |
| Pull before the whole request was checked | a non transferable Postmaster item was pulled, then refused for the vault | `pullTo()` checks the whole move first and is the only route to the vault from a card |

`allowActions`: "BNet may forbid the execution of actions on this item via the API. If that is occurring,
allowActions will be set to false." Only an explicit `false` is refused, for all four writes, in the page and in
the app worker (equip and lock use the hash Bungie shows for that copy). DIM does not read the field, and no
source shows how often it is false: **acceptance must confirm ordinary items still move, lock and equip.**

Behavior that follows from failing closed: when an item's definition cannot be loaded, transfer, equip, lock and
pull are all refused with a reason, on both builds.

Non-blocking follow-ups: issue #178.

### Final review: Make room ran alongside the first leg

At `214e54d`, `pullTo()` freed the target slot in parallel with sending the item to the vault and dropped the
result. An unknown Make room outcome could read as "Not sent", a bulk Pull went on past it, and an item could
leave its character for a slot that could not be freed. Make room now finishes first: a refusal or an unknown
outcome stops before the requested item moves (also before a Postmaster pull). Section G of
`tests/e2e_cloud_write_safety.py`. A character to character move into a full slot takes a little longer.

