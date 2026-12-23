# Development progress (resume point)

Roadmap: four PRs, one at a time, each from the latest `main`, no merge without approval.
Briefs: Tower 2.0, Roll Intelligence v2 (updated master brief), Autonomous Operations, plus the "Development resume and updated requirements" brief (Nov 28 2026), which supersedes conflicting UI requirements.

## 05M live follow up on staging (Dec 23 2026)

Documentation PRs #185 and #186 merged (`9961be18`, `8eaa3a07`). The owner then ran the three outstanding tests on
build `037b7d2f`. A blocked lock request was held, survived an in app refresh, and was released by Review (two items)
or by a read after the lock was made in DIM (one). Both kinds of two step move had their second request refused with
`item_moved`, nothing sent. #175 stays open for the owner's decision; Phase 3 stays a proposal; the CPU gate, #178,
the original refusal, the Vault count discrepancy and the five Phase 3 failures stay open. Found: a card can read
Verified for a change made elsewhere. Details: `docs/05m-phase0-baseline.md` section 7.

## 05M Phase 2A: on staging and accepted for tested operations (Dec 23 2026)

PR #182 merged as `037b7d2f` (tree equal to the reviewed head `8aa96105`); page tests 179, 0 failed, and security
checks passed. Staging Worker version `5ce5cca0`, build `037b7d2f` independently confirmed by the owner and read back
verified; rollback target `66c8d3bd`. The owner's run passed 9 of 9 live operations. The Phase 1 refusal did not recur and is not claimed fixed;
a Postmaster pull was not run; the refusal, the Vault count discrepancy, the five Phase 3 failures, #175 and #178 stay
open. The admin console's 15 minute sign-in freshness is existing behavior and was left unchanged. Production
unchanged. Details: `docs/05m-phase0-baseline.md` section 6.

This is functional acceptance, not performance acceptance or production approval. Cloudflare's staging figures (owner,
Dec 23) show an aggregate CPU P99 above the 8 ms target; the per route CPU gate stays open and no 2A regression is
established (`docs/worker-cpu.md`).

## 05M Phase 2A: refusal diagnostics (Dec 22 2026)

The Phase 2 proposal was approved and merged (PR #181, `609bc9c4`). 2A was implemented in a draft pull request,
for review: a refusal says which check failed and what Bungie answered to it, "nothing was sent" only when the
server says so, the app's refusals and open outcomes counted apart from Bungie errors, a success or refusal with no
usable Bungie code held as unknown instead of read as a rejection (review finding), snapshot freshness per cache word,
and the live refusal reproduced as a committed test. The optional profile comparison was measured and left out (no CPU margin
demonstrated). No write rule, database, polling or plan change. Merged and deployed to staging since (entry above).
Details: `docs/05m-phase2-plan.md` section 0.

## 05M Phase 2: proposal only (Dec 22 2026)

Phase 1 merged as `126703e4` (PR #180) and deployed to staging (Worker version `66c8d3bd`, read back verified). Live
run: conditional acceptance on staging, not a production approval. **Failed:** a just moved weapon could not be moved
back (refused by the server's item check, nothing sent); a temporary Vault count discrepancy is open. A stale
single item preflight answer is the reproduced local cause and the likely live cause, not a confirmed root cause; the
same refusal is behind all five Phase 3 failures. Vault ordering is fixed sorting (code inspection), not first in,
first out. Proposal: `docs/05m-phase2-plan.md` (diagnostics first; any change to the server check needs its own
approval; a signed receipt is design only). Approved and merged since (entry above). Results and
diagnostics: `docs/05m-phase0-baseline.md` section 5. Production unchanged.

## 05M Phase 1: one inventory state (Dec 22 2026)

Owner approved the Phase 0 baseline and the Phase 1 plan. Implemented locally: `inventory.js` draws accepted moves,
equips, locks and pulls over late Bungie answers, with up to 6 read-only follow-up reads. Verification, write rules and
the app server are unchanged. Later merged and deployed to staging (entry above). Phase 3 still owns the two
step moves. Details: `docs/05m-phase1-plan.md` section 0, `docs/05m-phase0-baseline.md`. Loadout quick actions were
added to `docs/05m-backlog.md` (not started).

## API Security Hardening, Step 1: automation credential (Dec 19 2026, revised Dec 19 2026)

Pre-Milestone-06 owner-requested work, separate from 05M (closed) and unrelated to the 05M Phase 5 corrective
passes recorded below. Detailed architecture and exposure findings for this initiative are kept in a private
record, per the owner's existing decision to keep that detail out of the public repository; this entry records
only the operational, non-sensitive facts.

- `.github/workflows/roll-intelligence-sync.yml`, `.github/workflows/ops-monitor.yml`: their own scheduled
  Bungie reads now use a dedicated credential, read only by the real (non-pull_request) job, which is scoped to
  a new "automation" GitHub Environment (owner-provisioned; see the owner checklist in the private record). The
  pull_request-triggered dry-run jobs no longer reference this credential at all, relying on the
  already-tested cache-fallback behavior instead -- see the revised, corrected entry below for why this
  mattered and what else changed as a result.
- `tools/intel/sync.js`, `tools/ops/run.js`, `tools/ops/ops.js`: updated so a missing/unavailable credential
  produces a clearly labelled, correctly classified status (never silently indistinguishable from a healthy
  run, and never falsely advancing freshness/recovery state) -- see the revised entry below for the specifics.
- Docs updated to match (`docs/operations.md`, `docs/operations-runbook.md`, `docs/roll-intelligence-pipeline.md`,
  `docs/master-roadmap.md`'s API Security Hardening row).

**Owner-run provisioning this step still needs, not done by this change:** register a separate Bungie
application for automation use, configure the "automation" GitHub Environment (deployment branch policy
restricted to `main`), and add its credential as an environment secret -- see the private record's owner
checklist for the exact sequence. No credential was created, rotated, retrieved, or printed by this change.

## API Security Hardening, Step 1: independent-review corrections (Dec 19 2026)

An independent review of the change above found several real issues, corrected in place on the same PR before
merge (not yet merged, held for owner approval):

1. Pull-request validation jobs no longer reference the automation credential; the real jobs are scoped to a
   GitHub Environment the owner provisions (see the owner checklist).
2. `tools/intel/sync.js`'s fallback paths now record a distinct, explicitly-labelled outcome and never advance
   the success/verified timestamp a genuine live check would; positive and negative regression controls added.
3. A pull-request validation step's test-output piping now propagates a failing test's exit code; matches the
   pattern already used elsewhere in this project.
4. The automation credential's own health is now reported distinctly from the production configuration's, so a
   pull-request validation run never shows a false alarm.
5. Outbound credential-bearing requests are now restricted to their intended host with redirects disabled;
   regression tests cover both.
6. Added regression coverage proving no fallback to the production credential exists, across several
   credential/upstream-state combinations.
7. Public documentation wording trimmed to operational facts only, per the owner's existing decision to keep
   architecture and exposure detail in the private record.

Local test evidence after these corrections: `node tests/intel_tests.js` 104/0 (was 89 before the corrective
pass); `node tests/ops_tests.js` 115/0; `node tests/ci_guard_tests.js` 75/0; full local regression
(`python tests/run_all.py -j 4`, `worker/app` dependencies installed first): see this PR's own description for
the exact count and any pre-existing, unrelated local-environment gaps. `node tools/ops/secretscan.js`: see the
same description for the exact tracked-file/findings count on the corrected head. No credential created,
rotated, retrieved, or printed at any point in this corrective pass.

## 05M Phase 5 closure (M15, M30) — consolidated evidence package (Dec 19 2026)

Documentation only, from `origin/main` at `6b90da1` (PR #145, the final 05M Phase 4 implementation PR). New
document `docs/05m-closure-report.md`: the Phase 5 exit package the specification requires — exact-head
revision, a full M01–M30 acceptance matrix, a page-by-page Phase 4 implementation summary, regression/secret-scan/
CodeQL evidence, before/after performance numbers, the approved p95×1.25 report-only budget, API-call/throttle
budgets, known limitations (including the `e2e_opt_layout.py` intermittent failure, recorded as consistent with a
timing issue with root cause undetermined), owner-approved deferrals, the existing git-revert rollback procedure
and a deployment recommendation. Declares M15 and M30 as this report's own exit criterion, pending the owner's
separate merge/sign-off decision. No application file was touched. See `docs/05m-closure-report.md` for the full
package.

## 05M Phase 5 closure: corrective pass (optimizer fix, regression/byte/SHA corrections) (Dec 19 2026)

Owner-requested independent review of the Phase 5 closure package above found five issues; all five are fixed
in a revised `docs/05m-closure-report.md` (same document, same section numbering, corrected in place — this
entry records what changed and why, per the append-only convention; it does not restate the whole document).

1. **Armor Optimizer benchmark repaired (PR #147, merge `0583095`).** The previous `not_measurable` result for
   `optimizer_page_first_result` (recorded in the PR #145 entry below) had a diagnosable cause after all: the
   harness's mocked profile route never updated `e2e_build_creator.py`'s exec'd `STATE['comps']` before calling
   its `profile()`, so component 304/310 data never reached the mocked response and `OptView.ingest()` never ran.
   Confirmed empirically with a standalone repro before and after the fix, and with a negative control (reverting
   the one fix line reproduced the exact original failure three separate times). The file:// vs. http-origin
   hypothesis some earlier review raised does not apply — this harness already uses `tests/localserver.py`'s http
   origin for every scenario, unchanged. Fixed, test-only (`tests/perf_05m.py`, 1 file, +107/-23; no production
   file touched), CI 7/7 green on head `174f534`, independently reconfirmed by a second, separate N=20 run
   (p50 62.3ms / p95 71.5ms / 0 failures / all 20 runs status "optimal") against the PR author's own committed
   figures (p50 60.1ms / p95 63.1ms / 0 failures / all "optimal") — two independent measurements, both real,
   moderate run-to-run variance expected on a shared Windows dev machine. Secret scan after merge: 672 tracked
   files, 0 findings. Post-merge `Deploy site` and `Security checks` both succeeded on `0583095`; production
   `config.js` API-key fingerprint reconfirmed `d546160c4f8e` after deploy.
2. **Asset byte totals corrected.** The closure report's index.html figure ("≈930 KB, ≈211+717+152 KB") was
   arithmetically wrong on its own terms (211+717+152 = 1,080, not 930) and has been replaced with a fresh,
   directly re-measured figure: ≈1,055.6 KB cold (≈206.2 KB HTML + ≈700.6 KB JS + ≈148.8 KB CSS, 19 JS files +
   the one shared `theme.css`), measured in this pass (`--only page_cold,page_warm,page_sweep --runs 3` against
   `origin/main` at `6b90da1`, before PR #147). The combined 8-page total was re-measured and matches the
   harness's own self-reported `page_sweep_asset_bytes_combined` exactly: html 808,374 B, js 5,113,375 B,
   css 1,218,976 B, total 7,140,725 B — ≈6.81 MiB (1024-based) or ≈7.14 MB (decimal-MB convention); the
   previously-cited "≈7.1 MB" is correct under the decimal convention and is kept, now stated with the convention
   named explicitly. All 8 per-page totals (armor, character, index, shaders, today, tower, vault, vendors) are
   now in the closure report's new consolidated performance table.
3. **Loadout Studio N=20 added.** The previous report hedged with "N=1 smoke; full N=20 run in the PR's own test
   output" rather than stating the real number. Re-measured directly this pass (`--only studio --runs 20` against
   `6b90da1`): n=20, p50 17.0 ms, p95 23.2 ms, min 16.1 ms, max 26.2 ms, IQR 0.9 ms, no `#loEditBox`-settle
   warning on any run (confirming this is the full open-to-rendered figure, not a lower bound). Report-only
   budget (p95×1.25): ≈29.0 ms.
4. **Exact-head/CI attribution corrected.** PR #145's CI checks (`page-tests`, the three `CodeQL` jobs,
   `Dependency review`, `Lockfile vulnerability audit`) ran against GitHub's own ephemeral PR-merge ref
   (`refs/pull/145/merge`, commit `52b38bc`, confirmed by reading that job's own checkout-step log directly), not
   literally against `b22ba0e` (the PR's tested branch head) or `6b90da1` (the later squash-merge commit) as
   separate claims. Verified by direct tree comparison: `b22ba0e^{tree}` and `6b90da1^{tree}` are both
   `55233c6f…`, byte-for-byte identical — so the code tested under the PR-check event, the code squash-merged to
   `main`, and the code the post-merge `Deploy site`/`Security checks` runs exercised are all the same tree; only
   the commit-SHA label attached to each CI run differs, and the report's CI table now says so explicitly instead
   of citing one SHA for every row.
5. **Local regression evidence corrected.** The previous "162 tests, 153 passed, 9 failed, exit code 0" figure
   was itself self-contradicting (9 hard failures cannot legitimately produce exit code 0 under this project's
   own fail-closed `run_all.py` convention) and was explained in the same report as an artifact of piping the run
   through `tail -60`, which is exactly the masking this correction removes. Re-run properly this pass, in a
   fresh worktree outside OneDrive, on `origin/main` at `6b90da1`: `npm ci` in `worker/app` first (succeeded,
   lockfile unchanged), then `python tests/run_all.py -j 4 > run.txt 2>&1` with the real exit code captured
   separately (`echo "EXIT=$?" > exit.txt`, no pipe in between) — **real result: 162 tests, 161 passed, 1 crashed,
   exit code 1.** The one failure, `e2e_write_retry.py`, crashed with `BrowserType.launch: spawn UNKNOWN`
   attempting to start the Playwright-managed Firefox binary; confirmed as a general local-machine Firefox-launch
   failure, not specific to this test file, with a minimal standalone repro script (`pw.firefox.launch()` alone,
   same error) — the binary itself was verified present and a valid PE32+ Windows executable, so the failure is
   at the OS process-spawn layer on this one Windows machine, not a code or dependency gap. This is distinct from,
   and does not call into question, the independently-verified Linux CI result for the same test
   (`e2e_write_retry.py` passing in PR #145's and PR #147's own CI runs) — the local Windows result and the CI
   Linux result are now stated as two separate facts in the corrected report, never combined into one number.

Local regression suite run a second time, after PR #147 merged (on `0583095`, in the PR #147 author's own
worktree during that PR's own work): `RUNALL_EXIT=1`, 162 tests, 2 failed — `e2e_m22_drop_enrichment.py`
(assertion, passed cleanly in isolation immediately after: "1 tests, 0 failed"; attributed to Chromium-instance
resource contention from concurrent manual repro runs on the same machine, not a regression) and
`e2e_write_retry.py` (the same pre-existing local Firefox-launch failure above, also passed cleanly in CI).
Recorded as corroborating evidence, not a second distinct finding.

`node tools/ops/secretscan.js`, re-run in this corrective pass: `672 tracked files, 0 findings` (both before and
after PR #147's merge).

`docs/master-roadmap.md`'s 05M summary row and Phase-ordering line are also corrected in this pass: both
contained a stale "M23/M24 still blocked on Phase 4" / "M28 … once PR 135 merges" clause left in place from
before those items closed, sitting in the same cell as later text that already said the opposite (Phase 4 "now
complete", PR 135 already merged) — a genuine internal self-contradiction within the same table cell, not a
disagreement between documents. Corrected in place; no historical entry elsewhere in this file was rewritten.

No application file was touched anywhere in this corrective pass except PR #147's own `tests/perf_05m.py` fix,
already recorded as its own PR above. PR #146 (now updated in place with these five corrections) remains
unmerged, pending the owner's own separate review and sign-off.

## 05M M19/M20/M23/M29 measurement completion (Dec 19 2026)

Branch `feat/05m-m19-m20-m23-m29-completion`, from `origin/main` at `f03f960` (every merged 05M Phase 4 PR through
M24). **Measurement, test and documentation only** — the one exception, explicitly authorized by this task's own
instructions, is a small, scoped correction to a genuine gap found while assembling M23's evidence (below); no
other app-facing behavior was touched, and that one correction is the same already-approved, already-measured
fix pattern, applied nowhere it wasn't already approved for index.html.

**M19 — closing "asset/JS byte totals" and "a full page-by-page cold/warm sweep"**, the two remaining pieces of
the verbatim spec sentence. `tests/perf_05m.py` gained:
- `page_cold_<name>`/`page_warm_<name>` for index, armor, vendors, today, vault, character, tower and shaders
  (Studio and the Optimizer page get their own M20 scenarios, below; Weapon Lookup and Settings have no `scan()`
  of their own and were left out, not silently forgotten). Settle signal reused from the existing convention
  (`state.lastScan > 0 && !state.scanning`, the same condition `vault_scan_to_rows`/`m23_calls_per_hour_tower`
  already wait on), timed with an init-script `performance.now()` stamp, never Python wall-clock.
- Asset byte totals (`.html`/`.js`/`.css`) per page, from actual `response.body()` capture, not the Resource
  Timing API. **Found by direct observation while building this**: this whole script's own
  `chromium.launch(args=['--disable-web-security'])` — needed everywhere else in the file for the mocked
  cross-origin requests — makes Chromium report every `PerformanceResourceTiming` entry's
  `transferSize`/`encodedBodySize` as 0, same-origin included (confirmed against a real byte count via a direct
  `response.body()` read on the same resources, confirmed again with the flag removed, where Resource Timing
  reported the correct sizes). Response-body capture side-steps this entirely; documented inline in the script
  rather than silently worked around.
- Real measured numbers (N=1 for bytes — static files, deterministic by construction; see the script for full
  N=20 timing runs): on this synthetic fixture, index.html's cold asset total was ~930 KB (211 KB html + 717 KB
  js + 152 KB css across ~19-21 files, one shared theme.css); combined across the 8 measured pages, ~7.1 MB.
  These are **synthetic-fixture numbers** (1 armor + 1 weapon item in the lite manifest), not production byte
  counts — read as relative, reproducible evidence, same caveat every other number in this file already carries.
- Cold vs warm note: because `ctx.route()` disables the HTTP cache for the whole context, "warm" re-downloads
  the same files at full size (not a bug — stated next to the pre-existing service-worker exclusion note); a
  differing `.js` file *count* between cold and warm on some pages (e.g. index.html: 19 cold vs 15 warm) reflects
  that page's own dynamic behavior (a hidden same-origin iframe triggered only before any drop/verdict data
  exists), reported as observed, never reconciled to match.

**M20 — closing "Loadout Studio" and "Armor Optimizer page-level" baselines, and the regression-budget wording.**
- `studio_open_existing_build`: seeds one owned build through `Loadouts.store().save()` + `loadBuilds()` (the
  exact sequence `tests/e2e_studio.py`'s own first test uses, reused verbatim), then opens it the same way the
  page's own Edit button does (`openEditor(b, b)`, resolved from `state.builds` by name), timing the synchronous
  call that starts building `#loEditBox`, confirmed settled via `#loEditor` losing `.hidden` and `#loEditBox`
  gaining children. Real measured number: p50 ≈ 17 ms (N=1 smoke run; full N=20 run in the PR's own test output).
- `optimizer_page_first_result`: **attempted, not achieved — reported honestly as `not_measurable`, per this
  task's own explicit instruction never to invent a number.** Reused `tests/e2e_build_creator.py`'s own fixture
  (`lite`/`profile`/`DEFS`/`SETDEFS`, 120 armor pieces across 3 classes — the same fixture
  `tests/applylo_world.py` already execs for the 05E tests, reused directly here instead so `applylo_world.py`
  itself was never touched) and copied that same test's own exact navigation sequence and settle signal (`#opGo`
  click, `!OptView.busy() && OptView.opt().result`). This scenario reliably reaches the plain Loadouts read
  (`#loEquipped .lt`) with the exact same request pattern the real passing test produces
  (`read:profile` count == 2, matching `STATE['profiles'] >= 2`), but then hangs indefinitely at `#opLoad`'s
  "Reading armor stats..." state in this standalone single-file harness — no console error, no page error,
  `#opGo` never appears even after 60 s. Confirmed directly (not assumed) that the request counts/classes this
  scenario's own route serves match the real test's expectations exactly, and that the fixture functions are
  execed verbatim, unedited. Something earlier in `e2e_build_creator.py`'s own much larger `main()` (not reused
  here, only its fixture-building module header is) is evidently a precondition this slice does not reproduce.
  Time-boxed rather than chased indefinitely; left as an honestly-reported gap rather than a guessed number. The
  pure engine (no browser, no page) stays covered by the existing `tests/bench/optimizer_bench.js` delegation
  already in this file.
- Regression budget wording: `docs/05m-revision-2.1-specification.md`'s own text ("owner-reviewed regression
  budgets") is now satisfied by the owner's approval, recorded here: **p95 × 1.25, report-only (not a CI gate),
  for every comparable measured baseline** (existing and new). This is a reporting convention, not a new code
  gate — no assertion in any `tests/run_all.py`-wired test was added or changed because of it. Per this task's
  own explicit instruction: "performance optimizations do not alter saved state or item results" is a standing
  requirement for a *future* optimization PR, not an unmet deliverable now, since no optimization is attempted
  in this PR.

**M23 — acceptance evidence against the literal spec sentence, and one gap found and corrected.** Full write-up:
`docs/05m-m23-adaptive-refresh-proposal.md`'s new "M23 acceptance evidence against the literal spec text"
section. Summary: six of the spec sentence's seven named conditions (visibility, account binding, dedupe,
bounded API volume, rate/backoff, stale-data) are satisfied by what was already merged, cited directly (file and
line, not asserted). **The seventh — "no 15–20 s polling enabled without benchmarks/approval" — was not
actually true until this PR**: the M23 implementation PR's own "full recurring-timer inventory" table had
mis-described the uncontrolled 15 s `focus`/`visibilitychange` re-scan path as "index.html only", but the exact
same pattern (`autoRefreshOk(15e3)` on a `focus` listener) was also live, unfixed, on armor.html, vendors.html,
today.html, character.html, vault.html, shaders.html and tower.html (armor.html had a second copy on its own
`visibilitychange` listener) — confirmed by `grep`, not assumed. **Corrected in this PR**, mirroring the exact,
already-approved, already-measured index.html fix and nothing else: `autoRefreshOk(15e3)` → `autoRefreshOk(60e3)`
on each of those seven pages' own `focus` listener (and armor.html's extra `visibilitychange` one); tower.html's
own `visibilitychange` listener was already correctly gated and needed no change; armor.html's own
`pageshow`-triggered check was deliberately left alone (a one-shot bfcache-restore check, not periodic polling).
New deterministic regression test `tests/e2e_scan_focus_floor_sevenpages.py` (negative/positive floor controls
for all seven pages, 22 checks, all passing) — wired into `tests/run_all.py` via the existing `e2e_*.py` glob.
`tests/perf_05m.py`'s own baseline-authorization exclusion list was widened to add `tower.html` (the only file
among the seven not already listed there for the prior M23 implementation PR), with the reasoning recorded
inline in that file's own comment.

**M29 — verified existing infrastructure, recorded one intermittent failure accurately.**
- Confirmed `tests/e2e_m21_freshness.py` and `tests/e2e_m22_drop_enrichment.py` are both `e2e_*.py`-glob-discovered
  by `tests/run_all.py` (no special-casing needed) and pass in this checkout's own local run (see the PR's own
  full-suite output).
- Confirmed, by reading `tests/run_all.py` directly, that its first-attempt preservation
  (`tests/out/_first_attempt/<test>/`, copied before a retry can overwrite them) and its retry-eligibility rule
  (a timeout always eligible; an assertion failure only when every error string matches a named,
  owner-reviewed `ASSERTION_ALLOWLIST` signature for that exact test; a crash, a nonzero exit despite a clean
  marker, or a missing marker never retried) are unchanged and still correctly distinguish initial failures,
  retried passes and hard failures. No code change needed here — this is confirmation of existing,
  already-tested infrastructure, not new work.
- Added deterministic request/byte-count assertions where a bounded or exact figure exists:
  `tests/e2e_scan_focus_floor_sevenpages.py` (above) asserts exact `read:profile` call counts (not wall-clock)
  for the M23 gap fix. The new M19/M20 `tests/perf_05m.py` scenarios' own request/byte counts remain
  hand-run/report-only evidence (`tests/perf_05m.py` itself, by design, stays outside `run_all.py` — unchanged
  by this PR, per the existing M29 row's own "wall-clock p50/p95 are reported evidence, not CI gates" rule,
  which extends naturally to request/byte counts measured in that same file: they are evidence for a human to
  read, not a CI-enforced threshold). No new wall-clock threshold was added to any `run_all.py`-wired test.
- `tests/e2e_opt_layout.py` flake, recorded accurately, not over- or under-claimed: it failed once in CI on PR
  #144 (a docs-only change — `docs(05M M24): PGCR/activity-completion signal feasibility, desk research`, which
  touched no `.html`/`.js` file) with `'up button and Alt + arrow keys still reorder
  (Grenade,Health,Class,Super,Weapons,Melee)'`, then passed cleanly on an immediate CI rerun. Locally in this
  session, run four times in a row against the unmodified checkout: 4/4 clean. Since the triggering PR touched
  no code, there is no causal code change to point to. Root cause is genuinely undetermined — this is recorded
  as an unresolved intermittent failure, not conclusively a "known CI timing flake" (no evidence exists yet to
  support that specific diagnosis), and it was not investigated further or fixed in this PR, per the task's own
  scope.

**Files touched:** `tests/perf_05m.py` (new M19/M20 scenarios; baseline-authorization exclusion widened to add
`tower.html`), `tests/e2e_scan_focus_floor_sevenpages.py` (new), `armor.html`, `vendors.html`, `today.html`,
`character.html`, `vault.html`, `shaders.html`, `tower.html` (the one app-facing change: `autoRefreshOk(15e3)` →
`autoRefreshOk(60e3)` on each page's own `focus` listener, and armor.html's own `visibilitychange` listener),
`docs/05m-m23-adaptive-refresh-proposal.md` (new evidence section), `docs/master-roadmap.md` (M19/M20/M23/M29
rows), `docs/progress.md` (this entry).

## 05M Phase 4 Batch 3 (M23) — adaptive refresh / API-call budget proposal, measurement only (Dec 18 2026)

Branch `docs/05m-phase4-m23`, from `origin/main` at `f9ca7119ac9f78716b67b2f4fe56000c6458a23c` (the M21 corrective
fix, PR #141). **Measurement and proposal only — no application behavior changed, no new Bungie endpoint used, no
live Bungie call made, no Web Locks/cross-tab coordination work started.** Full write-up:
`docs/05m-m23-adaptive-refresh-proposal.md`.

**Timer inventory (verified against actual code, not the CLAUDE.md summary alone):** every `setInterval` in the
repository was grepped and its body read. Confirmed request-free (pure redraw / local state, no `bungie()` call):
`renderStream` (30 s), the vendors "Xûr flip" 60 s redraw, `sweepHolds` (core.js, 20 s), shell.js's 300 ms
`is-loading` toggle, index.html's 1 s home countdown, and `pmWarn` (not periodic — once per profile read, deduped
per session per character). Confirmed per-page auto-scan cadence: 1 s-tick pages (index, armor, vendors, today)
at a 60 s/−500 ms-slack threshold; 5 s-tick pages (character, vault, shaders, tower) at a strict-`>` 60 s
threshold, which measured out to ~65.5 s average on Tower (3600/55); loadouts at 90 s. Only **tower.html and
loadouts.html** back off on failure (1/2/4…15 min exponential); the other seven pages do not. The 20 s auth-state
poll on every page is **not** visibility-gated, but reading tower.html's own `scan()` shows its early
`!auth.valid()` return happens before any `bungie()` call, so an auth-flip-triggered `scan()` still makes zero
network requests once a token is actually invalid. Vendors' up-to-40-vendor fan-out is gated behind each vendor's
own `due` (next Bungie reset), not the 60 s tick, confirmed by reading `vendors.html:600`/`:754` — not a per-tick
repeat.

**Measured evidence** (`tests/perf_05m.py --only m23`, `page.clock`, mocked endpoints, Chromium, real output from
an actual run reproduced in the PR):
- Tower, visible, healthy (re-confirmed Batch 1 number): **113 calls/hour** (55 `read:profile` + 55
  `read:vendors` + 3 `read:manifest-def`).
- Tower, tab hidden for the whole simulated hour: **3 calls/hour, all `read:manifest-def`, zero profile/vendors**
  — the dominant poll is confirmed to actually stop while backgrounded (existing gate, working as designed); the
  3 residual manifest-def calls are reported honestly as **unexplained**, not root-caused in this batch. On
  becoming visible again: exactly 2 calls (1 profile + 1 vendors), a single catch-up scan, not repeated.
- index.html's own event-driven `focus`/`visibilitychange` re-scan, gated at only **15 s** (existing, already-
  shipped code): under a sustained 16 s synthetic alt-tab cadence for the simulated hour, **all 225 dispatched
  focus events triggered a scan — 225 `read:profile` calls/hour, 229 total calls/hour**. Compared like for like:
  225 profile calls/hour versus Tower's own 55 profile calls/hour is approximately 4.1×; 229 total calls/hour
  versus Tower's own 113 total calls/hour is approximately 2.0× (Tower's total also includes 55 `read:vendors`
  calls this path never makes). From a single tab, from behavior a player can already produce today with no app
  change. This is the clearest actionable finding in this batch.
- One `bgLabel` trigger (measured via the same technique `tests/e2e_m22_drop_enrichment.py` already uses
  deterministically): **3 Bungie calls in the first 10 s, rising to 7 through the iframe's own 150 s teardown** —
  the hidden iframe runs a full page load with its own auto-scan, which can fire again before removal, so the
  cost is not a flat one-time charge. Capped at ~20 triggers/hour per kind (2 kinds) by the existing 3-minute
  dedupe.

**Multi-tab finding:** repo-wide grep for `BroadcastChannel` (zero matches) and `navigator.locks` (seven matches,
every one for write serialization — Apply Loadouts/god perks, per-item write holds, cloud sync — never polling
coordination) confirms there is no cross-tab leader election anywhere. **N open tabs multiply every figure above
by N**, with no coordination. Likely the single largest avoidable source of API load in the app — explicitly left
for the separately-held Web Locks remediation work, not designed or started here.

**Bungie-published budget research:** this repository already has this research (`docs/deep-scan-api-audit.md`
line 28): no numeric read-call rate limit is published anywhere Bungie has written (help.bungie.net, API docs,
Terms of Use) — only "does not create an unreasonable load"; the only official number anywhere is
`InsertSocketPlugFree` at 2 socket actions/sec/user (a write throttle, already reflected in this project's own
CLAUDE.md); the commonly-cited 25 req/s figure is community knowledge, not an official source. One reconfirmation
`WebFetch` against the same help.bungie.net URL today returned HTTP 403 (site-side bot protection, not a content
change) — the existing citation stands as previously documented; no new number was fabricated to fill the gap.

**Proposal (not implemented):** `docs/05m-m23-adaptive-refresh-proposal.md` lists candidate levers, every one a
slowdown or unchanged from today, none implemented here: raise index.html's 15 s focus floor to match its own 60 s
steady-state cadence (the clearest fix for the §2.5 finding above); add the existing `failCount`/`nextTry` backoff
pattern to the seven pages that lack it; back off further when `responseMintedTimestamp` hasn't advanced between
reads; slow down while visible-but-idle; read Tower's vendor data less often than its profile data. Cross-tab
coordination is explicitly out of scope. The document ends with an explicit "awaiting owner approval before any
implementation" statement.

**Tooling added:** four new scenarios in `tests/perf_05m.py` (`m23_calls_per_hour_tower_hidden`,
`m23_focus_scans_index`, `m23_bglabel_trigger_cost`, plus the fix to the existing hidden-tab accounting), run by
hand with `--only m23`/`--only hidden`/`--only focus`/`--only bglabel`; not wired into `run_all.py` (no app-side
candidate exists yet to regress against). `perf_05m.py`'s own baseline-authorization check (app files must match
`d81cfe0` except the M21-authorized `stream.js`/`core.js` diff) ran clean before and after this change, confirming
no application file was touched.

**Files touched:** `tests/perf_05m.py` (four new scenarios + one bugfix in the existing hidden-tab accounting),
`docs/05m-m23-adaptive-refresh-proposal.md` (new), `docs/master-roadmap.md` (M23/M29 rows + Phase 4 summary),
`docs/progress.md` (this entry). No `.html`/`.js` application file changed.

**Known limitations carried forward:** the 3 unexplained `read:manifest-def` calls/hour while Tower is hidden
(§2.2 of the proposal doc) were not root-caused within this batch's time box; a future pass should trace it rather
than guess. The vendors fan-out finding is resolved by reading the gating code, not by building and running a
dedicated socketless-sale-item fixture — stated as a code-level finding, not an empirical one. WebKit is excluded
from this measurement, same stated limitation as every other `perf_05m.py` scenario.

## 05M Phase 4 — M21 corrective follow-up: missing response-time measurement, broken perf harness (Dec 18 2026)

A narrowly-scoped follow-up review of the already-merged PR #140 (below) found the merged M21 implementation was
still incomplete against the spec, and separately found that the perf scenario meant to exercise it had never
actually been run. Both are fixed here, on branch `docs/05m-m21-corrective`, with concrete command output, not
prose claims.

**1. Missing response-time measurement.** The 05M Revision 2.1 specification's M21 row reads: "Activity Stream
exposes measurement of Bungie observation time, polling/API response time and UI presentation time..." PR 140 as
merged captured only two of those three: T_minted (Bungie's `responseMintedTimestamp`) and T_received (captured
in core.js's `bungie()`, a `WeakMap` keyed to the exact Response object). It never captured a request-start time
in that same WeakMap entry, even though `bungie()` already computes one (`t0`, used only for `opsNote`'s own
latency telemetry) — so there was no genuine local-clock request→response measurement anywhere. What PR 140
called "network/server lag" (`receivedAt - mintedAt`) mixes this browser's clock with Bungie's own server
clock: a source-age/clock-skew-sensitive figure, not a response-time measurement, and distorted by any skew
between the two clocks.

Fixed in `core.js`: `respReceived` now stores `{start: t0, receivedAt}` per Response object instead of a bare
number; `receivedAtOf(p)` is unchanged for existing callers (still returns the plain `receivedAt` number — only
one caller exists repo-wide, `stream.js` line 172, confirmed by `grep -rn "receivedAtOf\|respReceived"` across
every `.js`/`.html`/`.py` file before making the change); a new `responseTimeOf(p)` returns `receivedAt - start`,
both ends on the local clock. `stream.js` wires this into `window.streamFreshness()` as three explicitly
distinct, separately-labeled figures: `responseTime` (local clock, genuine request/response latency),
`sourceAge` (cross-clock, `receivedAt - mintedAt`, explicitly commented and documented as a skew-sensitive
figure and never a response-time measurement), `presentationDelay` (local clock, `presentedAt - receivedAt`).
The existing `sourceLag`/`reason` fields used by `freshnessState()`'s own stale/fresh decision are untouched.
Player-facing wording is unchanged — this was a measurement/labeling fix, not a UI copy change.

Per CLAUDE.md's Advisor Escalation Policy (this touches the shared `bungie()` dispatch function), the `advisor`
tool was consulted before implementing the change, describing the exact minimal diff (one more field in the
same WeakMap entry, no signature change, no new request). The advisor confirmed the approach, and additionally
flagged: verify `net()` has no internal queuing/retry that would distort the response-time label (confirmed —
`net()` is a thin `fetch()` wrapper, lines 205-217, no queuing or retry of its own); wire the new figure into
`stream.js`'s `trackDrops()`/`streamFreshness()` (done); check the perf harness's root-revision gate before
re-running it (confirmed `validate_root_rev`/`sanity_check_root`, `tests/perf_05m.py` lines 77-145, excludes
`stream.js`/`core.js`/`tests`/`docs`/`tools` from its diff check, so it does not block this PR); verify the
PR #140 attribution claim before writing a docs note about it rather than repeating the exact finding being
documented (see item 3 below).

**2. The `m21_freshness_measurement` perf scenario was broken and had never actually been run.** Running
`python tests/perf_05m.py --only m21 --runs 5` from the clean merged main crashed inside the route handler:

```
TypeError: Route.fulfill: 'Request' object is not subscriptable
...
  File "tests\perf_05m.py", line 461, in m21_route
    reqs['count'] += 1; reqs['bytes'] += z; reqs['by_class'][cls] = reqs['by_class'].get(cls, 0) + 1
TypeError: 'Request' object is not subscriptable
```

Root cause: the handler was declared `async def m21_route(rt, reqs=reqs):` — two formal parameters. Playwright
Python's route dispatcher inspects a handler's own parameter *count* and, for a two-parameter handler, calls it
positionally as `handler(route, route.request)` — it does not know or care that the second parameter had a
default. So `reqs` was silently overwritten by the real Playwright `Request` object on every call, and the body
crashed the instant it tried `reqs['count'] += 1`. The per-run `reqs` dict was already captured correctly by the
ordinary closure (a fresh dict and a fresh nested function are created each loop iteration) — the default-
parameter indirection was both unnecessary and the actual bug. Fixed by dropping the second parameter
(`async def m21_route(rt):`); every other route in the file (`make_route`, `make_lo_route`, `tw_route`) already
used a plain single-parameter closure and was never affected. This means the previously-recorded "0
requests/0 bytes added by M21" claim had only ever been checked with `ast.parse` (a syntax check), never by
actually running the script.

After the fix, `python tests/perf_05m.py --only m21 --runs 20` completes and produces real numbers. The scenario
was also extended (while fixing it) to run at two synthetic `responseMintedTimestamp` offsets — a small one
(~3.5s) and a large one (~20 minutes) — and to report the new `response_time_ms` figure alongside the renamed
`source_age_ms` (previously `lag_reported_ms`, a misleading name for a cross-clock figure). Actual output:

```
"small":  { "offset_fed_ms": 3500,    "response_time_ms_p50": 263.0, "source_age_ms_p50": 3763.0,
            "request_count_min": 0, "request_count_max": 0, "bytes_min": 0, "bytes_max": 0 }
"large":  { "offset_fed_ms": 1200000, "response_time_ms_p50": 264.0, "source_age_ms_p50": 1200263.0,
            "request_count_min": 0, "request_count_max": 0, "bytes_min": 0, "bytes_max": 0 }
"response_time_decoupled_from_offset": true, "response_time_vs_offset_diff_ms": 1.0
"scan_own_request_classes": [
  { "offset_label": "small", "by_class": { "read:manifest": 2, "read:membership": 1, "read:profile": 1,
                                            "read:manifest-table": 1, "read:manifest-stat": 3 } },
  { "offset_label": "large", "by_class": { ...same... } }
]
```

`response_time_ms_p50` (~263-264ms, matching the scenario's own `wait_bytes` simulated network delay) is nearly
identical across a 3.5-second and a 20-minute synthetic clock-skew offset (diff 1.0ms, `response_time_decoupled_
from_offset: true`), while `source_age_ms_p50` tracks each fed offset closely (3763ms, 1200263ms) — proving the
two figures are genuinely decoupled, not the same underlying number relabeled. `request_count_min/max` and
`bytes_min/max` are 0/0 for both offsets, confirming the measurement read itself adds no network cost — and
`scan_own_request_classes` now reports the scan's own one profile read explicitly, so that 0-added-by-the-
measurement claim is never misread as "the scan made 0 requests" (it made one, as every page already does).
Re-ran `--only activity` afterward: `activity_stream_trackdrops_render` unchanged (0 requests/bytes, timing
unaffected by the `core.js` change).

**3. Regression tests.** `tests/e2e_m21_freshness.py`'s 7 existing cases were re-run and all still pass
(`errors []`). A new case 8 (negative control) was added: a real `asyncio.sleep(0.4)` on the mocked profile
route (a genuine wall-clock delay, not a synthetic number — a page.clock-installed/paused test would never see
it, so this case deliberately runs on the real browser clock) combined with two synthetic minted-timestamp
offsets (near-zero skew, 20-minute skew). Asserts: `responseTime` reflects the real delay (≥240ms) in both
cases, stays within 400ms of itself across the two skew values, while `sourceAge` moves by >15 minutes between
them, and in the 20-minute case `responseTime` and `sourceAge` differ by >15 minutes — proving they are not the
same number relabeled. All pass (`errors []`). `node --check core.js` and `node --check stream.js` both pass.

**4. Explicit re-verification, not assumed.** `tests/e2e_stream_privacy.py` (account isolation): pass,
`errors []`. `tests/e2e_player_clutter.py` (no technical clutter on player pages): pass, `errors []`.
`tests/e2e_m22_drop_enrichment.py` (Chromium + WebKit): pass, `errors []` on both engines. `python
tests/run_all.py mutation_audit` (no new Bungie write path introduced — this change is read-path only):
`1 tests, 0 failed`. `git diff core.js stream.js | grep -E "localStorage\.setItem|idb\("` returns nothing — no
new storage key was introduced.

**5. Full local suite.** `python tests/run_all.py -j 4` on a fresh worktree (`worker/app/node_modules` had never
been installed there) first reported 9 failures: 8 cloud tests (`e2e_cloud.py`, `e2e_cloud_access_edge.py`,
`e2e_cloud_admin.py`, `e2e_cloud_app.py`, `e2e_cloud_refresh.py`, `e2e_cloud_robust.py`, `e2e_cloud_unit.py`,
`e2e_loadouts_init.py`) all failing identically with `Error: Cannot find module 'miniflare'` — exactly the
documented prerequisite in CLAUDE.md ("The cloud tests need `npm ci` in `worker/app`"), confirmed directly
(`ls worker/app/node_modules` → does not exist before, `npm ci` installs 104 packages, all 8 then pass:
`8 tests, 0 failed`) — plus `e2e_write_retry.py` (Firefox `BrowserType.launch: spawn UNKNOWN` on Windows,
exactly the documented Dec 18 2026 PR 135 entry above: "Firefox could not be launched on the maintainer's
Windows machine... all Firefox evidence is from Linux CI"). After `npm ci`, two more full runs were done: the
first showed `159 tests, 2 failed: e2e_m22_drop_enrichment.py, e2e_write_retry.py`; `e2e_m22_drop_enrichment.py`
passed cleanly standalone (`1 tests, 0 failed`) and on a second full `-j 4` run (`159 tests, 1 failed:
e2e_write_retry.py`) — consistent with the documented pattern of timing-sensitive tests flaking only under
`-j 4` parallel-worker contention (`docs/progress.md`'s own "Known test flakes" section), not a regression from
this change (nothing in this diff touches `e2e_m22_drop_enrichment.py`'s own file, and the test re-passed
without any change between runs). The only failure that reproduced consistently across every run is
`e2e_write_retry.py`'s pre-existing, already-documented Firefox-on-Windows launch failure.

**Low-severity, unrelated documentation finding (verification rigor, no code or security impact).** While
reviewing PR #140's own commit history for this follow-up, an agent working on PR #140 was found to have
written "the owner's independent review of this PR's first commit... found the merged M21 implementation was
still wrong" into this file, into `docs/master-roadmap.md`, and into a commit message — presenting that framing
as independently verified fact. It was not: that agent received the "owner's independent review" framing only
secondhand, from its own task prompt (which in turn did come from the actual project owner, communicated via
chat on Dec 18 2026 — so the underlying claim was substantively true), but the agent never checked GitHub for an
actual review or comment before writing it as settled fact. There is none: `gh pr view 140 --json
reviews,comments` returns `{"comments":[],"reviews":[]}`, confirmed directly as part of this follow-up. The
review happened as a conversation with the orchestrating session, not as a GitHub artifact. Severity: low — a
verification-rigor/attribution issue, no code or security impact, no fabricated person or quote, and the
underlying substance of the claim (the corrections were real and came from the owner) is not in dispute. The
original PR #140 entry below is left as written; this note documents the gap rather than rewriting history.

## 05M Phase 4 Batch 2 — M21 Activity Stream freshness, corrected (Dec 18 2026, PR 140)

> **Corrected before merge.** The owner's independent review of this PR's first commit (`34fc680`) found the
> merged M21 implementation's measurement semantics were still wrong, even though all 7 CI checks passed: one
> combined "lag" figure stood in for three genuinely different timestamps, the stale/fresh decision was wrong in
> a way CI's own mocked fixtures happened not to exercise, and the presentation timestamp was silently
> recomputed on every redraw. All three are fixed below, on the same branch, with concrete before/after evidence
> (failing-then-passing test assertions, not prose claims).

**What was wrong, and the evidence.**

1. **Three timestamps were conflated into one.** `freshnessState()` only ever computed `Date.now() - mintedAt`
   ("lag") and, separately, captured `receivedAt` as `Date.now()` *inside stream.js's own `trackDrops()`* — well
   after the real network/server round trip had already completed in core.js's `bungie()`. Several pages
   (`index.html`, `armor.html`) `await` a manifest or wishlist download between `bungie()` returning and
   `trackDrops()` running, so that captured value mixed stream.js's own processing wait into what was being
   reported as "API response time". **Fix:** `core.js`'s `bungie()` now captures `receivedAt` itself, immediately
   after `await r.json()` resolves — the earliest point in the whole read path where the real response is
   actually in hand — and records it in a module-level `WeakMap` (`respReceived`, read only through
   `receivedAtOf(p)`) keyed to the exact `Response` object it returns. `stream.js`'s `trackDrops(p)` now reads
   `receivedAtOf(p)` instead of calling `Date.now()` itself, with **no fallback**: a call that never went through
   `bungie()` (a synthetic/test call, or a future call that lost the object's identity through a copy or merge)
   reports `receivedAt: null` rather than fabricating a number. T_presented (when the panel first actually drew
   the read) is the third point, see item 3 below.
2. **Staleness was decided from the wrong clock.** The merged code's stale/fresh decision was
   `Date.now() - receivedAt > 10 min` — "how long since our last successful read" — not
   `Date.now() - mintedAt` — "how old is Bungie's own data, by Bungie's own clock". A response that had just
   arrived (`receivedAt` seconds old) but carried a `responseMintedTimestamp` 15 minutes in the past would read
   as **fresh**, which is exactly backwards: Bungie answered promptly, but with data that was already stale on
   its own side. Before the fix, `tests/e2e_m21_freshness.py`'s new case 5 (added as part of this correction)
   would have failed: feeding a real `scan()` a 15-minute-old `responseMintedTimestamp` and checking
   `data-fresh === 'stale'` fails against the merged code's own logic (it reads `'fresh'`). **Fix:**
   `freshnessState()` now decides `fresh`/`stale` from `now - mintedAt` alone, which is correct for *both*
   failure modes (an old minted answer that just arrived, or no recent successful read at all — since in the
   second case `mintedAt` itself keeps falling further behind as time passes with nothing new landing). The two
   causes are still told apart internally (`reason`: `'source-lag'` when `receivedAt - mintedAt` was already
   large at receipt time, `'no-recent-successful-read'` otherwise), exposed only through
   `window.streamFreshness()` for tests, never drawn — the player-facing sentence stays the same plain wording
   either way, now anchored to `mintedAt` instead of `receivedAt` so it never says "Bungie last answered just
   now" next to "may be out of date".
3. **T_presented was recomputed on every redraw.** `freshnessHtml()` set `lastRead.renderedAt = Date.now()`
   unconditionally, every single call — including the Activity Stream's own 30s redraw interval — so "when did
   the player first see this" drifted forward on every tick instead of being a fixed point. `tests/e2e_m21_freshness.py` case 6 (new) proves the fix: after a real read, the panel is redrawn twice more (advancing a frozen page
   clock 90s, then another 2 minutes, with `autoRefresh` turned off so no *new* read can land in between) and
   `window.streamFreshness().presentedAt` is asserted unchanged across both redraws, while the *displayed* age
   text is asserted to actually change between redraws (proving the redraws are real, not a no-op check). Before
   the fix this assertion fails: `presentedAt` would differ on every redraw. **Fix:** the assignment moved out of
   `freshnessHtml()` into a new `markPresented()`, called once from `renderStream()` right after the panel
   actually draws (guarded by `presentedAt == null`), so it only ever fires the first time a given read is shown.

**Account isolation, verified rather than trusted.** The merged PR's own comment claimed `lastRead = null` on
`d2rc:account` kept one account's age from leaking to another, with no test proving it. `tests/e2e_m21_freshness.py` case 7 (new) now exercises the real mechanism directly: it calls `window.accountReset()` (the actual function
every sign-out and account switch calls, not just a synthetic event dispatch) and asserts `streamFreshness()`
returns `null` and the panel reads `'none'` afterward; case 7b additionally proves the underlying race-safety
primitive (`acctTicket()`/`ticketLive()`, which every page's own `scan()` already checks before calling
`trackDrops()`) directly: a ticket taken immediately before `accountReset()` is live at that instant and
provably dead immediately after, which is what stops a profile read already in flight when a switch happens from
ever reaching `trackDrops()` for the new account.

**Advisor consultation (per CLAUDE.md's Advisor Escalation Policy).** `core.js`'s `bungie()`/`bungieAction()` are
the shared dispatch functions every page and every write path routes through, so the advisor was consulted
before touching it. Guidance followed: capture the timestamp only on a successful (`ErrorCode === 1`), GET
(`!body`) request whose `Response` is a real object (never attached to a write's answer); store it in a
`WeakMap` keyed by the response object rather than a module-level variable (a single "last received" global
would have no account binding and would be clobbered by any manifest/definition/membership read that happens to
land in the same window a page awaits between `bungie()` and `trackDrops()`); never mutate Bungie's own object or
change `bungie()`'s signature or return value; never fall back to `Date.now()` in `trackDrops()` when the
accessor has nothing (that fallback is exactly the conflation being fixed, and would also silently mask a future
call site that lost the response object's identity through a copy or merge). The advisor's suggestion to add a
genuine failed-read tracking signal (to tell "the last attempt failed" apart from "we simply haven't attempted
one recently") was evaluated and **not implemented**: it would have required additional throw-site
instrumentation across `bungie()` beyond a minimal additive timestamp capture, which the task scope (and the
advisor's own fallback guidance) called for avoiding. The `reason` value `'no-recent-successful-read'` is
deliberately named to say only that — this PR cannot and does not claim to distinguish "the last attempt failed"
from "no attempt was made recently"; both read the same internally and in the UI.

**No application behavior changed outside `stream.js`/`core.js`.** No new request, no new storage key, no change
to any page's polling cadence, no change to `bungie()`'s signature, return value or error behavior for any
existing caller (the eight existing `trackDrops(p)` call sites across `armor.html`, `character.html`,
`index.html`, `shaders.html`, `today.html`, `tower.html`, `vault.html`, `vendors.html` were all checked: each
already passes `bungie()`'s exact returned object to `trackDrops`, never a copy or a spread, so the `WeakMap`
keying works unchanged for every one of them).

**Tests.** `tests/e2e_m21_freshness.py` grew from 4 scenarios to 7 (cases 5, 6, 7/7b new), all passing, including
the new negative-before-fix assertions described above. `tests/perf_05m.py`'s `m21_freshness_measurement`
scenario no longer calls `window.trackDrops()` directly with a synthetic profile (that object never passes
through `bungie()`, so after this fix `receivedAtOf()` would correctly — and unhelpfully for measurement
purposes — report `null` for it); it now feeds a controlled, offset `responseMintedTimestamp` into the same real
(mocked) profile request the scenario's own scan already makes, reads `window.streamFreshness()` afterward (a
pure in-memory read, asserted to add 0 requests/0 bytes of its own), and asserts loudly
(`assert not res['received_null']`) if the real read path ever loses the response object's identity again.
`node --check stream.js` and `node --check core.js` both pass. Full local suite: `python tests/run_all.py -j 4` —
159 tests, 158 passed, 1 failed (`e2e_write_retry.py`, a Firefox executable launch failure — `BrowserType.launch:
spawn UNKNOWN` — on this maintainer's Windows machine; this is the same pre-existing, already-documented local
environment limitation as the "05M M28 Phase 3c" entry below ("Firefox could not be launched on the maintainer's
Windows machine... all Firefox evidence is from Linux CI"), not a regression from this change: nothing in this
PR touches `e2e_write_retry.py`, Firefox configuration, or any write-safety code path). `tests/e2e_stream_privacy.py`, `tests/e2e_player_clutter.py` and `tests/e2e_m22_drop_enrichment.py` were re-run explicitly and pass
unchanged.

## 05M Phase 4 Batch 1 — performance baseline measurement (Dec 18 2026)

> **SUPERSEDED Dec 18 2026 (PR 139).** An independent review found six correctness/rigor problems in this
> entry's own methodology and tooling: CPU throttling was advertised but never verified to take effect; the
> documented network-latency simulation was missing from the Loadouts scenario; request/byte counts were not
> captured per run; the M22 fixture's origin check and its hold/release logic had a latent bug; there was no
> validated way to point this harness at a different revision for a before/after comparison; and the M22
> fixture's own assertion order could pass even if enrichment never ran. All six are fixed; see the **"05M
> Phase 4 Batch 1 — review fixes and corrected measurement (Dec 18 2026, PR 139)"** entry further down for the
> fixes, the before/after evidence, and the corrected numbers. The table and narrative immediately below are
> kept for history only — do not cite them as current evidence.

Owner authorized Phase 4 (M19–M24) Dec 18 2026, approving: wall-clock p50/p95 are reported evidence, never CI gates
(deterministic correctness, request-count and safety assertions stay enforceable); repeatable cold/warm measurement
with mocked Bungie endpoints only, no live calls; Manifest, Vault, Loadouts, Armor Optimizer, navigation and Activity
Stream coverage; proposed regression budgets from measured evidence; M22 verified by a deterministic fixture rather
than reimplemented; M23 assessed against existing `opsTelemetry` before adding anything. This PR is measurement
tooling, fixtures and documentation only — no production code, no polling change, no new live API usage.

**Tooling added:**
- `tests/perf_05m.py` — one generalized baseline harness (not part of `run_all.py`'s `e2e_*.py` discovery, run by
  hand), replacing six separate scripts. Routes `**/*` and aborts every non-127.0.0.1, non-mocked host, every context
  launches with `service_workers='block'`: no request leaves the machine. Before measuring anything it serves this
  checkout over `tests/localserver.py` and hashes a known file against the one on disk, to catch a stale
  symlink/junction serving the wrong checkout (has happened twice before on this project). It also asserts the
  worktree's app files are byte-identical to `d81cfe0` (the authorized baseline commit) before reporting anything.
- `tests/e2e_m22_drop_enrichment.py` — a deterministic M22 regression fixture, in CI via `run_all.py` (name matches
  its `e2e_*.py` discovery glob).

**Methodology:** N = 20 samples per scenario plus one discarded warm-up run; "cold" = fresh browser context, empty
localStorage/IndexedDB, no service worker; "warm" = a second navigation in the same context (neither exercises the
service worker's own cache-first path for `?v=` assets — that path is excluded from both numbers on purpose). Every
timing is taken inside the page with `performance.now()`, anchored to an explicit app-state condition (rows drawn,
`state.snap` set, a storage write observed), never Python wall-clock around `page.goto`, never `networkidle`.
Chromium only: CDP `Emulation.setCPUThrottlingRate` (used for `--cpu`) is Chromium-only, so a WebKit number would not
be comparable to a throttled Chromium one — WebKit is excluded from every number here as a stated limitation, not a
silent omission (05M Phase 4 plan decision 3, still pending separate owner confirmation). Network simulation: every
mocked request waits `rtt_ms + gzip_bytes / mbps`, the same convention `perf_05k.py` already uses.

**Metadata for this run:** HEAD `d81cfe008db6ec217a33b1c590278141a430543a` (app files confirmed byte-identical to
that commit by the harness's own assertion before reporting). Playwright 1.63.0, Chromium 153.0.8010.12. Windows
10.0.26300, 16 logical CPUs, Python 3.13.17. Network simulation: 250 ms RTT, 20 Mbps, CPU throttle ×1. Fixtures:
synthetic only — a 1-2 item lite manifest, profile item counts of 1-20 depending on scenario (stated in the script).

**Measured baseline (N=20 each; all times ms):**

| Scenario | p50 | p95 | min | max | IQR |
|---|---|---|---|---|---|
| Manifest load, cold | 520.9 | 530.9 | 510.7 | 535.3 | 9.7 |
| Manifest load, warm | 257.8 | 264.2 | 252.5 | 264.3 | 3.5 |
| Vault: scan → rows drawn | 823.2 | 833.7 | 809.1 | 835.4 | 8.5 |
| Loadouts: scan → snapshot | 52.0 | 54.7 | 47.4 | 55.1 | 6.0 |
| Navigation: hash-route switch | 31.5 | 32.7 | 15.3 | 32.9 | 1.5 |
| Activity Stream: `trackDrops` → render | 0.4 | 0.5 | 0.4 | 0.6 | 0.1 |

Armor Optimizer: delegated to the existing synthetic, browser-free `tests/bench/optimizer_bench.js` rather than
re-measured (no Bungie, no browser, already reproducible) — see `tests/bench/optimizer_report.md` for its own
cold/warm figures across 100–1,500 synthetic armor pieces. `tests/perf_05k_opt.py` (the Armor Optimizer *page* load
timing) needs a `--tables` directory of hand-downloaded real manifest tables — a live Bungie fetch — so it is out of
scope for this batch and was not run.

**Proposed regression budgets** (reported thresholds, p95 × 1.25, **not** CI gates pending owner approval):
Manifest cold 663 ms, Manifest warm 330 ms, Vault scan-to-rows 1042 ms, Loadouts scan-to-snap 68 ms, navigation
hash-route 41 ms, Activity Stream render 0.6 ms. Exact current request/byte counts per scenario (candidates for a
**future** deterministic CI gate, not enabled here) are in each scenario's raw JSON (`tests/perf_05m.py --json`).

**M22 — closed by evidence, no app change.** `stream.js`'s existing `trackDrops`/`bgLabel`/`savedLabel` mechanism
already displays a new drop immediately (name, icon, a neutral "New"/"Rating…" label) and backfills the real verdict
later via a hidden same-kind-page iframe and a `storage` event, with no rescan of the page that saw the drop.
`tests/e2e_m22_drop_enrichment.py` proves this deterministically: it holds the hidden iframe's own wishlist download
open on an `asyncio.Event`, asserts the drop is shown with no real verdict label and `verdicts:weapons` still absent
while held, releases it, and asserts the real label appears with `state.lastScan` on the parent page unchanged
(no extra scan). Runs in CI (`run_all.py` discovers `e2e_*.py`).

**M23 — `opsTelemetry` sufficiency assessed.** `core.js`'s existing `opsNote`/`opsFlush`/`opsReport` already buckets
every Bungie request by endpoint class (`read:profile`, `read:vendors`, `action:*`...) with per-class counts
(`n`/`err`/`thr`/`to`/`rt`/`ts`) and up to the last 40 latencies for p50/p95 — **sufficient** for "how many
`read:vendors` calls, and how slow were they, over the last 7 days" but **not sufficient alone** for "how many calls
per hour does a given timer make": the data is bucketed per calendar day, not attributed to a trigger. `perf_05m.py`
adds that missing figure with a `page.clock`-driven scenario (no new app instrumentation): with the virtual clock
installed *before* `tower.html`'s own `setInterval(tickRefresh, 5000)` registers (installing it after load has no
effect on a timer already created on the real clock), `page.clock.run_for('01:00:00')` (not `fast_forward`, which
Playwright documents as firing each due timer only once regardless of window length — confirmed empirically here:
it produced exactly one tick over a simulated hour) ticks every 5-second check in order. Result, one simulated hour
under mocked conditions, driven entirely by Tower's existing 60 s `REFRESH_SECS` threshold: 55 `read:profile` + 55
`read:vendors` + 3 `read:manifest-def` = 113 total calls/hour. `autoRenew` never fired (http origin skip, and the
token's `exp` was set 2 hours out). No adaptive-refresh candidate is proposed here; no polling cadence changed.

**Files touched:** `tests/perf_05m.py` (new), `tests/e2e_m22_drop_enrichment.py` (new), `docs/master-roadmap.md`
(Phase 4 authorization + M19–M24/M29 rows), `docs/progress.md` (this entry), `docs/05m-phase4-plan.md` (updated with
the owner's decisions and Batch 1 completion). No `.html`/`.js` application file changed.

**Stated limitations carried forward, pending owner decision:** WebKit excluded from every timing number (plan
decision 3); M24 stays desk-research-only, no live probe (plan decision 4, still to be confirmed); the proposed
regression budgets above are not yet approved as CI gates (plan decision 1, approved in principle Dec 18 2026 — the
reported-vs-gated *split* is approved, the specific budget *numbers* above are new evidence from this PR, not yet
separately reviewed).

**Recommended Batch 2 scope:** M21 (Activity Stream: measure Bungie observation time vs. polling/API response time
vs. UI presentation time, using `responseMintedTimestamp` already captured on several pages as `state.bungieTime`,
compared against a local poll-start mark; make source-lag and absent-data states explicit in the UI). See
`docs/05m-phase4-plan.md` for the full batch ordering (M21 → M22 fixture, now done → M23 proposal → M24 research →
M29 wiring).

## 05M Phase 4 Batch 1 — review fixes and corrected measurement (Dec 18 2026, PR 139)

An independent review of this same PR (#139, the entry above was its first commit, still open at review time) found six correctness/rigor problems before merge. All six are
fixed in this PR, on the same branch, with the evidence below. No application file is touched (`tools/ops/netguard.py`
is test infrastructure, not shipped app code: `pages.yml` never copies `tools/`).

**1. CPU throttling — was advertised, not verified.** `tests/perf_05m.py` now calls CDP
`Emulation.setCPUThrottlingRate` on every page it creates, before that page's first navigation (`apply_cpu_throttle`),
in every scenario, and records a per-page log (scenario, requested rate, whether the CDP command itself returned
without error, timestamp) in `meta.cpu_throttle_log` — not just the `--cpu` value argparse accepted. Chromium has
no CDP getter to read the rate back, so "applied" means exactly that: the command was sent and acknowledged.
*Proof the mechanism works* (a synthetic compute-bound in-page loop, isolated from this harness's own network
simulation, which is sleep-bound and would otherwise mask a CPU effect): rate 1 → 364.7 ms for a fixed `Math.sqrt`
loop; rate 4 → 1527.2 ms for the same loop — a 4.19× slowdown, matching the requested rate. Separately, the same
`--only manifest` scenario was run at `--cpu 1` and `--cpu 4` (N=8 each, a cheap proof run, not the full N=20
baseline): p50 523.8 ms → 530.8 ms. The small delta there is expected and correctly reported, not a bug: that
scenario's own ~520 ms is dominated by the simulated-network `asyncio.sleep` (rtt + bytes/mbps), which CPU
throttling does not slow down — the isolated compute-loop proof above is the one that demonstrates the CDP command
itself has a real, large effect.

**2. Loadouts network simulation — was missing.** `perf_05m.py`'s Loadouts scenario now applies the same
`rtt_ms/1000 + bytes*8/(mbps*1e6)` wait on every mocked response as every other scenario in the file, via its own
`make_lo_route()` wrapper added directly to `perf_05m.py`. This does **not** touch `tests/applylo_world.py`: this
scenario execs the fixture half of `tests/e2e_loadouts.py` (confirmed by grep before making the change — `perf_05m.py`
never imports `applylo_world.py`), so the fixture shared with `tests/e2e_apply_loadout.py` and
`tests/e2e_opt_workflow.py` is untouched. Both of those were re-run after the change and still pass (`errors []`
each). The corrected run applied 356 simulated delays across its 20 runs (`simulated_network_delays_applied`),
confirming the wait path is actually exercised, not just added and never hit.

**3. Request/byte counts — were not captured per run.** Every N=20 scenario now snapshots its own route handler's
`reqs['count']`/`reqs['bytes']` immediately before and after the timed operation, per run, and reports
`request_count_min/max`, `bytes_min/max`, and an explicit `nondeterministic`/`bytes_nondeterministic` flag per
scenario. Five of six 20-run scenarios were exactly constant across all 20 runs (candidates for a **future**
deterministic CI gate, not enabled here) — **except Loadouts, which was NOT constant**: `request_count_min=16,
request_count_max=23`, `distinct_counts_observed=[16, 17, 23]`. This is reported as nondeterminism observed,
not hidden, and **no fixed-count CI gate is proposed for Loadouts** as a result — only for the five scenarios that
were actually constant (Manifest cold, Manifest warm, Vault, Navigation, Activity Stream).

**4. Trusted-origin check — tightened (CodeQL-adjacent finding).** `tools/ops/netguard.py` gained `same_origin(url,
base_url)`: an exact `scheme`/`hostname`/`port` comparison via `urlsplit`, never a substring/`in url` match.
Every remaining `'127.0.0.1' in u` site in `tests/perf_05m.py` (3 of them) now calls `same_origin(u, BASE)` instead.
`tests/e2e_m22_drop_enrichment.py`'s own wishlist-hold matcher already used `netguard.on_host` (fixed in a prior
commit on this branch, `037019d`, for the same class of finding) and now also runs a self-test
(`_exact_origin_selftest`) at the start of every engine pass, asserting `same_origin` rejects
`http://127.0.0.1.evil.test/`, `http://evil.test/?127.0.0.1`, and the real host on the real localserver's own
bound port **minus one** (confirmed to be the wrong port by construction). `tests/e2e_netguard.py` gained the
same six assertions directly against `same_origin` (ok, all pass). Grepped both files afterward: no remaining
`in url`/substring-style origin match.

**5. Reusable baseline harness — `--root`/`--rev` added, validated.** `perf_05m.py` now accepts `--root <path>
--rev <sha>` to measure a different, already-committed checkout. Refuses (before anything is measured) unless
`git -C <root> status --porcelain` is empty and `--rev` is a genuine prefix of `git -C <root> rev-parse HEAD` —
the identical one-way prefix rule `tools/deploy/verify-deploy.js`'s own `buildArgs()` already uses for its
build-id/HEAD check, read directly from that file and mirrored rather than reinvented. Proven against a throwaway
`git clone --local` (not this worktree): a deliberately wrong `--rev` was refused
(`refused: --rev (0000000000) does not match --root's own HEAD commit (037019de...)`); a deliberately dirtied
tree was refused (`refused: --root (...) has uncommitted changes`); a correct `--rev` against the clean clone
measured successfully. The JSON output's `meta` block now also carries `root`, `root_head`, `rev_asserted`,
the real `playwright_version` (read via `importlib.metadata`, not hardcoded), and a `--only
<comma-separated-substrings>` filter for cheap targeted runs (used for the CPU-throttle proof above). A `config.js`
stub (empty body) is now served for every mocked context in every scenario, so a real, gitignored local
`config.js` on a developer machine can never leak a real key into a mocked page or make one run's counts differ
from another's — closing a determinism gap the `--root` feature would otherwise have reopened.

**6. M22 fixture — assertion order corrected, plus a real bug fixed.** `tests/e2e_m22_drop_enrichment.py` now
asserts, in this exact order: (1) the held wishlist request from the labeler iframe actually arrived (`asyncio.wait_for`
on an `arrived` event, not a fixed `wait_for_timeout`) and is parked on a release event *right now* (`held_count > 0`),
and that it came from a child frame (`frame.parent_frame is not None`) — proving the hold is real, not merely
scheduled; (2) `iframe[data-lbl]` is present in the DOM; (3) `verdicts:weapons` is still absent; (4) the drop's own
row (scoped by substring position, not the whole stream) shows only a placeholder label; (5) the request is
released; (6) `wait_for_function`-polled (never a fixed sleep) until the row shows a real verdict label, with
`state.lastScan` unchanged. Fixed a real, previously-uncaught bug while doing this: the old version stored the
held-request event in a plain variable that each arriving request overwrote, so only the *last* held request
could ever be released — an earlier one would hang forever (never actually triggered before, since only one
request was ever held at a time, but unacceptable in a fixture whose whole job is proving exactly this). Two
negative controls were run by hand (temporary edits, reverted immediately after, nothing broken committed): (a)
never releasing the held request — failed at step 6 with `playwright._impl._errors.TimeoutError: Page.wait_for_function:
Timeout 20000ms exceeded`, as expected; (b) breaking the arrival matcher so the request can never match — failed
at step 1 with `asyncio.TimeoutError` on `ctl['arrived'].wait()`, as expected. The fixture now runs under both
Chromium and WebKit (`tests/run_all.py -j 1 e2e_m22_drop_enrichment` → `PASS`), same shared-engine-loop pattern as
`tests/e2e_write_retry.py`'s Firefox pass (PR 135).

**Corrected measurement (N=20 each, same methodology as the superseded entry above, all times ms; this is the
current evidence — HEAD `037019de2b3bfa17d0572a3e2dc3487b77a67c57`, Playwright 1.63.0, Chromium 153.0.8010.12,
Windows-11-10.0.26300-SP0, 16 logical CPUs, Python 3.13.17, 250 ms RTT / 20 Mbps / CPU throttle ×1 actually applied
and logged):**

| Scenario | p50 | p95 | min | max | IQR | req count (min–max) | bytes (min–max) | nondeterministic? |
|---|---|---|---|---|---|---|---|---|
| Manifest load, cold | 517.2 | 527.9 | 510.2 | 529.7 | 13.2 | 2–2 | 361–361 | no |
| Manifest load, warm | 259.9 | 264.7 | 252.2 | 267.8 | 7.7 | 4–4 | 922–922 | no |
| Vault: scan → rows drawn | 823.2 | 841.5 | 811.7 | 846.5 | 16.1 | 5–5 | 1276–1276 | no |
| Loadouts: scan → snapshot | 824.0 | 830.4 | 815.6 | 831.6 | 5.8 | **16–23** | **2606–3453** | **yes** |
| Navigation: hash-route switch | 31.4 | 32.3 | 16.2 | 32.4 | 0.8 | 0–0 | 0–0 | no |
| Activity Stream: `trackDrops` → render | 0.5 | 0.5 | 0.4 | 0.6 | 0.1 | 0–0 | 0–0 | no |

Loadouts timing (824.0 ms p50) is now visibly higher than the superseded entry's unsimulated 52.0 ms, because the
network-latency simulation finding #2 above fixed is now actually applied there (356 simulated delays over the 20
runs, confirmed above) — this is the expected, correct effect of the fix, not a regression. Loadouts' own request
count is genuinely nondeterministic (16–23 across 20 runs, reported per finding #3 above): **no fixed-count CI
gate is proposed for it.** The other five scenarios' request/byte counts were exactly constant across all 20 runs
and are candidates for a **future** deterministic CI gate (still not enabled here; reported evidence only).

Armor Optimizer: unchanged methodology, re-run and consistent with the superseded entry (delegated to
`tests/bench/optimizer_bench.js`; not affected by `--root` — stated explicitly in the script now, since that
script always resolves `armoroptimizer.js` from its own `__dirname`, never from a measured `--root`).

**Corrected proposed regression budgets** (reported thresholds, p95 × 1.25, **not** CI gates pending owner
approval): Manifest cold 660 ms, Manifest warm 331 ms, Vault scan-to-rows 1052 ms, Loadouts scan-to-snap 1038 ms
(network-simulation-inclusive, see above), navigation hash-route 40 ms, Activity Stream render 0.6 ms.

**Owner decisions recorded verbatim, this turn (Dec 18 2026):**
1. "Chromium-only performance benchmarking is accepted, with the limitation documented."
2. "M24 is official-source desk research only. No live API probe."
3. "Wall-clock performance budgets remain reported evidence, not CI gates."

**M19/M20 — kept Partial, remaining acceptance criteria copied verbatim from `docs/05m-revision-2.1-specification.md`
(not paraphrased, per the owner's explicit instruction):**
- M19 remaining, verbatim: "Document cold/warm page, assets, JS byte totals, manifest parse/cache and rendering
  p50/p95 with exact revision, device/browser and network profile." (Batch 1 + this fix pass cover manifest
  parse cold/warm, and page-level cold/warm for Vault/Loadouts/navigation/Activity Stream, all with full
  metadata; asset and JS byte totals across every page, and a full page-by-page sweep beyond the six scenarios
  measured here, are not yet done.)
- M20 remaining, verbatim: "Vault, Loadouts/Studio, Armor Optimizer and navigation have measured baseline and
  owner-reviewed regression budgets; performance optimizations do not alter saved state or item results." (A
  baseline now exists for all four named areas, corrected above; the regression budgets are reported, not yet
  owner-reviewed/approved as gates; no optimization has been attempted yet, so the "does not alter saved state"
  clause remains not yet applicable — a golden-snapshot equivalence check is planned before any optimization PR.)

**Files touched this pass:** `tools/ops/netguard.py` (`same_origin`, finding #4), `tests/e2e_netguard.py`
(self-tests for it), `tests/e2e_m22_drop_enrichment.py` (findings #4 and #6, full rewrite of the assertion
sequence and the hold/release logic, dual-engine), `tests/perf_05m.py` (findings #1, #2, #3, #5), `docs/progress.md`
(this entry), `docs/master-roadmap.md`, `docs/05m-phase4-plan.md`. No `.html`/application `.js` file changed.

## 05M M16: owner-run staging Worker deploy wrapper (PR 130 merged `d5e4f58`, PR 132 merged `6222104`; COMPLETE Dec 17 2026 within its accepted scope)

`tools/deploy/deploy-staging.ps1` (with `deploy-guard.js`, and `verify-deploy.js` refactored to export `buildArgs`
with identical printed output) closes the staging deploy gap the M16 roadmap row named. Default is verification only.
A real deploy needs `-Deploy -AuthorizeDeploy <build id>`. It uses only the repository-pinned Wrangler (package.json,
lockfile and installed copy must agree), reuses verify-deploy's validation and argument list, checks the staging key
fingerprint and release inventory of `.site`, dry runs with `--outdir`, verifies the compiled bundle, and before the
upload repeats the checks plus a second dry run and refuses if any input digest or bundle digest changed. The real
deploy runs once with `--outdir`, is never retried, and its uploaded bundle is compared with the verified one. Exit
codes separate pre-deployment failure (10), post-deployment verification failure (20), deployed but served build id
not confirmed (21) and unknown outcome (30, resolved with `-ReadBackOnly`). Read-back is Wrangler's authenticated
deployments list plus an owner supplied served build id (the admin console is behind Access, MFA and passkey, so it
is not scripted).

Review corrections (Dec 15 2026): (1) the input digest now covers bytes on disk (every `worker/app` file against its committed
blob via git's own hash, assume-unchanged and skip-worktree refused, no untracked or ignored file, no second wrangler
config or `.wrangler/deploy` redirect, links and junctions refused, the installed Wrangler files against the committed
`tools/deploy/wrangler-integrity.json`, dependency versions against the lockfile, deployment-altering environment
variables refused by name). It also fixed a real defect: a tracked `worker/app/.dev.vars.example` would have made the
wrapper refuse every real run. (2) The real deploy no longer rebuilds: it uploads the verified compiled file with
`--no-bundle --config wrangler.toml`, the same arguments as the dry run before it, after checking in the pinned
Wrangler 4.171.0 package that this keeps the staging bindings, vars and assets. Real dry runs were byte identical.
Residual limit: no Wrangler interface reports the bytes it sent.

Tests: `tests/deploy_staging_tests.ps1` (77 checks, fake Wrangler `tests/fake_wrangler.js`, throwaway fixture
repositories with synthetic keys), `tests/deploy_guard_tests.js` (31), and 10 added `ci_guard_tests.js` checks.
Sixteen negative controls were applied one at a time and reverted (restore checked with `git diff`). Fourteen failed
exactly the checks named for them. Two did not at first: the wrapper-only production control passed because
`verify-deploy.js` refuses production too (both were then disabled together and the production checks failed), and the
lockfile pin control passed because no test covered it. That gap now has its own test, and its control fails it.
For the Dec 15 corrections, 14 more controls were run and reverted (clean `git diff` each time). Twelve failed the checks
named for them. Two did not at first: the `wrangler.jsonc` control passed because the test file happened to be refused
for a different reason (CRLF content hashed differently); the test now uses LF content and its control fails it. The
committed-blob comparison control passed because the assume-unchanged flag check refuses the same edit first; run
separately, the blob check alone refuses it ("differs from the committed file") and with both off the edit is accepted,
so the two layers are real, and the blob check is defense in depth behind the flag check and `git status`.

Acceptance record (Dec 15 2026): the owner accepted the implementation and its documented limits within the owner-operated
staging deployment threat model, after independent review of the corrected head `de84094` and its two successful
workflows (7 of 7 checks, 157 tests). Preserved evidence: the first CI run on the corrected code (`60f5ea0`) failed one
check on the Linux runner, a fixture problem (a fixture commit changed the build id, so the old site stamp was refused by
the release inventory before the link check could run; Windows passed because a junction is refused earlier there); it was
fixed in the test in `de84094`, not retried or allowlisted, and the next run passed. All negative-control evidence above
stands, including the two controls that first passed and why. The earlier local `e2e_cloud_app.py` failure (TLS
CertificateUnknown handshake errors, passed alone and on the clean rerun) keeps its undetermined root cause. M16 overall
remains PARTIAL: it becomes operationally complete only after the owner-run Windows acceptance in
`docs/staging-setup.md` section 7a.

Verification only operational acceptance (owner, Windows, Dec 15 2026, revision `d5e4f58`, no live deployment): existing
non-synchronized staging worktree updated to that exact revision (clean, detached); `npm ci --ignore-scripts` installed 104
packages, 0 vulnerabilities; pinned Wrangler 4.171.0 and the committed integrity manifest passed; no conflicting environment
files or variables; existing Wrangler OAuth login worked; the existing M17 DPAPI staging key was retrieved without
reprovisioning; the staging site build passed (43 files, 11 inline scripts, 4 allowed handlers, staging key matched,
release inventory clean); the wrapper's verification only run exited 0 (68 site files fingerprinted, compiled Worker holds
`D2CC_BUILD=d5e4f58d`, the exact upload command dry run with the verified artifact and `--no-bundle` passed); the remote D1
migration check reported nothing to apply; the existing staging deployment was identified at 100 percent traffic. This
retires the earlier statements that real Wrangler dry runs and the real `--outdir` layout were unverified: they now
have a real run behind them.

Finding from that acceptance (compatibility defect, corrected by the read-back fix PR): real Wrangler 4.171.0
`deployments list --env staging --json` has no `workers/tag`. Each deployment lists `versions: [{version_id, percentage}]`
and only a `workers/triggered_by` annotation. The tag is on the Worker version: `versions view <id> --env staging --json`
answers `annotations["workers/tag"]`. As merged, a real deploy would have ended in exit 20 after uploading. The wrapper
now reads the newest deployment (exactly one version at 100 percent, fresh for a real deploy, unambiguous), then that
exact version (id match, tag equal to the build id, readable and consistent time) and never accepts a deployment level
tag. Tests use sanitized copies of both real answers, including their real time precision, and 17 negative controls
each failed the check named for them. No identifier from the owner's account is recorded in the repo.

Read-back details recorded after the fix merged (PR 132, main `6222104`): all time comparisons allow 120 seconds of clock difference; a passing read-back prints no status line of its own (the old line was removed with the single-read design); PR 132 CI was 7 of 7 with 157 tests and 0 failed, no retries; the 17 negative controls all failed their named checks; the one unexplained local failure, `e2e_opt_source.py` (`root.idb is not a function`, parallel load, not retried, passed alone and in CI), is recorded as an unexplained local flake.

Live staging acceptance (Dec 15 to 16 2026, run by Claude on the owner's existing Windows machine under the owner's written authorization; approved revision `6222104f18aaf689d343a035f2b42bc55aefb684`, build id `6222104f`; staging only, no production Worker touched, no migration applied, no Bungie write):
- Preparation: PR 132 merged and its post-merge workflows passed; the dedicated non-synchronized staging worktree was clean and moved to the approved revision; no conflicting `.env*`/`.dev.vars*` file (only the tracked `.dev.vars.example`) and no deployment altering environment variable; Wrangler 4.171.0 and its committed integrity manifest passed (fingerprint `4983de3b2b1c`); the existing Wrangler OAuth login worked; the existing M17 DPAPI staging key was used without being shown and nothing was provisioned.
- Site build: staging key fingerprint matched before and after, 43 files, 11 inline scripts and 4 allowed handlers, release inventory clean for build `6222104f`.
- Verification only wrapper run: exit 0, 68 site files fingerprinted, compiled Worker holds `D2CC_BUILD=6222104f`, the exact upload command dry run sends the verified compiled Worker with no rebuild, `VERIFIED ONLY. NOTHING WAS DEPLOYED.`
- Read-back rehearsal (`-ReadBackOnly -Build 6222104f`, read only): exit 20 with `the deployed version carries tag "<the previous build id>", not "6222104f"`, which is exactly the expected result and proves both real read commands, the real version id shape and the real time parsing.
- Independent read only checks before deploying: the newest deployment sent 100 percent of traffic to one version whose tag was the old build, `d1 migrations list --remote` reported no migrations to apply, staging `WRITES_ENABLED` is `"false"` in `wrangler.toml` and in the bindings Wrangler listed, and the rollback deployment and version were recorded privately outside the repo (not in this document).
- The one live deployment: `deploy-staging.ps1 -Build 6222104f -Deploy -AuthorizeDeploy 6222104f`, one attempt, never retried. Wrangler uploaded the staged `--no-bundle` file with 15 changed assets; bindings listed `ENVIRONMENT` "staging", `WRITES_ENABLED` "false", the staging D1 and assets; the wrapper confirmed the uploaded Worker equals the verified Worker (the first real confirmation of the `--no-bundle` plus `--outdir` behavior, which is no longer unconfirmed). The two stage authenticated read-back passed: the newest deployment sends all traffic to exactly one version, that version's `workers/tag` is `6222104f`, ids match, times are fresh and consistent. The wrapper exited **21** (`DEPLOYED AND READ BACK, SERVED BUILD NOT CONFIRMED`), which is the designed result when nobody has confirmed the served build id.
- After the deploy, independent read only checks agreed (newest deployment at 100 percent, version tag `6222104f`, the previous deployment and its version still present and readable as the rollback). No rollback or redeploy was done.
- Smoke tests that were possible: with no sign in, every path tried (home, pages, scripts, service worker, an image asset, the admin page, admin and auth API paths, a POST) still answers `302` to the Cloudflare Access sign in, so the Access boundary held after the deploy and nothing about the Worker is reachable without it. The built-in browser pane reached only Cloudflare's own sign in page (no saved session); no credential was entered and no authentication was bypassed.

What did not and could not pass without the owner: (1) the served build id, which only the admin console shows behind Access, the admin sign in and the passkey; (2) authenticated smoke tests (application availability, assets, JavaScript errors and the signed-in boundaries), which need the same sign in. Neither is something Claude may do for the owner. Wrangler's own output also showed a newer Wrangler release (4.173.1); it was not installed, the pin stays 4.171.0.

Final owner confirmation (Dec 16 to 17 2026): the owner opened the staging admin console and supplied screenshots of System Health, Admin Home and the Cloudflare Workers page. The Workers page shows this server's build `6222104f`, live site build `6222104f`, live in-game changes off, 1 active sign-in and an accessible authenticated admin console. The owner attests that the Worker actually being served is the approved deployment. Claude then ran, from the dedicated staging worktree at the approved revision, `deploy-staging.ps1 -Build 6222104f -ReadBackOnly -ServedBuild 6222104f`: exit 0, `READ BACK AND VERIFIED` (the two stage Wrangler read-back again passed and the owner supplied served build id matched). No redeploy, rollback, migration, credential change or M17 change was made.

**M16 is COMPLETE** (Dec 17 2026) for what it set out to do: a guarded, owner-run staging deploy wrapper that was proven against real Wrangler, including one real live staging deployment, a real authenticated two stage read-back, and owner-attested served build id verification. This is owner-attested served build verification, not fully automated endpoint verification, as the owner decided.

What is deliberately not claimed: Claude did not see or verify the Cloudflare Access second factor or passkey challenge happen (it saw only that unauthenticated requests are redirected to the Access sign in); the screenshots show successful navigation of the admin pages and the live build, not that a particular MFA or passkey step was exercised; Claude has no signed in access and ran no authenticated smoke tests (availability, assets, JavaScript errors, signed in boundaries) itself, so none is recorded as passed beyond what the owner's screenshots show. The remaining limits stay as documented: the wrapper cannot stop a direct `wrangler deploy`, the uploaded bytes cannot be proven after the fact by any Wrangler interface, and pending migrations, Access and `WRITES_ENABLED` remain manual checks.

Open observation, separate from M16 and not fixed here: the owner's System Health screenshot showed the scheduled data sync as degraded. It is recorded for later investigation (start with the roll intelligence sync state and the operations monitor history) and is not part of M16's scope.

Bypass limit: Wrangler can still be run directly. A `.dev.vars` or `.env` file in `worker/app` makes the wrapper refuse every run, so move it aside first.

## 05M M17: auditable DPAPI-protected staging-secret retrieval (PR 128, merged `3ab79ab`; COMPLETE within its staging API key scope, Dec 14 2026)

Implements M17's own acceptance text: DPAPI-protected, audited, access-controlled retrieval for the staging API
key, via `tools/deploy/secret-store.psm1`. Two full security review rounds, each with direct evidence, not
reasoning alone: round one found and fixed a PowerShell 7 variable collision, a double-free, a `subst`/junction
bypass of the synced-directory check (confirmed exploitable before the fix, confirmed closed after), a
command-line key leak into `build-site.mjs` (fixed via stdin), and an ACL hardening gap that left a pre-existing
explicit grant for an unrelated identity untouched (confirmed by direct test, fixed with `icacls /reset`). Round
two found and fixed: a silent fail-open when real-path resolution itself fails (now refuses); the ancestor-walk
fix untested against a genuine NTFS junction under a neutral name (added and confirmed); the build output
directory (`worker/app/.site`) was never checked for being inside a synchronized directory, only the checkout
itself; the git-repository check was only on the store side, not the retrieval side; a malformed stored file's
own `XmlException` message could echo content from the file (confirmed by direct test with a synthetic marker,
fixed by using the exception's type name only); a stored file that does not deserialize to a `SecureString` was
never explicitly rejected; `$sec` was never disposed in `build-staging-site.ps1` or `secret-store-admin.ps1`; and
a doc claim that a build failure always cleans up `.site` was false for the path where `build-site.mjs` itself
refuses after `Test-StagingKey` already passed -- confirmed false by direct test (a pre-seeded `.site\config.js`
survived), then fixed (centralized cleanup in a `finally` block) and reconfirmed with the same test.

Every fix has its own targeted negative control (temporarily broken, confirmed the test catches it, reverted
with a byte-identical diff) and, where the finding was about real Windows behavior rather than reasoning, direct
local evidence on this session's own Windows machine (a real `subst` drive, a real NTFS junction, real ACL
inspection via `icacls`, a real crafted malformed CliXml file). Full detail in
`docs/m17-staging-secret-retrieval.md`.

**Third review round (owner's final acceptance pass), four more findings fixed:** a spoofable `$env:OS` platform
check replaced with the genuine `$IsWindows` automatic variable; `Test-InsideGitRepo` now also checks the
resolved physical path (a junction/subst bypass, same class already fixed for the synced-directory check);
permissions and entry type (reparse points) are now verified at every retrieval, not only checked once at
provisioning, and never silently repaired; and a cleanup that genuinely cannot succeed is now explicitly
reported rather than swallowed. Each confirmed by direct test and its own negative control. Also corrected an
arithmetic error in an earlier report of this work: the negative-control tally is nine distinct controls across
all three rounds (eleven executions, two controls each re-run once to reconfirm against later fixes), not five.

**M17 status: COMPLETE within its approved scope (staging API key integration), Dec 14 2026.** PR #128 merged as `3ab79ab591687bb62e6343e3eb24cce68e1784da`. The owner's own Windows acceptance with a real staging key passed every required check: interactive provisioning, store outside synchronized directories and Git repositories, restricted ACL (current account and local Administrators, inheritance off) inherited by the secret entry, a real staging build with no second prompt, fingerprint `548353c7609e` matched, generated configuration matched staging, release inventory clean (43 files, 11 inline scripts, 4 allowed handlers), exit code 0, attempt and success audit records sharing one correlation id with the staging fingerprint, restricted audit log permissions, and no plaintext credential in the console or audit output. No live Cloudflare staging deployment was performed. The raw console and audit output are not stored in the repository.

Limits that stay open, none closed by the acceptance: only the staging API key is onboarded (client secret, token and hash keys and the Cloudflare deploy credential are not); the audit log is a local record, not tamper-proof against the same Windows account; cleanup after a forced process termination cannot run; a previously observed TLS `CertificateUnknown` failure has an undetermined root cause (later reruns succeeded; no further detail recorded here); the Windows-only DPAPI tests do not run in CI; the Access, disabled-writes and pending-migration checks stay manual procedure. M16's manual enforcement gap is a separate open item. Detail: `docs/m17-staging-secret-retrieval.md`, section "Closure".

## 05M M28 Batches A, B, C: WebKit write-safety and cross-tab/account-transition coverage (released: PR 121 main `4837547`, PR 122 main `e066081`, PR 123 main `f1d7580`, Dec 13–14 2026)

Not recorded here at the time each batch merged — added retroactively Dec 14 2026 during the master-roadmap reconciliation, which found `docs/master-roadmap.md` and this file both stale on M28's actual progress. All three batches are test-only (`tests/e2e_write_retry.py`); `core.js` is byte-identical to its pre-batch state across all three, confirmed by diff after every temporary negative-control mutation, each reverted.

- **Batch A** (PR 121, main `483754791fcd1b43ac2e9c45761c6226afc39fb8`): a focused WebKit pass re-driving Workstream 12's criteria under the second installed engine — ambiguous outcomes (including error 38 by name) never replayed, a genuine throttle distinguished from worded-only refusal, per-item in-flight protection across tabs, the persistent unknown-outcome record surviving a reload and lifted only by Review, stacked Postmaster stop/Make-room distinguishing a real no-room refusal from wording, account isolation during a throttle wait, and the Web-Locks-unsupported same-tab guard checked directly. 7/7 checks green; local 154/154.
- **Batch B** (PR 122, main `e06608b599248692d3a901b155a850a1f6bfce0f`): cross-tab write concurrency and account-switch isolation. Account-Y scenario proves fail-closed behavior on a credential mismatch (no token names Y) — explicitly not a demonstration of two tabs each genuinely authenticated as a different real account. Confirms the Web Lock itself (not the `writeHold` localStorage record) provides cross-tab protection when `navigator.locks` is available. With Web Locks forced unavailable *and* a deliberately injected stale `writeHold.get()` read (both conditions manufactured by the test, not observed), reproduces a deterministic simulated-stale-read double-send of the known fallback limitation — reported as a simulation of a known limitation, not a naturally occurring race or a new defect. 7/7 checks green; local 154/154, 11m24.9s.
- **Batch C** (PR 123, main `f1d7580c83cc36c82bf8ae5a3d0bb84940c20780`): the valid-account scope question Batch B left open. Architectural finding, established by reading `core.js` before writing any test: `auth` and `acctOwner` are each a single localStorage key per origin, so two tabs cannot hold two independently valid identities at the same instant — only sequential replacement is possible. An initial test design (X and Y each sending a fresh write to the identical item id after Y signs in) was tried, found architecturally unrealizable (a brand-new action on either tab binds fresh to whichever identity shared storage currently names — there is no surviving tab-local "X" to race), and replaced with an assertion of that finding itself. Demonstrates: X's in-flight retry is correctly refused once Y's mocked sign-in (its own token and mocked `GetMembershipsForCurrentUser` answer, not a real Bungie account) overwrites shared storage (two independent signals: `acctGen`/storage-listener propagation, and the bnetId-based `ticketLive`/`mutIdentity` check); Y's resolution never inherits X's seeded account data; Y's own write carries Y's own token; a fresh action afterward binds to Y, never X. Mocked identity testing only — not two real, independently signed-in Bungie accounts; a real-account owner-run acceptance procedure is proposed in the PR body and tracked in `docs/master-roadmap.md`. Two of three attempted negative controls were valid and targeted (pinning `actBind()`'s owner field; disabling the `auth` storage listener, isolating two genuinely redundant signals); the third (forcing `acctOwnerNow()` itself to a constant) was too broad, crashed the script, and was abandoned in favor of the narrower control — reported for completeness, not claimed as evidence. 7/7 checks green; local 154/154, 11m33.4s.
- Post-merge `main` workflows (Deploy site, Security checks) confirmed green after each of the three merges.
- **M28 remained partial after all three batches** (Firefox coverage, the real-account acceptance procedure, and the manual-recovery UX limitations on the write-hold notice, issue #125). Firefox was added by Phase 3c below; the other two stay open as separate items. Not a declaration that 05M's overall release gate (M15) or final evidence package (M30) is satisfied.

## 05M M09: focused WebKit CI coverage for Loadouts persistence, Safe Apply and shared nav (released: PR 117, main `d48e145`, Dec 12 2026)
- Scope: closes M09 (Revision 2.1), the gap `docs/05m-browser-coverage.md` (PR #116, below) recorded as open. Three files only: `tests/e2e_loadouts.py`, `tests/e2e_apply_loadout.py`, `tests/e2e_shell.py`. No application, workflow, dependency or browser-version change.
- Delivered WebKit coverage, added to each file's existing Chromium suite (unchanged), following the repo's established dual-engine in-file loop idiom:
  - **Loadouts persistence** (`e2e_loadouts.py`): a blank UI draft, two exact item instances picked through the picker UI (never `Loadouts.store()` directly), saved through the UI, reloaded, with the persisted IndexedDB record read back independently (owner, name, revision, exact slots/instance ids) and confirmation of no Bungie write. Baseline-proved against a temporarily, deliberately broken persistence path in `loadouts.js` (reverted, no diff) — the new assertion caught it.
  - **Safe Apply opt-in, review, confirmation, mocked actions** (`e2e_apply_loadout.py`): a saved build, the explicit Allow In-Game Changes opt-in through Settings, Review, the exact planned action sequence, confirmation, the mocked `TransferItem`/`EquipItem`/`InsertSocketPlugFree` requests in order with exact bodies, the final read-back report, no duplicate/unplanned request.
  - **Generalized WebKit manifest mock-integrity verification** (`e2e_apply_loadout.py`, same file): see below — the hardest-won part of this PR.
  - **Desktop, tablet and mobile navigation interactions** (`e2e_shell.py`): mobile drawer open → navigate → close, sidebar collapse persisted across a reload, account menu open and Escape-to-close, each with a real failure-producing assertion (the file previously had none — only `print()`). The existing Chromium 10-page × 6-width layout matrix is unchanged.
- The manifest mock-integrity check went through three CI-driven iterations, each disproved by a real CI failure or a direct owner challenge, not by inference:
  1. A design hardcoded to three CI-named hashes (5001/5002/5003, the always-equipped subclass's super/aspect/fragment names) verified clean for those three, then CI failed on a *fourth* hash (`62013`) outside that list.
  2. A generalized design computing its hash set from the *current* `state.snap` (mirroring `loadouts.html`'s own `loadPlugDefs()` gathering logic, loadouts.html:657-665) verified its own set 100% clean, then CI failed on *three more* hashes (`62003`/`62004`/`62005`) outside that set — because this pass's several navigations each trigger their own fire-and-forget `loadPlugDefs()` call (loadouts.html:771) against a *different, point-in-time* snap, and an earlier call's in-flight `ent()` retry (core.js:696-727, 0/1.5s/4s schedule, core.js:705) keeps running after a later scan replaces `state.snap` out from under it.
  3. **Final design**: a page-level `request` listener, registered before any navigation, accumulates every manifest hash the page *ever* attempts across the pass's whole lifetime, independent of which scan/snap triggered it — no fixed hash list, not limited to any one snap. Every hash in that set (62 per local run, including every hash every CI failure ever named) gets two checks: (a) it resolves successfully through the app's own `ent()`, and (b) the test's own mocked route handler was actually invoked for it at least once (a dynamically-keyed counter, proving the mock, not cache or the real network, answered). For any hash where this fixture also defines an expected plug name (`tests/e2e_build_creator.py`'s synthetic names), the name `ent()` actually resolved is additionally compared against it — not claimed for every discovered hash, only where a fixture expectation exists to compare against. Bounded at 20s.
- Negative-control evidence, each run in its own process (an earlier combined-process attempt was found to leak `applylo_world.py`'s shared, module-level fixture state across two runs in the same process — a bug in the diagnostic, corrected before being relied on): a hash forced past the mock to the real network, and a hash the mock answers with a genuine error, both fail the relevant check by name with the Apply flow unaffected; a hash the mock never answers at all is caught *earlier*, by the Review step's own pre-existing timeout (`entMem`'s single shared promise per hash, core.js:698, means `loadPlugDefs`'s background call and Review's own rendering share one pending promise) — a genuine additional safety net in the real application, not a gap in this check.
- Test evidence: full local suite 154/154 passed on every iteration; targeted standalone runs 4/4, 3/3 and 4/4 clean across the three design iterations.
- Acceptance: pre-merge PR head `075cf04148ed0d5f6284e3c7abbd4e3e765ba2d9` — 7/7 checks green (`page-tests` 14m54s, CodeQL ×3, dependency review, lockfile vulnerability audit), 0 unresolved review threads, multiple owner-review rounds (sharpened the mock-integrity design from a quiet-timer, to a request-lifecycle tracker, to the final generalized one) before merge approval. Squash-merged to production main as `d48e1455a088844243b90be2adad9763f21a2791` (a new commit, distinct from the PR head above); post-merge, `pages.yml` ("Deploy site") and `security.yml` ("Security checks") both re-ran against that main commit and completed successfully; the live site's build stamp (`?v=d48e1455`) was confirmed matching it.
- Preserved, not closed by this PR, each tracked separately:
  - **M28** (`tests/e2e_apply.py`, the separate My Weapons "Apply god perks" flow, remains Chromium only and out of scope; `tests/e2e_write_retry.py`, the actual PR #90/#91 regression file, also remains Chromium only; cross-tab/account-switch concurrency under WebKit remains untested anywhere).
  - **M29** is partially open, in two distinct parts: the audit-able first-attempt/retry/hard-failure reporting infrastructure (`tests/run_all.py`'s `write_job_summary` and first-attempt preservation) was already complete before this PR and remains so; the "Activity Stream and performance regression cases" sub-clause stays blocked on Phase 4 (M19-M24), which is not authorized.
  - **Firefox (Phase 3c)** and **Phase 4** remain deferred, pending separate owner authorization.
  - **Cloud Sync**: `tests/cloud/server.mjs`'s `freePort()` TOCTOU race (found while investigating a separate `e2e_loadouts_init.py` CI failure during this PR's review) remains a separately tracked, unproven finding — no file in that area was touched.
  - This entry records M09's own closure only. It is not a declaration that 05M's overall release gate (M15) or final evidence package (M30) is satisfied; M28, M29's Phase-4-dependent part and Phase 4 itself are still open and not addressed here. Firefox (Phase 3c) stays deferred, but whether Firefox coverage is itself required for M15/M30 is not assumed either way here — that is an explicit, evidence-based decision for the owner to make against the original 05M Revision 2.1 acceptance criteria, not an automatic classification.

## 05M M09 follow-up: WebKit manifest request-synchronization reliability (PR 119 diagnostic, PR 120 correction, status: PR 120 merged to main `eb31a49`, Dec 13 2026)
- Post-merge of PR #117, CI (not a local run — this never reproduced locally through the whole investigation) intermittently failed `e2e_apply_loadout.py`'s WebKit pass on `webkit: no page errors`, naming a different ambient `DestinyInventoryItemDefinition` hash each time. **PR #119** (`diag/webkit-manifest-request-lifecycle`, draft, unmerged, kept as the diagnostic record — not merged) instrumented the WebKit pass with request-by-request, `rid`-correlated lifecycle evidence and reproduced the failure twice on exact CI heads. Confirmed root cause: a cross-page navigation (`loadouts.html` → `index.html#settings-general`) abandons `loadouts.html`'s own fire-and-forget `loadPlugDefs()` call (loadouts.html:656-665,771) while its `entMany()`/`ent()` work is still in flight; the abandoned fetch is never recorded by any Network-domain event, yet WebKit's own renderer still logs a console-level "due to access control checks" message for it, which a text-splitting quirk in Playwright's WebKit driver (`splitErrorMessage()`) turns into a `pageerror` — confirmed from Playwright's own driver source, not inferred. Not an application bug: `ent()`'s own try/catch and `loadPlugDefs()`'s own outer catch are never reached, because the whole execution realm is torn down by the navigation first.
- **PR #120** (`fix/webkit-manifest-request-sync`) implements the correction, entirely in `tests/e2e_apply_loadout.py`: captures the real Promise `loadPlugDefs(snap)` returns, via a `DOMContentLoaded` listener registered through `add_init_script()` (deterministically wins the race against `afterLoad`'s own later-registered listener — no fixed delay); verifies completion via ground truth against `state.plugDefs`. A first CI attempt on this correction then failed on a *second*, structurally identical fire-and-forget call this file had never wrapped: `OptView.ingest(p, snap, t)` (loadouts.html:773), whose own `discoverMods()` (optimizerview.js:77-135) calls `entMany('DestinyInventoryItemDefinition', ...)` for armor base-item hashes. Confirmed (not assumed) that `ingest()` only runs when the profile read includes stats components, which the initial scan never requests — only `autoStats()`'s own rescan (loadouts.html:1200-1204) does — so `ingest`'s own epoch numbering does not line up 1:1 with `loadPlugDefs`'s; every drained epoch in both namespaces is now verified independently, correlated by shared snapshot, not by a fixed pairing. Two additional global wraps were added the same way (after `DOMContentLoaded`, no hoisting race): `entMany()` itself, recording each call's own `entFailed()` miss count (core.js:745); and a property-setter trap on `OptView.opt().loadErr` (a single shared slot a later/overlapping `ingest()` could otherwise silently clear or overwrite).
- Local evidence for PR #120: full suite 154/154 on both the first version and the `OptView.ingest`-extended version; targeted negative controls for each mechanism (a per-hash failure, a stalled hash, a structural throw inside `ingest()`'s own try block, and an artificial-latency stress test up to 1500ms per hash) each produced the correct, distinct outcome with no overlap gap.
- CI evidence for PR #120, exact head `23105679eafafab726fa026cc100acecefd1b703`: 6/6 security checks pass; `page-tests` failed, but **not** on `e2e_apply_loadout.py` — the WebKit manifest flake did not reproduce on this head, the first time this correction has been exercised against real CI for the `OptView.ingest` extension specifically. The failure was `e2e_studio.py` (Chromium only, unrelated to WebKit or to anything either PR #119 or PR #120 touches). Independently re-checked across all four open PRs' CI logs on the same main commit that day (`d48e1455`): `e2e_studio.py` failed intermittently on this head and separately on PR #118, and passed on PR #107 and PR #108 — 2 of 4 runs, not deterministic, and not caused by PR #120's own diff.
- **Second correction, same PR, same day**: reproduced the `e2e_studio.py` failure locally (not previously possible) by reusing the test file's own pre-existing `SLOW`/`DELAY`/`FAILSETS` latency-injection dicts via temporary, fully-reverted environment-variable hooks (`NC_SLOW_SEASONS`, `NC_DELAY_PLUGSET`, `NC_FAILSETS`). Root cause: the same class of fire-and-forget-definition-fetch race as the WebKit bug, in `studioview.js`'s `artHtml()`/`loadArt()` — clicking "Use current artifact" sets `state.draft.lo.artifact.hash` to 7100 as soon as the hash resolves, before `loadArt(7100)`'s own multi-step `entMany()`/`net()` chain (studioview.js:442-468) has finished, so the test's fixed 400ms wait could race it and read the generic "Artifact 7100" fallback name (studioview.js:506) instead of the real definition. Corrected in the test only (`tests/e2e_studio.py`, no production `studioview.js` change): replaced the fixed wait with a bounded `wait_for_function` confirming either the expected "Item Artifact"/"Current Artifact" content has rendered, or `state.draft.artErr` was set, then asserts `artErr` is empty before checking content — a real failure is now reported by name instead of silently falling through. Verified against the exact reproducing delay and a heavier 3s stress test; all temporary hooks confirmed removed via `grep` before commit.
- **Final CI result, exact head `e0861ab71caaa28fc291c493a7f2d6405c074abf`**: 7/7 checks green — `page-tests` passed in 15m6s (both `e2e_apply_loadout.py` and `e2e_studio.py` passed, no failures of any kind), all 4 CodeQL jobs and the lockfile audit passed. The first fully clean CI run for this PR across every flake category investigated. Independent review confirmed; owner authorized the merge.
- **PR #120 merged to `main` as squash commit `eb31a49a260bd09495fb8d6d1803b960c77807fe`** (Dec 13 2026), branch `fix/webkit-manifest-request-sync` deleted on the remote. Post-merge, `main`'s own push-triggered workflows on the merge commit both passed: Deploy site (20s, including the release-inventory/build-stamp check) and Security checks (CodeQL ×4 + lockfile audit; Dependency review skipped, as expected on a push rather than a PR). M09 remains closed as recorded above (PR #117); this follow-up and its correction were tracked separately and are not folded into M09's own acceptance — they close out as their own item, now resolved.

## 05M M10/M26: browser coverage and CI timing documentation (released: PR 116, main `1a019ca`, Dec 12 2026)
- Documentation only, no code/test/workflow/dependency change: `docs/05m-browser-coverage.md` records which `tests/e2e_*.py` files actually exercise WebKit vs. Chromium today, the known coverage gaps this leaves for M09 and M28 (not claimed complete), the WebKit-emulation-is-not-a-physical-device caveat, and measured CI timing for three recent runs against job-step timestamps (13m00s-15m04s of a 30 minute budget, browser install itself 39-52s) plus the existing `playwright==1.63.0` pin's indirect browser-version pinning and `ubuntu-latest`'s own non-fixed-image caveat. M29 untouched. Firefox (Phase 3c) and Phase 4 remain deferred. **M09 closed by PR #117, see above.**

## 05M: automatic-refresh request storm, bounded backoff fix (released: PR 114, main `b36afca`, Dec 12 2026)
- Scope: closes the application-level gap recorded just below ("Outstanding: automatic-refresh request storm on repeated scan failure"). `loadouts.html`'s ambient auto-refresh (`tickRefresh()`'s own `setInterval(5s)` tick, its own call from `scan()`'s `finally` block on every completion, and the window `focus` listener) could retrigger `scan({silent:true})` as fast as each failing request's own round trip, with no pacing at all, during a sustained Bungie outage or active rate-limiting -- confirmed at ~80 requests/sec with an instant failing mock and ~5/sec at a realistic 200ms failure RTT, bounded only by the failing request's own latency, not by the 5-second timer (which only supplies the first spark). Pre-existing, not a PR 112 regression: `scan()`'s `finally` block has always called `tickRefresh()` unconditionally on every completion when nothing is queued; PR 112 only wrapped that call, preserving the prior behavior exactly when no force request is pending.
- Fix: a bounded exponential backoff gated at the single function every ambient trigger already calls through -- `autoRefreshOk()` -- so all three ambient paths are covered without touching any of their call sites. `state.scanFailCount`/`state.scanNextTry`: on a real (non-stale) scan failure, `scanFailCount++` and `scanNextTry = Date.now() + Math.min(15*60e3, 60e3 * 2**(scanFailCount-1))` -- **1, 2, 4, 8 minutes, capped at 15 minutes maximum**, the exact schedule `tower.html` already uses for its own vendor-polling backoff. Reset to 0 on any success or `clearPersonal()`. A manual `scan({force:true})` and PR 112's coalesced `queuedForce` follow-up both call `scan()` directly and never go through `autoRefreshOk()`, so neither is ever backed off.
- Three rounds of owner review correction on account isolation, all in the same PR:
  - **Round 2**: the failure handler's own increment and ticket re-query ran unconditionally at catch time, so (1) a new account's first failure after a switch inherited the old account's accumulated count instead of starting at 1, and (2) a request begun under the old account that only failed after a later switch got stamped with the new account's ticket. Fixed by capturing `myTicket = acctTicket()` once, at the very top of `scan()`, and comparing it against the stored `scanFailTicket` (same generation -> add to the count; different -> start fresh at 1).
  - **Round 3**: `myTicket`, captured before `await getAccount()`, did not account for `getAccount() -> resolveAccount()` itself calling `switchOwner()` and `acctGen++` **during that very await** -- a real, first-detected account/Destiny-membership change, before the Profile read even begins. Reproduced with the real `resolveAccount()`/`switchOwner()` call chain (not simulated): confirmed `scanFailTicket` carried the stale pre-resolution generation and `ticketLive()` reported `false` for the account that was actually, currently failing, letting one extra ambient request through that the backoff should have blocked. Fixed by making `myTicket` reassignable (`let`) and refreshing it to the post-resolution ticket the instant `getAccount()` resolves, at the exact point the existing `const t = acctTicket();` already runs. This also exposed and corrected a timing bug in round 2's own "in-flight request" test (its `acctGen++` was landing during account resolution, a microtask-timing artifact of a cached `getAccount()`, not during the in-flight Profile fetch it was meant to simulate).
- Diff: `loadouts.html` (`state` literal, `scan()`'s `myTicket` capture/refresh and failure-attribution logic, `scan()`'s success branch, `clearPersonal()`, `autoRefreshOk()`); `tests/e2e_scan_refresh_backoff.py` (new, 41 checks across all three rounds).
- Test evidence, baseline-proved at each round: round 1's base mechanism against fully unfixed `main` (409 requests in a 5.5s window that should produce exactly one); round 3's attribution fix against this PR's own prior head (the three round-3 assertions failing exactly as predicted, all 38 other checks in the same run still passing). Full suite **154/154, 0 failed**, including `tests/e2e_scan_force_refresh.py`'s own 22 checks (PR 112's coalesced-refresh mechanism confirmed unaffected). All test runs executed under a process-tree watchdog.
- Remaining limitations: the account-switch tests simulate or reproduce `resolveAccount()`'s effect in isolation rather than driving a full end-to-end multi-page session, matching this suite's own established precedent; the backoff count is shared across every ambient trigger for the same account, and also counts a failed manual `scan({force:true})` toward that account's counter -- a deliberate design choice (one shared failure signal per account), not an oversight; `closeApply(true)`/`closeGl(true)`'s own internal bodies were not re-traced for this change.
- Acceptance: CI on the merged head (`8d3c189`, carried into `b36afca`) -- 7/7 checks green on the first attempt, no retries, 0 unresolved review threads. Post-merge, `pages.yml` ("Deploy site") and `security.yml` ("Security checks") both re-ran against `b36afca` and completed successfully; the live site's build stamp (`?v=b36afca3`) was confirmed matching.

## 05M: production `scan({force:true})` forced-refresh fix (released: PR 112, main `23f33e2`, Dec 12 2026)
- Scope: closes the application-level gap recorded just below ("Outstanding: production scan({force:true}) is a silent no-op"). `scan()`'s own `force` option in `loadouts.html` was never read anywhere in `scan()`'s body, so a caller passing `{force:true}` while another scan was already in flight got silently nothing: no error, no retry, `state.snap` stayed stale with no indication to the user that the requested refresh never happened. Five call sites were affected (lines 695, 1177, 1373, 1588, 1609); the two that run right after a write (1373, 1609) were the most exposed, racing a scan already triggered by the page's own `afterLoad(() => scan())` or `'focus'` handler.
- Fix: coalesce at most one pending forced refresh instead of dropping it. `scan()`'s in-flight guard now remembers a force request (`queuedForce`, last one in wins, never a growing queue) instead of just returning; the coalesced follow-up runs in the in-flight scan's own `finally` block, right after it resets `state.scanning = false`, in place of (not alongside) `tickRefresh()`'s own ambient auto-refresh check there, so a queued forced refresh always takes priority over that completion's ambient decision. A disagreeing `silent` flag merges to silent only when every coalesced request (within the same account/session) asked to stay silent, so a visible, user-initiated request is never hidden behind an automatic one that queued close to it.
- Round 2 (owner review correction): `core.js`'s `resolveAccount()` can bump `acctGen` and call `switchOwner()` directly on a Destiny-membership switch, **without ever calling `clearPersonal()`** -- round 1's `clearPersonal()`-only clear of `queuedForce` did not cover this path. Fixed by binding the queued request to the account that queued it (`queuedForceTicket`, captured via the page's own `acctTicket()`), checked with `ticketLive()` right before the follow-up actually runs; a stale ticket discards the request (falling through to `tickRefresh()`'s own ambient decision) instead of running it, and a request arriving after that point starts fresh rather than merging with (and inheriting the silent flag of) the stale one. `clearPersonal()` still clears both `queuedForce` and `queuedForceTicket` too, for the common sign-out case. Traced before editing, per the review's explicit list: `switchOwner()`, `resolveAccount()`, `acctGen`, `acctTicket()`, `ticketLive()`, `accountReset()`, `clearPersonal()`, `closeApply(true)`, `closeGl(true)`, and all five `force:true` call sites -- the three automatic call sites (`apAfter`, `glCheck`, the in-game-change report handler) already guard independently against a changed account (`alOwner()`/`staleAccount()`); the ticket binding is specifically for the *queued, not-yet-run* request, which had no such guard at all before this fix.
- Diff: `loadouts.html` only, 23 lines (the in-flight guard, the `finally` block, `clearPersonal()`).
- Test evidence (`tests/e2e_scan_force_refresh.py`, new, 22 checks), baseline-proved in two layers: against fully unfixed `main` for the base mechanism (a pure behavioral, no-internal-state-read check -- `(2 -> 3)` instead of the fixed `(2 -> 4)`, with a `ReferenceError: queuedForce is not defined` on the next check confirming the mechanism doesn't exist there at all); and against this PR's own insufficient round-1 commit (`075a664`) for the two account-isolation refinements specifically (a request queued after a simulated `resolveAccount()` bump wrongly inheriting `silent:false` from a stale entry instead of starting fresh at `silent:true`; the same bump, with no `clearPersonal()` call at all, producing an extra wrongly-fired fetch `(17 -> 19)` instead of the correct `(17 -> 18)`). Also covers: several pending requests coalescing to exactly one follow-up; the real `signOut()` path (not just a direct `clearPersonal()` call) discarding a queued request; priority over `tickRefresh()`; a failed blocking scan still releasing the queued follow-up; a failed forced refresh never retrying itself. Targeted test 5/5 clean on repeated runs; full suite 153/153, 0 failed (152 existing + this one), including `e2e_apply_loadout.py`'s full write-safety coverage.
- Remaining limitations: the `resolveAccount()` bypass is tested by simulating its exact effect (`acctGen++` with no `clearPersonal()` call), not by driving a full end-to-end second-identity switch through the real `myAccount()`/`resolveAccount()`/`switchOwner()` chain -- this matches the existing suite's own established precedent for this kind of scenario (`e2e_apply_loadout.py`'s "account switch mid run" test also calls `accountReset()` directly rather than driving the real resolution chain); `closeApply(true)`/`closeGl(true)`'s own internal bodies were not traced exhaustively beyond the guard checks already confirmed.
- Acceptance: CI on the merged head (`408e376`, carried into `23f33e2`) -- 7/7 checks green (`page-tests`, CodeQL x3, dependency review, lockfile vulnerability audit, plus a bare `CodeQL` check), 0 unresolved review threads, two owner-review rounds before merge approval. Post-merge, `pages.yml` ("Deploy site") and `security.yml` ("Security checks") both re-ran against `23f33e2` and completed successfully; the live site's build stamp (`?v=23f33e29`) was confirmed matching.
- Follow-up flagged during owner review: whether `tickRefresh()` can repeatedly trigger automatic scans after a failed Bungie profile read when `lastScan` is stale. Confirmed Dec 12 2026 by isolated diagnostic testing, then **closed the same day by the bounded backoff fix** -- see "05M: automatic-refresh request storm, bounded backoff fix" (PR 114) above, and "Outstanding: automatic-refresh request storm on repeated scan failure" below for the original finding, preserved for history.

## Outstanding: automatic-refresh request storm on repeated scan failure (confirmed Dec 12 2026; **closed Dec 12 2026, see "05M: automatic-refresh request storm, bounded backoff fix" above, PR 114, main `b36afca`**)
Diagnostic-only investigation (no application change) into the follow-up flagged during PR 112's owner review, above. Traced `scan()`'s `catch`/`finally`, `tickRefresh()`/`autoRefreshOk()`, and `setInterval(tickRefresh, 5000)` in `loadouts.html`. **Pre-existing, not a PR 112 regression**: `scan()`'s `finally` block has always called `tickRefresh()` unconditionally on every completion (success or failure) when nothing is queued; PR 112 only wrapped that call in `if (qf...) scan(qf); else tickRefresh();`, preserving the prior behavior exactly when no force request is pending.
- Mechanism: a failed scan never updates `state.lastScan` (only a success does). `tickRefresh()`'s own `finally`-triggered call sees the same staleness condition true as before and immediately re-fires `scan({silent:true})`, which fails again, whose own `finally` fires `tickRefresh()` again -- a self-sustaining cascade bounded only by the failing request's own round-trip time, not by the 5-second timer (which only supplies the *first* spark) and not by any deliberate pacing (no `backoff`/`failCount`/`nextTry`-style state exists anywhere in `loadouts.html`, confirmed by direct search; contrast `tower.html`'s own exponential-backoff pattern for vendor polling).
- Empirically confirmed with a bounded, isolated Playwright harness (mocked Bungie world, real http origin, no live Bungie traffic, run under a process-tree watchdog): one real successful scan, `state.lastScan` pushed back 95s (a timing shortcut equivalent to waiting out `REFRESH_SECS`, not a code change), then every Profile read answered with a fast Bungie error. Instant failure response: 1,827 automatic scan attempts in 23 seconds (~80/s). Realistic 200ms failure RTT: 87 attempts in 23 seconds (~4.7/s) -- cadence tracks the failing request's own latency, not any pacing. `state.lastScan` never advanced past the stale value in either run, so the condition self-sustains indefinitely.
- Conditions required: at least one prior successful scan (`state.lastScan` must be truthy -- a scan that has never succeeded doesn't trigger this); the tab stays visible and focused; `autoRefresh` isn't turned off; no modal state (draft/import/export/apply/gl/optimizer) is open. Backgrounding the tab or disabling auto-refresh are the only existing mitigations, and both are incidental, not deliberate.
- Risk: during a real Bungie outage or active rate-limiting -- exactly the conditions most likely to produce a fast error response -- this page would hammer the Profile endpoint continuously with the user's own API key and auth token for as long as the tab stays open and visible, worsening the exact condition it's reacting to.
- Proposed fix at the time this was recorded (not implemented yet in this entry's own text, since it predates the fix): bounded exponential backoff gating only the *ambient* `tickRefresh()` -> `scan({silent:true})` path (`state.scanFailCount`/`state.scanNextTry`, mirroring `tower.html`'s existing idiom), reset on any success, never applied to an explicit `{force:true}` request or PR 112's coalesced `queuedForce` follow-up. **This is exactly what PR 114 (above) implemented and merged.**
- Diagnostic scripts were throwaway scratch probes (mocked Bungie world, not committed, no repo files touched) and were deleted after use, per this repo's own established convention for this kind of investigation.

## 05M M28: `e2e_apply_loadout.py` test-reliability fix (released: PR 110, main `b734997`, Dec 11 2026)
- Scope: this closes only the one real CI failure M28's write-guard regression test had already surfaced (first observed during Phase 3a/3b, PR 106 above): `Page.select_option('[data-lapick="1"]', '3101999999')` timing out at 30s with "did not find some options" (run `48230619991`). **M28's broader review stays open** -- this is a test-reliability fix for its own regression test, not a review of M28 itself. M09, M10, M26, M29 remain untouched and unclaimed.
- Root cause, confirmed by reading `loadouts.html` directly, not inferred: `scan()`'s own `force` option is **never read by `scan()` itself** (every `"force: true"` call site in the app, including this test's own, relies on a flag `scan()` has no code for). `scan()`'s first line is `if (state.scanning) return;`, so a `scan({force:true})` call made while another scan is already in flight is silently a no-op -- `state.snap` keeps its stale content, missing the duplicate item this test's fixture had just added moments earlier.
- Confirmed by two independent forced reproductions (3 runs each, old code failed 3/3 both ways, the fix recovered 3/3 both ways): an artificial `state.scanning` hold, and a real held `/Profile/` request with a genuine second scan left running in the background. One earlier unforced, anomalous local run showed the same shape but its exact trigger was never pinned down -- reported as unexplained, not counted as evidence.
- Fix (test-only, `tests/e2e_apply_loadout.py`): re-issue `scan({force:true})`, verifying `state.snap` actually reflects the new instance, bounded by a single 15-second total-elapsed deadline covering the whole operation (not per attempt) via a `withDeadline(p, label)` helper that races a promise against the time actually left on the deadline. Went through two owner-review correction rounds after the initial fix (`57a830b`): round 1 (`f48c9ca`) added the 15s deadline after review found the first version's wait loop had no overall time bound; round 2 (`6edc3e3`) found the round-1 deadline only checked around the awaited `scan({force:true})` call, not during it, so a `scan()` that itself never settled could still hang past the deadline -- `withDeadline` now wraps both the "wait for an in-flight scan to clear" step and the "await `scan({force:true})`" step. Verified against both of the owner's required conditions with a process-tree watchdog (Bash `timeout` only kills the Python process on Windows, not its browser subprocess): `state.scanning` pinned permanently true recovers at exactly 15.0s; the same condition against the pre-round-2 code genuinely hangs (needed `asyncio.wait_for(22)` to recover it).
- Documented test-harness limitation, not resolved, not claimed to be impossible in production: verifying against `scan()` replaced by a literal, zero-I/O `() => new Promise(() => {})` (no underlying timer or socket at all) showed the deadline logic itself still correctly bounds at 15.0s, but letting the test finish normally afterward -- with no Python-side rescue, exactly as the real file does -- hung during Playwright's own browser teardown, independent of this fix (a control run with no stub tears down cleanly; the pre-fix code would be equally exposed). The real `scan()` always bottoms out in a real network call (`step('profile', bungie(...), 70000)`), so it cannot produce a promise with literally nothing underneath it; both realistic conditions actually available to this test tear down cleanly in every run performed.
- App-level gap found, recorded, **not fixed here** -- separate follow-up below: `scan()`'s ignored `force` option is a real production gap, not just a test issue.
- Acceptance: CI on the merged head (`6edc3e3`, carried into `b734997`) -- 7/7 checks green (`page-tests`, CodeQL x3, dependency review, lockfile vulnerability audit), first attempt, no retries; 0 unresolved review threads. Local: targeted test 3/3 clean, full suite 152/152, 0 failed, against the exact final file state. Post-merge, `pages.yml` ("Deploy site") and `security.yml` ("Security checks") both re-ran against `b734997` and completed successfully (the deploy's first attempt hit the documented "artifact not visible yet" condition and recovered on the automatic retry, per `pages.yml`'s own retry-once-after-20s design); the live site's build stamp (`?v=b7349979`) was confirmed matching.

## Outstanding: production `scan({force:true})` is a silent no-op (recorded Dec 11 2026; **closed Dec 12 2026, see "05M: production scan({force:true}) forced-refresh fix" above, PR 112, main `23f33e2`**)
Found during the 05M M28 test-reliability fix above, while confirming root cause by reading `loadouts.html` directly -- a real application-level defect, not a test issue, and **not fixed in PR 110** (application code untouched there). `scan()`'s own `force` option is never read anywhere in `scan()`'s body; its first line is `if (state.scanning) return;`, so any caller passing `{force:true}` while another scan is already in flight gets silently nothing -- `state.snap` (and anything that reads it) keeps stale data with no error, no retry, and no indication to the user that the requested refresh never happened. Five call sites in `loadouts.html` are affected (lines 695, 1177, 1373, 1588, 1609), including the two post-apply refreshes (1373, 1609) that run right after a write -- the scenario most likely to race a scan already triggered by the page's own `afterLoad(() => scan())` or `'focus'` handler. Kept here for history; the fix, test evidence and remaining limitations are recorded in the PR 112 entry above.

## 05M Phase 3a/3b: WebKit service-worker flake fix (M27) (released: PR 106, main `31c5a71`, Dec 9 2026)
- Scope: Revision 2.1's Phase 3 is M09-M10, M26-M29; this round closes only M27 (narrowly authorized as 3a+3b). M09/M10/M26/M28/M29 remain open -- not claimed here. M28 gained its first real failure to investigate (`e2e_apply_loadout.py`, below) but wasn't reviewed.
- M27 (`tests/e2e_loadouts_init.py`, `tests/e2e_sw_cache.py`): `e2e_loadouts_init.py`'s WebKit contexts now launch with `service_workers='block'`, working around a documented Playwright limitation (`Page.route()`/`BrowserContext.route()` cannot intercept a request a controlling service worker has already taken, cited directly from Playwright's own installed docstring, microsoft/playwright#1090) rather than an app bug. Chromium was never exposed to this: its own `navigator.serviceWorker.register()` fails outright with an SSL certificate error on this test's self-signed https origin, confirmed directly -- not because its `route()` handles the race any differently. Latent risk, recorded not acted on: if that certificate ever became trusted, Chromium would need the same fix. `e2e_sw_cache.py` now runs under both Chromium and WebKit (previously the only test anywhere exercising a real, controlling WebKit service worker, so the fix above would otherwise have erased WebKit SW coverage entirely); its assertions are built on `page.evaluate()` (Cache Storage / Service Worker APIs, plain `fetch()`), never `route()`, so none of it hits the limitation. Real fetch-behavior coverage added (SW controller, a cached `icons/` sentinel served through the real fetch handler, with a negative control), baseline-proved against the pre-M11/M12 `sw.js` on both engines.
- Evidence, not just frequency: the mechanism was deterministically reproduced (24/24 across two independent scratch probes, deleted after use) -- waiting for `navigator.serviceWorker.controller` before installing a hang route showed WebKit's route silently bypassed every time with a controlling worker present, and working every time with one blocked, Chromium unaffected throughout. Four real CI runs (not the minimum two planned) all showed `e2e_loadouts_init.py` and `e2e_sw_cache.py` passing on the first attempt with no retry, including the exact final head. The two now-obsolete `ASSERTION_ALLOWLIST` signatures were removed only after this evidence, in a separate commit, with `tests/e2e_run_all.py` (which pinned the old signatures and the allowlist's key set) repointed to `e2e_build_creator.py`.
- Two unrelated, pre-existing CI flakes surfaced across those four runs and are recorded, not fixed here (out of this PR's scope): `e2e_cloud_app.py` -- a new artifact-sync-timing cause (its fourth distinct cause historically; the other three were already fixed by earlier PRs) -- and `e2e_apply_loadout.py` -- a `select_option` timeout, the first direct observation of a file the approved 05M Revision 2.1 spec had already named as at-risk (and which is also M28's own write-guard regression test). Checked whether either could be this PR's fault: neither runs on WebKit or touches any changed file; `run_all.py` submits all 152 tests alphabetically to a 4-worker pool, so concurrent execution between the early-alphabet pair and the late-alphabet pair is structurally possible but not confirmed as cause.
- Follow-ups recorded, not implemented here, per the owner's explicit scope: the `buildItems()` missing `itemComponents` guard and the `#status` message-ownership/serialization design decision (both from the PR 105 closure review); WebKit offline navigation is untested on Linux (only a single local Windows observation exists, stated as a limitation, not assumed either way); Phase 3c (a separate, bounded Firefox CI job) and M28's fuller review of `e2e_apply_loadout.py` are deferred to the owner's own "future decisions" schedule.
- Acceptance: CI on the merged head (`826268b`, carried into `31c5a71`) -- 152/152 page tests, 0 failed, 0 retries; Security checks (CodeQL x3, lockfile audit; dependency review skipped on push, as normal) all green; no unresolved review threads. Post-merge, `pages.yml` and `security.yml` both re-ran against `31c5a71` and completed successfully.

## 05M Phase 2: release-quality safeguards (M11-M18, M25) (released: PR 104, main `d675b7e`, Dec 8 2026)
- Scope: Revision 2.1's M11-M18 plus M25 (service worker cache ownership, a release inventory / build-stamp / asset-reference gate, staging build wrapper reliability, operations smoke-check reliability). M17 (API Security Hardening) explicitly deferred, tracked separately; not claimed as done here.
- M11/M12 (`sw.js`): its `activate` handler previously deleted every cache at the origin that wasn't the current build; it now deletes a cache only when it both isn't the current build and matches `OWN_CACHE`, an exact `d2rc-<build-shape>` pattern (an 8-hex Pages stamp, a 6-40 character commit sha with an optional `-<n>` suffix, the literal `cloud`, or the unstamped `__BUILD__` placeholder). Its `fetch` handler now reads through `caches.open(CACHE)` for every lookup instead of the origin-wide `caches.match()`, so a read can never return another cache's entry. Both changes affect only a worker running this new code; a worker already active from an older deploy keeps its own prior logic until the browser replaces it, as normal for service worker updates.
- M13/M14 (`tools/deploy/site-inventory.js`, new): checks a built site against `EXPECTED_ROOT`/`EXPECTED_DIRS`, flags anything outside the allowed shape (`DIR_SHAPES` for `icons/`, `assets/`, `cloud/`, `intel/`), requires the generated `config.js`, checks the build stamp, and verifies every `manifest.webmanifest` icon and every `icons/`- or `assets/`-prefixed `src=`/`href=`/`srcset=` attribute in a root `.html` file resolves to a real file (external and `data:` URIs excluded; a CSS `url()` reference or a path a script builds at runtime is not checked -- a deliberately bounded, finite set of reference points, not a general asset crawl). A `--worker` flag adds the Cloudflare Worker's own requirements (`_headers`, every file `build-site.mjs` always writes into `cloud/`) without changing what a Pages build is required to have, and without requiring Worker-only files on a Pages build or vice versa.
- `tools/deploy/build-staging-site.ps1` now runs `site-inventory.js --worker` immediately after its existing build-key fingerprint check, inside the same try/finally: on any inventory finding, the wrapper reports the failure, removes the half-built `.site` directory, and exits non-zero before ever reporting a successful build. The interactive, unconditional, never-printed staging-key prompt (`Read-Host -AsSecureString`) is unchanged.
- M18/M25 (`tools/ops/smoke.py`, `tools/ops/ops.js`): smoke.py now also checks `loadouts.html`, `loadouts.html#optimizer` and `migrate.html`, at desktop and mobile widths, with a bounded retry and an overall deadline so an outage still writes real evidence; ops.js's Operations monitor reads smoke.py's expanded result (a missing first-party asset counts as a problem alongside a script error) and reports a run that hit its deadline before finishing as degraded rather than folding it into a healthy summary.
- Every new check has a synthetic regression test proving it fails against the broken case and passes against the fixed one (`tests/site_inventory_tests.js`, `tests/ci_guard_tests.js`), including a drift test that keeps `WORKER_REQUIRED_CLOUD` in sync with the real `cloud/` directory and `build-site.mjs`'s own `CLOUD_SCRIPTS` list.
- Three rounds of owner "Final Release-Gate Review" narrowed and then approved the scope before merge: (1) verify existing coverage of missing assets/config.js with exact evidence and add only the minimal fail-closed checks needed, explicitly not general asset crawling or a redesigned release process; (2) wire the inventory check's `--worker` mode into the staging build wrapper with synthetic regression tests, without touching real credentials or running a real Cloudflare build; (3) a separate final merge authorization against the reviewed head (not itself a "Final Release-Gate Review" round). An initial attempt to add an environment-variable bypass for the staging key prompt, to make the real end-to-end PS1 flow scriptable for testing, was flagged by an Opus Advisor review as an unapproved credential-handling change and fully reverted before any owner review; the wrapper's key-acquisition code is byte-identical to the pre-05M-Phase-2 version. Full round-by-round detail: PR 104's description.
- This PR's own earlier work already found and fixed one instance of an unserialized `#status` write race in `tests/e2e_cloud_app.py` (a mocked wishlist-host 404 racing the sign-out failure message for the same shared status element). A second instance of the same race, in the same test, surfaced intermittently in CI after merge (closure review, PR 105): the page's own unconditional background weapon scan (index.html, `auth.valid()` on load) throws on this test's profile fixture, which has no `itemComponents`, and that catch's status write can land after the sign-out message within the assertion's own 300 ms window. Fixed in the test by waiting for the background scan to settle before forcing the sign-out failure (`tests/e2e_cloud_app.py`); reproduced the failure on demand with a deliberately delayed profile response, confirmed the wait removes it, 3 of 3 each way. The assertion itself is unchanged. Follow-ups for the owner to schedule separately, not fixed here: `#status` has no serialization at all (last write wins, by design, elsewhere in the codebase too), and `buildItems()` (index.html) does not guard `p.itemComponents` being absent the way every other reader of that same profile shape in this codebase already does.
- Acceptance: CI on the merged head (`6246c95`, carried into `d675b7e`) -- page tests 152/152 (0 failures), Security checks (CodeQL x3, lockfile audit, dependency review) all green, Operations monitor dry run green, no unresolved review threads. Post-merge, the same `pages.yml` and `security.yml` workflows re-ran against `d675b7e` and both completed successfully, including the new "Check the release inventory and build stamp" step. Production smoke: 26 checks, 0 problems (owner's independent verification, Final Merge Authorization message).

## 05M Phase 1: CI trustworthiness (M01-M08) (released: PR 92, main `bc57fe6`, Dec 8 2026)
- Scope: Revision 2.1's M01-M08 only (test runner correctness, secret scan fail-closed, checkout isolation, named retry allowlist). M09 onward (browser diversity, cache ownership, release inventory, performance, Activity Stream) not started.
- M01-M05: `tests/run_all.py` checks the child exit code and fails on empty/unmatched discovery; `tools/ops/secretscan.js` fails closed on a git-enumeration failure or an unreadable tracked file that isn't a documented exclusion.
- M06: `tests/_paths.py` (new) resolves every test's own checkout from its own `__file__`, replacing the fixed `/home/claude/*` convenience path. Found live (Phase 0/1 review), neither touched: a stale `R:\home\claude` symlink and a stale `C:\home\claude` Windows junction, each pointing at a different unrelated worktree on the owner's machine. Known, documented exception: `D2_ROOT`/`GAMELO_ROOT`/`SHOTS_ROOT` (pre-existing by-hand overrides in 5 tests) are not validated against the current checkout when explicitly set; unset (every normal run) they fall back to the validated path.
- M07/M08: a failing test retries once only if eligible -- a timeout always; an assertion only when every error string matches a named, owner-reviewed signature in `ASSERTION_ALLOWLIST` (`e2e_loadouts_init.py`'s two WebKit service-worker signatures, `e2e_build_creator.py`'s bounded 200-299ms timing jitter). `e2e_char_all`, `e2e_studio`, `e2e_cloud_app` deliberately not allowlisted. First-attempt evidence preserved for every failure.
- Acceptance: all eight criteria met; CI on the merged head (`910eb8d`, carried into `bc57fe6`) -- Page tests 146/146 (0 retries), Security checks and Operations monitor both green. Local Windows validation: 4 full runs, 3 clean, 1 exercising the real M07 retry-and-recovery path. Full detail, the reproducibility proof and the two bugs an advisor review caught before commit: PR 92's description.

## Project Deep Scan: Bungie API and Manifest audit (issue 87, docs only branch `docs/deep-scan-87`, draft PR 88, nothing implemented)
- Read only research, owner approved the feature areas for planning. Findings, coverage matrix, unsupported list and a dependency ordered proposal: `docs/deep-scan-api-audit.md`. Milestone register: `docs/master-roadmap.md`.
- Dec 7 2026: reconciled with main `10b83af` after the 05L release and the write safety hotfixes (PR 90, PR 91, both merged and deployed). Awaiting owner review. No milestone numbers assigned, no code, no deployment; the live probe is not run and the Bungie question is not sent.

## 05L Loadout and workflow corrections (released: PR 86, main `8f57f22`; release record PR 89, main `177923a`)
- Details, root causes, traceability, release record and carried limitations: `docs/05l-workflows.md`.

## 05K.1 Player UI/UX modernization (merged: PR 85, main `78c6139`, deployed to Pages Dec 4 2026)
- Built on main `b3054d7`. Preserved phone patch ported, armor dismantle advice made consistent with protection, item
  panels as dialogs, Detailed / Compact / Grid, Tower and Today layout, score wording, Faster game data setting,
  manifest request with the cookie.
- Added by owner findings: shared filtering, the approved visual direction across player routes, owner banner artwork,
  original icons, Today and Tower layouts, and a build crafting refinement (route matrix in the milestone document).
- Cloud sync auto restore on a new device: deferred by the owner (Dec 4 2026) to the Cloudflare production migration.
- Open, needs the owner: visual acceptance, banner art provenance before public deployment, Lost Sector entrance map (no
  verified coordinates or art), physical iPhone check, staging acceptance.
- Details, acceptance matrix and 05L handoff: `docs/player-ui-ux-modernization.md`.

## 05J.1 Operations reliability (merged: PR #82, `e28a591`, Dec 4 2026; issue #81 closed the same day)
- Owner reported: production deployment, security checks and operational recovery passed.
- Issue #81: GitHub created only part of the scheduled runs (sync about 6 of 20 slots, monitor 10 of 23, Nov 29 to Dec 4).
  All catch-up runs worked; the monitor counted them as failures and opened the issue. Fixed in `recoveryPlan`.
- Monitor run of Dec 4 04:51 UTC timed out in the silent smoke step (cause inside the step not known). The step is now
  split, time limited and logs its progress.

## 05K Game data delivery and caching, first slice (branch `feature/global-manifest-edge-performance`, draft PR, not merged, not deployed)
- Built on main `e28a591` (05J.1 merged). One item names download for all pages and tabs, whole table reads for small
  definition types, slim plug data builder and reader (reader off, nothing published). No infrastructure.
- Second checkpoint: plug definitions trimmed in the browser (Web Worker), faster inventory search, owner game data
  diagnostics in the console's Browser Diagnostics. Optimizer cold readiness is about halved where the local copy runs.
- Owner approved the local copy by default (Dec 4 2026). CodeQL alert 34 fixed, off switch in Settings, release readiness:
  `docs/05k-release-readiness.md`.
- Not done: R2 or edge delivery (not approved), publishing slim data (not permitted without Bungie's written permission),
  background preparation, measurements on a phone, staging or production.
- Measurements, limits and owner checklist: `docs/performance-05k.md`.

## Done and merged
- Roll engine v2 (PR #47), roll intelligence pipeline (PR #48), actions/cache v5 (PR #49)
- Discord webhook test workflow (`.github/workflows/discord-webhook-test.yml`): both webhooks verified by the user

## PR 1: `feature/tower-intelligence-v2` (in progress, existing PR, do not merge before live calibration)

### Tower 2.0
- [x] Notification engine `towerintel.js` + `tests/tower_tests.js` (40 checks)
- [x] Character context, compare all, stale guard, backoff, activity panel, detail panel
- [x] Map rebuilt from the user's in-game screenshot (`/mnt/user-data/uploads/4d1f8d63-image.png`, 1200 x 675):
      `assets/tower-map.webp` (cleaned: UI and baked icons removed by exemplar fill / floor fill + line bridging),
      `assets/tower-lines.svg` (traced line layer). Scripts: `tools/towermap/clean.py`, `tools/towermap/lines.py`.
      Do not redo the image processing unless the reference changes.
- [x] Vendor positions measured from that screenshot (`VENDORS[].pos`, `at` = icon / glow / guess / edge). towerPos v3.
- [x] Pan, zoom (buttons, ctrl + wheel), reset, full screen, icon fallback (initials), unlisted vendors dimmed
- [x] The 5 regression failures fixed: icon fallback route order, stale only after the simulated outage, pan check,
      full screen fit, card overflow (theme.css buttons are nowrap: `.twrowv{white-space:normal}`)
- [x] Mobile feedback loop (grid column grew with the zoomed map + ResizeObserver) fixed: `.twlayout > *{min-width:0}`
- [x] Visual baselines `tests/fixtures/visual/tower_desktop.png`, `tower_mobile.png`
- [x] Tower dev tools moved to the admin view `tower.html#admin` (Tower Configuration, Vendor Diagnostics), reached from Settings → Administration

### Navigation and pages (resume brief sections 4 to 12)
- [x] Settings separate from Home; Settings groups: General, Roll Intelligence, Administration
- [x] Home = Guardian Command Center (signed in) / landing page (signed out)
- [x] My Weapons and Weapon Lookup as separate views, no top tabs, sidebar entries, old links still work
- [x] My Weapons loads from the signed-in account (cross save, primary, saved pick, account picker), no handle field, account isolation
- [x] Weapon Lookup public (no sign-in), landing page (recent, new, updated, browse by type / frame / activity), `#lookup=<hash>`, theoretical builder
- [x] tests/e2e_nav.py, docs, CLAUDE.md
- [x] Package `tower-intelligence-v2-final.zip`; PR #51 opened, CI green (Pillow added to tests.yml)
- [x] Live validation round 1 (Nov 28): owner saw only Rahool amber. Fixed from code review: location-less sub screens dropped, per-vendor missing stock, failureIndexes / unlocks, services per display category, engram signal (inferred), exclusive state filters, detail panel clutter and duplicates, tooltip over panel, stale rendering, desktop map fit, calibration table with classification vs rendering, account stash per owner, Home freshness states. New tests: tower_tests.js 12th section (65 checks), e2e_tower_states.py, e2e_nav.py account and first sign-in checks.
- [ ] Owner runs calibration against the game and sends the mismatch report; fix what it shows; owner approves; merge #51. PR 2 only after that.

### Deferred from PR 1 (documented, not built)
- Lookup filters for rarity, element, slot, ammo, source, craftable, adept, Trials / Comp / Control / GM / Raid DPS: the lite manifest and the snapshot don't carry them yet. PR 2 (activity scoring) is the natural place.
- Home: featured activities and vendor rewards beyond the Tower summary need Today / Vendors data saved the same way (`towerSummary` pattern).
- Operations Dashboard in Settings → Administration: PR 4.

## Task 01: Tower map accuracy and animated glows (`fix/tower-map-accuracy`, from main e0f00cf)
PR #51 and #52 merged; #52 deployed. Deployed assets verified equal to the repo, so caching was not the cause.
- [x] Root cause of the static ring: unclosed `:root{` in tower.html's style nested every rule, so `@keyframes` were dropped. Block closed; every page rule has an explicit `:root ` prefix (same specificity against theme.css). Computed style diff, 9 states, every element and property: 0 changes
- [x] Director style glow: halo breathe + short rays + ripple, 2.2 s, opacity/transform only, steady icon; amber = softer app note, no rays; neutral, away, unknown, stale static
- [x] Glow animation setting (Auto / On / Off, `towerMotion`), reduced motion note; refresh no longer paused by an open panel
- [x] Calibrated against the owner's in-game screenshot (icon glyph identity, transform fitted on 5 verified vendors, confirmed by wall edges): Xûr to his Bazaar IX icon, Saint-14 to the Hangar, Ikora confirmed, the three archives placed, landing zone on the fast travel icon, area labels moved. Map zones; olive fleck removed (the curved structure stays: it is real); duplicate pins folded
- [x] Rank at cap noted in diagnostics; calibration rows carry the map spot provenance
- [x] Tests: tower_tests.js 86 checks (new section 13 with an in-game calibration fixture), new e2e_tower_motion.py, e2e_tower.py and e2e_tower_states.py still pass. Fixture data only
- [ ] Owner: Move pins for Ada-1, Hawthorne and Amanda (not identifiable in the reference); same character, same moment calibration report
- [ ] Not verified live: no authorized test session was run by Claude
- [ ] Outstanding live calibration issue: the owner's in-game Director shows Zavala green and Rahool neutral, the site showed the opposite. No API evidence explains it yet (no documented field says a pin glows; Rahool amber comes from the app's own blocked note). Keep open until a same character, same moment calibration report settles it
- Not fixed here (scope): character.html, shaders.html and vault.html also open `:root{` without closing it (no keyframes there today). Moved to Task 02A as required cleanup

## Task 02A: account resolution (PR 2, branch `feature/roll-intelligence-v2`, from main 94294df) — milestone complete (fixture tested)
Single PR for Tasks 02A to 02D: draft PR #54 (https://github.com/vleejr-lgtm/d2-roll-check/pull/54), stays draft, no merge or deploy. Task 02B starts only on the owner's next prompt.
CI (GitHub Actions, Linux): run 46243224385 on 4d31385: page tests 54 passed, 0 failed, no retries. The run for the privacy commit is listed under "Activity stream privacy".
PR #51, #52, #53 verified in origin/main. Baseline before changes: 52/52 page tests pass (Windows run through a local URL shim).

### Root causes (reproduced with fixtures, not live)
- Armor Triage editable name field: armor.html was never part of the PR #51 account work. Its `#bungieName` input (prefilled from localStorage `bungieName`) and "Scan my armor" were always shown, signed in or not; only index.html got `renderWeaponsGate` and the chip. Not a stale asset: every page loads `core.js?v=__BUILD__` etc., stamped by pages.yml, and the manifest cache shape is the same on every page.
- Empty view: armor.html only auto-loads when `auth.valid()` (token valid for 60 s more). With an expired or nearly expired token (renewal skipped by the 3 minute guard, a hidden tab or http) the page drew nothing and said nothing. Scan errors and the ambiguous account picker only showed in the notice stack; info notices fade after 6 s, so a slow first manifest download looked empty too.
- Silent fallback: with an expired token, Refresh and the 60 s auto-refresh ran the old name lookup with the saved `bungieName`, which could be another player's name.
- Signed out / switched: no page except My Weapons cleared drawn personal data on sign out; stream.js kept the previous account's rolls and postmaster; no page dropped a profile answer that arrived after a sign out.
- Which of these caused the owner's live screenshot is not proven: no live session was run.

### Done in checkpoint 1
- [x] core.js: `myAccount()` shares one lookup while it runs; account tickets (`acctTicket` / `ticketLive` / `staleAccount`) drop late answers; `accountReset()` on sign out, account switch (switchOwner) and sign out or switch in another tab (`storage` on `auth`); pages may provide `clearPersonal(why)`, else items and characters are emptied and `render()` runs; shared `accountChipHtml()`
- [x] stream.js: drops cached rolls, item characters and postmaster data on `d2rc:account`
- [x] armor.html: signed in = read only account chip, `#bungieName` hidden, "Rescan armor", loads on entry, refresh, return from the browser cache (`pageshow`); states in `#aGate`: sign in, expired, loading, account selection, sign in rejected, privacy, error with Retry, stale (old results kept, Retry), empty only after a full answer. Signed out = sign in prompt plus a separate read only lookup that runs only from a typed name and a click. Late answers dropped
- [x] index.html My Weapons: chip from `accountChipHtml`, late answers dropped
- [x] Tests: 16 affected page tests pass (armor, armor2, armor_sets, auto, banner, character, nav, notes, pm_stream, pm_warn, refresh, stream, tags, tower_states, vault, vault_modes). Fixture probe: cross save, expired, ambiguous (picker), membership error (auth state), saved name ignored when signed in

### Done in checkpoint 2
- [x] Every personal page drops a profile answer that arrives after a sign out or account switch (ticket checked after the profile read): vault, character, vendors, today, shaders, tower (tower also keeps its own `seq`). Each page clears what it drew on sign out (`clearPersonal`)
- [x] A token change in another tab counts as an account switch unless both tokens carry the same Bungie id (a renewal)
- [x] First read starts after the page finished parsing (`afterLoad`, core.js). Found while testing: with warm caches a page's first read could finish before stream.js existed and fail with "trackDrops is not defined" (Vault page, reproduced in e2e_vault_modes)
- [x] Today: a failed public Milestones read no longer stops your own characters from loading; the last rotations stay and the error is shown
- [x] CSS cleanup (below)
- [x] Characters page inventory (below)

### Route audit matrix (fixture tests, not live)
| Route | Personal data | Name field signed in | Loads on its own | Late answer / sign out | Validation |
|---|---|---|---|---|---|
| Home (`index.html`) | cached summaries only, no API calls | none | cache first (PR 1) | sign out clears via `accountReset` | e2e_nav |
| Today | character activities | none | yes | ticket + `clearPersonal` | e2e_account sweep, e2e_today, e2e_today2 |
| Activity stream (stream.js) | drops history per owner | none | with each page | hidden signed out and until the owner is confirmed; put away per owner on sign out and switch; nothing recorded from signed-out or stale reads | e2e_stream_privacy, e2e_stream, e2e_pm_stream |
| My Weapons (`#weapons`) | weapons | hidden, chip shown | yes | ticket, page clears on sign out | e2e_account sweep, e2e_nav |
| Weapon Lookup (`#lookup`) | none (public) | n/a | public, no sign-in | n/a | e2e_account (signed out), e2e_nav |
| Armor Triage | armor | **removed from view signed in** (kept in DOM for the separate signed-out lookup), chip shown | **yes (was only with a valid token, silent otherwise)** | ticket + `clearPersonal` | e2e_account |
| Vault | everything | none | yes | ticket + `clearPersonal` | e2e_account sweep, e2e_vault, e2e_vault_modes |
| Characters | everything | none | yes | ticket + `clearPersonal` | e2e_account sweep, e2e_char_inv |
| Postmaster (stream.js panel) | lost items | none | with each page | dropped on reset | e2e_char_inv, e2e_postmaster, e2e_pm_warn |
| Vendors & Xûr | vendor stock per character | none | yes when signed in | ticket + `clearPersonal` | e2e_account sweep, e2e_vendors |
| Tower | vendor states | none | yes | ticket + seq + `clearPersonal` | e2e_account sweep, e2e_tower* |
| Shaders | collection | none | yes | ticket + `clearPersonal` | e2e_account sweep, e2e_shaders |
| DIM export | weapons page drawer | none | with My Weapons | as My Weapons | e2e_dim |
| Settings | account row | none | reads `state.me` | Switch account uses `switchOwner` | e2e_nav |

### Tests added
- `tests/e2e_account.py` (fixtures, 2 Bungie accounts): resolver rules (cross save, primary, only, saved, foreign saved pick, ambiguous, none); Armor signed out (prompt, no requests, lookup only from a typed name); direct navigation with a cold cache, chip with name and platform, no name field, saved name never searched; one account lookup for two callers; reload; Rescan; notes; stale refresh and Retry; another tab signs in as B (A's cards, note and name gone, verdicts B only, A's put away in `acctStash`); B's late answer dropped after switching back to A, A's notes back; sign out during a read; expired sign-in (no read, no name fallback); account lookup error and Retry; rejected sign-in; empty answer; ambiguous memberships picker, remembered pick, cancelled picker; every personal route has no visible name field and reads on its own; Weapon Lookup signed out. Screenshots `acct_armor_desktop/mobile.png`, `acct_weapons_desktop/mobile.png`
- `tests/e2e_char_inv.py` (below)

### Open items (not done)
- [ ] Live validation: no authorized live session was run. Fixture results only; the production regression is not confirmed fixed until the deployed site is checked
- [x] Activity stream privacy (owner decision Nov 29: hide while signed out), see below
- [ ] The weapons page labeler iframe and Home have no `clearPersonal` of their own (Home reads only caches that `switchOwner` swaps)

### Activity stream privacy (done)
- Before: signed out, the Activity stream still showed the last account's drops and the unseen count, and `stream`, `known:all`, verdicts and summaries stayed readable in localStorage. A signed-out name lookup (My Weapons) also recorded the looked-up player's items as your drops and postmaster
- Now (core.js `signOut` / `putAwayAccount` / `historyVisible`, stream.js `mine()`):
  - Sign out puts the account's saved results (`ACCOUNT_KEYS`: stream history, known items, verdicts, summaries, character picks) into IndexedDB `acctStash:<owner>` and only then removes them and `acctOwner` from localStorage (a failed save removes nothing)
  - The panel and the unseen count show nothing personal while signed out ("Sign in to see your activity...") and while the token's Bungie id doesn't match the saved owner ("Loading your account..."), at once in this tab and through the `storage` event in other tabs
  - The history comes back only when `myAccount()` resolves that same owner (`switchOwner` restores its stash); another account gets its own history
  - `trackDrops` records nothing (drops, dismantles, postmaster) unless the history belongs to the signed-in account, so signed-out lookups and answers that arrive after a sign out are never written
- Results (local, Windows): 55 page tests pass (54 on the full run, then `e2e_pin.py` updated the same way as `e2e_stream.py` and passing), node suites tower 86, engine 42, intel 37, worker 12. CI for this commit: see PR #54
- Tests: new `tests/e2e_stream_privacy.py` (18 checks: A's drop shown, owner set, second tab, sign out hides at once with no badge, cross-tab sign out hides history and cards, nothing personal left in localStorage, A's stash holds it, signed-out read records nothing, B never sees A's history, token and owner mismatch hidden until confirmed, A gets its own history back, B's put away, late answer after sign out not drawn, not stashed, not written). `tests/e2e_stream.py` updated: a signed-out name lookup now records nothing and shows the sign-in note; the postmaster drop is found by a second signed-in read

## Characters page inventory (Task 02A addition, owner request Nov 28)
### Root causes (from the code, matched against the owner's production screenshots)
- All + vault had no Consumables / Modifications: two separate render paths. One character called `inventoryHtml()`; `renderAll()` only drew the currency and capacity strip and never the inventory grids
- Vault "1048 items" vs capacity "1,049/1,300": different counting rules. The capacity bar counts slots (every stack in the vault bucket, what Bungie's capacity counts); the tab and column header counted `state.vault`, which is instanced items only, from every profile bucket. One non-instanced stack in the vault (a shader or material stack) explains the off by one
- The two views could also mix reads: characters were swapped in before the capacity and inventory reads finished, so a mode switch in that window drew new characters with the old capacity
### Done
- [x] One shared account inventory block (`acctInvHtml`) in both modes: currencies and capacity once, account wide buckets (consumables, materials, mods) once, character buckets (engrams) only for the characters in view; collapsible (localStorage `charInvOpen`) with an inventory filter. All characters / Warlock + vault / Hunter + vault / Titan + vault keep the account wide part and filter the character part
- [x] One counting rule (core.js `readSpace` / `spaceHtml` / `vaultSlots`, now shared by Vault and Characters instead of two copies): slots = stacks in a bucket. Vault tab and column say "1,049/1,300 slots"; character columns say "N gear items"; the vault column also says how many gear items it shows
- [x] One snapshot per read: space, inventory and stat names are read first, then characters, vault, inventory and counts are swapped in together
- [x] After a move, equip or pull that worked: one silent re-read 2.5 s later (`refreshSoon`), so vault counts, capacity and the other characters match Bungie. Lock does not re-read
- [x] States: failed refresh keeps the last read with a note and Retry (`.cstale`); a profile without vault or character inventories is labelled partial; sign out clears the page
- [x] Labels (GOD, TRASH, KEEP...) stay on the same item instance across modes
- Tests: `tests/e2e_char_inv.py`: each character in One character (class, account inventory once, own engrams, own postmaster count), no request when switching characters, modes or scopes, vault slots equal the capacity bar, currency, inventory filter, labels across modes, All / each character + vault (one block, consumables and mods once, engrams in view only, columns, slots), collapse saved, one re-read after a move, stale and Retry, partial answer, mobile without page side scroll, sign out clears. Screenshots `char_inv_one/all_desktop/mobile.png`, before: `char_inv_before_*.png`
- Not changed: drag and drop, equip, lock, confirmations, the labels themselves, weapon scoring (02B / 02C)

## Task 02A: required application-wide CSS cleanup (done)
- [x] `character.html`, `shaders.html`, `vault.html`: the `:root{` variables rule is closed and every page rule carries an explicit `:root ` prefix (same specificity against theme.css as the old nesting gave). Same script as tower.html in #53
- [x] Computed style diff: during the real page tests, at each screenshot the page's stylesheet was swapped back to the old one in the same DOM and every element's full computed style (plus ::before / ::after and the box) compared, at the test's width, 1920, 1200 and 390 px, with the Activity and Postmaster panels and every drawer open. 66 states, 35,515 element snapshots: **0 differences**. Sensitivity check: the same comparison against "closed without the prefix" finds 3,254 differences on one Characters state

## Task 02B: scoring, mechanics, roll quality and inventory protection (same branch, PR #54) — milestone complete (fixtures and public lists)
Design and rules: `docs/weapon-evaluation.md`. Fixture tests only; no live session.

### Audit (before changes)
- Roll engine v2 already had: curator consensus per recommendation, 11 activity profiles, mechanics tags (`mech-2026.11.1`), 5 versioned synergy rules, perk pool validation (detail view), confidence from curators, Review instead of Dismantle on thin data, basic protections. Kept as is; the legacy engine stays the fallback
- Root causes of inconsistent verdicts on the Weapons page: v2 results were squeezed into the old four keys (v2 "keep" without a god flag became CLOSE, "review" became Unrated, "dismantle" became Trash), and the labels flipped to "Dismantle?" in v2 mode; the legacy score added the Aegis tier (weapon meta) into the roll score; duplicates were grouped by weapon name (reissues mixed) and ranked by one number; weapon stats were never used; protection and verdict were one field
- Other pages (Vault, Characters, Activity, roll popup) only read `verdicts:weapons`, so they inherit whatever the Weapons page decides: one evaluation saved by instance id is the right place to unify (02C does the page UI)

### Done
- [x] `weaponeval.js` (`eval-1.0.0`): result schema per instance (definition, instance, selected roll, best selectable roll, best possible roll, alternatives, missing perks, perks to select with socket index and plug hash for PR 3, meta standing, roll quality, PvE and PvP grades, every activity, confidence with reasons, protection, recommendation type, sources, freshness, engine / mechanics / rules / weights / stats / data versions)
- [x] Six verdicts with written evidence rules (GOD ROLL selected vs achievable, KEEP, CLOSE ROLL, REVIEW, TRASH, NOT RATED); missing data never Trash; PvP value blocks Trash from weak PvE; low confidence goes to Review; one curator is not enough for GOD ROLL
- [x] Weighted dimensions (`weights-2026.11.1`, the brief's starting targets), documented fallback (left out and reweighted, never invented or penalized, listed, confidence lowered); mechanics alone never better than Review
- [x] Stat intelligence (`stats-2026.11.1`): priorities per weapon type and mode on the copy's configured stats; no TTK / DPS numbers (no verified formulas)
- [x] Meta strength apart from roll quality (Aegis never in the score, explained when they differ)
- [x] Protection apart from the verdict, Cleanup candidate stricter than Trash and always manual
- [x] Duplicates by exact hash: best copy per activity, valuable alternatives, identical redundant copies, protected copies
- [x] Personal preferences `rollPrefs` (account key, put away per Destiny account): preferred activities, favorites, protect, overrides stored
- [x] Cache keyed by instance, perks, selection, stats, protection facts, preferences, pool, versions, data set; bounded
- [x] Weapons page: verdict from the unified result (keys god, keep, close, review, trash, unrated = Not rated, exotic), chips for all, "Dismantle?" gone, copies counted per hash, duplicate roles on cards, DIM export tags only potentially redundant copies as weaker duplicates, compact result saved for every page, detail view "Why this roll?" summary (grades, rolls, standing, protection, cleanup, confidence, versions) above the curator detail
- [x] Shared verdict tokens and badge (`--v-*`, `.vbadge`); `savedLabel` and the Characters page map keep / review / Not rated
- [x] Tests: new `tests/eval_tests.js` (85 checks: schema, god selected / achievable with sockets, keep / close / review / not rated, trash evidence, cleanup and protection, PvP keeps a weak PvE weapon, meta never in the score, stats per type and unavailable, weights, cache invalidation, preferences, duplicates, exotic, compact copy, badge text), new `tests/e2e_eval.py` (node suite plus the Weapons page: saved unified result per copy, page verdict = unified verdict, card badge words, protection saved apart, no "Dismantle?", six chips, other pages read the same label, Why this roll? summary)

- Results (local, Windows): 56 page tests pass, node suites tower 86, engine 42, intel 37, eval 85, worker 12. CI runs on push

### Completed after checkpoint 1
- [x] Calibrated on the real public lists (`tests/bench/calibrate.js`, `tests/bench/calibration.md`): 828 weapons, 17 types, 3312 synthetic copies. Curated top rolls 98% GOD, one-trait swaps 77% CLOSE / 23% KEEP, owned-not-selected 98% GOD achievable, off-list 64% REVIEW / 36% TRASH, 0% off-list GOD, 0% curated TRASH. Changes: trait-less recommendations count 30%, KEEP needs consensus 0.6, trait based CLOSE against every recommendation, Trash evidence (one strong mode, every rated mode weak, single-curator mode lowers confidence)
- [x] Two-curator GOD rule checked: 25% of curated rolls rest on one curator, 23% of weapons have one curator in their main mode. The only curator who rated a weapon is now enough for GOD (low confidence, explained); when several rated it and one picks the roll, KEEP
- [x] Saved loadouts: Weapons page requests component 206, exact instance ids protected; unknown (component missing / private) is flagged and blocks cleanup candidacy
- [x] Preferences: Protect this copy and Favorite on an owned copy's detail view, Activity to show first in Settings, all per account (`rollPrefs`); verdict and score unchanged; override presentation requirements documented for 02C
- [x] Trash, protection and cleanup stay three fields (tested); the evaluator sends no request and no item action (static check); the toggles send no Bungie action (page test)
- [x] CI: `tests.yml` runs `run_all.py`, which runs `e2e_eval.py`, which runs `node tests/eval_tests.js` (same path as the engine suite)
- Tests: `tests/eval_tests.js` 100 checks, `tests/e2e_eval.py` 22 checks
- Results (local, Windows): 56 page tests pass, node suites tower 86, engine 42, intel 37, eval 100, worker 12. CI runs on push

### Limitations
- Bench perk names come from the lists' comments (278 of 565 named, no API key used), so mechanics and stats dimensions are partly unavailable in the calibration; the app names every perk from the manifest
- No weapon in the current lists has PvP-only coverage: that path is covered by fixtures only
- Synthetic copies (no real inventory); no live authenticated session was run, so loadout reading is tested on fixture profiles only
- Every other surface (Vault, Characters, Postmaster, popovers, Lookup, DIM) showing the unified badge and filters: 02C

## Task 02C: unified badges, search, filters and public lookup (same branch, PR #54) — checkpoint
Design and behavior: `docs/weapon-labels-filters.md`. Fixture tests only; no live session.

### Root causes (from the code, matching the owner's reports)
- Vault "trash" found about 105 weapons without Trash badges: the Vault search matched the PvE / PvP split text (rating.js per mode calls "Trash in both", "Keep for PvE"), not the verdict, and Vault rows showed no verdict badge at all
- Two meanings of Trash and Keep: per mode calls Keep / Maybe / Trash next to the weapon verdict, plus "Weak in both modes. Safe to dismantle."
- Grades from another scorer: PvE / PvP bars used the v2 split score, the verdict the unified evaluation
- Verdict chips hard coded on My Weapons only; every page had its own search words; DIM suggested junk for any unprotected Trash (low confidence included); the duplicate chip used one overall rank
- Truncated names: the card header gave the long verdict badge priority over the name and type

### Done
- [x] `weaponview.js` (`view-1.0.0`): one record, one search (aliases, compound terms, Trash = Dismantle, cleanup separate), one filter set (verdict, rarity, lock, inventory flags, activity, recommendation, type, element, tier, location, character; OR inside, AND across), facet counts over the whole scope, active filter pills and Clear filters, filters kept for the session
- [x] My Weapons: shared filter bar and search, badge row on every card (grades, Selected / Select perks, low confidence, protected, loadout, cleanup or manual review, your call), readable names, duplicate chip by role, PvE / PvP bars on the unified score (cards and live detail), Your call control
- [x] Vault: verdict badge row on every weapon row, the shared filter bar and search (Trash count over all weapons, not the first 200), names wrap instead of being cut
- [x] Characters: tiles, item card and search from the same record; Postmaster panel and Activity stream through `savedLabel`; roll popup starts with the shared summary
- [x] Detail view (`whyHtml`): your call, low confidence warning (Trash: not enough to dismantle on), saved loadout status line; public preview shows Theoretical rolls only
- [x] rating.js per mode words Strong / Fair / Weak; "safe to dismantle" removed
- [x] DIM: Keep tag, junk only for cleanup candidates, trash search = cleanup candidates, weaker duplicates by role, notes with the same words
- [x] Public Lookup filters: rarity, slot, adept, activity (data the page has); element, ammo, source, craftable shown disabled and labelled not available; filters work without typing
- [x] Home counts include Keep and Review
- [x] Tests: `tests/view_tests.js` (41) via `tests/e2e_view.py`, `tests/e2e_parity.py` (cross-page parity, 450 weapon Vault, Lookup boundaries, screenshots); `tests/e2e_eval.py` updated for the new bar

- Results (local, Windows): 58 page tests pass, node suites tower 86, engine 42, intel 37, eval 100, view 41, worker 12. Screenshots (fixtures): `docs/screenshots/02c/` (My Weapons, Vault desktop and mobile, Lookup, detail)

### 02C acceptance additions (owner, Nov 29)
- [x] DIM Export is its own read only view (`#dim`, sidebar entry) using the shared evaluation; the big panel left My Weapons (IDs kept); compact Export to DIM and Bulk actions beside the filters; every bulk lock asks first
- [x] No automatic unlocking: a tag (junk included) never unlocks; the tag lock option moved from DIM Export to Bulk actions, is off unless turned on and asks first; bulk unlock asks and skips favorites, equipped, saved loadout and protected copies
- [x] Tested: CSV export, DIM searches, recommended tags and the DIM Export view call no Bungie inventory endpoint
- [x] Verdict vs roll score vs grades explained when they differ (`ratingNote`, cards, popup, detail, tooltip; invariant tested)
- [x] Filter counts follow the scope and combined filters (Vault: Locked + Tier 5 + Trash count = rows shown); More filters stays open while used
- [x] Mobile: filter rows wrap, notices are a slim bottom bar that hides on the next tap
- [x] Images: real manifest icons verified on the live public Lookup (24 of 24 loaded); shared placeholder for any failed Bungie image (tested)
- Results after the additions (local, Windows): 58 page tests pass, node suites tower 86, engine 42, intel 37, eval 102, view 41, worker 12. Screenshots refreshed in `docs/screenshots/02c/` (incl. DIM Export desktop and mobile)
- CI fixes: the closed Bulk actions menu was still laid out (Chromium keeps closed details content in layout), so its buttons counted as controls near the screen edge in e2e_pin_layout on Linux; a closed menu is now not displayed. e2e_account waited fixed times for cross-tab switches; it now waits for the result, and when headless Chromium on CI does not deliver the storage event between file:// pages it dispatches the same event itself (prints a note; the app's own handler still runs)
- Tests updated for the moved DIM controls: e2e_dim, e2e_lock, e2e_tags, e2e_detail, e2e_notes, e2e_retry (controls driven directly, bulk lock confirmation accepted)

### Limitations
- Element comes from the instance (component 300) on My Weapons and is saved for other pages; Lookup can't filter by element, ammo, source or craftable (not in the lite manifest the page keeps)
- No dungeon profile exists in the curated data: the Dungeons chip is disabled and labelled
- Vendors, Xûr and Tower keep their own purchase / pick words: their stock is not an owned copy
- The parity test's fixture weapon has no slot bucket, so the Characters tile check reads the page's labeler directly
- Fixture data only; no live authenticated session was run

## Task 02D: authorized data, sync, benchmarking and final integration (same branch, PR #54) — milestone complete (fixtures and public data)
Full report: `docs/release-pr2.md` (summary, root causes, architecture, rules, sources and licensing, Clarity status, sync, benchmark, tests, performance, security, cost, limitations, files, deployment and rollback, acceptance matrix, live validation checklist).

### Audit
- Sync pipeline already had: 6 h schedule, manual run, concurrency, ETag / If-Modified-Since, checksums, versioned snapshots, history, fingerprint reuse, last good copy per source, rejection of HTML / undersized / shrunken (>40%) / jumped lists, refusal to publish when weapons or picks halve, read-back before the pointer moves, rollback and pin, stale after 72 h, Clarity off by licence (37 tests)
- Gaps found: no per source error history, no explicit authorization status or category, and the browser replaced its cached wishlists and published data with whatever it downloaded

### Done
- [x] Registry: `category`, `authorization` (authorized / permission-required), `modes` per source; godroll.tv and light.gg listed as permission required and off; a permission-required source is never downloaded even if enabled; per source error history (last 10)
- [x] Browser last-known-good: wishlist downloads that are empty, a web page or >40% shorter keep the cached copy; a published snapshot whose weapons or picks halved is not used; the dashboard says so
- [x] Settings → Roll Intelligence: status word per source (Healthy, Updating, Stale, Failed, Permission required, Disabled) and an overall status
- [x] Stale verdicts: a perk or mod change in the app marks that copy's saved verdict out of date ("Rescan to update", never a cleanup candidate) until My Weapons rates it again; also when rated by an older evaluator or more than 7 days ago
- [x] Unknown protection blocks bulk unlocking (loadout use unknown or not rated); Armor Triage reads saved loadouts (component 206) and refuses bulk unlock without them; only your own favorite tag counts (a bug: the suggested tag kept god rolls locked)
- [x] Legacy settings: a saved `tagLockSync` alone never enables locking on tag Apply (needs the new confirmation, `tagLockSyncOk`)
- [x] DIM Export read only (tested), CSV cells that look like formulas neutralised
- [x] Cross-tab tests on a real http origin (`tests/localserver.py`): e2e_account and e2e_stream_privacy use the browser's own storage events; the manual dispatch fallback is gone
- [x] Benchmark: 73 weapons, 18 types, 292 copies, legacy vs unified (`tests/bench/benchmark.md`); speed for 1500 copies
- [x] Full diff review: no new action endpoints, no new hosts, escaped external text, obsolete DIM drawer code removed from shell.js
- Results (local, Windows): 58 page tests pass, node suites tower 86, engine 42, intel 41, eval 102, view 44, worker 12. CI result in the PR
- Found while testing: an optional list that downloads empty with no earlier copy must count as 0 rolls with a warning, not stop the scan (the fixtures serve empty Aegis / Monument lists)
- Tests: intel_tests 41 (+4), view_tests 44 (+3), e2e_intel (status words, shrunken snapshot), e2e_parity (unknown loadout unlock, legacy setting, shrunken wishlist, stale verdict)

## PR 2: Roll Intelligence v2 gaps (after PR 1 is merged)
Stat dimensions, meta tier vs roll quality, recommendation types, activity filters, clan favorites, equipped / loadout / niche protection, Clarity adapter behind a disabled flag (partnership email already drafted), benchmarks.

## PR 3: Apply God Perks for This Weapon (`feature/apply-god-perks`, from main d4497fa) — milestone complete (fixtures and mocks)
Design, API contract, rules and limitations: `docs/apply-god-perks.md`. Draft PR only; no merge, no deploy, no live inventory write.
- [x] Audit: card `Apply perks`, `#bulkApply` and `#dApply` wrote directly (no confirmation, no re-read, success = HTTP success) and pulled vault copies to a character first. All three now open one checked flow; bulk perk changes removed (one weapon at a time); no automatic pull
- [x] Bungie contract checked against the official docs (InsertSocketPlugFree, MoveEquipDestinyItems scope already in use, free and reversible only, orbit / social / offline; item read with 300,305,307,310; plug definition material requirement fields)
- [x] `applyplan.js`: targets per activity (best and alternative selectable rolls, confidence), plan per perk socket, eligibility (perk column, enabled, canInsert, free, not enhancement / crafting / mod / masterwork, reversible), account and copy checks, serialized executor with read back, stale refusal, stop on failure / mismatch / unexpected change / account change, restore and retry plans, panel text
- [x] Detail view panel: activity and roll pickers, before / after per perk, requirements, confidence, Review (read only), explicit confirmation naming the copy, Apply, report with manual fallback, Retry, Restore; duplicate clicks ignored; preferences, tags, notes, locks untouched; stale verdict mark and roll popup cache cleared after a change
- [x] Tests: `tests/apply_tests.js` (76 checks) and `tests/e2e_apply.py` (page: public Lookup, preview without calls, review read only, double click = one serialized run, exact socket / plug / character, read back, already optimal, restore, stale, other account, partial failure and retry, read back mismatch, unavailable plug, rate limit, network error, vault copy, bulk refusal, mobile, signed out, no other item action)
- [x] Follow up (owner, Nov 29): local sign-in is blocked (the Bungie app redirects to the production site), so validation moves to production behind an opt-in setting, off by default (`applyPerks`, Settings, General); every path and the write call check it
- [x] Scoring explanation discrepancy from the screenshots fixed (weaponeval.js keeps the curated pick's own score; see docs/apply-god-perks.md)
- Results after the follow up (local, Windows): 59 page tests pass with no retries, node suites tower 86, engine 42, intel 41, eval 102, view 44, apply 80, worker 12
- [x] Local dev server: no longer stops on a HEAD request; service worker fetches versioned files network first on an unstamped local copy (deployed builds unchanged)
- [ ] Owner: live test on a chosen weapon in orbit, with approval (not done: no authorized live session)
- Results (local, Windows, Nov 29): 59 page tests pass with no retries (incl. new e2e_apply), node suites tower 86, engine 42, intel 41, eval 102, view 44, apply 76, worker 12. Found while testing: a copy object without perk sets (hand-built in e2e_detail3) broke the panel; it now skips copies not read from the signed-in account before computing targets. CI: see the PR. Screenshots (fixtures): `docs/screenshots/pr3/`


## Task 03A: perk application speed and every owned weapon surface (`fix/perk-application-performance`, from main 258a609) — milestone complete (fixtures and mocks)
Design, root causes, measurements, route matrix and limitations: `docs/apply-god-perks.md` (Task 03A section). Draft PR only; no merge, no deploy, no live inventory write.
- [x] Measured first (`tests/perf_perk.py`, mocked reads 250 ms, changes 800 ms, 400 weapons): Apply 2 changes 3432 ms (app 1055: a fixed 600 ms sleep, a read back after every change, every weapon re-rated after); single perk click 1112 ms (a full item read after the change, no timeout, no stages, one global lock)
- [x] After: Apply 2 changes 2407 ms (2 changes + 1 read), single perk click 864 ms (1 change, no read), re-rating one copy 39 ms instead of every weapon; Bungie's answer to the change confirms it when it shows the perk on this copy, else the copy is read as before
- [x] Stages (Validating, Applying, Verifying with Bungie, Applied / Failed / Unconfirmed), click acknowledged at once, one lock per copy, 15 s / 20 s bounds, a timeout is Unconfirmed and read again before anything else
- [x] One shared panel (`perkpanel.js`) for My Weapons and every roll card (Vault, Characters, All + vault, Postmaster, Activity), with explanations instead of silence, explicit Move buttons for vault / Postmaster copies, Full weapon details link
- [x] Single perk buttons through the same checks and the same opt-in setting; mods kept separate with their own safeguards (own copy, account, material cost confirmation, bounded wait, confirmed by Bungie)
- [x] Targeted re-evaluation after a verified change on every page (`rerateOne`, `PerkPanel.reEvaluate`, shared `WeaponEval.entry`), duplicate ranks re-ordered, other pages redraw (`d2rc:verdicts`)
- [x] Characters item card: one evaluation section for weapons (it was shown twice)
- [x] Found while testing: scrolling inside the roll card closed it; a card redraw dropped an open panel and the perk result
- [x] Merged (PR #56, be7151f) and deployed; production deployment approved by the owner (Nov 29)
- [x] Owner live tested in production (Nov 29): one intermittent issue reported, below
- [ ] **Open, deferred (investigate only if it recurs)**: intermittent issue on Yeartide Apex. Switching Feeding Frenzy to Heal Clip hit Bungie's rate limit; the read back afterwards reported Heal Clip selected, but the perk icons shown looked inconsistent with it. Picking another recommended roll from the dropdown then worked. Not reproduced with fixtures. Likely places to look if it comes back: the card redraw after a throttled change (the answer vs the read back that follows), and whether the perk icons are drawn from the same read as the status line. Details: docs/apply-god-perks.md (Known issues)
- Task 03B (Tower Director parity): its own PR from main be7151f (`fix/tower-notification-accuracy`)

## Task 03B: Tower notification accuracy and Director parity (`fix/tower-notification-accuracy`, from main be7151f) — milestone complete (fixtures)
Root causes, tiers, API evidence, calibration and map: `docs/tower-intelligence.md` (Task 03B section). Draft PR only; no merge, no deploy.
- [x] Root causes: Rahool amber came from the app's own "currency held but blocked" rule drawn as a pulsing glow; affordable exchanges counted as game notifications; rank rewards never read from character progressions (202); rank at cap only a diagnostics note; idle said "nothing to do"; a disabled registry Xûr screen made him away even with his live screen enabled; a read stayed fresh across a daily reset
- [x] Independent classifications per vendor (availability, claimable rewards, engrams, reputation, exchanges, purchasable, blocked, new stock, quests, Director tier, advisories, data) in the engine and the diagnostics
- [x] Director tiers: confirmed (green pulse), inferred (cyan pulse, labelled, with confidence: new stock, NexusAttention, engrams, rank at cap), app advisory (static badge, never a glow), none ("No notification signal from Bungie"), insufficient evidence (Xûr present without a signal: neutral, never animated), unknown, away; stale after a daily reset
- [x] Lifecycle (owner follow-up): every read recalculated; reward claimed, rank reset, engrams decrypted, free item claimed clear the pulse; multiple reasons keep it until the last clears; transitions shown in the activity panel; answers minted before the one shown are dropped (no stale restore)
- [x] Profile component 202 read on the Tower page (rank rewards per character)
- [x] Calibration: Pulsing / Not pulsing, classification vs rendering vs unknown, Bungie fields, missing components, confidence and inference, character and read time; sanitized export
- [x] Map: Annex landing zone and label added; Drifter and Ada-1 moved to the Annex and Hawthorne confirmed by glyph (fit on six vendors, residual under 0.2 %); unidentified glyphs not placed
- [x] Tests: tower_tests 115 (15 new 03B fixtures + 14 lifecycle transitions), e2e_tower (claim → cleared together on pins, list, filters and count; older answer dropped; new reward starts), e2e_tower_states, e2e_tower_motion updated to the new rules (advisory never pulses)
- [ ] Owner: same character, same moment calibration report to confirm or drop the inferred rules (rank at cap, engrams) and to see what explains Xûr's pulse

## PR 4: Autonomous Operations (`feature/autonomous-operations`, from main 7647b71) — milestone complete (fixtures, mocks and read only live probes)
Design, checks, alerting, secrets, costs, deployment and rollback: `docs/operations.md`; what to do per alert: `docs/operations-runbook.md`. Draft PR only; no merge, no deploy, no secret change, no live inventory write.
Requirement added by the owner (Nov 29, after the Yeartide Apex report): **Bungie API rate-limit and latency monitoring** (done, below).
Discord channels: `#d2-roll-check` (public, webhook "D2 Roll Intelligence", secret `DISCORD_UPDATES_WEBHOOK_URL`) and `#d2-system-health` (private, "D2 Operations", `DISCORD_HEALTH_WEBHOOK_URL`). Secret names verified from the workflows, values never read.

### Audit (before changes)
- Existing: sync every 6 h with retries, last good copies, publish gates, rollback, `intel-sync` issue; worker keepalive cron for the sync (optional, deployment unknown); Discord webhook test only (no alerts sent anywhere); no health checks for Bungie, Pages, deploys, config or the browser; Settings had an Operations placeholder.
- **Six hourly sync investigation (Nov 29, GitHub run history):** the workflow landed at 01:47 UTC. Of the slots since (06:17, 12:17, 18:17 UTC) only one scheduled run happened, at 15:39 (3 h 22 min late); 06:17 and 18:17 never started (checked 20:45 UTC). All manual and PR runs succeeded. Cause: GitHub's best effort scheduler (late and dropped runs), not the sync code. Fix: the monitor detects no success for 9 h and starts a catch-up run (once per 6 h, not while one runs); the worker cron also re-enables both workflows; the dashboard flags an old health check.

### Done
- [x] `tools/ops/ops.js` engine: 16 component checks, five statuses, origin (outside service / this app / configuration / Bungie change), probable cause labelled when uncertain, checks not performed carry their last result
- [x] Incident lifecycle: confirmation (2 checks), dedupe per component, 24 h cooldown, immediate re-alert when worse, recovery notices only for alerted incidents, unsent alerts retried
- [x] Safe recovery: catch-up sync, re-enable a paused schedule, redeploy main when the site serves older data; cooldowns; history kept
- [x] Discord: `#d2-system-health` alerts with every required field (batched, size limits, no mentions); `#d2-roll-check` new weapons (once a day at most, only with news) and weekly summaries after the Tuesday reset
- [x] Maintenance reports and sanitized Claude Code prompts (dashboard buttons, issue bodies)
- [x] GitHub issues: fingerprint dedupe, labels, one comment a day, closed on recovery, no duplicate of `intel-sync`
- [x] Change classification (automatically supported / requires validation / requires admin review); weapons touched by an open sandbox review get `mr: 1` and are never cleanup candidates (`Sandbox change waiting for review`)
- [x] Sync self-healing: corrupted cache re-download, incomplete download detection, optional source pause 24 h and restore, snapshot validation and plain text gate, engine suites gate publishing (`--hold`), `voltron` marked required
- [x] `ops-monitor.yml`: health 6 h, integrity daily (checksum, unit suites, live smoke, secret scan), weekly; diagnostics and report modes; `ops-data` branch (bounded)
- [x] Browser telemetry (core.js `opsTelemetry`): per endpoint class latency, throttles (ErrorCode / ThrottleSeconds), retries, errors, timeouts; perk runs by outcome (applied, failed, partial, unconfirmed, mismatch, throttled); no ids, tokens or payloads; per account (ACCOUNT_KEYS)
- [x] Yeartide Apex KI-03A-1 monitoring: runs tagged; after a throttled change one confirming read 2.5 s later; on disagreement the card is redrawn from Bungie's read, the verdict marked out of date, the column and a notice say so; counted as "differs"
- [x] Worker `/ops/report` (admin checked, whitelisted numbers) and keepalive for both workflows
- [x] Operations dashboard (Settings, Administration, admin only): overall, versions, last / next sync, components, maintenance queue with prompts, incidents, resolved, recovery history, Destiny 2 changes, Actions runs, this browser's Bungie answers and perk results, KI-03A-1 watch
- [x] Security maintenance: Dependabot (Actions), every action pinned to a commit SHA, secret scan on PRs and daily, weekly scheduled page tests on main
- [x] Docs: operations.md (16 sections), operations-runbook.md, CLAUDE.md, worker README, apply-god-perks Known issues

### Tests and results
- Node (first PR 4 commit): ops 82, worker 21 (+9), intel 41, engine 42, eval 102, apply 103, view 44, tower 115 (the first report said apply 76: that was a stale PR 3 figure copied by mistake; the suite ran 103 on main and on this branch)
- Page: `e2e_ops.py` (new) plus the full suite: see the PR for the final run
- Live, read only: production smoke (10 pages, Bungie mocked to maintenance, 0 script errors); `run.js` dry run against the real GitHub API, site and intel-data (integrity mode, notify off, no writes): all components Operational except Bungie checks (no API key locally) and configuration (secrets not available locally)
- Not live verified: Discord posts, issue creation, recovery dispatch, worker `/ops/report` (all faked in tests; first real run after merge)

### Final security, safety and release review (Nov 29, same branch, PR #58)
- CI on the first push: Operations monitor, Page tests, Roll intelligence sync all passed (sync dry run: real manifest and lists, "No change in validated data, nothing published"; monitor dry run: Operational, notify off)
- Apply count discrepancy: not a regression. `tests/apply_tests.js` is unchanged from origin/main (103 checks both). The diff against main adds test lines only (e2e_ops.py, ops_tests.js, worker_tests.mjs); no test or safeguard removed. Every suite on main has the same count or more here
- Fixed: deploy recovery now redeploys only the revision already live (main HEAD == last successful Deploy site commit), pinned with a new optional pages.yml input `expected_sha` (refuses any ref but main and any other commit), re-read just before dispatch, never while a deploy runs; the sync's post-publish deploy follows the same rule
- Fixed: recovery loops capped (at most 2 per kind in 24 h, then it stops and opens an issue); GitHub writes (dispatch, enable, issues) never retried
- Fixed: incidents resolve only on a performed, healthy check (aged out browser report, Bungie not answering, no review file or a missing check no longer resolve anything)
- Fixed: PR runs are separate read only jobs (`monitor (dry run)`, `sync (dry run)`), production jobs never run on PRs, the monitor dry run gets no Discord secrets (only "is it set" flags), top level `permissions: {}`
- Fixed: worker auth answers 401 for missing, malformed, expired or revoked tokens (Bungie 200 + ErrorCode 99 included), 403 for non admins, 413 before reading oversized bodies, 429 within 10 minutes of the last report
- Fixed: `bungieAction` waits at least Bungie's `ThrottleSeconds` / `Retry-After` and does not retry when asked for more than 10 s; the KI-03A-1 recheck waits for it too (2.5 to 10 s), stays one read and never writes; perk runs record Bungie time vs app time
- Verified (no change needed): telemetry and reports hold no tokens, ids, keys, webhooks or payloads; `opsTelemetry` is per account; webhooks only in GitHub secrets; actions pinned to the commits behind their tags (read from the GitHub API); inputs via env with strict patterns; exact instance checks of PR #56 unchanged (applyplan.js not modified)
- Tests after the review: ops 95 (+13), worker 28 (+7), e2e_ops (+throttle, single recheck read, timing, account isolation); page suite 61 of 61, no retries; node engine 42, intel 41, eval 102, apply 103, view 44, tower 115; secret scan 0 findings

### Owner actions (not done here)
- [ ] Approve and merge; then Actions, Operations monitor, Run workflow (diagnostics) once
- [ ] Optional: redeploy the worker for `/ops/report` and the second keepalive
- [ ] Optional: turn on GitHub secret scanning, push protection and Dependabot alerts (currently off; free for public repos)

## Task 03C: Tower live notification accuracy and engine corrections (`fix/tower-live-notification-parity`, from main 76b2841) — milestone complete (fixtures and live manifest)
Details: `docs/tower-intelligence.md` (Task 03C). Draft PR only; no merge, no deploy, no worker deploy, no purchase or claim.
- [x] Live manifest audit (public, no account data): rank tracks define no `rewardItems`; rank rewards are sale items in `category.rank_rewards_seasonal` (Zavala, Xûr and the other rank vendors); vendor `factionHash` → faction `progressionHash`; faction `vendors` lists a vendor's own screens; missing `DestinyVendorItemState` bits added
- [x] Eight engine defects fixed: track lookup without `progressionHash` (manifest faction, 202 factions), explicit null handling for rank and cap, one blocked evaluation for RewardAvailable, RewardAvailable / Free with Owned or Complete ignored, grouping by manifest faction first plus disabled and partial sub screens, Xûr text without an unproven cause, incomplete reads never clear (confirmed vs not per cleared reason), `acceptRead` with account, character, request and timestamp guards
- [x] New general signals: claimable Rank Rewards item = confirmed; free claimable reward track item = inferred
- [x] Diagnostics v2 (no balances, rank track and source, category ids, apiPurchasable, timestamps, observations) and before / after export (`#twDiagBefore`, `#twDiagAfter`, `TI.diagnosticsDiff`)
- [x] Tests: tower_tests.js 150 (+35, section 16 reproduces each defect), e2e_tower.py checks the page wiring (faction defs, category ids, v2 export, before / after)
- [ ] Owner: one before and after report from the game (Zavala rank reward claim) to confirm the Rank Rewards signal live
- Results (local, Windows): node tower 150, engine 42, intel 41, eval 102, apply 103, view 44, ops 95, worker 28; page suite 61 of 61 (incl. e2e_ops), no failures. CI: see the PR

## Task 03D: Vault inventory intelligence and filter parity (`fix/vault-inventory-parity`, from main 1bc3521)
Details and root causes: `docs/vault-inventory-parity.md`. Draft PR only; no merge, no deploy, no worker deploy, no Prompt 05.
- [x] Riptide tier: My Weapons read the tier from socket plug names (last `Tier N` match) instead of the instance `gearTier` every header uses; fixed, and saved tier reasons follow the live tier (out of date when it changed)
- [x] Riptide God Roll + "needs another copy": rolls were computed for a different activity than the verdict, and a better optional pick was reported as required; `eval-1.1.0` fixes both (Optional upgrade)
- [x] Armor Triage results on the Vault, Characters and roll cards through `armorview.js` (no second scoring engine); richer per instance save with owner stamp; signed-out lookups no longer write it
- [x] Context filters: weapon bar for Weapons, armor bar for Armor; sorts and search examples follow What
- [x] Every item reachable past 200 (scroll loading, Show more, Show all); counts and search over everything
- [x] Location: saved loadouts (206) on the Vault, postmaster flag after Pull, class restricted Pull, numbered same class characters, exact instance + hash + account checks
- [x] Tests: new e2e_vault_parity.py, eval section 14, view Task 03D section, e2e_account owner check; before / after screenshots `docs/screenshots/03d_*`
- [ ] Owner: open My Weapons and Armor triage once after deploy so saved results are rewritten by the new versions (older ones show Rescan to update until then)

## Task 05A: Native Loadout Manager (`feature/loadout-manager`, from main 83f8f5f) — milestone complete (fixtures)
Design, model, storage, protection and routes: `docs/loadout-model.md`. Draft PR A only; no merge, no deploy, no 05B to 05F.
- [x] Audit: profile components, manifest caches, account resolution, Characters, PR2 loadout resolver, Armor Triage / armorview.js, eval-1.1.0 / weaponview.js, roll cards, PR3 apply engine (not used: no writes), PR4 telemetry
- [x] Versioned model `d2rc.loadout` v1 (`lo-1.0.0`): owned build vs portable template, string ids (precision loss = unresolved), inert `ext`, unavailable vs empty per part, migration, clone vs update with revision check
- [x] Account scoped IndexedDB store `loadouts:<owner>` (Web Lock, read back after writes) and protection mirror `loIds:<owner>` (gains first, loses only after a confirmed write; rebuilt on load); no cloud sync
- [x] `loadouts.html`: Build Crafting nav group (Loadouts, Armor Optimizer placeholder), character tabs + All classes, Equipped now with Bungie's own stats, In-game loadouts (206, read only: empty, partial, missing), My builds (search, sort, archive, duplicate, edit, delete with confirmation), Imported placeholder, editor draft (manual picks, undo, cancel, Save as new / Update revision, basic validation), phone stacked cards
- [x] Protection: native builds join in-game loadouts in `WeaponEval.loadoutIds` / `inLoadout` on My Weapons, Vault, Characters, Postmaster, Activity, roll cards, Armor Triage (cards, junk, CSV, trash search, bulk unlock); reason "In a saved build (D2 Roll Check)"; unreadable list = unknown
- [x] Tests: `loadout_tests.js` 65 checks, `e2e_loadouts.py`, `e2e_loadout_protect.py`; the page added to `e2e_shell`, `e2e_pin_layout`, `e2e_account` sweeps; screenshots `docs/screenshots/05a_*`
- [x] Pre-approval review (Nov 29): fixed an unreadable IndexedDB reading as "no builds" (reconcile could then empty the protection list), a save that could succeed while its protection could not be recorded, an editor draft not bound to its account, and templates copying opaque cosmetics / artifact objects as is
- [ ] Owner: review on a real account (live authenticated test not run: fixtures only)
- Not done by design: imports / exports and DIM interoperability (05B), optimizer (05C / 05D), applying builds (05E), artifact (labelled not supported), effective stat totals (labelled not calculated)

## Task 05B: Portable builds, DIM interoperability and sharing (`feature/loadout-interoperability`, from main f646db8) — merged and deployed (PR #63), live DIM validation pending
Details, compatibility matrix, pinned references and the owner checklist: `docs/loadout-interoperability.md`. Owner approved merge and deploy on Nov 30 2026 (CI green on cf0f8bc). No 05C to 05G or 06 started.
- [x] Compatibility audit at pinned revisions (DIM b14bb3ef, dim-api 8510ede5, D2ArmorPicker 74d906c4): DIM's link contract, Loadout shape, share endpoints (read public, create needs DIM auth), backup file, D2AP's outbound link; one live public dim.gg read (200, open CORS, no key)
- [x] `loadoutio.js`: safe parsing, every format in and out, mapping (exact / match / differs / reissue / missing), duplicates, DIM export, share link codec, Discord text, privacy check
- [x] Loadouts page: Import dialog (paste, files, links, DIM backups, review, rename, skip, confirmed replace), Export dialog (portable JSON, DIM link and JSON, share link, Discord), private backup, shared build viewer signed out, Imported templates section
- [x] Model additions (additive, v 1): desired plugs on owned items, subclass socket positions, stat max and legacy tiers, set bonus hash, artifact season
- [x] Tests: `interop_tests.js` 142 checks, `e2e_interop.py`; 05A's 65 loadout checks unchanged; docs, schema, examples, screenshots `docs/screenshots/05b_*`
- [x] Final review (Nov 30): fixed ids reaching portable files, share links and DIM links through kept DIM data (an id naming search query, nested ids), backup restore trusting the file's own ownership claim (now verified against the current read), and the import save / backup not pinned to one account; DIM export lists pinned items, tier assumption and item notes as not sent. interop_tests.js 155 checks
- [x] Owner approved; squash merged into main and deployed to GitHub Pages; production checked for the new build, Loadouts and the signed-out shared build viewer
- [ ] **Pending manual production validation:** live DIM round trip (docs/loadout-interoperability.md section 5: Open in DIM, own dim.gg link back in, dim-data.json, D2ArmorPicker link, share link signed out, Discord text). Owner runs it on the production site (local authenticated testing redirects there). Until then DIM compatibility is verified against DIM's source only

## Task 05C: Armor Optimizer engine (`feature/armor-optimizer-engine`, from main 58d6bed) — merged and deployed (PR #64, 6c4fe27)
Model, rules and sources, contract, algorithm and correctness argument, benchmarks: `docs/armor-optimizer.md`. Draft PR B only; no merge, no deploy, no 05D to 05G or 06.
- [x] Rules audit at pinned revisions (DIM b14bb3ef loadout builder, D2ArmorPicker 74d906c4, d2ai d8d18b0e): 0 to 200, Armor 3.0 vs legacy masterwork, energy, stat mods, artifice, tuning, exotics, set bonuses; per definition values read, never hard coded
- [x] `modrules.js` (reusable for Prompt 06): plug kinds, energy and socket fitting, exact automatic stat mods
- [x] `armoroptimizer.js` + worker: request contract v1, candidates, exact dominance pruning, branch and bound with admissible bounds, monotone ranking (priority / total / balanced, preferences, deterministic ties), readiness (ready / actionable / theoretical), explanations, closest sets, profile reader, workers with progress, cancel, account switch and per account memory cache
- [x] Tests: `optimizer_tests.js` 88 checks (37 exhaustive oracle comparisons, automatic mods vs brute force, properties, owner sample goals), `e2e_optimizer_worker.py` (workers equal the engine, page never stalls, cancel, cache); benchmark `tests/bench/optimizer_report.md` (1,500 pieces PvE goals 2.5 s one thread, 7.7 s for 1,500 pieces of one class; other scenarios under 1 s)
- [x] Compact, collapsible loadout cards (owner request from 05B production testing): collapsed by default, Expand all / Collapse all, remembered in `loOpen`, kept across refresh; `e2e_loadout_cards.py`; screenshots `docs/screenshots/05c_cards_*`
- [x] Pre-merge review (Nov 30): fixed the profile reader counting Armor 3.0 masterwork and Balanced Tuning on every stat (DIM counts them only on zero-base stats) and class dependent fragments; expansion preferences now per account (`loOpen` v 2), chevrons linked to their details (`aria-controls`); added an independent reference solver, cache invalidation, worker time limit, keyboard and no item action checks. `optimizer_tests.js` 96 checks
- [x] Owner approved; squash merged as 6c4fe27 and deployed (production build 6c4fe275 checked: Loadouts loads without errors, cards collapsed by default with full notes, DIM link round trip, protection, engine in workers; no Bungie request made)
- [ ] Owner: compare a real inventory against DIM / D2ArmorPicker once 05D gives it a page
- Not done by design: the optimizer page (05D), applying builds (05E), mod management UI (06). Not compared with DIM / D2ArmorPicker on identical inputs (they need their own apps)

## Task 05D: Build Creator and Armor Optimizer interface (`feature/build-creator-optimizer-ui`, from main 9c6fec2) — milestone complete (fixtures), draft PR
Design, data, behavior, gaps: `docs/build-creator.md`; research review and performance: `docs/armor-optimizer.md` section 9. Draft PR only; no merge, no deploy, no 05E.
- [x] Optimizer page on the 05C engine (no second engine, no engine file changed): class selector, stat priority (drag, ▲▼, Alt + arrows), min / max / ignore with range controls 0 to 200, presets with reasons, objective, strict vs soft maximums, exotic, set goals, auto stat mods, required mods, masterwork / tuning / fragment / conditional assumptions, filters, pins and exclusions, per account and class settings (`optSettings`)
- [x] Optimize / Cancel, progress, elapsed time, branches and workers; status exact vs approximate; results with difference from equipped, readiness (Ready / Needs changes / Theoretical), breakdown, energy per piece, mod placement, compare, sort, pagination; no match reasons, best attainable, closest sets labelled, suggestions applied only on request
- [x] Save as build (a new draft, exact ids, optional equipped weapons and subclass), Export, open a build or an imported template in the optimizer with its settings, explicit revision update after a confirmation; model field `optimizer` (additive v1) carried by portable exports
- [x] Build Creator: card Optimize and Compare, planned stats on cards, editor stat goals (min / max / priority), stat breakdown vs equipped, slot states, Redo, Open in optimizer
- [x] Research review of Mijago's references and the owner's Kaggle review (Armor 2.0 vs 3.0 separated, licences, no code copied, legacy rules not adopted); the slow case (demanding minimums, large single class inventory) documented with a reproducible command, the stronger bound deferred
- [x] Checked against Bungie's Monument of Triumph articles (12 archetypes, exotic Tier 5 stats and tuning, Collections rolls, exotic class items, Ghost Armorer mods): one defect fixed, Armor 3.0 energy now from Bungie's read capacity (rules `armor-rules-1.0.1`; a tierless exotic with 11 energy counted as 10), regression checks in optimizer_tests.js (96 to 101)
- [ ] Owner: one live read to see whether Bungie sends a gear tier for Armor 3.0 exotics (affects only the Tier filter)
- [x] Tests: `buildopt_tests.js` 59 checks, `e2e_build_creator.py`; `e2e_loadouts.py` placeholder check replaced. Screenshots `docs/screenshots/05d_*`
- [ ] Owner: compare a real inventory with DIM and D2ArmorPicker on the same goals (production, signed in)
- [x] Pre-merge review (Nov 30): worker lifecycle tests made deterministic (cancel while starting, while searching after a progress message, after completion; newer run replaces older; account switch; every worker's terminate counted), engine `opt-1.0.1` (an exotic asked for by name is never dropped by the Tier or archetype filter), DIM "no exotic" / "any exotic" and masterwork levels carried into the optimizer, settings sections stay open across redraws, touch and tablet checks, the 700 piece single class case added to the benchmark
- Not done by design: subclass ability / aspect / fragment picking from manifest eligibility, weapon perk and artifact editing (05H), exotic class item perk selection (05H), weapon recommendations per activity, applying builds (05E)

## Task 05E: Safe Apply Loadouts (`feature/safe-apply-loadouts`, from main 4eb1f838) — milestone complete (fixtures and mocks), draft PR
Design, capability matrix, ordering, safety, recovery, limits: `docs/apply-loadouts.md`. Draft PR only; no merge, no deploy, no 05F.
- [x] API audit against Bungie's OpenAPI spec v2.21.9: TransferItem, EquipItem, InsertSocketPlugFree used (MoveEquipDestinyItems, no new scope); EquipItems not used (ignored items make answers ambiguous); InsertSocketPlug (AWA), PullFromPostmaster and Loadouts/* never used; in-game slots left to 05G
- [x] `applyloadout.js`: per account opt-in (default off, `applyPerks` does not enable it), exact targets (templates only by your pick or the only copy you own), plan with ordering and every blocked / manual / skipped reason, readiness, executor with fresh rebuild and signature, read before and after each step, stop on anything unconfirmed, cancel, account and token guards, cross-tab Web Lock, restore as a new plan, sanitized log
- [x] Apply on saved builds, imported templates and optimizer results; optimizer results re-checked (status ready, same totals) before Apply
- [x] 05D integration fix (owner report): Optimize on a build carries id, revision, class, source and the whole build; build stats apart from equipped; results compared with the build; Show only improved builds; Compare loadout, Update loadout (revision checked, confirmed), Save as new (keeps weapons and subclass; template weapons stay definitions), Apply; required mods in `optimizer.requiredMods`
- [x] Tests: `applylo_tests.js` 66 checks, `e2e_apply_loadout.py`, `e2e_opt_workflow.py`; screenshots `docs/screenshots/05e_*`
- [x] Pre-merge review (Nov 30): mods only optimizer results applicable, mod placement kept on saved results, exact socket category and Bungie energy cross-check for mods, unread slot sizes block, exotic check after blocked steps, restore room check, reissue picks; `applylo_tests.js` 78 checks (docs/apply-loadouts.md section 8)
- [ ] Owner: controlled production validation (docs/apply-loadouts.md section 5) after deploy approval; no live mutation was made
- Not done by design: in-game slots (05G), subclass plug, tuning and masterwork changes (manual), artifact, cosmetics (05H), cloud (05I)

## Task 05F: Integration QA, production fixes and release report (`feature/integration-qa-release`, from main 02128f8) — milestone complete, merged and deployed
Release report, root causes, capability matrix, performance, rollback and owner checklist: `docs/release-pr5.md`.
Merged Nov 30 2026 as PR #68 (squash `ca17737`, head `0120429`, owner approved after CI); GitHub Pages deployed build
`ca177379` (CI on `0120429`: secret scan 0 findings, 78 page tests, 0 failed).
- [x] Production smoke test, signed out (Nov 30, build `ca177379`): every page reference stamped `ca177379`; Armor
  Optimizer, Loadouts and Weapon Lookup load with no console errors; Clear all / Reset defaults / Auto optimize code
  served (`BuildOpt.clearAll`, `resetDefaults`, `autoRun` default on); Weapon Lookup Reset to default works on New Land
  Beyond (the production case) and Action Item; `applyLoadouts` and `applyPerks` unset for a new user (Settings boxes
  unchecked; Apply loadouts cannot be turned on signed out). No signed-in check and no Bungie write were made
- [x] One click Optimize on a saved build or template searches once on its own; Auto optimize (default on, manual mode, 400 ms debounce, superseded searches cancelled); class and account switch never adopt an old result
- [x] Original build card (icons, exact copy resolution, own stats from its own copies, mods and fragments), copy picker for ambiguous copies (never chosen for you), template optimization labelled, Compare original / equipped / results
- [x] Mod count reconciled (kept, duplicates, automatic stat mods, unreadable, not armor mods); duplicates kept; limit 15; unusable mods kept when saving
- [x] Update Current Build (private builds: preview, confirmation, owner and revision rechecked at commit, fields and mod placement kept), Save as New (`- Optimized`, one record per click), Save as My Build (templates, never updated)
- [x] Apply only for fresh, non theoretical results (Review plan otherwise); stale results (older search, read or settings) refused; unchanged re-reads keep results
- [x] Power: warnings for a lower average or a low piece; Min power shortcuts (original lowest, equipped lowest, any)
- [x] Weapon Lookup Reset to default always shown (exotic and legendary), disabled at the defaults; never touches saved god rolls, tags or gear
- [x] Clear all and Reset defaults (owner request): cancel the search, save per account and class, one Auto optimize run, source build kept and never written
- [x] Tests: `e2e_opt_source.py` (62), `e2e_lookup_reset.py` (29), `buildopt_tests.js` (73); `e2e_opt_workflow.py`, `e2e_build_creator.py` updated for the intended changes. Screenshots `docs/screenshots/05f/`
- [ ] Owner: signed-in checklist in docs/release-pr5.md section 10 (production template `VERNON PVP - Outbreak Perfected`, DIM / D2ArmorPicker comparison, controlled live apply). None of it was done for the report
- [x] Hotfix `fix/optimizer-slider-interaction` (owner, production `d06d43c4`): priority drag only from the handle with a threshold, no redraw under a held control, compact sticky toolbar, container query layout (sidebar, pinned panel, zoom), wrapping warnings, Bungie stat icons. `docs/build-creator.md` section 10, `tests/e2e_opt_layout.py`
  - Merged Nov 30 2026 as PR #70 (squash `8805a18`, head `04ee160`, owner approved after CI: secret scan 0 findings,
    79 page tests, 0 failed). The first head `21ab2ef` failed CI on Ubuntu (a priority drag could not reach a row out of
    view in the scrolling settings panel); fixed by edge auto-scroll during a drag, with a short window test.
  - Deployed build `8805a189`. Signed-out production smoke test: every page reference stamped `8805a189`; the served
    code has the handle drag, threshold, auto-scroll, held control redraw guard, container layout and stat icons;
    Bungie's six stat definitions resolve with their own icons (Weapons icon loads); Optimizer, Loadouts, Weapon Lookup
    (New Land Beyond reset) and Settings load with no console errors; no horizontal scroll at 375 px; `applyLoadouts`
    and `applyPerks` unset for a new user.
  - [ ] Owner: signed-in production check of slider drags, priority reordering, toolbar and layout at the real window
    sizes. Browser zoom was tested as the CSS viewport and pixel ratio it gives, not with the browser's own zoom
- Not done by design: Update Template for portable templates, saved copy picks, exotic class item perk picker (05H), in-game slot writes (05G)

## Task 05G: In-Game Loadout Management (`feature/ingame-loadout-management`, from main 7016361) — milestone complete, merged and deployed
Design, API contract, safeguards, protection, limits and the owner checklist: `docs/in-game-loadout-management.md`.
Merged Dec 1 2026 as PR #72 (squash `50f2f4a`, head `d9976ea`, owner approved after CI: `page-tests` passed on
`d9976ea`); GitHub Pages deployed build `50f2f4a9` (Deploy site run succeeded). No live Bungie write was made.
- [x] Production smoke test, signed out (Dec 1, build `50f2f4a9`): every page reference stamped `50f2f4a9`; the served
  code has `gameloadouts.js` (`gamelo-1.0.0`), `bungieAction` `once` (`ACTION_RETRY`), the slot dialog `#loGameAct`,
  the Settings opt-in `#gameLoOn` and the optimizer character fix (`OptView.charChanged`, `checkOf`); Loadouts (sign in
  prompt, no slots, no slot menu), Armor Optimizer, Settings and Weapon Lookup load with no console errors; no sideways
  scroll at 375 px; `applyPerks`, `applyLoadouts` and `gameLoadouts` unset for a new user (Settings boxes unchecked; the
  two per account ones disabled signed out); signed out, `bungieAction` refuses, the slot dialog and Apply do not open,
  the opt-in cannot be set, and no Bungie action request was made. No signed-in check was made
- [x] API audit against Bungie's OpenAPI spec v2.21.9: component 206 (CharacterLoadouts, slot order = loadoutIndex, only unlocked slots), UpdateLoadoutIdentifiers, SnapshotLoadout (equipped gear only), EquipLoadout (orbit, social space, offline), ClearLoadout; all MoveEquipDestinyItems (no new scope); DestinyLoadoutConstantsDefinition for the slot count and allowed names, icons, colors. Undocumented points listed, not assumed
- [x] `gameloadouts.js`: per account opt-in (`gameLoadouts`, off by default, separate from applyPerks / applyLoadouts), slot states (populated, empty, partial, missing, locked from the manifest count, unknown), equipped match (equipped, plugs differ, needs transfer), review bound to owner, membership type, character, slot index, slot fingerprint and equipped set, request bodies (string ids), read back per operation, executor (fresh preflight, one write, never resent), Prepare equip targets, protection hold, sanitized summary
- [x] Loadouts page: slot strip with Bungie names, icons, colors, numbers and status; per slot menu (details, equip, prepare equip, edit name / icon / color, save as build, share / DIM export, save current gear / overwrite, clear) with disabled reasons; identifier editor with live preview; review dialog; overwrite and clear with their own confirmation and a private backup; Prepare equip through the 05E Apply (transfers only); Save to an in-game slot after a complete Apply
- [x] Single dispatch write (`glWrite`): never resent after a timeout or network failure; only Bungie's throttle refusals retried (max 3, never over 10 s)
- [x] Protection: unconfirmed overwrite or clear keeps the slot's copies protected on every page (`gameLoHold` via `Loadouts.protectedSet`) until a later complete read of the slot
- [x] Operations: per endpoint classes for the loadout actions, slot change outcome counts (local)
- [x] 05F follow-up fixed: optimizer results record the character; a same class switch cancels the search and makes results out of date (`#opStaleChar`, resultCheck refuses)
- [x] Pre-existing flake fixed: `loadout_tests.js` template privacy check matched a random build id containing "123"
- [x] Tests: `gamelo_tests.js` (106 checks, via `e2e_gamelo_unit.py`), `e2e_game_loadouts.py` (77 checks). Screenshots `docs/screenshots/05g/`
- [ ] Owner: signed-in production validation (docs/in-game-loadout-management.md section 12), starting with an empty or disposable slot and a metadata-only change. Do not claim DIM or in-game parity before it passes
- Not done by design: arbitrary gear editing of a slot (Bungie only snapshots what is equipped), artifact, cosmetics editing, forwarding the slot counts through the worker report
- [x] Pre-merge review (Nov 30): Loadouts writes (05E Apply incl. Prepare equip, and slot operations) use `bungieAction` `once` (no resend after a lost connection or answer, retries only explicit throttle codes, unreadable answers read back as Unconfirmed); optimizer cached result check keyed by character; flaky privacy check strengthened; export privacy checked on the DIM and share links. docs/in-game-loadout-management.md section 13
- Required safety follow-up for milestone 06 (recorded Dec 1 2026): Apply God Perks (perkpanel.js), Pull, Vault and Lock (core.js `transfer` / `pullTo` / `setLock`, the Postmaster and Characters actions) still call `bungieAction` without `once`, so a failed connection resends the write once with a plain body and any error whose message says "try again" is retried. Switch each to `once` (explicit throttle codes only, never a resend after a timeout, failed connection or lost answer) with an authoritative read back that decides the result, and stop for a fresh review when it cannot be verified. See the Prompt 06 roadmap entry
  - Dec 7 2026, write retry hotfix: the resend and the wording retry are removed for every caller and an unknown outcome blocks the item until the change is seen or the player allows it (a refresh alone never does). Still open for 06: an authoritative read back after ordinary Pull, Vault and Lock.

## Task 05H: Loadout Studio, artifact management and optimizer redesign (`feature/loadout-studio`, from main 6a33330f) — milestone complete, merged and deployed
Design, architecture, artifact audit, performance and the owner checklist: `docs/loadout-studio.md`. Design system: `DESIGN.md`.
Merged Dec 1 2026 as PR #74 (squash `02d10534`, head `f1e1ae3d`, owner approved after CI: `page-tests` run 46559601103 passed on `f1e1ae3d`); GitHub Pages deployed build `02d10534` (Deploy site run 46560703188 succeeded). No live Bungie write was made.
- [x] Production smoke test, signed out (Dec 1, build `02d10534`, fresh browser profile): every page reference stamped `02d10534`; `picker.js`, `studio.js` (`studio-1.0.0`) and `studioview.js` served and loaded on Loadouts; the optimizer serves the 05H controls (`opTools`, `op-dual`, `opMidNote`, `data-opexpick`); Loadouts, Armor Optimizer (1440 and 375 px), Home, Settings, Weapon Lookup, Vault and Armor triage load with no console errors and no sideways scroll; `applyPerks`, `applyLoadouts` and `gameLoadouts` unset (Settings boxes unchecked, the two per account ones disabled signed out); no Bungie request other than the public manifest and icons (Weapon Lookup), no write; `DESIGN.md`, `PRODUCT.md`, `.impeccable/`, the Impeccable launcher, docs and tests are not served (404) and no served file mentions Impeccable. No signed-in check was made
- [x] Impeccable preflight (read only): skill 4.12.1 files match the upstream `skill-v4.12.1` tag (launcher line endings aside, plus the owner's `disable-model-invocation: true`); engine 0.1.33 digest in the skill's manifest equals GitHub's release asset digest, but the release is hours old, has no build attestation, and the engine has an update check and telemetry (impeccable.style). Owner chose **instruction-only**: the engine was never downloaded or run; `document.md`, `craft-floor.md`, `operate.md`, `distill.md` followed by hand. No hooks, no sidecar, nothing shipped
- [x] Baseline recorded on main: 14 node suites (applylo 81, apply 103, buildopt 73, engine 42, eval 116, gamelo 109, intel 41, interop 155, loadout 65, ops 95, optimizer 106, tower 150, view 81, worker 28) and 81 page tests, all passing
- [x] `DESIGN.md` (charcoal and gold, type scale, layout and responsive rules, selection sheet, dual range row, item tile)
- [x] `picker.js`: one selection sheet for every chooser (search over the full list, chunked rendering, keyboard, focus restore)
- [x] Optimizer: compact dual handle stat rows with a fixed 100 marker and one legend (owner request, no snapping), toolbar Clear all / Reset defaults, segmented Exotic / Masterwork / Tuning / Subclass, visual exotic picker (versions kept apart, any copy / exotic class item perk pair / exact copy), set bonus and mod pickers, active constraint chips, the 05H labels; old selects kept as hidden mirrors; old settings reach the engine unchanged
- [x] Loadout Studio workspace: Subclass (sockets by category, unlock evidence, aspect / fragment capacity, stat effects), Weapons and Armor (whole inventory, Needs review with definition icon, Resolve, Fill from equipped), Mods (repeats, explicit empty, placement view), Fashion (per piece, equipped, copy, clear), Artifact (read current, perks by tier, prerequisites, points; planning only), Stat goals, Notes; summary and action bar stay in view
- [x] Model: `artifact.hash` kept in templates, `optimizer.exoticPerks`; DIM `artifactUnlocks` / `modsByBucket` round trips tested
- [x] Tests: `studio_tests.js` (60), `e2e_studio.py`, `e2e_opt_compact.py`; `e2e_opt_layout.py` and `e2e_build_creator.py` adapted where the layout changed (no assertion removed); performance harness `perf_studio.py` (all 05H targets met) and screenshot harness `shots_studio.py`
- [x] Pre-merge review (Dec 1): selection sheet handles, timers, DOM cap and focus; fashion compatibility per piece (copy included) and socket re-read on gear change; subclass drafts without socket indexes kept whole; mod plan never truncated; planned stats with the draft's own fragments; hidden artifact perks; class change guard; phone Optimize kept. Engine parity with main: identical requests and results on six settings sets (docs/loadout-studio.md 8a, 9a)
- [ ] Owner: signed-in production validation and real iOS Safari / Android Chrome (docs/loadout-studio.md section 12)
- Not done by design: artifact or fashion apply (Bungie has no artifact endpoint; 05E sends no cosmetics), artifact cost discounts in planning (no verified data), 05J adaptive workers, 05I sync, Prompt 06 mod management

## Task 05H production hotfix (`fix/05h-optimizer-roundtrip`, from main 16ba8438) — merged and deployed, signed-in validation pending
Merged Dec 1 2026 as PR #76 (squash `0a5e45b1`, head `1be8c073`, owner approved after CI: `page-tests` run 46582035213 passed on `1be8c073`, 87 page tests, no retries); GitHub Pages deployed build `0a5e45b1` (Deploy site run 46583146100 succeeded). Production check: every Loadouts page reference stamped `0a5e45b1` and the served core.js has Allow In-Game Changes. No signed-in check and no live Bungie write was made.
Owner reports from signed-in production (five briefs, Dec 1 2026). Details and the status of every reported item: `docs/loadout-studio.md` section 11a.
- [x] Studio to Optimizer to Studio round trip (Use This Armor, Back to Studio), one result merge for Update Current Build / Save as New / Save as My Build, before / after preview, save vs apply grouping
- [x] Allow In-Game Changes: one per account setting, default on, explicit read only kept and enforced, migration; single dispatch perk and mod writes; one click slot identity Save
- [x] One mod energy projection for Apply, optimizer and Studio (retained, replaced and repeated mods; never removed for you)
- [x] Studio fixes (socket editor for draft perks and mods, Prismatic empty sockets, fragment remove, artifact points, fashion evidence, applied fashion, exotic perk names, dialogs) and inventory UI fixes (pinned roll card, armor tuning read only, honest perk line, vault move buttons, Vault sticky panel and filter fold, location vs class, scroll lock, slot count)
- [ ] Owner: signed-in validation of the above, including the Iron Battalion Robes energy case and the artifact points
- Not done here: a full DIM inventory count comparison (signed in), the universal card system (05J) and universal socket management (06)

## 05H acceptance hotfix: read only enforcement (`fix/05h-readonly-enforcement`, from main ed9f4274) — draft PR, awaiting review
Signed-in acceptance failure #01 (armor mod on the Armor Optimizer card: "Sign in and read your own inventory first") and
finding #02 (mod writes did not follow Allow In-Game Changes). Details and the write path audit: `docs/loadout-studio.md`
section 11b.
- [x] Loadouts, Studio and Armor Optimizer inventory cards read only by page capability (`data-cards`), with the reason shown; perks, mods, tuning and stats still shown
- [x] Roll card and Armor Triage mod writes follow Allow In-Game Changes at draw, click and right before each write; open cards follow a change at once
- [x] Test `e2e_readonly_enforce.py`
- [x] Owner decision (gate them): transfers, Postmaster pulls, Make room, equips outside Apply and locks follow Allow In-Game Changes; one dispatch guard in core.js `bungie()` for every `/Destiny2/Actions/` path, handler checks, `html.gc-ro` (audit table in 11b)
- [ ] Owner: review, merge and signed-in validation

## Task 05I: secure persistent sign-in, cloud sync, DIM migration, private administration (`feature/cloud-auth-sync-dim-migration`, from main f4c39c84) — checkpoint 4 in draft PR, awaiting independent review
Started by the owner before the 05H signed-in acceptance is complete (explicit override, Nov 30 2026). Those 05H items
stay **open**: signed-in production validation (docs/loadout-studio.md 11a, 11b, 12) and real iOS Safari / Android
Chrome. The 12/11 energy refusal for retained mods is correct behaviour, not a failure.
Deferred to **05L** (owner): update a private build from optimizer results; DIM templates to editable private builds
with clear later updates; keep weapons, subclass, notes, artifact and fashion when armor changes; better mod
replacement and energy resolution; clear separation of saving a build and applying it in game.
- [x] Checkpoint 1: preflight and architecture record (`docs/05i-preflight.md`). Approved: topology B, items 2 to 5, local only
- [x] Checkpoint 2: `docs/05i-checkpoint-2.md` (design, evidence, CPU, limits). Pushed as one draft PR for review (owner approval Dec 1 2026); not merged, nothing deployed or provisioned
- [x] Owner approved (Dec 1 2026): the app worker's Allow In-Game Changes is **off** by default
- [ ] **Open concern:** Workers Free feasibility is unresolved for sync pushes, sign-in callback and live changes (about 8 to 17 ms CPU locally against a 10 ms limit; docs/05i-checkpoint-2.md section 6). Needs measurement in an approved staging deployment
- [x] Independent review of checkpoint 2: accepted as a development foundation, not a production release (Dec 1 2026)
- [x] Checkpoint 3 (`docs/05i-checkpoint-3.md`): cloud sign-in, device and sync screens on the app worker, sync adapters and crash safety, page security headers, DIM migration center (`docs/dim-migration.md`), owner dashboard behind mocked Cloudflare Access and Settings separation (`docs/admin-operations.md`), patch note filter, retention 180 / 90 days, CI security checks, CRLF test fix
- [x] Live Bungie changes through the app worker: left disabled by instruction (no parity work enables them)
- [x] Owner decision (Dec 1 2026): keep the Settings separation; PR #79 stays a draft until the private dashboard is deployed and validated in an approved rollout; production unchanged until then
- [x] Checkpoint 4 (`docs/05i-checkpoint-4.md`): documentation set, ASVS 5.0.0 L2 self assessment, SOC 2 gaps, post-restore safety script and test, security workflow split, CodeQL test findings fixed, specification preserved and traced (`docs/05i-traceability.md`)
- [x] **Owner action:** enable the repository's dependency graph (done; dependency review passed on `7e7efd1`, run 46713402232)
- [ ] **Owner decisions:** who may sign in, separate dashboard hostname, retention of operation ids, privacy contact
- [ ] Independent review of checkpoint 4
- [x] Checkpoint 5 (`docs/05i-checkpoint-5-review.md`, Dec 1 2026): final security and release readiness self review at `7e7efd1`. No Critical; High H1 (open sign-in) and H2 (Free plan CPU unproven); recommendation GO for an invitation-only staging after preconditions P1 to P6, HOLD for production and server writes
- [x] Approved staging preparation rounds (same document, sections 14-15): H1 allowlist, L1-L3 fixed, a `ws` dependency advisory fixed with a narrow `npm overrides` entry (no `miniflare` downgrade), the allowlist hardened to fail closed on staging
- [x] Approved staging infrastructure rounds (sections 16-20): owner-initiated `wrangler login` verified the Cloudflare account (Free, `<owner email>`); real D1 `d2rc-staging` created and its schema verified (13 tables); the account's real workers.dev subdomain (`d2commandcenter`) confirmed; Zero Trust Free activated; a non-sensitive placeholder Worker `d2rc-app-staging` deployed and kept (no D1 binding, no secret, static message only)
- [x] Found and documented (section 21): a real Independent MFA (Google Authenticator TOTP) login produces an empty `amr` claim — a confirmed, open, undocumented gap in Cloudflare's own product (community thread, an unanswered `cloudflare-docs` GitHub issue filed Nov 24 2026), not a defect here
- [x] Implemented (sections 22-23): `worker/app/src/access.js` now also accepts a mandatory, read only, Cloudflare-policy-verified "attested audience" path alongside the unchanged `amr` check, with both approved application-level safeguards (freshness-tied cache, and the admin dashboard stating plainly which kind of MFA evidence a session actually has). Left **disabled by default**: `ADMIN_AUD_ATTESTED_MFA` and the drift check's own narrow `ACCESS_POLICY_CHECK_TOKEN` are unset. 12 new regression tests (44 total in `tests/cloud/admin_tests.mjs`); full regression run: 1,436 node checks, 478 app worker checks, 98 of 98 page tests
- [x] Independent review of sections 22-23 (same day) found 6 real gaps before deployment approval: app id/audience never bound to the live application record; `anyMfaRequired` accepted a second, non-MFA granting policy; pagination never checked; org/app/policy MFA inheritance assumed rather than verified; the policy check could run before the token's signature was verified; the cache had no key (one global slot). Corrected in section 24: `runDriftCheck` now fetches and binds to the application record itself (id/aud/type/destinations), requires exactly one MFA-enforcing Allow policy with no bypass/reusable/unknown-decision policies and explicit pagination completeness, verifies org/app/policy MFA independently rather than assuming inheritance, verifies the JWT signature before any policy API call, and keys+coalesces the cache (account+app+aud+team+credential hash, 5 minute TTL, never extended past a failed refresh). Also corrected a standing wrong claim (`docs/admin-operations.md`, `worker/app/wrangler.toml`, `docs/staging-setup.md`): `wrangler secret put`/`delete` create and deploy a new Worker version immediately, it is not a hot/version-free swap. 7 net new regression tests (51 total in `tests/cloud/admin_tests.mjs`); full regression run: 1,436 node checks, 485 app worker checks, 98 of 98 page tests. Still **disabled by default**, still no Cloudflare credential exists
- [x] Final targeted adversarial review of the attested audience path (section 25): every field checked against Cloudflare's published OpenAPI schema. Confirmed and corrected: substring destination matching (now the exact canonical host and the two paths, public type only, no overrides); unchecked destination types, path overrides and other ways in (WARP, OPTIONS bypass, cloudflared, isolation URL, OAuth server, service token header); a fictional `amr_matching_enabled` field (the real one is `amr_matching_session_duration`, so AMR matching was never detected); MFA requirement and authenticators now from documented fields (`mfa_required_for_all_apps`, documented precedence); token lifetime and every MFA session now at most the approved 1 hour; pagination checked against the real array; exactly one policy of any kind; APP_ORIGIN in the cache key; tokens issued before the configuration last changed refused; the permission claim corrected (the organization read needs "Access: Organizations Read"). 73 checks in `tests/cloud/admin_tests.mjs`; the previous code admits 79 of the new unsafe variants. Still **disabled by default**. The full local run was **not** green: one unresolved, unattributed `sync_tests.mjs` failure (68/69; 69/69 rerun alone), review section 26.1
- [x] Intermittent `sync_tests.mjs` failure diagnosed (review section 27.3): a fixed rate limit window boundary falling inside a 61 push test loop (reproduced on purpose, `tests/cloud/sync_window_repro.mjs`); loops now start at a window start, no assertion weakened; 18 earlier reruns kept in `docs/evidence/05i-sync-tests-reruns.txt`
- [x] Owner decision (Dec 1 2026): admin passkeys in addition to Cloudflare Independent MFA; phone passkeys and FIDO2 keys, Windows Hello optional; supersedes any earlier stance against WebAuthn
- [x] WebAuthn step-up implemented locally with mocked tests (review section 27, `docs/05i-webauthn-design.md`): `@simplewebauthn/server` 14.1.0 pinned; every admin data and action route needs a passkey step-up; one-time out-of-band enrollment and recovery codes; restore safe; attested audience path and its API token retired. Not deployed, migration `0003` not applied anywhere real
- [x] Independent review of `b13494a`: concurrency corrections (persisted generation, final-write predicates, removal and recovery re-checks, 17 race tests on local D1) and the CodeQL test-utility finding fixed (review section 28)
- [x] Second independent review of `1bdd957`: two closing predicate fixes (registration/recovery write now checks the generation and the code's own expiry at the write; removeWith re-checks the specific credential that signed the removal, not only the session's step-up credential), 5 new race tests (review section 29)
- [x] Owner-approved staging deployment executed (review section 30): migration `0003` applied to the real `d2rc-staging` D1, worker deployed, 11 secrets configured and verified by name, Bungie sign-in validated (D1 confirms 1 session, 1 grant, correct account, full isolation), `HASH_KEY` rotated after an accidental terminal-screenshot exposure (blast radius confirmed narrow: audit actor hash + rate-limit key only, no session or token impact)
- [x] Found and fixed: the real Wrangler staging bundle's `client (app.js:4:29)` threw `ReferenceError: __name is not defined` (Wrangler's esbuild keeps function names by default; `client.toString()` ships a rewritten body with no definition for the helper it calls). Fixed with `keep_names = false` in `worker/app/wrangler.toml`, confirmed against four real dry-run bundles; two other fix attempts tried first and found unreliable (review section 31). New `tests/cloud/admin_script_isolation_tests.mjs` bundles and runs the real script in isolation, and reproduces the exact failure on demand to prove the regression guard is real
- [x] Staging redeployed with the __name fix (version `d44cea73`); owner confirmed live: the passkey gate renders correctly, first passkey (an iPhone synced ES256 passkey, confirmed from D1, not assumed to be a specific app) enrolled and stepped up, Command Operations shows live data; YubiKey testing deferred (owner has none); enrollment secret removed and confirmed gone
- [ ] Recorded for before production (`docs/05i-webauthn-design.md` section 15, not implemented): enrollment without a manual `wrangler secret` command for routine use, dashboard-initiated addition after a fresh step-up, independent bootstrap authorization for first enrollment and recovery, every existing security property preserved
- [x] Passkey session revocation and reauthentication: passed live on staging, verified in D1 (generation bumped once, fresh step-up, correct credential, clean event sequence)
- [x] Cloud synchronization: investigated a "could not be reached" report before changing anything (confirmed not a defect: sync is an explicit opt-in, was off; found an unrelated display gap in loadouts.html's static "no cloud sync" label); owner turned sync on manually on both devices, cross-device sync passed, verified in D1 (1 sync_owners row, 1 build record, 1 sync op, no duplicates)
- [ ] Recorded for production (review section 33.3, not implemented): cloud sync on by default with a privacy disclosure, automatic cross-device sync, an optional local-only mode, migration preview only when needed, dynamic sync status labels, readable stat names on saved builds, every existing safeguard preserved
- [x] Cloudflare-billed CPU, real data (review section 34, via the GraphQL Analytics API, read only): 304 requests/24h, 0 errors; 11 of 16 five-minute buckets at or under the 8 ms p99 target, 5 elevated (up to 97 ms) exactly during this round's own deployments and testing (cold starts), not claimed as a steady-state pass
- [x] DIM backup migration (real dim-data.json): verified in D1 by record kind, account isolation, duplicate prevention and zero Bungie writes (review section 35.1). Searches (93) confirmed local-only by schema (no `search` kind rows); the "1 private archive" is an ordinary archived build, within the 15 build rows, not a separate kind
- [x] Corrected: the earlier CPU section's "cold starts" explanation was a timing correlation, not a measurement; restated as unconfirmed (review section 34)
- [x] DIM presentation gap recorded for 05J/05L (review section 35.2, not implemented): import summary labels don't indicate which categories sync and which stay local
- [x] Staging acceptance concluded for this round: `docs/05i-staging-handoff.md` is the concise handoff for a fresh session; full detail in review sections 30-35
- [ ] Owner: Cloudflare-billed CPU remains open (not passed); YubiKey/physical security key testing deferred (owner has none)
- [x] ~~Owner action: create the Cloudflare policy API token (section 25.7)~~ Retired with the attested audience path (section 27): never create it and the two plain identifiers, then the two secrets, confirming the admin application has exactly one Allow policy before enabling, before the admin dashboard's MFA path can be used (`docs/05i-checkpoint-5-review.md` section 24.6)
- [ ] Owner decision on the checkpoint 5 staging GO and its preconditions; independent review
- [ ] Not done: ZAP, other browsers and phones, real DIM files, before and after screenshots, restore on a real database, real Cloudflare-billed CPU measurement of the new drift check (needs the token above). Staging and production only with separate approvals
- [ ] Deferred to 05L or a follow up: the My Weapons gear tier plug name fallback never matches (`index.html` `buildItems`); present on `main`, not changed

## Proposed: Phase 07 — Crucible Intelligence and Meta Analytics (recorded Nov 30 2026, not started; not part of 05D)
Proposed by the owner. Order: after Prompt 06, before Prompt 08. Each part gets its own brief.
- 07A — Guardian Analytics and Lifetime Statistics
- 07B — Match History, Session Viewer and Map Analytics
- 07C — Crucible Intelligence and Weapon Meta
- 07D — Clan and Build Performance Analytics
- 07E — Trials Intelligence and Fireteam Reports
- 07F — Guardian Lookup and Player Comparison
- 07G — Raid, Dungeon and PvE Reports
- 07H — External Community Tools and Analytics Integration QA

Research references (for features and presentation only): https://destinytracker.com/, https://destinytrialsreport.com/,
https://guardian.report/, https://crucible.report/, https://raid.report/, https://dungeon.report/.
Data rules: official Bungie API and manifest data only (activity history, post game carnage reports, historical stats,
clan endpoints). Do not scrape these sites, do not bypass privacy settings or restricted permissions, and do not show a
statistic Bungie's data does not support. Linking out to them is fine.

## Proposed: Prompt 08 — Armor Farming and Build Improvement Intelligence (recorded Nov 30 2026, not started; not part of 05D)
Future scope (owner): theoretical armor generation and optimization; identification of the missing armor needed to reach stat targets; armor replacement simulations; personalized farming and focusing recommendations; inventory coverage analysis; new drop build improvement detection; integration with Armor Triage and inventory protection.
Inputs already available: the 05C engine and its closest sets and best attainable per stat, 05D no match suggestions, Armor 3.0 rules (12 archetypes, tertiary, tier totals, tuning), Bungie's Monument of Triumph focusing rules (Ghost Armorer mods: chosen archetype about 1 in 2; tiered focusing per activity). Legacy Armor 2.0 generation research (Mijago's Kaggle notebook and gist) is not to be reused for Armor 3.0. Needs a manifest driven model of what each source can drop before any recommendation.

## Proposed: Phase 09 — Guardian Companion (recorded Nov 30 2026, not started; not part of 05D)
Proposed by the owner. Order: after Prompt 08.
- 09A — Rewards Pass and Unclaimed Reward Intelligence, with Home dashboard integration and official Bungie claim links
- 09B — Journey, Guardian Ranks, Triumphs, Titles, Seals, Medals and Stat Trackers
- 09C — Destiny Lore Library: searchable lore, bookmarks and reading progress
- 09D — Collections, Shaping Progress, Patterns, Catalysts and Cosmetics
- 09E — Guardian Companion Integration and Performance QA

Data rules: official Bungie API and manifest data only (records, presentation nodes, lore, collectibles, progressions).
No scraping, no bypassing restricted permissions, no invented statistics. Claims happen on Bungie's own pages through
the links; the app does not claim rewards for you.

## Roadmap after 05C (recorded Nov 30 2026)
Order: 05D Optimizer interface → 05E Apply builds → 05F → 05G → **05H** → **05I** → **05J** → **05K** → **Prompt 06** → Phase 07 (proposed, 07A to 07H) → Prompt 08 (proposed) → Phase 09 (proposed, 09A to 09E).

**Mobile compatibility is required in every milestone from 05D to 05I**: each must work on a phone (iPhone Safari and Android Chrome widths, 390 px and up), with page tests at phone width and no sideways scrolling, before it is considered done. 05J then handles what remains across the whole app.
- **05G — In-Game Loadout Management** (merged as PR #72 and deployed, build `50f2f4a9`): see the Task 05G section above. The same class optimizer follow-up below is fixed there.
  - Follow-up from the 05F review (known limitation, display only): switching to another character of the **same class**
    while the Armor Optimizer searches is not part of the result signature, so the result can be drawn with the other
    character's equipped comparison and fragments. Apply already re-checks the totals with the current fragments and
    refuses a mismatch, so there is no write risk. Fix in 05G: add the selected character to the result signature (or
    cancel the search on a character change) and mark such results out of date.
- **05H — Loadout Studio, Artifacts, Fashion, Visual Pickers and Impeccable design integration** (merged as PR #74 and deployed, build `02d10534`; signed-in validation pending; see the Task 05H section above. Original note: Impeccable design integration recorded Nov 30 2026 as a future requirement, not started). Optimizer redesign reserved for 05H (owner, Nov 30 2026): the Impeccable design system, compact dual-handle stat sliders (min and max on one control), visual selection menus (exotics, mods, sets) and simplified optimizer controls and menus. Includes, from 05D: exotic class item perk selection (the engine already accepts `requirePerks`; the page has no picker), subclass ability / aspect / fragment picking from manifest eligibility, weapon perk and artifact editing
- **05I — Cloud Build Storage and Cross-Device Synchronization** (not started). The saved build model (`d2rc.loadout` v 1: stable `id`, `rev`, `createdAt` / `updatedAt`, `archivedAt`, account scoped owner, inert `ext`) and the private backup format (`d2rc.backup` v 1) are the starting point; nothing in 05A to 05C stores builds outside this browser.
  - Cloudflare prework done by the owner: Workers Free account active, MFA on, account owned deployment token created, GitHub secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` set, token expires **February 27, 2027**. Credentials **not yet validated**. Planned deployment through GitHub Actions and Wrangler. **No Cloudflare infrastructure provisioned yet.** Not touched during 05C.
- **05J — Universal Mobile UI and Responsive Performance Optimization** (not started; after 05I, before 05K). Scope: a full mobile pass over every page, touch targets, layout and performance on phones.
  - Recorded Dec 1 2026 (owner): a universal inventory design system with Impeccable instruction-only guidance: shared weapon and armor card components across inventory pages; Detailed, Compact and DIM style Grid modes; consistent icons, tier, power, lock, protection, loadout membership and verdicts; persistent display preferences; character and equipment slot grouping; responsive layouts and efficient rendering past 1,000 items; search, filters and selection kept; no duplicated UI per page. Includes the DIM style inventory grid and the larger visual redesign the 05H hotfix left out.
  - Outstanding iPhone Safari production issues (observed by the owner):
    - Home dashboard content exceeds the mobile viewport.
    - Armor item descriptions extend beyond the right edge of the screen.
    - Armor inventory rows do not resize or wrap correctly.
    - The top navigation Pull to dropdown is clipped.
    - Header controls consume too much horizontal space.
    - Dashboard countdown cards are oversized for mobile.
    - Excessive vertical spacing reduces information density.
    - Desktop-style layouts need responsive mobile alternatives.
  - Find and fix the underlying cause of each one during 05J; do not hide overflow globally.
  - Responsive testing across every page of the app, on iOS Safari and Android Chrome, while keeping desktop behavior. Each issue above gets a page test at phone width.
- **05K — Global Manifest Infrastructure, Edge Caching and Application Performance** (recorded Nov 30 2026; first slice in draft PR #83, see the 05K section above; after 05J, before Prompt 06). Scope to be briefed: a shared manifest pipeline instead of per browser downloads, edge caching, application load performance. Nothing of it was implemented in 05F.
  - Proposed from 05J measurements (Dec 2 2026, not started, not passed targets): large inventory search / filter and long tasks miss the 150 ms / 50 ms targets at 3,000 items under 4x throttling on the pre-05J baseline too; see "Proposed 05K follow-up requirements" in docs/mobile-responsive-performance.md.
- **Prompt 06 — Universal Weapon and Armor Mod Management and Performance**: scheduled after 05K (05J follows 05I, 05K follows 05J). Builds on `modrules.js` (plug kinds incl. weapon mods, energy and socket fitting, conditional plug rules), which 05D, 05E and 05H also use.
  - Recorded Dec 1 2026 (owner): complete universal weapon and armor perk, mod, tuning and cosmetic management where Bungie's API supports it, through one shared capability aware interaction system (exact instance validation, socket compatibility, actual energy capacity via `ApplyLoadout.modProjection`, verified read back, safe single dispatch writes); a reviewed transfer and change flow for vault copies; a signed-in inventory completeness audit against DIM.
  - **Required safety item (from the 05G review)**: move the remaining legacy mutation retries to single dispatch: Apply God Perks, Pull, Vault and Lock (and the Postmaster and Characters actions that share them) use `bungieAction` without `once`. Retry only explicit throttle refusal codes, never resend after a timeout, failed connection or lost answer, decide from the read back, and require a fresh review when the outcome is unknown. Add regression tests per path.

## 05J (draft PR #80, owner review gate)
- Dec 2 2026: draft, not merged or deployed. Home overflow root cause fixed, shared stat row (Loadouts, Armor Triage, roll card), capacity detail panel, compact notifications, drawer accessibility, Armor Triage reconnect strip, Loadouts sync wording, Command Operations read only redesign, worker profiles, Discord display branding, brand proofs, cutover plan, credential lifecycle proposal. Details and pending items (physical devices, WebKit, artwork rights, credential storage and reminders, remaining screenshots): `docs/mobile-responsive-performance.md`. 05K, 05L and Prompt 06 not started.


## 05M M28 Phase 3c: Firefox write-safety regression (PR 135, Dec 18 2026)

- Scope as authorized: the WebKit Batches A, B and C in `tests/e2e_write_retry.py` became one loop body over `webkit` and `firefox`; `tests.yml` installs Firefox (same Playwright 1.63.0, same 30 minute limit). Mocked endpoints and synthetic accounts only, no live Bungie call, no application code change.
- Results: both engines run 49 assertions, parity checked. Full CI run: 157 tests, 0 failed, no retries, job 17m53s, install 39 s, `e2e_write_retry.py` 142 s. Runtimes and limits: `docs/05m-browser-coverage.md`.
- Firefox could not be launched on the maintainer's Windows machine (side by side configuration error, reinstall did not help); all Firefox evidence is from Linux CI. Not stock Firefox, no mobile emulation.
- Finding (accepted by the owner Dec 18 2026): Playwright's Firefox raises a page error for a handled rejection or throw that comes out of a Web Locks callback (bare page probe, no app code, printed in the run summary). It surfaced as page errors for the app's deliberate refusals. Not suppressed, and tightened on the owner's review: a Firefox page error passes only by consuming one refusal returned to a `SEND` caller on the same page with the same message (one to one, so a duplicate is rejected), with an empty stack or a frame in the write guard; every page of every context is observed; every engine must show zero `unhandledrejection` and zero window `error` events, with no exception. A browserless self test covers the rule. WebKit keeps the plain zero page errors rule.
- Negative controls (temporary commits, reverted): error 38 treated as an ordinary error, one unexplained page error per pass, and extra errors carrying the exact message of a handled refusal (Firefox: 8 page errors, 5 genuine and paired, 3 injected duplicates rejected). Each produced named FAILs on Firefox and WebKit.
- What the engine loop does not cover: two simultaneously valid identities (impossible in one origin; only sequential replacement of one mocked identity by another is exercised), real Bungie accounts, the Web Locks fallback remediation, issue #125.
- M28 is complete within its mocked browser-regression scope once PR 135 merges. M29 stays partial (Activity Stream and performance cases wait on Phase 4). The degraded scheduled data sync is a separate follow-up and untouched.

## 05M Phase 4 M23: implementation of two approved levers (PR `feat/05m-m23-refresh-backoff`, Dec 18 2026)

- Scope: the owner approved exactly two of the six candidate levers from `docs/05m-m23-adaptive-refresh-proposal.md`
  §5 for implementation; the other four levers and all cross-tab coordination remain deferred and untouched. **Partial
  implementation**, not "M23 complete" — see `docs/master-roadmap.md`'s M23 row for the precise status wording.
- **Lever #1**: index.html's `window.addEventListener('focus', ...)` and `document.addEventListener('visibilitychange',
  ...)` now gate at `autoRefreshOk(60e3)` instead of `autoRefreshOk(15e3)`. No other page's own 15 s focus-listener
  floor (armor.html, vendors.html, today.html, character.html, vault.html, shaders.html) was touched — the finding
  and the approval were specific to index.html.
- **Lever #2**: added the exact `failCount`/`nextTry` exponential backoff pattern tower.html already ships (reset
  to 0 on success; on failure, `nextTry = Date.now() + Math.min(15*60e3, 60e3*2**(failCount-1))`; checked only for
  a **silent ambient** trigger) to the seven pages that lacked it: index.html, armor.html, vendors.html, today.html,
  character.html, vault.html, shaders.html. Three pages (index.html, armor.html, character.html) have call sites
  that pass `silent:true` for a deliberate, non-ambient rescan too — a quiet manual Refresh-button click, or a
  rescan that follows a confirmed write (a mod apply on armor.html, a move/equip/pull/postmaster-to-vault on
  character.html). Those call sites now also pass `opts.manual: true`, and the backoff guard checks
  `opts.silent && !opts.manual`, so a manual or write-triggered rescan is never held back by a backoff an earlier,
  unrelated ambient failure earned. This is the one deliberate deviation from a literal tower.html copy (tower's
  own manual refresh never passes `silent:true` at all, so it never needed the distinction).
- **Measured before/after** (`tests/perf_05m.py --only focus`, scenario `m23_focus_scans_index`, identical
  synthetic 16 s focus cadence for a simulated hour, identical mocked endpoints; before measured via `--root`/
  `--rev` against commit `cf974e9`, after measured against this PR's own commit): **225 → 59 read:profile
  calls/hour, 229 → 63 total calls/hour** — a ~3.8x reduction, now close to `m23_calls_per_hour_tower`'s own 55
  read:profile calls/hour baseline.
- **New test** `tests/e2e_scan_backoff_sevenpages.py`: deterministic negative control (a focus/visibilitychange
  event 16 s after the last scan does not rescan) paired with a positive control (one 65 s after the last scan
  does, exactly once) for the 60 s floor; full backoff-formula coverage for index.html (first failure ≈1 min out,
  held back while backed off, fifth failure capped at 15 min, a manual `scan({force:true})` and a silent-but-manual
  `scan({silent:true, manual:true})` both bypass an active backoff, a success resets `failCount` to 0 and the next
  failure restarts the doubling sequence at ≈1 min rather than continuing a stale escalation). The other six pages
  got a smoke check (loads, auto-scans successfully under the mocked fixtures, exposes `state.failCount` as a
  number, zero page errors) rather than the full behavioral suite repeated six times, since all seven pages copy
  the identical four-piece pattern from the same tower.html source.
- `tests/perf_05m.py`'s own baseline-authorization check (which refused to run against any app-file diff from
  `d81cfe0` outside the M21-authorized `stream.js`/`core.js` exception) was widened, following the exact precedent
  that exception itself set, to also exclude this PR's seven authorized `.html` files; its `m23_focus_scans_index`
  note text was updated with the before/after numbers above.
- Full regression suite run (`python tests/run_all.py -j 4`); see the result recorded alongside this entry (or the
  PR's own CI run) for the exact pass/fail count.
- Advisor Escalation Policy: not consulted for this PR — every change is page-level `scan()`/`autoRefreshOk()`
  logic and initial-state-object fields in seven `.html` files' own inline scripts; no shared dispatch code
  (`core.js`'s `bungie()`/`bungieAction()`, `stream.js`) was touched, confirmed by limiting the diff review to
  those regions in each file.
- **Explicitly still deferred, not implemented**: lever #3 (back off further when `responseMintedTimestamp` is
  unchanged), lever #4 (slow down while visible but idle), lever #5 (read Tower's vendors less often than its
  profile), lever #6 (cap `bgLabel`'s total cost), and all cross-tab/multi-tab polling coordination
  (`BroadcastChannel`/`navigator.locks`) — the proposal document's §3 multi-tab multiplier finding is unaffected
  by this PR and still applies exactly as before. This PR must not be merged by the agent that opened it; it needs
  explicit owner review and approval first.

## 05M Phase 4 M23: corrective commit, today.html rotation-backoff gap (Dec 18 2026)

- **Found by owner/independent review of the PR above, not by this batch's own prior measurement.** Lever #2 (the
  `failCount`/`nextTry` ambient backoff added to today.html by the PR described above) protects the signed-in
  character read, but today.html's `scan()` also reads something with its own independent "due" schedule the
  other six pages don't have: the public weekly rotations (`/Destiny2/Milestones/`, reloaded only once `Date.now()
  >= state.pubDue`, `pubDue` set by `nextReset()`). The Milestones fetch was wrapped in its own inner
  `try { ... } catch (e){ state.pubErr = e.message || 'unavailable'; }` that never re-threw. So when Milestones
  failed but the character Profile read (right after it, in the same `scan()` call) kept succeeding, execution
  still reached the unconditional `state.lastScan = Date.now(); state.failCount = 0;` near the end of `scan()` —
  resetting the *shared* ambient backoff counter even though Milestones had just failed. Because `pubDue` is only
  ever advanced inside the Milestones success branch, it stayed stuck in the past after a failure, and
  `tickRefresh()`'s own per-second check (`if (state.pub && Date.now() >= state.pubDue && !state.scanning){
  scan({silent:true}); return; }`) had nothing gating it — with `failCount` being reset to 0 by the unrelated,
  succeeding character read on every call, nothing ever stopped a full `scan()` (including a fresh Milestones
  attempt) from firing roughly once a second, indefinitely, for as long as Milestones kept failing and the
  character read kept succeeding.
- **Reproduced first, as a failing test, before any source change**: `tests/e2e_today_rotation_backoff.py`,
  run against the PR's own unpatched head (`11204e2`) with `state.pubDue` forced into the past and every
  `/Destiny2/Milestones/` call failing while every Profile call kept succeeding — **measured 6 real Milestones
  requests in ~6.5 seconds of wall-clock time** (real numbers from this run, not an estimate), confirming the
  unthrottled retry.
- **Fix**: an independent `state.rotFailCount` / `state.rotNextTry` pair (same 1/2/4…15-minute doubling formula),
  separate from the existing ambient `state.failCount`/`state.nextTry`. It gates (a) the Milestones fetch attempt
  itself — `if (opts.force || ((!state.pub || Date.now() >= state.pubDue) && Date.now() >= (state.rotNextTry ||
  0)))` — so a concurrent successful character read can never mask or reset it, and (b) `tickRefresh()`'s own
  `pubDue`-passed retrigger, so the per-second timer can no longer bypass the backoff. A successful Milestones
  read resets `rotFailCount` to 0 and clears `pubErr`, exactly mirroring the ambient pattern but on its own field.
  Also added a visible stale-rotations note (This week's section header, and the footer "Rotations … · your
  activities …" line) once backed off past the due date, following the same "last good read, overdue" wording
  tower.html already uses for its own `state.stale`. **Automatic (ambient/silent) rotation retries back off on
  this schedule; the "Load today" button's own explicit `scan({ force: true })` call always bypasses the delay**
  — `opts.force` short-circuits both the due-date check and the `rotNextTry` check, so a manual refresh during an
  active backoff window still attempts Milestones immediately. (A second, same-PR correction on Dec 19 2026 fixed
  a regression in the first version of this gate, which required `Date.now() >= state.rotNextTry` unconditionally
  and therefore still held back an explicit manual click during backoff — caught by owner/independent review,
  reproduced as a failing test against the unpatched gate, fixed, and reverified: see the entry below.)
- **After the fix, same test, same scenario: 1 real Milestones request in the same ~6.5 second window** (bounded
  by the new backoff, matching the 1/2/4…15 min cap formula on later checks in the same test run). The test also
  confirms: the ambient `failCount`/`nextTry` (character-read) path is completely unaffected by a concurrent
  Milestones failure or by this change in either direction; a success resets `rotFailCount` to 0 and a fresh
  failure afterward restarts the doubling sequence at ≈1 minute rather than continuing a stale escalation
  (mirroring the equivalent check in `tests/e2e_scan_backoff_sevenpages.py` for index.html's own counter); and the
  reverse scenario (Profile failing repeatedly while Milestones keeps succeeding) still exercises the pre-existing
  ambient backoff exactly as before this change.
- **Audited the other five pages this PR touched** (armor.html, vendors.html, vault.html, character.html,
  shaders.html — index.html already has the full `tests/e2e_scan_backoff_sevenpages.py` coverage) for the same
  shape of bug: a nested `try`/`catch` inside `scan()` that swallows one Bungie call's failure without
  re-throwing, combined with a separate "due" timestamp for that same call and an unconditional tick-level
  retrigger for it. **None found.** Each of the five has at most a swallowed inner failure for a sub-read
  (`readSpace`, `readInventory`, `loadStatDefs` on vault.html/character.html), but none of those sub-reads has its
  own independent due-date field or its own tick-level trigger outside the normal `REFRESH_SECS`-gated
  `tickRefresh()` cadence (`Date.now() - state.lastScan > REFRESH_SECS*1000 && autoRefreshOk(...)`), which is
  itself bounded by the normal scan cadence regardless of the sub-read's own outcome. today.html is the only one
  of the seven with a second, independently-scheduled fetch inside `scan()`.
- **Corrected, precise statement of regression coverage** (supersedes the "other six pages got a smoke check"
  line in the M23 implementation entry above, which still accurately describes those pages' *character-read*
  ambient backoff coverage, not today.html's *rotation* backoff): index.html has full behavioral coverage for its
  60 s floor and its ambient backoff (`e2e_scan_backoff_sevenpages.py`). today.html now has full behavioral
  coverage for **both** its ambient character-read backoff and its independent rotation backoff
  (`e2e_today_rotation_backoff.py`, this commit). armor.html, vendors.html, vault.html, character.html and
  shaders.html still have only the smoke check from the prior commit (load, auto-scan under the mocked fixtures,
  `state.failCount` exposed as a number, zero page errors) — no equivalent bug was found in them, so none needed
  deeper coverage, but none should be assumed to have it either.
- Regression check: `tests/perf_05m.py --only focus --runs 1` still reports **59 read:profile / 63 total
  calls/hour** for `m23_focus_scans_index`, unchanged (expected: this fix touches only today.html, and
  index.html's own numbers come from a different page entirely). `tests/e2e_scan_backoff_sevenpages.py` passes in
  full, unmodified. Full suite: `python tests/run_all.py -j 4` → 161 tests, 12 failed, all pre-existing and
  unrelated to this change (re-confirmed in isolation, outside `-j4` contention, where relevant): the
  cloud/miniflare suite (`e2e_cloud*.py`, `e2e_loadouts_init.py`) fails because `worker/app/node_modules` is not
  installed in this environment (`npm ci` was never run here, same documented gap as before this commit);
  `e2e_write_retry.py` fails to even launch its Firefox engine (`BrowserType.launch: spawn UNKNOWN`), the same
  documented pre-existing flake; `e2e_apply.py`, `e2e_gamedata.py` and `e2e_deploy_guard.py` failed only under
  `-j4` parallel-load contention and pass cleanly when re-run individually — none of the three touch today.html
  or any shared dispatch code this commit changed. `node tools/ops/secretscan.js`: 669 tracked files, 0 findings.
  `node --check` was run against today.html's extracted inline script (the only `.js`-shaped code this commit
  touches, besides the new `tests/e2e_today_rotation_backoff.py` test file itself, which needs no such check).
- Advisor Escalation Policy: not consulted. The change is confined to today.html's own `scan()`/`tickRefresh()`
  and initial state object (plus a new regression test); no shared dispatch code (`core.js`'s own
  `bungie()`/`bungieAction()`, `stream.js`) was touched, confirmed by limiting the diff to those regions.
- This closes the today.html rotation-backoff gap specifically. It does not change M23's overall status: still a
  **partial implementation** of the six-lever proposal (two of six levers implemented, now with this one
  corrective fix on top of lever #2's today.html coverage; four levers and cross-tab coordination remain
  deferred). Still not merged; owner review pending.

### 05M M23: second corrective commit on the same PR, today.html manual-refresh regression (Dec 19 2026)

Caught by owner/independent review of the commit above, before merge: the rotation-backoff gate it added —
`if ((opts.force || !state.pub || Date.now() >= state.pubDue) && Date.now() >= (state.rotNextTry || 0))` —
required `Date.now() >= state.rotNextTry` **unconditionally**, so an explicit manual "Load today" click
(`scan({ force: true })`) was still held back during an active rotation-backoff window — a regression against
requirement 8 ("preserve manual refresh"; manual refresh must never be blocked by the backoff timer).

Reproduced first as a failing test: added a check calling `scan({ force: true })` directly, via `page.evaluate`,
while the rotation backoff window was open and Milestones still failing — against the unpatched gate above, the
check failed (`hits['ms']` stayed at 2, i.e. the direct `scan({ force: true })` call made no new attempt).

**Fix**: `if (opts.force || ((!state.pub || Date.now() >= state.pubDue) && Date.now() >= (state.rotNextTry ||
0)))` — `opts.force` now short-circuits both the due-date check and the `rotNextTry` check, matching the
`opts.manual` exemption already used for the ambient backoff elsewhere in this PR. Same test, same direct
`scan({ force: true })` call, against the fix: the check passes (the attempt reaches the network, `hits['ms']`
advances by exactly 1, even though Milestones still fails and `rotFailCount`/`rotNextTry` still advance
afterward exactly as before).

Reverified after the fix: `tests/e2e_today_rotation_backoff.py` passes in full (including the new check and
every prior one — the fifth-failure 15-minute cap, the reset-then-restart sequence, and the unaffected ambient
character-read backoff); `tests/e2e_scan_backoff_sevenpages.py` passes in full, unmodified; `tests/perf_05m.py
--only focus --runs 1` still reports 59 read:profile / 63 total calls/hour for `m23_focus_scans_index`,
unchanged; `node tools/ops/secretscan.js` reports 670 tracked files, 0 findings; today.html's inline script
parses with no syntax error. M23 remains a **partial implementation**; this closes the manual-refresh regression
specifically, nothing else. Still not merged at the time of this entry; owner review pending.

## 05M Phase 4 M24: PGCR / activity-completion signal feasibility, desk research (Dec 19 2026)

Batch 5 of `docs/05m-phase4-plan.md` (owner decision Dec 18 2026: "M24 is official-source desk research only. No live API probe"). Full write-up: `docs/05m-m24-pgcr-feasibility.md`. No live Bungie Platform API call was made; sources read were Bungie's own `openapi.json` (`Bungie-net/api`, spec `2.21.9`, same repository and version already used by `docs/deep-scan-api-audit.md`), the `Bungie-net/api` GitHub issue tracker via `gh search issues`/`gh issue view` (GitHub, not the Bungie Platform), and web search for Bungie's own forum/help-center statements. No code file was changed.

Key findings:
- **Publication lag:** no official number or range exists anywhere in Bungie's documentation for `GetActivityHistory`/`GetPostGameCarnageReport`. The `openapi.json` descriptions for both endpoints carry zero timing language. The only interval-shaped evidence found at all is a single, old, unresolved, non-Bungie-confirmed community bug report (`Bungie-net/api` issue 1857, closed stale) describing a specific PGCR that was incomplete (1 of 3 entries) when requested about 109 seconds after the activity's recorded end, later becoming complete — not a documented guarantee, not statistically supported, not safe to generalize.
- **Reliability caveats, official-adjacent:** issue 731 (Bungie contributor) confirms a formal `DestinyPGCRNotFound` error code for "a requested resource can't be found." Issue 1999 (Bungie staff, 2025) confirms Bungie deliberately withholds some PGCRs ("we blocked many more disqualified PGCRs today"). Issue 904 (Bungie contributor engaged, closed stale, never resolved) is an acknowledged-but-unfixed pattern of intermittently missing activities in `GetActivityHistory`. Issue 2075 (open, 2025, no Bungie response) is a reproducible permanent coverage gap for certain `mode:0` activity types. Issue 1932 (open) confirms a live documentation defect: the spec names the `GetActivityHistory` query parameter `mode`, but the correct parameter is `modes`.
- **Privacy:** error code 1665 `DestinyPrivacyRestriction` is confirmed directly against Bungie's own `openapi.json` enum (`Exceptions.PlatformErrorCodes`), matching and sharpening `docs/deep-scan-source-record-2.md` row 14. Unlike every `ComponentResponse`-based read this app already uses (which carries its own per-field `privacy`/`disabled` flags, confirmed directly in the schema definitions), PGCR/`GetActivityHistory` have no such field — their privacy model is a whole-request refusal (error 1665), not today's per-component pattern. Whether 1665 can ever apply to a player's own authenticated read of their own data (as opposed to reading another player's) is not officially documented either way; a 2016 Bungie developer forum post (secondary, not independently re-verified against a current live help article) describes the relevant "Stats Activity History" setting as governing visibility to *other* parties, consistent with every other privacy-gated capability already catalogued in `docs/deep-scan-source-record-2.md` section 7, and both endpoints carry no documented OAuth scope at all (consistent with a "visible unless the target account opts out" design, not a self-access restriction) — reasoned, not confirmed.
- **Completion-signal mechanism:** confirmed, no change. All 43 `/Destiny2/*` paths in the full spec were searched for `webhook`/`websocket`/`subscribe`: zero matches. Polling remains the only mechanism; `docs/05m-revision-2.1-specification.md` item 10's existing instruction ("never infer that Bungie offers a webhook or a mandatory polling interval") is unchanged and unchallenged by anything found.
- **Rate limits:** nothing specific to these two read endpoints beyond the already-known general "unreasonable load" wording (`docs/deep-scan-api-audit.md` finding 4). The only numeric throttle figure found anywhere remains `InsertSocketPlugFree`'s documented 2/sec/user write throttle — an unrelated write endpoint, cited only to contrast, never conflated with read behavior.
- **Direct answer to the spec's bottom line:** the app could never truthfully promise a specific latency number to users for a PGCR-based completion signal. The qualitative, hedged framing in the full document is the only honest one available.
- **Feasibility recommendation (advisory only, not a decision, not implemented):** defer PGCR/`GetActivityHistory` as a completion signal. It would add polling volume and a differently-shaped privacy/error-handling surface on top of the existing `GetProfile`-based drop/dismantle detection, without solving the underlying "no documented latency" problem the existing mechanism already has. A possible future narrow use — confirming an already-detected inventory-snapshot drop's source activity as secondary enrichment, never as the primary completion signal — is raised for a future milestone's consideration, not evaluated in depth, not approved, and not in scope here.

Docs updated in this same change: `docs/master-roadmap.md`'s M24 row, the 05M summary row, the M29 row's M24 reference, and the Phase 4/Phase ordering lines, all changed from "not started"/"not yet started" to "closed by evidence," with the explicit caveat that this closes M24 by its own research-and-evidence acceptance text only — it does **not** close spec item 10's broader Activity Stream freshness goal, which M19 (partial), M20 (partial) and M23 (partial implementation) still carry.

`node tools/ops/secretscan.js` run against this change: `secret scan: 670 tracked files, 0 findings` (docs-only diff; no code touched).

## Known test flakes
- **Fixed (Dec 1 2026):** `loadout_tests.js`, check "no account or instance ids anywhere in the template", failed whenever the time held the text `123` (the test's private item id), because the template's timestamps are searched too. That section now runs on a pinned clock whose digits cannot contain it; the check itself is unchanged, and a new check shows a planted id is still found.
- **Fixed (Dec 1 2026):** `e2e_vendors.py` failed from Tuesday 17:00 UTC to Friday 17:00 UTC, when the page rightly shows no Xûr section (also on `main` at `f4c39c84`). The page's clock is now pinned to a Saturday, and the test checks him present, away, both resets to the second, and an open page flipping across each reset.
- `e2e_block`, `e2e_vault_inv` occasionally time out under `-j 4`; they pass on the automatic retry.
- `e2e_build_creator` "page stays responsive during the run" (timer gap limit) failed once in GitHub CI on `4b66c38` (219 ms) and passed on retry; it is a timing assertion on a shared runner. Not weakened.
- **Retired (05M M06, Dec 2026):** the `R:` drive rule above no longer applies. Every test now resolves its own checkout from its own `__file__` via `tests/_paths.py`, not a fixed `/home/claude/godroll-checker` path, so there's no longer a separate location that can point at a different checkout. Run `python tests/run_all.py` from the checkout itself, on any drive.
- `e2e_char_all`, `e2e_studio` and `e2e_cloud_app` are not on 05M's reviewed retry allowlist even though each has been seen to fail intermittently (a crash, and two different assertion texts, none matching a signature deliberately named and reviewed): the owner's decision was to keep them hard-blocking and triage each on its own, not fold an unreviewed guess at their cause into a named exception. See the 05M Phase 1 PR history for specifics; `tests/run_all.py`'s own comment points here.
- Headless Chromium can refuse one element screenshot; `visual()` in e2e_tower.py retries once.
