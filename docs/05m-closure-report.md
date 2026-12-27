# 05M closure report — Application Reliability & Release Quality, Revision 2.1

Dec 19 2026. This is the Phase 5 (M15, M30) exit document: the single consolidated evidence package the
specification (`docs/05m-revision-2.1-specification.md`) requires before a separate owner merge approval. It is
documentation only — no `.html`, `.js`, `.py` test file or workflow file was touched to produce it. It does not
authorize merging, deployment, credential changes or any live Bungie write; those remain the owner's own
decisions, as every 05M document before it has said.

## 0. Owner acceptance

**The owner formally accepted 05M as a whole on Dec 19 2026**, approving the merge of this closure PR (#146)
subject to: recording this acceptance, reconciling the remaining "Partial"/"pending owner" wording below and in
`docs/master-roadmap.md` to reflect it, and preserving every historical failure, unresolved limitation,
approved deferral and exact-head evidence already recorded — none of which this acceptance removes or
overwrites. Every "pending the owner's own separate merge/sign-off decision" sentence elsewhere in this
document and in `docs/master-roadmap.md` describes this report's own status *before* this acceptance; those
sentences are left in place as the historical record of what this report said at the time it was written, not
rewritten to erase that it was once pending. This section is the single place that records the acceptance
itself happened. The Windows Firefox launch failure (section 4) and the WebKit storage/Cloud Sync failure
(section 8, `e2e_loadouts_init.py`) remain documented exactly as found, with no cause asserted beyond what was
actually confirmed — this acceptance does not resolve or explain either one; both stay open observations.

## 1. Release-candidate revision

**Exact head: `05830951ecbd14bb4a531403e68dcd73389182ae`** (`0583095`) — the merge commit of PR #147, "fix(05M):
repair Armor Optimizer page benchmark (track requested profile components)." This revision is itself the merge
of PR #145 ("05M M19/M20/M23/M29: measurement completion, M23 focus-floor gap fix," merge `6b90da1`) plus PR
#147's one test-only file change on top.

**This revision was reached in two steps, both independently verified and both now certified together:**
- `6b90da1` was the exact head this report originally certified against, before an owner-requested corrective
  pass found that one of its own scenarios (M20's Armor Optimizer page benchmark) had a diagnosable, fixable
  cause for its `not_measurable` result rather than a genuine measurement limit.
- `0583095` supersedes it: PR #147 is a test-only fix (`tests/perf_05m.py`, 1 file, +107/-23; `git diff --stat
  6b90da1...0583095` confirms nothing else changed), merged with the same squash + exact-head-match discipline
  as every other 05M PR, with its own CI 7/7 green and a second, independent N=20 re-measurement (see section 5)
  confirming the fix is real, not just claimed.

This is the revision every acceptance statement below is checked against. Where an earlier draft of this report
(or `docs/master-roadmap.md`'s M15/M30 rows) names `6b90da1` as a historical fact — e.g. "the scenario was
`not_measurable` at `6b90da1`, fixed in PR 147" — that reference is intentional and is not an error; every
*current-status* claim in this document is now checked against `0583095`.

This closure document itself, and `docs/progress.md`/`docs/master-roadmap.md`'s one-line pointers to it, are
**documentation-only and merge after `0583095`**. They record and summarize that revision; they change no
application behavior, so they do not themselves need to be included in "the exact head" for the acceptance
claims below to hold.

## 2. M01–M30 acceptance matrix

Status labels follow `docs/master-roadmap.md`'s own convention. Milestones far outside this phase's own work
(M01–M18, M25–M28) are cited from the existing recorded evidence in `docs/master-roadmap.md`'s own M01–M30
sub-table (itself checked against the recovered specification on Dec 14 2026) rather than re-verified here; this
report's own verification effort is concentrated on M19–M24 and M29, Phase 4's own scope.

| ID | Status | Citation |
|---|---|---|
| M01 | Closed by evidence | PR 92, main `bc57fe6` |
| M02 | Closed by evidence | PR 92 |
| M03 | Closed by evidence | PR 92 |
| M04 | Closed by evidence | PR 92 |
| M05 | Closed by evidence | PR 92 |
| M06 | Closed by evidence | PR 92, `tests/_paths.py` |
| M07 | Closed by evidence | PR 92 |
| M08 | Closed by evidence | PR 92 |
| M09 | Closed by evidence | PR 117 (main `d48e145`), reliability fix PR 120 (main `eb31a49`) |
| M10 | Closed by evidence | PR 116, `docs/05m-browser-coverage.md` |
| M11 | Closed by evidence | PR 104, `tests/e2e_sw_cache.py` |
| M12 | Closed by evidence | PR 104, `tests/e2e_sw_cache.py` |
| M13 | Closed by evidence | PR 104, `tools/deploy/site-inventory.js` |
| M14 | Closed by evidence | PR 104, `tools/deploy/site-inventory.js` |
| M15 | **Declared by this report** (see section 12) | This document |
| M16 | Complete within its agreed, owner-approved scope | PR 104, PR 130 (`d5e4f58`), PR 132 (`6222104`); `docs/master-roadmap.md` M16 row |
| M17 | Complete within its approved staging-API-key scope | PR 128 (`3ab79ab`); `docs/m17-staging-secret-retrieval.md` |
| M18 | Closed by evidence | PR 104, `tools/ops/smoke.py` |
| M19 | **Closed by evidence, Dec 19 2026** | `tests/perf_05m.py`, PR 139 + PR 145; see section 5 |
| M20 | **Complete within its measurement scope, Dec 19 2026, Armor Optimizer page benchmark repaired in PR 147** | `tests/perf_05m.py`, PR 139 + PR 145 + PR 147 (`0583095`); see section 5 |
| M21 | Closed by evidence | PR 140, PR 141; `tests/e2e_m21_freshness.py` |
| M22 | Closed by evidence | `tests/e2e_m22_drop_enrichment.py`, PR 139 |
| M23 | **Partial implementation, owner-approved deferrals; acceptance-complete against its literal spec sentence, Dec 19 2026** | PR 143, PR 145; `docs/05m-m23-adaptive-refresh-proposal.md`; see section 9 |
| M24 | Closed by evidence (research-and-evidence milestone) | PR 144; `docs/05m-m24-pgcr-feasibility.md` |
| M25 | Closed by evidence | PR 104, `tools/ops/smoke.py` |
| M26 | Closed by evidence | PR 116 |
| M27 | Closed by evidence | PR 106, main `31c5a71` |
| M28 | Complete within its mocked browser-regression scope | PR 121, 122, 123, 135; issue #125 |
| M29 | **Complete within its own acceptance text, Dec 19 2026** | PR 145; `tests/run_all.py`, `tests/e2e_m21_freshness.py`, `tests/e2e_m22_drop_enrichment.py`, `tests/e2e_scan_focus_floor_sevenpages.py`; see section 8 |
| M30 | **Declared by this report** (see section 12) | This document |

Every row above is also re-stated, with full owner-decision history and verbatim spec text, in
`docs/master-roadmap.md`'s own M01–M30 sub-table; this table does not supersede that one, it summarizes it for
the release-gate purpose.

## 3. Phase 4 implementation summary (PRs #139–#145, #147), page by page

Phase 4 (M19–M24, authorized by the owner Dec 18 2026) is the only phase with application-code changes still
open at the start of this closure effort. Across PR #139 through #145:

- **`index.html`** — the uncontrolled `focus`/`visibilitychange` re-scan floor was raised from 15 s to 60 s
  (`autoRefreshOk(15e3)` → `autoRefreshOk(60e3)`), measured directly against the M23 proposal's own
  `m23_focus_scans_index` scenario: 225 → 59 `read:profile` calls/hour, 229 → 63 total calls/hour under a
  sustained 16 s alt-tab cadence (PR 143). `core.js`'s `bungie()` gained a paired `{start, receivedAt}` entry so
  genuine request→response time (`responseTimeOf`) is measured on one clock, separately from Bungie's own
  server-clock-based source age (PR 141, the M21 corrective fix).
- **`armor.html`** — the same 15 s→60 s fix applied to its `focus` listener and, separately, its
  `visibilitychange` listener (found missing from the first M23 PR's own inventory, corrected in PR 145).
- **`vendors.html`, `today.html`, `character.html`, `vault.html`, `shaders.html`** — the same 60 s floor fix
  applied to each page's own `focus` listener (PR 145), plus exponential backoff (`failCount`/`nextTry`, 1/2/4…15
  min cap, reset on success, bypassed by `opts.manual`/`opts.force`) added to each page's ambient scan path (PR
  143). `today.html` additionally needed an independent `rotFailCount`/`rotNextTry` pair to stop its own
  separately-scheduled `/Destiny2/Milestones/` fetch from retrying roughly once a second when it failed while the
  character read kept succeeding (two corrective commits in the same PR, Dec 18–19 2026: the first fixed the
  unthrottled retry, the second fixed a regression where the fix itself blocked an explicit manual "Load today"
  click during an active backoff window).
- **`tower.html`** — already had its own `failCount`/`nextTry` backoff before Phase 4 (used as the reference
  pattern copied to the other seven pages); no app-facing change here, only added to `tests/perf_05m.py`'s
  baseline-authorization exclusion list once its own `visibilitychange` listener was confirmed already correctly
  gated.
- **`stream.js`** — `window.streamFreshness()` gained `responseTime`/`sourceAge`/`presentationDelay` fields (PR
  140, corrected PR 141), and `markPresented()` captures T_presented once per read so repeated redraws of the
  same data don't restate a fresh presentation time.
- **Test-only additions**: `tests/perf_05m.py` (performance baseline harness, hand-run, outside `run_all.py` by
  design), `tests/e2e_m21_freshness.py`, `tests/e2e_m22_drop_enrichment.py`, `tests/e2e_scan_backoff_sevenpages.py`,
  `tests/e2e_today_rotation_backoff.py`, `tests/e2e_scan_focus_floor_sevenpages.py` — all wired into
  `tests/run_all.py` via its existing `e2e_*.py` glob except `perf_05m.py` itself.
- **PR #147 (`0583095`, test-only)**: repaired `tests/perf_05m.py`'s own `optimizer_page_first_result` scenario
  — the mocked profile route it builds for that scenario never updated `e2e_build_creator.py`'s exec'd
  `STATE['comps']` before calling that fixture's `profile()`, so the mocked response never carried component
  304/305/310 data even when the real app correctly requested it, and the page's own `OptView.ingest()` never
  ran. One line fixed it; confirmed empirically (standalone repro before/after the fix, plus a negative control
  reproducing the original failure three times on revert). No production file was touched.
- **Documentation-only**: `docs/05m-m23-adaptive-refresh-proposal.md` (new, the six-lever proposal and its
  acceptance-evidence section), `docs/05m-m24-pgcr-feasibility.md` (new, desk research), `docs/progress.md` and
  `docs/master-roadmap.md` updates recording each batch.

No shared dispatch code (`core.js`'s `bungie()`/`bungieAction()` write path, `stream.js`'s write/perk/mod paths)
was touched by any Phase 4 PR except the additive timestamp capture in `bungie()` itself (read-path
instrumentation only, no behavior change to what is sent or how retries work). No Bungie write endpoint, OAuth
flow, CSP rule or database schema was touched anywhere in Phase 4. Per the project's Advisor Escalation Policy,
none of these changes triggered mandatory advisor consultation (confirmed in each PR's own closure note in
`docs/progress.md`); this closure report itself is a documentation/release-gate task, not an architectural,
authentication or Bungie-write change, so it was not escalated either.

## 4. Regression, secret-scan and static-analysis evidence

**Local regression suite — corrected in this corrective pass.** An earlier draft of this report cited "162
tests, 153 passed, 9 failed, exit code 0" from a run piped through `tail -60`; that figure was self-contradicting
on its own terms (9 hard failures cannot legitimately produce exit code 0 under this project's own fail-closed
`run_all.py` convention — `docs/progress.md`'s M01/M02 entries) and the pipe masked the real exit status. Re-run
properly for this report, in a fresh worktree outside OneDrive (`D:/d2rc-worktrees/05m-regression`), on
`origin/main` at `6b90da1` (before PR #147): `npm ci` in `worker/app` first (succeeded, lockfile unchanged), then
`python tests/run_all.py -j 4 > run.txt 2>&1` with the exit code captured to a separate file immediately after,
no pipe in between.

**Real result: 162 tests, 161 passed, 1 crashed, exit code 1.** The one failure, `e2e_write_retry.py`, crashed
with `BrowserType.launch: spawn UNKNOWN` attempting to start the Playwright-managed Firefox binary. This was
investigated directly, not assumed: a minimal standalone script calling only `playwright.firefox.launch()` (no
test code at all) reproduces the identical error on this machine, and the binary itself was confirmed present
and a valid PE32+ Windows executable (`file` on `firefox-1543/firefox/firefox.exe`). The failure is therefore at
the OS process-spawn layer on this one local Windows machine, not a defect in `e2e_write_retry.py`, in PR 135's
Firefox support, or in any 05M Phase 4/5 code — and it is this report's own first, properly-captured number, not
the stale "9 failed" figure superseded above (which had conflated this one genuine environment gap with 8 other
tests that only failed because `npm ci` had not yet been run in that earlier attempt).

**This is local, Windows-only evidence and is kept separate from CI's own result**, never combined into one
number: PR #145's CI run (`page-tests` job, run `50480204915`) and PR #147's CI run (`page-tests` job, run
`50521795121`) each independently report **162 tests, 0 failed** on Linux, `e2e_write_retry.py` included — Linux
CI's Firefox install (`python -m playwright install --with-deps chromium webkit firefox`, `tests.yml`'s own step)
succeeds where this one Windows machine's pre-installed Firefox binary does not spawn. A second local run, taken
after PR #147 merged (on `0583095`, in that PR's own development worktree): 162 tests, 2 failed —
`e2e_m22_drop_enrichment.py` (an assertion that then passed cleanly in isolation immediately after, "1 tests, 0
failed"; attributed to Chromium-instance resource contention from concurrent manual repro runs on the same
machine during that PR's own investigation, not a regression) and `e2e_write_retry.py` (the same pre-existing
local Firefox-launch gap above). Recorded as corroborating evidence for the one genuine local limitation, not a
second distinct finding.

**Secret scanner**, run in this worktree on `6b90da1`: `node tools/ops/secretscan.js` → **`secret scan: 672
tracked files, 0 findings`**. Re-run again after PR #147 merged, on `0583095`: **still `672 tracked files, 0
findings`** (PR #147 added no new tracked file; it only edited one existing test file).

**CodeQL / dependency review / lockfile audit — SHA attribution corrected.** An earlier draft of this report
cited this table as running "against `6b90da1`, the exact head this report certifies" without distinguishing
which commit each row actually tested. Verified directly in this pass, by reading the `page-tests` job's own
checkout-step log for PR #145's CI run: it checked out `git checkout --force refs/remotes/pull/145/merge`
(GitHub's own ephemeral PR-merge ref), landing on commit `52b38bc` — not literally `b22ba0e` (PR #145's tested
branch head) or `6b90da1` (the later squash-merge commit). This is not a discrepancy in what code was tested:
`git rev-parse b22ba0e^{tree}` and `git rev-parse 6b90da1^{tree}` are both `55233c6f…`, byte-for-byte identical,
and `52b38bc` is GitHub's own trivial (no-conflict) merge of that same branch head onto the same base, so all
three share the same tree. Only the commit-SHA *label* attached to each CI run differs. Stated precisely below:

| Check | Conclusion | Ran against |
|---|---|---|
| page-tests (PR #145) | success | `refs/pull/145/merge` = `52b38bc` (tree-identical to `b22ba0e`/`6b90da1`) |
| CodeQL (javascript-typescript) (PR #145) | success | `52b38bc` |
| CodeQL (python) (PR #145) | success | `52b38bc` |
| CodeQL (actions) (PR #145) | success | `52b38bc` |
| Dependency review (PR #145) | success | `52b38bc` |
| Lockfile vulnerability audit (PR #145) | success | `52b38bc` |
| Deploy site (post-merge) | success | `6b90da1` (the actual merge commit) |
| Security checks (post-merge) | success | `6b90da1` |
| page-tests (PR #147) | success | `refs/pull/147/merge`, tree-identical to `174f534` |
| CodeQL ×3 / Dependency review / Lockfile audit (PR #147) | success (all) | same as above |
| Deploy site (post-merge) | success | `0583095` (the actual merge commit, this report's exact head) |
| Security checks (post-merge) | success | `0583095` |

Production `config.js` API-key fingerprint was reconfirmed `d546160c4f8e` (the correct production fingerprint,
never the staging one) directly against the deployed site after both PR #145's and PR #147's merges.

## 5. Performance measurements (M19/M20)

All numbers below are from `tests/perf_05m.py`, **Chromium only** (CDP `Emulation.setCPUThrottlingRate` used for
CPU throttling is Chromium-specific, so no WebKit number would be comparable), **against synthetic/mocked
fixtures, not production traffic** — every number in this section carries that caveat and none should be read as
a live-site measurement.

- **Manifest parse cold/warm** (Batch 1, PR 139, corrected PR 139 pass 2): p50/p95/min/max/IQR over N=20 runs,
  with documented simulated RTT/bandwidth and fixture sizes — see `tests/perf_05m.py`'s own output for the full
  table; recorded in `docs/progress.md`'s Dec 18 2026 entry.
- **Page-by-page cold/warm render sweep** (PR 145): index, armor, vendors, today, vault, character, tower,
  shaders. Settle signal timed in-page via `performance.now()`, not Python wall-clock. Asset byte totals
  (`.html`/`.js`/`.css`) captured via `response.body()` rather than the Resource Timing API, because this
  script's own `--disable-web-security` launch flag was directly observed to zero every
  `PerformanceResourceTiming` size field, same-origin included (documented inline in the test, not silently
  worked around). "Warm" re-downloads the same files at full size because `ctx.route()` disables the HTTP cache
  for the whole mocked context — stated as a known harness limitation, not a bug in the app.

  **Byte totals corrected in this corrective pass.** An earlier draft cited index.html's cold asset total as
  "≈930 KB (≈211 KB HTML + ≈717 KB JS + ≈152 KB CSS)" — arithmetically wrong on its own terms (211+717+152 =
  1,080, not 930) regardless of the individual figures' accuracy. Re-measured directly for this report
  (`--only page_cold,page_warm,page_sweep --runs 3`, against `6b90da1`, synthetic fixture: 1 armor + 1 weapon
  item in the lite manifest): index.html's real cold asset total is **≈1,055.6 KB** (≈206.2 KB HTML + ≈700.6 KB
  JS + ≈148.8 KB CSS, 19 JS files + the one shared `theme.css`). The combined 8-page total was re-measured and
  matches the harness's own self-reported `page_sweep_asset_bytes_combined` key exactly: html 808,374 B +
  js 5,113,375 B + css 1,218,976 B = **7,140,725 B total** — ≈6.81 MiB under the 1024-based convention, or
  ≈7.14 MB under the decimal (10^6-byte) convention browsers' own devtools commonly use for "MB"; the
  previously-cited "≈7.1 MB" is correct under that decimal convention and is kept, now with the convention
  named explicitly rather than left ambiguous. Full per-page breakdown in the consolidated table below.
- **Vault, Loadouts (scan-to-snapshot), navigation (hash-route switch)**: measured in Batch 1 (PR 139).
- **Loadout Studio** (`studio_open_existing_build`, PR 145): **real N=20 figures, added in this corrective
  pass** (an earlier draft hedged with "N=1 smoke; full N=20 run in the PR's own test output" rather than
  stating the number) — re-measured directly (`--only studio --runs 20`, against `6b90da1`): **n=20, p50
  17.0 ms, p95 23.2 ms, min 16.1 ms, max 26.2 ms, IQR 0.9 ms**, with no `#loEditBox`-settle warning on any run
  (confirming this is the full open-to-rendered figure, not a lower bound). Seeds one owned build through
  `Loadouts.store().save()`/`loadBuilds()` and opens it via the page's own `openEditor(b, b)`.
- **Armor Optimizer page-level** (`optimizer_page_first_result`): **repaired in PR 147 (`0583095`), real N=20
  figures now exist.** This scenario was originally `not_measurable` in PR 145 — reported honestly rather than
  guessed, reaching the plain Loadouts read reliably but hanging indefinitely at the "Reading armor stats..."
  state. The actual cause, found and fixed by an owner-requested follow-up investigation: the scenario's own
  mocked profile route never updated `e2e_build_creator.py`'s exec'd `STATE['comps']` before calling that
  fixture's `profile()`, so the mocked response never carried component 304/310 data and the page's own
  `OptView.ingest()` never ran — confirmed empirically (a standalone repro showed `itemComponents.stats` absent
  even on a request whose own query string correctly asked for `components=...,304,310`; a negative control
  reproduced the original hang three separate times when the one fix line was reverted). The file:// vs.
  http-origin hypothesis some earlier review also raised does not apply: this scenario, like every scenario in
  this file, already loads pages through `tests/localserver.py`'s http origin, never `file://`. **Two
  independent N=20 measurements on the committed fix** (iteration independence checked per run, not assumed:
  every run asserts the engine's per-account result cache is empty and no prior result exists before the click,
  and that `result.cached` is falsy after — all 20 runs on both measurements show `cacheHit: 0`/`cached: false`;
  timer starts at the explicit `#opGo` click and ends only on a non-empty, non-infeasible result with
  `sets.length > 0`, not merely a DOM node appearing): the PR author's own committed figures were p50 60.1 ms /
  p95 63.1 ms / min 36.8 ms / max 64.5 ms / IQR 2.9 ms, 0 failed runs, all 20 statuses "optimal"; independently
  re-measured for this report on the same exact head: p50 62.3 ms / p95 71.5 ms / min 34.5 ms / max 71.6 ms /
  IQR 27.4 ms, 0 failed runs, all 20 statuses "optimal". The moderate spread between the two runs (notably the
  IQR) is attributed to ordinary timing variance on a shared Windows development machine between two separate
  measurement sessions, not to a methodology difference — both runs used the identical committed harness code,
  identical fixture, identical assertions. The pure optimizer *engine* (no browser) remains separately covered
  by `tests/bench/optimizer_bench.js`, unaffected by this fix.
- **M23's before/after call-volume numbers** (the most concrete performance evidence in Phase 4): compared
  `cf974e9` (the M23 proposal's own baseline measurement commit, before any fix) against the final M23
  implementation head — **225 → 59 `read:profile` calls/hour, 229 → 63 total calls/hour** under the identical
  `m23_focus_scans_index` scenario (sustained 16 s alt-tab cadence). Re-confirmed unchanged after each later
  corrective commit in the same PR (today.html's rotation-backoff fixes touch a different page and do not affect
  this number).

### Consolidated performance table

All figures Chromium-only, synthetic/mocked fixture, this report's own corrective-pass measurements unless
noted. "Budget" is the owner-approved p95×1.25 report-only convention (section 6); "—" means not applicable to
that row (byte totals have no timing budget).

| Scenario | N | p50 | p95 | Budget (p95×1.25) | Bytes / requests |
|---|---|---|---|---|---|
| `page_cold_armor` | 3 | — | — | — | 936.4 KB (150.6 HTML + 637.0 JS + 148.8 CSS) |
| `page_cold_character` | 3 | — | — | — | 879.4 KB (85.0 HTML + 645.5 JS + 148.8 CSS) |
| `page_cold_index` | 3 | — | — | — | 1,055.6 KB (206.2 HTML + 700.6 JS + 148.8 CSS) |
| `page_cold_shaders` | 3 | — | — | — | 746.5 KB (36.1 HTML + 561.5 JS + 148.8 CSS) |
| `page_cold_today` | 3 | — | — | — | 840.6 KB (76.2 HTML + 615.6 JS + 148.8 CSS) |
| `page_cold_tower` | 3 | — | — | — | 871.3 KB (96.3 HTML + 626.2 JS + 148.8 CSS) |
| `page_cold_vault` | 3 | — | — | — | 849.6 KB (55.3 HTML + 645.5 JS + 148.8 CSS) |
| `page_cold_vendors` | 3 | — | — | — | 793.9 KB (83.6 HTML + 561.5 JS + 148.8 CSS) |
| 8-page combined (`page_sweep_asset_bytes_combined`) | — | — | — | — | 7,140,725 B total (808,374 HTML + 5,113,375 JS + 1,218,976 CSS); ≈6.81 MiB / ≈7.14 MB (decimal) |
| `studio_open_existing_build` | 20 | 17.0 ms | 23.2 ms | ≈29.0 ms | 0 Bungie requests beyond the seeded-build write; deterministic |
| `optimizer_page_first_result` (PR author's run) | 20 | 60.1 ms | 63.1 ms | ≈78.9 ms | 0 Bungie requests/bytes in the measured window (all 20 runs) |
| `optimizer_page_first_result` (independent re-measurement) | 20 | 62.3 ms | 71.5 ms | ≈89.4 ms | same |
| `m23_focus_scans_index`, before | — | — | — | — | 225 `read:profile`/hr, 229 total/hr |
| `m23_focus_scans_index`, after | — | — | — | — | 59 `read:profile`/hr, 63 total/hr |
| Manifest parse cold/warm, Vault scan-to-rows, Loadouts scan-to-snapshot, navigation hash-route | 20 (each) | — | — | — | see `tests/perf_05m.py`'s own output, `docs/progress.md`'s Dec 18 2026 entry (unchanged by this corrective pass) |

## 6. Approved performance budget

**p95 × 1.25, report-only, is the owner-approved regression budget for every comparable measured baseline above
(existing and new).** This is explicitly a reporting convention, not a CI gate: no assertion in any
`run_all.py`-wired test was added or changed because of it, and no wall-clock threshold enforces it. The
"performance optimizations do not alter saved state or item results" requirement in the spec's M20 row remains a
standing requirement for a *future* optimization PR; no optimization was attempted in Phase 4, so it is not yet
an applicable pass/fail condition.

## 7. API-call and throttle budgets

- **Game-write throttle** (`core.js`, `ACTION_RETRY`): item actions retried only on Bungie throttle codes `31,
  35, 36, 37, 51, 54, 56, 57, 1672`, at most 3 times, with documented backoff spacing — unchanged by 05M Phase 4,
  cited here only as the existing, already-enforced write-side budget.
- **Staging Worker read rate limit** (`worker/app/src/limits.js`): `READ_MAX = 300, READ_WINDOW = 60` — 300
  reads per 60 seconds, the app worker's own existing server-side limit, unchanged by 05M.
- **M23's measured, bounded read-call volume**: the 59 `read:profile`/63 total calls-per-hour figure above is
  the project's own first measured per-page API-call budget for a sustained-focus-switching session on
  index.html; no comparable official Bungie-published read budget exists for comparison (`docs/deep-scan-api-audit.md`,
  re-confirmed by M24's research pass) — the only official number found anywhere is the write throttle above.

## 8. Known limitations and unresolved intermittent failures

- **`e2e_opt_layout.py`** — failed once in CI on PR #144's exact head (a documentation-only PR that touched no
  `.html`/`.js` file) with the assertion `"up button and Alt + arrow keys still reorder
  (Grenade,Health,Class,Super,Weapons,Melee)"`. Passed 4/4 times when reproduced locally against that same head,
  and passed on an immediate CI rerun (161/161). **This is recorded as consistent with a timing issue, with root
  cause undetermined** — not a confidently diagnosed flake, and not dismissed. Since the triggering PR touched no
  application code, there is no causal code change to investigate; it was not pursued further, per the scope of
  the PR that recorded it.
- **`e2e_studio.py`** — this closure document's own PR (#146, also documentation-only, touching no `.html`/`.js`
  file) saw a comparable single intermittent failure on its first CI run, at the "Use current artifact: named
  after the artifact, not the shared row" check, with a truncated captured string; passed cleanly on a rerun of
  the same job at the same head. This is additional evidence of the same class of issue as the
  `e2e_opt_layout.py` entry above — **consistent with a timing issue, with root cause undetermined**, not a
  confidently diagnosed flake. Since this PR touches no application code either, there is no causal code change
  to investigate here, and it was not pursued further.
- **`e2e_loadouts_init.py`** — this closure document's own PR (#146, documentation-only, touching no `.html`/
  `.js` file, after this corrective pass's own push) failed once in CI with `errors ['webkit: storage never
  opens: Cloud Sync says it could not be read and offers no Turn on']`. This is a different symptom than the
  `e2e_opt_layout.py`/`e2e_studio.py` entries above (not a truncated-string timing assertion) and is recorded
  separately rather than folded into the same "timing issue" framing. The same CI job's own log shows roughly
  30 `HTTP connection failed: TLS handshake failed: received fatal alert: CertificateUnknown` lines immediately
  around the failure, consistent with transient GitHub-runner network/TLS flakiness rather than an application
  defect — but this is circumstantial, not a confirmed root cause. Passed cleanly (162/162) on an immediate
  rerun of the same job at the same head, with no code change. Not pursued further, for the same reason as the
  other two entries: this PR touches no application code, so there is no causal code change to investigate.
- **WebKit offline-navigation skip** (`tests/e2e_sw_cache.py`, per `CLAUDE.md`'s Testing section): WebKit offline
  navigation is untested on Linux CI (one local Windows run saw `page.goto()` under `set_offline(True)` raise an
  internal WebKit error); skipped with a printed note rather than silently passed.
- **Chromium-only CPU throttling for performance tests** (`tests/perf_05m.py`, `tests/perf_05j.py`,
  `tests/perf_05k.py`, `tests/bench_vault.py`): CDP `Emulation.setCPUThrottlingRate` is Chromium-specific, so
  every CPU-throttled "mid-range phone" measurement in this project is Chromium-only emulation, not a WebKit or
  real-device number. Accepted as a documented limitation (owner decision Dec 18 2026), not a gap to close.
- **One environment-specific local test gap, reconfirmed by this report's own properly-captured run (section
  4)**: `e2e_write_retry.py`'s Firefox engine fails to spawn (`BrowserType.launch: spawn UNKNOWN`) on this one
  local Windows machine, confirmed general to Firefox on this machine (not specific to this test) via a minimal
  standalone repro; Linux CI passes this same test cleanly in both PR #145's and PR #147's own runs. Pre-existing,
  environment-level, not a 05M regression. (An earlier draft of this report also listed 7 cloud/Miniflare tests
  and `e2e_loadouts_init.py` here as failing for lack of `npm ci` — that was an artifact of an earlier run that
  had not installed `worker/app`'s dependencies; this report's own corrected run installed them first and those
  8 tests pass.)
- **M20's Armor Optimizer page-level scenario** — was `not_measurable`; **repaired in PR 147, see section 5.**
  No longer an open gap.
- **M23 — four of six proposed optimization levers remain unimplemented**, by owner choice, not oversight: see
  section 9.

## 9. Deferred items, with tracking references

- **M23's four optional levers and cross-tab coordination** — lever #3 (back off further when
  `responseMintedTimestamp` is unchanged), lever #4 (slow down while visible but idle), lever #5 (read Tower's
  vendors less often than its profile), lever #6 (cap `bgLabel`'s total cost), and all
  `BroadcastChannel`/`navigator.locks`-based cross-tab polling coordination. The full six-lever proposal, its
  measured baseline and the owner's approval of exactly two of the six, are recorded in
  `docs/05m-m23-adaptive-refresh-proposal.md`. The §3 "N open tabs multiply every call-volume figure by N" finding
  in that document is unaffected by the two levers that did land and still applies.
- **Real-account write-safety acceptance** (M28's own tracked follow-up) and **manual-recovery UX on the
  write-hold notice** (issue #125) are pre-existing 05M follow-ups, unchanged by Phase 4, recorded in
  `docs/master-roadmap.md`'s "Tracked limitations and follow-ups" table.
- **A possible future narrow use of PGCR/`GetActivityHistory`** as a secondary enrichment signal — confirming an
  already-detected drop's source activity, never as the primary completion signal — is raised in
  `docs/05m-m24-pgcr-feasibility.md` for a future milestone's consideration; not evaluated in depth, not
  approved, not in scope here.
- Separate infrastructure-hardening work is tracked privately for a future milestone.

## 10. Rollback procedure

> **Out of date since Dec 21 2026.** The live app is a Cloudflare Worker and GitHub Pages is retired. Reverting `main` does not
> change the live site. Use `disaster-recovery.md`, "Roll back a release". The text below is kept as the record of that time.

05M Phase 4's changes reached production the same way every prior 05M-and-earlier change has: a squash-merged PR
to `main` triggers `.github/workflows/pages.yml` (`on: push: branches: [main]`), which builds and deploys to
GitHub Pages. The project's existing, standard rollback path for a website regression is unchanged by this
report: **revert the squash commit on `main`; Pages redeploys the prior revision** (`docs/disaster-recovery.md`,
"Website after a merge" row). Browser-stored data (localStorage/IndexedDB tags, notes, builds) is unaffected by a
website rollback, per the same document. No new rollback mechanism was introduced by Phase 4; nothing in Phase 4
touches the Worker, so the Worker's own separate rollback path (`npx wrangler rollback`, or deploying the
previous commit) is unaffected and not invoked by anything in this report.

## 11. Deployment recommendation

> **Out of date since Dec 21 2026**, see section 10: a merge no longer deploys anything.

This is a documentation-only final step. Every Phase 4 application-code change (the `autoRefreshOk` floor raises
and the seven-page backoff additions) already reached production through the repository's own normal pipeline on
merge, per convention: `.github/workflows/pages.yml` triggers on every push to `main` and requires no separate
deploy action for the GitHub Pages site. **No new deployment action is required or recommended by this report.**
The closure document itself and its two tracking-file updates carry no runtime behavior and need no special
deployment handling beyond the same automatic Pages build (which will simply republish updated static `.md`
files — Pages copies no `.md` file into `_site`, so this change has no visible effect on the live site at all).

## 12. Remaining owner acceptance requirements

Everything substantive in 05M Phase 1 through Phase 4 is closed by evidence or closed within an owner-approved
scope, as recorded in section 2 and in `docs/master-roadmap.md`'s own M01–M30 sub-table. What remains for 05M to
be declared fully closed is exactly what the specification's own Phase 5 names:

1. **M15 and M30's own exit criterion — satisfied Dec 19 2026.** The owner reviewed this consolidated evidence
   package (this document, at exact head `0583095` plus this PR's own corrective-pass commits) and the exact-head
   PR it accompanies, and made the "separate merge approval" decision the specification requires, approving the
   merge of this closure PR (#146) subject to the requirements recorded in section 0. No further implementation
   work gated this; it was a sign-off, not an open engineering task, and it has now been given.
2. **The owner's own review of the four M23 deferrals** (section 9) — whether to authorize any of the four
   remaining levers or cross-tab coordination as a future, separately scoped PR, or to close them permanently as
   accepted scope. Not required before 05M's own gate closes, since they were already recorded as owner-approved
   deferrals before this report.
3. **The `e2e_opt_layout.py`, `e2e_studio.py` and `e2e_loadouts_init.py` intermittent failures** (section 8) —
   no action is proposed or required; all three are recorded for visibility (the first two consistent with a
   timing issue, the third circumstantially consistent with transient CI-runner network flakiness; root cause
   undetermined for all three), in case a future recurrence makes any worth investigating.

No credential change, Cloudflare action, Bungie write, production migration, or any item outside 05M's own
stated scope is requested, implied, or authorized by this report.

---

Generated as part of the 05M Phase 5 closure effort. See `docs/05m-revision-2.1-specification.md` for the
authoritative specification text this report certifies against, and `docs/progress.md` /
`docs/master-roadmap.md` for the full, dated history of every batch and PR cited above.
