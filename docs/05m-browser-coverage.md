# 05M M10 / M26: browser coverage and CI timing (documentation only)

Written against main `e54a3a57ef98b222f6d4331dab1f76b5fea4708c`, Dec 12 2026 (PR #116). No code, test, workflow, dependency or browser-version change accompanied that PR.

**Updated Dec 18 2026 for Phase 3c (PR 135): Firefox, M28 and the measured three engine timing are below.** **Updated Dec 12 2026, after PR #117 (main `d48e145`) closed M09** — the table and the M09/M28 gap section below are revised to reflect the coverage PR #117 actually added; the M10/M26 measurements and recommendations are otherwise unchanged from the original PR #116 text.

## M10: supported engines, what they actually cover, and known gaps

### Supported CI browsers

`.github/workflows/tests.yml` installs three engines: Chromium, WebKit and, since Phase 3c (PR 135, Dec 18 2026), Firefox (`python -m playwright install --with-deps chromium webkit firefox`). Firefox runs in exactly one file, `tests/e2e_write_retry.py`. Most of the suite (146 of 154 `tests/e2e_*.py` files) launches Chromium only, by far the majority path; a small set of files additionally exercise WebKit.

### Exact tests exercising each engine

| Test | Chromium | WebKit | Firefox | What it actually checks under WebKit and Firefox |
|---|---|---|---|---|
| `tests/e2e_loadouts_init.py` | yes | yes | no | The Loadouts page's loading-state gate (05L "Reading your characters..." hang fix, M27): the page must always end in content or a plain retryable error, never a stuck loading state. Not a drafting or apply-flow test. |
| `tests/e2e_sw_cache.py` | yes | yes | no | Service worker cache behavior: a controlling SW, a cached `icons/` sentinel served through the real fetch handler, a negative control. |
| `tests/e2e_mobile_loadouts.py` | yes | yes | no | Saved-build section folding and its persistence across reload/build/account, the phone header's scroll behavior, the Activity Stream overlay at narrow widths. |
| `tests/e2e_mobile_picker.py` | yes | yes | no | Touch-specific perk-description display in the selection sheet (no truncation, card growth, artifact tap instruction). Opened directly from a fixture; no network request. |
| `tests/e2e_loadouts.py` | yes | yes | no | **(M09, PR #117)** The Loadouts editor's own draft → save → reload round trip: a blank UI draft, two exact instances picked through the picker UI, saved through the UI, reloaded, with the persisted IndexedDB record read back independently (owner, name, revision, exact slots/instance ids) and no Bungie write. |
| `tests/e2e_apply_loadout.py` | yes | yes | no | **(M09, PR #117)** Safe Apply Loadouts: a saved build, the explicit Allow In-Game Changes opt-in through Settings, Review, the exact planned action sequence, confirmation, the mocked `TransferItem`/`EquipItem`/`InsertSocketPlugFree` requests in order, the read-back report. Also the generalized ambient-manifest mock-integrity verification (every `DestinyInventoryItemDefinition` hash the page attempts, resolved through the app's own `ent()`, route-hit counted; compared against this fixture's synthetic plug name where one exists for that hash — see `docs/progress.md`'s PR #117 entry for the three-iteration history). |
| `tests/e2e_shell.py` | yes | yes | no | **(M09, PR #117)** Shared navigation: mobile drawer open → navigate → close, sidebar collapse persisted across a reload, account menu open and Escape-to-close, at desktop/tablet/phone widths on a representative two-page subset. The existing Chromium 10-page × 6-width layout matrix is unchanged. |
| `tests/e2e_write_retry.py` | yes | yes | yes | **(M28, Phase 3c)** The PR #90/#91 write-safety safeguards, mocked endpoints and synthetic accounts only. Chromium runs all of it in depth (55 checks). WebKit and Firefox run one shared loop body (Batches A, B and C), 49 assertions each, identical text with an engine label: ambiguous outcomes and error 38 never replayed, genuine throttle retried and wording alone not, per item in-flight protection (second write and second tab), the persistent hold across a reload lifted only by Review or a read that shows the move, Postmaster stop and Make room, account changed during a throttle wait, Web Locks supported (confirmed at run time) and forced unsupported, cross tab races with a simulated stale read, and sequential replacement of one mocked account by another. |
| `tests/e2e_two_tabs.py`, `tests/e2e_two_tabs_webkit.py` | yes | yes | no | Two tabs on the built cloud site with the real worker, local D1 and a fake Bungie: one item never sent twice while the outcome is unknown (also when the sending tab is closed), nothing sent for the first account or the second after an account switch during a wait, no early Verified. Each part has a control that must fail. |
| `tests/e2e_run_all.py` | n/a | n/a | n/a | A meta-test of `run_all.py`'s own WebKit assertion-allowlist signatures; it does not itself drive a browser. |

No other `tests/e2e_*.py` file references Firefox.

### Known coverage gaps (M09, M28)

- **M09 is closed** (PR #117, main `d48e145`, Dec 12 2026): the three gaps this document originally recorded — the Loadouts draft → save → reload round trip, a mocked Apply flow, and WebKit coverage of the shared sidebar/account menu — are all covered by the three rows added above. `tests/e2e_apply.py` (the separate My Weapons "Apply god perks" flow, distinct from Safe Apply Loadouts) remains Chromium only and was explicitly out of scope for PR #117; it is a known, named gap, not silently dropped.
- **M28** (PR #90/#91 write-safety safeguards across engines) is covered for Chromium, WebKit and Firefox by `tests/e2e_write_retry.py` within its mocked browser-regression scope (see the Firefox section). Not covered, and recorded as separate items: the real-account acceptance procedure, the manual-recovery UX (issue #125), and two simultaneously valid identities (they cannot coexist in one origin: `acctOwner` and `auth` are single shared keys, so only sequential replacement of one mocked identity by another is exercised).

### WebKit emulation vs. a physical device

Every WebKit result above comes from Playwright's bundled WebKit build running headless on the CI runner's Linux image, under a desktop or an emulated mobile viewport (`e2e_mobile_*.py`). This is **not** a test against real iPhone Safari, real touch hardware, real GPU compositing, or Apple's own WebKit build and version. 05L's own acceptance record (`docs/05l-workflows.md`) already distinguishes "automated/fixture coverage" from "owner verified on a physical iPhone" for exactly this reason, and the same distinction applies here: a WebKit pass in CI is evidence about the engine's documented behavior under Playwright's automation, not a substitute for a physical-device check.

### Firefox

Added Dec 18 2026 by Phase 3c (PR 135), as the owner authorized: the existing WebKit Batches A, B and C of `tests/e2e_write_retry.py` became one loop body over `webkit` and `firefox`, so both engines run the same assertions. Mocked endpoints and synthetic accounts only; no application code changed.

What it is and is not:

- It is Playwright's own Firefox build (reported version 155.0 on the CI runner), run headless on Linux. It is not stock Firefox, not a physical device and not a certification of Firefox.
- Playwright has no mobile or touch emulation for Firefox, so the phone coverage WebKit has is not mirrored. Desktop viewport only.
- Firefox could not be run on the maintainer's Windows machine (a side by side configuration error that survived a reinstall); every Firefox result comes from the Linux CI runner.
- Without Web Locks no in-game change is sent (`core.js` `assertLocks`, Dec 28 2026), so the old limit "two tabs can send twice" is closed by a refusal. Firefox has them, so the supported mode runs natively (the test asserts `typeof navigator.locks === 'object'` at run time) and the unsupported mode is forced by overriding `navigator.locks`, the same way as for WebKit. With Web Locks overridden, both tabs of Batch B must send nothing.

Verification that Firefox runs the intended assertions:

- Each pass checks `browser_type.name`, the user agent (Firefox has `Firefox/` and no `AppleWebKit`; WebKit has `AppleWebKit` and no `Chrome` or `Firefox/`) and records the build version, so a fallback to another engine fails.
- A parity check requires both engines to execute the same number of assertions (49 and 49).
- Negative controls (Dec 18 2026, temporary commits, reverted, visible in the PR history): making error 38 an ordinary error in `core.js` produced named FAILs for `firefox: error 38 is an unknown outcome` and the WebKit twin. Throwing an unexplained page error in each pass produced named FAILs on both engines. The targeted control for the accounting rule threw extra errors carrying exactly the message of a refusal that page really returned, one more than there were such refusals: Firefox reported 8 page errors, 5 genuine and paired, and rejected the 3 injected duplicates, with named FAILs for the one to one assertion, the per batch assertions and the window error assertion (WebKit failed the same ones). The runs of the unmodified code pass.

Firefox specific finding (accepted by the owner Dec 18 2026, with the one to one tightening described below). Playwright's Firefox build raises a page error for a rejection or throw that comes out of a `navigator.locks.request` callback even when the caller handles it. A bare page with none of the app's code shows the same (the `PROBE` lines the test prints): Firefox reports it, WebKit does not; a plain handled rejection is reported by neither; no `unhandledrejection` event fires. The app's write guard throws its deliberate refusals from inside that callback, so Firefox shows page errors for refusals the callers handled. They are not unhandled rejections in the app and no application change was made.

The `no page errors` assertion was not removed or loosened for WebKit (or Chromium). For Firefox it is replaced by one to one accounting that is stricter than ignoring the errors:

- Every page of every context is observed (not only the main test pages), and each page error keeps its page, message and real stack frames, first frame included.
- A Firefox page error is accepted only if it consumes one refusal that a `SEND` call returned to its caller on the same page with the same message. Each refusal explains at most one error, so an extra error with the message of an expected refusal is rejected. The refusal record names the operation (for example `SetLockState:K2`) and the summary prints every pairing.
- An empty stack is accepted only because the error is paired that way; a stack with frames must contain a frame in the write guard (`guarded` or `bungieAction`).
- Every engine must show zero `unhandledrejection` events and zero window `error` events in every page. There is no exception for either.
- The rule is also checked without a browser at the start of the file (a self test: duplicate, other page, other message, frame outside the guard, first frame kept, WebKit and Chromium accept nothing).
- In the run used to record the controls, 15 refusals were returned to callers and Firefox reported 5 genuine page errors, each paired one to one; WebKit reported none.

If the owner prefers a different rule, the engine loop stays and only `account()` in the test changes.

### Measured CI duration and budget

`tests.yml`'s `page-tests` job had `timeout-minutes: 30` when this was measured (since CI-B the limit is on each of its shards). Three recent runs on `main`, verified against each run's own GitHub Actions job-step timestamps (`gh run view <id> --json jobs`), not just overall wall-clock:

| Run | Job total | Setup (checkout → browser install done) | Browser install step alone | `Run page tests` step |
|---|---|---|---|---|
| [48951570661](https://github.com/vleejr-lgtm/d2-roll-check/actions/runs/48951570661) | 13m21s (08:19:08–08:32:29 UTC) | 49s | 39s (08:19:18–08:19:57) | 12m30s (08:19:57–08:32:27) |
| [48950147998](https://github.com/vleejr-lgtm/d2-roll-check/actions/runs/48950147998) | 13m00s (08:02:58–08:15:58 UTC) | 1m14s | 52s (08:03:20–08:04:12) | 11m41s (08:04:12–08:15:53) |
| [48945444294](https://github.com/vleejr-lgtm/d2-roll-check/actions/runs/48945444294) | 15m04s (07:09:57–07:25:01 UTC) | 50s | 39s (07:10:08–07:10:47) | 14m11s (07:10:47–07:24:58) |

All three runs finish at 43-50% of the 30-minute budget, leaving 15-17 minutes of headroom on the current two-engine (Chromium + WebKit) suite of 154 tests. Browser install itself is a small, stable fraction of the total (39-52 seconds) — the suite's own execution time, not installation, dominates the job.

## M26: version pinning, runner stability, and whether more control is needed

### The existing pin and what it covers

`tests.yml` pins the Playwright Python package itself: `pip install playwright==1.63.0` ([`.github/workflows/tests.yml#L44`](../.github/workflows/tests.yml#L44)). Playwright ties the browser binaries it downloads (`playwright install chromium webkit`) to its own package release — each Playwright version downloads one specific, deterministic Chromium build and one specific, deterministic WebKit build, not "whatever is current." Pinning the package version therefore already pins the browser binaries indirectly: nothing in a CI run can cause browser-version drift while `playwright==1.63.0` stays unchanged in the workflow file, and any actual change to the browsers used requires a visible, reviewable edit to that line. There is no *separate*, explicit "Chromium version X, WebKit version Y" pin beyond this.

### `ubuntu-latest` is a moving target

`tests.yml`'s `page-tests` job runs on `runs-on: ubuntu-latest`. This label is **not a fixed image** — GitHub periodically moves it to a newer Ubuntu release and periodically updates the toolset bundled on the image it currently points to, on a schedule GitHub controls, not this repository. That means the OS-level libraries `playwright install --with-deps` installs underneath the pinned browser binaries, and the baseline install/boot time observed above, can shift over time even with the Playwright package version completely unchanged — a variable this workflow does not currently control for.

### Measured timings

See the M10 table above — the same three runs answer both sections. Browser setup: 39-52s. Test execution: 11m41s-14m11s. Total: 13m00s-15m04s, against a 30-minute ceiling.

### Recommendations only (no implementation here)

- **Pin the runner image's OS release family explicitly** (e.g. `ubuntu-24.04` rather than the floating `ubuntu-latest`) if reproducible install timing matters more than always tracking GitHub's current default. This narrows which Ubuntu release the job runs on, but it is **not** an immutable environment: GitHub still periodically updates the image behind a release-family tag itself (toolset versions, security patches), on its own schedule, not this repository's. It trades "may silently move to a newer Ubuntu release" for "may silently receive a newer image within the same release," not for a frozen environment — and still loses none of GitHub's own patching cadence within that family. This is a tradeoff the owner should decide, not something to default into.
- **Record the Playwright package version's pinned browser builds explicitly in this document** going forward (e.g., "Playwright 1.63.0 → Chromium build N, WebKit build M") whenever the pin is bumped, so a version bump's effect on browser behavior is traceable without re-deriving it.
- **No change is needed for budget reasons today**: even the slowest of the three measured runs (15m04s) leaves comfortable headroom under the 30-minute ceiling; this leaves real margin for M09's and M28's WebKit additions, which this document deliberately does not estimate (their size is not yet known).
- **Measured with Firefox (Phase 3c, PR 135, Dec 18 2026, exact head of the full run, 157 tests, 0 failed, no retries):** job 17m53s of 30 (07:17:12 to 07:35 UTC); browser install step 39 s for three engines (was 39 to 52 s for two); `Run page tests` 16m59s; `e2e_write_retry.py` 142 s (was 97 to 101 s). Inside that file, in the narrowed diagnostic runs, WebKit took 36.1 s and Firefox 35.7 s for 49 assertions each (the full run prints timing only for failures). The file added about 40 s, so most of the difference from the 13 to 15 minute runs above is run to run runner variance, not Firefox. The owner's 25 minute stop line was not reached, no paid capacity is used.

## Status

M10 and M26 were addressed by the original PR #116 as pure measurement and documentation; neither milestone's acceptance criteria asked for a code, test, workflow, dependency or browser-version change, and none was made. **M09 is now closed** (PR #117, main `d48e145`, Dec 12 2026) — see `docs/progress.md` for the full delivery record, including the three-iteration mock-integrity design history and its negative-control evidence.

**M28 is complete within its mocked browser-regression scope** (PR 135: Chromium, WebKit and Firefox, with the one to one Firefox page error rule above, accepted by the owner Dec 18 2026). **M29 is partially open**: its audit-able reporting infrastructure (`tests/run_all.py`'s first-attempt/retry/hard-failure evidence) was already complete before PR #117 and is unaffected by it, and can be audited independently of Phase 4; the "Activity Stream and performance regression cases" sub-clause remains blocked on Phase 4 (M19-M24), not authorized. **Phase 4** remains deferred pending separate authorization. **Firefox (Phase 3c)** is implemented for the write-safety regression only (PR 135). None of this is claimed complete by this document or by PR #117, and M09's closure is not a declaration that 05M's overall release gate (M15) or final evidence package (M30) is satisfied.

**Post-merge finding on `e2e_apply_loadout.py`'s WebKit pass — resolved** (see `docs/progress.md`'s "M09 follow-up" entry for the full record): an intermittent CI-only `webkit: no page errors` flake was diagnosed (PR #119, draft, kept unmerged as the diagnostic record) and corrected (PR #120). A CI run on the WebKit correction surfaced a second, separate, pre-existing `e2e_studio.py` (Chromium) flake, intermittent across the open PR backlog and not caused by PR #120's own diff; that flake was also root-caused and corrected in the same PR (test-only, `tests/e2e_studio.py`, no production `studioview.js` change). PR #120's exact head `e0861ab71caaa28fc291c493a7f2d6405c074abf` passed all 7 required checks, including a clean `page-tests` run (15m6s, no failures), and was merged to `main` as squash commit `eb31a49a260bd09495fb8d6d1803b960c77807fe` (Dec 13 2026). Post-merge `main` workflows (Deploy site, Security checks) both passed on the merge commit.
