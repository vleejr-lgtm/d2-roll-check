# 05M backlog (requirements only, nothing implemented)

**Open from the Phase 1 staging run (2026-12-22)** are at the end of this file.

From the 05L staging releases:
1. **Server build stamp validation.** Before any deployment, an automated check must confirm that the built bundle contains the intended build id and fail the deploy otherwise. The `abdf0f0-1` staging deploy lacked the `D2CC_BUILD` definition, so the server recorded no build.
2. **Strict deploys only.** Deploys use `--strict`, `--tag` and the build definition; a script should refuse to run without them.
3. **Secure staging credential storage.** Done within its scope (05M M17, PR 128 merged `3ab79ab`, owner acceptance Dec 14 2026): the staging API key is retrieved from a DPAPI protected, audited store (`docs/m17-staging-secret-retrieval.md`). The original text said the key existed only as a git ignored generated file in one worktree; that is no longer the case for the staging API key. Other secret types are not onboarded, and the limits in that document remain.
4. Keep: key fingerprint check (staging `548353c7609e`, production `d546160c4f8e`), `WRITES_ENABLED` `"false"` check, no pending migrations check, unauthenticated requests redirect to Access.

From the 05L release (Dec 7 2026):

5. **Live smoke check coverage.** `tools/ops/smoke.py` does not open `loadouts.html`, `loadouts.html#optimizer` or `migrate.html`. Add them. They were checked by hand at release with no script errors.

## Loadout quick actions on Characters (owner request, 2026-12-22)

**Backlog only. Not part of Phase 1. Recommended: Phase 4 or a later approved UI/UX milestone.**

Contextual action menus on the Warlock, Hunter, Titan and Vault column headers of the Characters inventory page:

- that character's saved loadouts, and the account wide saved builds from the Vault header
- in-game loadout slot previews, shown apart from D2 Command Center's own saved builds
- search and filter, a Manage loadouts shortcut, create and edit through the functions that already exist
- missing item and availability indicators
- desktop and phone

Requirements: keep the black and gold identity; reuse the existing loadout code (`loadouts.js`, `gameloadouts.js`,
`applyloadout.js`) rather than a second implementation; every change keeps today's authorization, review and
confirmation steps.

## Cache provenance measurement (deferred from 05M Phase 1, 2026-12-22)

Not built. Record mint newer, same or older per `CF-Cache-Status` word, and `Age`, separately for profile and item
reads, plus per read and body time in the preflight (`worker/app/src/timing.js`, `core.js`, Browser Diagnostics).
Measurement only. See `05m-phase1-plan.md` section 3. Needs its own pull request and approval.

## Open from the Phase 1 staging run (2026-12-22)

Updated 2026-12-23 after 2A (`05m-phase2-plan.md`).

- **Open:** a second move of a just moved item can be refused. Reproduced locally with a late single item preflight
  answer; likely the live cause, not confirmed. It did not recur in the 2A staging run, which does not show it is
  fixed. The same refusal is behind all five Phase 3 failures, which still fail in the reproduction as expected. The
  second step of both kinds of two step move was refused live with `item_moved` (2026-12-23); why the item read
  disagreed is still not established.
- **Open:** a temporary Vault count discrepancy, not explained. Note which page and which number when it is seen again.
- Done in 2A: the refusal says which check failed; the app's own refusals are no longer counted as Bungie errors
  (samples recorded before `037b7d2f` still are); the outdated "in-game changes are off" sentence is gone.

## Open from the 2A staging run (2026-12-23)

- A Postmaster pull has not been run live in Phase 1 or 2A. Deferred until an eligible item is available.
- The follow up exercised one refusal live (`item_moved` with an answered item read) and one unknown path (no answer,
  the request blocked in the browser): `05m-phase0-baseline.md` section 7. Other refusal codes, and Bungie answers that
  are unclear, unreadable or contradictory, still have automated evidence only.
- Confirmation took up to 114 seconds. Recorded as an observation; no change is proposed and no polling is to be added.
- Throttle refusals through the app server are counted as errors, not as throttled (unchanged by 2A).
- Issue #175 (held items on cloud builds, production write release blocker): its recovery was observed on staging on
  2026-12-23, and compared with its criteria in `05m-phase0-baseline.md` section 7. It stays open until the owner
  decides. #178 (Phase 1 item write follow-ups) stays open.
- Small test gap: no test names holds for a public read (backlog only).
- **CPU gate open:** p99 below 8 ms with no error 1102, per route. Cloudflare's aggregate P99 is above it
  (`worker-cpu.md`).

### Owner tests on staging

The three outstanding tests (#175 blocked request, character to character, Vault to equipped) were run on 2026-12-23:
`05m-phase0-baseline.md` section 7. Still not run: a Postmaster pull, deferred until an eligible item is available.
Safety holds are only released through Review or by a read, never cleared by hand.

## "Verified" for a change this app did not make (observed 2026-12-23)

**Partly answered by step 1 (`05m-verification-evidence.md`):** an unknown outcome is now never Verified, only Shown by Bungie,
and is no longer counted as `verified.*`. An accepted change can still be Verified when DIM or the game made the same change.

Backlog only; nothing approved. A card whose request was blocked in the browser became **Verified** after the same
change was made in DIM. `core.js` `reconcileTxns` settles an unconfirmed card when a read shows the requested state,
and also counts it as `verified.*` with a `verify.*` time, although there is no matching `accepted.*`. A matching state
shows the state, not that this app's write ran. To decide later: the wording on such a card (for example that Bungie now
shows it), and whether it is counted apart. Holds, reads and writes are not in question.

## Admin console sign-in expiry (not inventory work, 2026-12-23)

The owner saw the admin console end after about 10 minutes and expected an hour. Read only code and document check:

- The console requires a Bungie sign-in no older than **15 minutes** on every request (`sessions.js` `FRESH_MS`,
  `admin.js`). The clock starts at the sign-in, not when the console is opened. Nothing renews it: no activity, idle
  or passkey extension. A console opened some minutes after signing in therefore ends that much sooner.
- The passkey step-up also lasts at most 15 minutes and never past the sign-in's 15 (`webauthn.js` `STEPUP_MS`,
  `adminapi.js`), so "Passkey session until" in the header shows the real end.
- The setup documents ask for a 1 hour Cloudflare Access session on the admin application, and the Worker refuses an
  Access token issued more than an hour ago (`access.js` `MAX_AGE`). It is an outer limit; the 15 minutes are tighter.
  **The session duration actually configured in the Cloudflare dashboard has not been verified.**
- The ordinary site session is separate (12 hours idle and 24 hours, or 14 and 90 days on a trusted device).

**Existing behavior, left unchanged:** the 15 minute requirement is documented in `admin-operations.md` and has been the
same since the console was added (`6194ca0`). If a longer console session is wanted, note that `FRESH_MS` also guards account
operations (`account.js` `needFresh`), so it needs its own setting and a security review, not a new number.

## Deterministic inventory sorting and item position stability (owner request, 2026-12-22)

Backlog only. Confirmed by code inspection (not by a test): the Vault list and the Vault column of Characters are already sorted on every draw by
fixed keys with the item instance id as the last tie break (`vault.html` `sorted`, `character.html` All + vault), so
position is not first in, first out and does not depend on insertion order. Left to decide: which keys a player
expects, whether positions should match DIM, and whether an item should stay put while it is waiting. Other lists
were not checked.

## Session scoped activity retention (owner request, 2026-12-22)

Backlog only. User activity kept for the session with bounded cleanup, kept apart from required security and audit
records, which are not to be shortened by it.

## Cloudflare free tier budget (owner request, 2026-12-22)

Backlog only. Requests, CPU, D1 and storage use against the free tier limits, measured before anything is changed.
The loadout quick actions entry above stays as it is.

## WebKit safety check "storage never opens": resolved, a test flaw (2026-12-23)

**Resolved by PR #193.** `e2e_loadouts_init.py`, WebKit: "storage never opens: Cloud Sync says it could not be read and offers no Turn
on" failed at least four times in CI (PR #146, PR #157, `main` `7152681f` run 51323402105, PR #192 run 51494787340) and passed on a
rerun of the same commit each time.

**Cause, reproduced:** the test simulates stuck storage by replacing `indexedDB.open`. WebKit garbage collects that object when nothing
refers to it, and the replacement went with it: storage then opened normally and Cloud Sync rightly offered Turn on. With a collection
forced at that moment the unchanged test failed 3 of 3 with the values seen in CI (`un: False, turnon: True`), and passed 3 of 3 once the
page kept a reference. When the hang is really in place the app behaves correctly; the app was not changed.
**Inferred:** that a natural collection caused each of the CI failures. No run recorded whether the replacement was still there; the test
now checks that.

The same PR fixed two other checks that failed by chance (`e2e_deploy_guard.py`, a random commit id of digits only; `e2e_cloud_app.py`, a
wait that ended on "851" inside a time stamp).

Evidence: attempt 1 stays on record in that run. Its artifacts expire on GitHub on 2026-12-30, so the log and both were
copied outside the repository first. SHA-256 of `test-first-attempt-evidence.zip` (artifact 17660720437):
`0de2e3a095cc672cd7bade0011b63fbc1b1b7521e161bf7376e719eca65e2f9d`.

## Test runner: keep the failing check lines (2026-12-23)

Test infrastructure. `tests/run_all.py` appended stderr after stdout and kept the last 30 lines of a failure, so
certificate warnings pushed out the `FAIL` lines and their values. It now reports the failing checks, the end of stdout
and the end of stderr apart, folds consecutive repeated lines into one with a count, and removes the common credential
shapes.
What passes, fails or is retried is unchanged. It kept the values that led to the cause of the WebKit failure above.
