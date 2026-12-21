# Cloud mode Phase 1 live changes (05M)

Scope: the first four live-change operations reachable from the player app when served by the app worker
(`cloud/cloudmode.js`, `worker/app/src/actions.js`) -- gear transfer, equip, lock/unlock, postmaster pull.
Perk and mod application, and every loadout operation, are still refused client side; closing that gap (server
side enforcement of which plugs are free, selectable and reversible for a socket -- the "M2" gap named in
`docs/05i-checkpoint-5-review.md`) is its own, later, separate piece of work.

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
