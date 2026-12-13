# 05M M10 / M26: browser coverage and CI timing (documentation only)

Written against main `e54a3a57ef98b222f6d4331dab1f76b5fea4708c`, Dec 12 2026 (PR #116). No code, test, workflow, dependency or browser-version change accompanied that PR.

**Updated Dec 12 2026, after PR #117 (main `d48e145`) closed M09** — the table and the M09/M28 gap section below are revised to reflect the coverage PR #117 actually added; the M10/M26 measurements and recommendations are otherwise unchanged from the original PR #116 text.

## M10: supported engines, what they actually cover, and known gaps

### Supported CI browsers

`.github/workflows/tests.yml` installs exactly two engines: Chromium and WebKit (`python -m playwright install --with-deps chromium webkit`). Firefox is not installed and not run. Most of the suite (146 of 154 `tests/e2e_*.py` files) launches Chromium only, by far the majority path; a small set of files additionally exercise WebKit.

### Exact tests exercising each engine

| Test | Chromium | WebKit | What it actually checks under WebKit |
|---|---|---|---|
| `tests/e2e_loadouts_init.py` | yes | yes | The Loadouts page's loading-state gate (05L "Reading your characters..." hang fix, M27): the page must always end in content or a plain retryable error, never a stuck loading state. Not a drafting or apply-flow test. |
| `tests/e2e_sw_cache.py` | yes | yes | Service worker cache behavior: a controlling SW, a cached `icons/` sentinel served through the real fetch handler, a negative control. |
| `tests/e2e_mobile_loadouts.py` | yes | yes | Saved-build section folding and its persistence across reload/build/account, the phone header's scroll behavior, the Activity Stream overlay at narrow widths. |
| `tests/e2e_mobile_picker.py` | yes | yes | Touch-specific perk-description display in the selection sheet (no truncation, card growth, artifact tap instruction). Opened directly from a fixture; no network request. |
| `tests/e2e_loadouts.py` | yes | yes | **(M09, PR #117)** The Loadouts editor's own draft → save → reload round trip: a blank UI draft, two exact instances picked through the picker UI, saved through the UI, reloaded, with the persisted IndexedDB record read back independently (owner, name, revision, exact slots/instance ids) and no Bungie write. |
| `tests/e2e_apply_loadout.py` | yes | yes | **(M09, PR #117)** Safe Apply Loadouts: a saved build, the explicit Allow In-Game Changes opt-in through Settings, Review, the exact planned action sequence, confirmation, the mocked `TransferItem`/`EquipItem`/`InsertSocketPlugFree` requests in order, the read-back report. Also the generalized ambient-manifest mock-integrity verification (every `DestinyInventoryItemDefinition` hash the page attempts, resolved through the app's own `ent()`, route-hit counted; compared against this fixture's synthetic plug name where one exists for that hash — see `docs/progress.md`'s PR #117 entry for the three-iteration history). |
| `tests/e2e_shell.py` | yes | yes | **(M09, PR #117)** Shared navigation: mobile drawer open → navigate → close, sidebar collapse persisted across a reload, account menu open and Escape-to-close, at desktop/tablet/phone widths on a representative two-page subset. The existing Chromium 10-page × 6-width layout matrix is unchanged. |
| `tests/e2e_run_all.py` | n/a | n/a | A meta-test of `run_all.py`'s own WebKit assertion-allowlist signatures; it does not itself drive a browser. |

No other `tests/e2e_*.py` file references WebKit or Firefox.

### Known coverage gaps (M09, M28)

- **M09 is closed** (PR #117, main `d48e145`, Dec 12 2026): the three gaps this document originally recorded — the Loadouts draft → save → reload round trip, a mocked Apply flow, and WebKit coverage of the shared sidebar/account menu — are all covered by the three rows added above. `tests/e2e_apply.py` (the separate My Weapons "Apply god perks" flow, distinct from Safe Apply Loadouts) remains Chromium only and was explicitly out of scope for PR #117; it is a known, named gap, not silently dropped.
- **M28** (PR #90/#91 write-safety safeguards across engines) still has no WebKit or Firefox coverage. The actual PR #90/#91 regression file is `tests/e2e_write_retry.py` (350 lines: ambiguous error-38 handling, unknown-outcome codes, throttle waits, the write-hold/Review flow, Postmaster and Make-room callers, account/tab isolation) — it launches Chromium only (`tests/e2e_write_retry.py:87`). Cross-tab/account-switch concurrency under WebKit also remains untested (PR #117's Apply-flow coverage above is single-tab only, by design — M28's scope, not M09's). M28 is not claimed complete by this document.

### WebKit emulation vs. a physical device

Every WebKit result above comes from Playwright's bundled WebKit build running headless on the CI runner's Linux image, under a desktop or an emulated mobile viewport (`e2e_mobile_*.py`). This is **not** a test against real iPhone Safari, real touch hardware, real GPU compositing, or Apple's own WebKit build and version. 05L's own acceptance record (`docs/05l-workflows.md`) already distinguishes "automated/fixture coverage" from "owner verified on a physical iPhone" for exactly this reason, and the same distinction applies here: a WebKit pass in CI is evidence about the engine's documented behavior under Playwright's automation, not a substitute for a physical-device check.

### Firefox

Firefox installation and execution remain deferred pending separate Phase 3c authorization, per standing owner instruction. Nothing in this document, and nothing in the current `tests.yml`, runs Firefox.

### Measured CI duration and budget

`tests.yml`'s `page-tests` job has `timeout-minutes: 30`. Three recent runs on `main`, verified against each run's own GitHub Actions job-step timestamps (`gh run view <id> --json jobs`), not just overall wall-clock:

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
- Firefox's own eventual CI cost is explicitly out of scope for this recommendation — that measurement belongs to the separately authorized Phase 3c work, not to this document's generic WebKit/Chromium timing.

## Status

M10 and M26 were addressed by the original PR #116 as pure measurement and documentation; neither milestone's acceptance criteria asked for a code, test, workflow, dependency or browser-version change, and none was made. **M09 is now closed** (PR #117, main `d48e145`, Dec 12 2026) — see `docs/progress.md` for the full delivery record, including the three-iteration mock-integrity design history and its negative-control evidence.

**M28 remains open** (no WebKit/Firefox coverage for `tests/e2e_write_retry.py`; cross-tab/account-switch concurrency under WebKit untested anywhere). **M29 is partially open**: its audit-able reporting infrastructure (`tests/run_all.py`'s first-attempt/retry/hard-failure evidence) was already complete before PR #117 and is unaffected by it, and can be audited independently of Phase 4; the "Activity Stream and performance regression cases" sub-clause remains blocked on Phase 4 (M19-M24), not authorized. **Phase 4** remains deferred pending separate authorization. **Firefox (Phase 3c)** also remains deferred, but is not automatically classified as an unconditional blocker to M15/M30 here — whether Firefox coverage is actually required for either depends on the original 05M Revision 2.1 acceptance criteria and is an explicit, evidence-based decision for the owner, not assumed by this document. None of this is claimed complete by this document or by PR #117, and M09's closure is not a declaration that 05M's overall release gate (M15) or final evidence package (M30) is satisfied.

**Post-merge finding on `e2e_apply_loadout.py`'s WebKit pass — resolved** (see `docs/progress.md`'s "M09 follow-up" entry for the full record): an intermittent CI-only `webkit: no page errors` flake was diagnosed (PR #119, draft, kept unmerged as the diagnostic record) and corrected (PR #120). A CI run on the WebKit correction surfaced a second, separate, pre-existing `e2e_studio.py` (Chromium) flake, intermittent across the open PR backlog and not caused by PR #120's own diff; that flake was also root-caused and corrected in the same PR (test-only, `tests/e2e_studio.py`, no production `studioview.js` change). PR #120's exact head `e0861ab71caaa28fc291c493a7f2d6405c074abf` passed all 7 required checks, including a clean `page-tests` run (15m6s, no failures), and was merged to `main` as squash commit `eb31a49a260bd09495fb8d6d1803b960c77807fe` (Dec 13 2026). Post-merge `main` workflows (Deploy site, Security checks) both passed on the merge commit.
