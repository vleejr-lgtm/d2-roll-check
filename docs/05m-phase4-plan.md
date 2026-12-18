# 05M Phase 4 — read-only baseline and execution plan (M19–M24, M29)

Prepared Dec 18 2026, against main `d81cfe0` (post PR 138). Originally read-only reconnaissance; Batch 1 (section 3, item 1) has since been **executed and is complete** — see the status note after section 5.

## Status: Batch 1 complete (Dec 18 2026)

The owner approved, Dec 18 2026: the CI-gate/reported-only split (section 2); running Batch 1's baseline measurement immediately (mocked Bungie only, no live calls); Manifest, Vault, Loadouts, Armor Optimizer, navigation and Activity Stream coverage; proposed regression budgets from measured evidence; verifying M22 with a deterministic fixture rather than reimplementing it; assessing `opsTelemetry` sufficiency for M23 before adding instrumentation.

Delivered: `tests/perf_05m.py` (baseline harness, N=20, Chromium only, mocked Bungie), `tests/e2e_m22_drop_enrichment.py` (closes M22 by evidence, runs in CI), and `docs/master-roadmap.md` / `docs/progress.md` updates (the roadmap-authorization update proposed in decision 5 below was folded into this same PR, per the owner's "one baseline PR" instruction, rather than opened as a separate docs PR). Full measured numbers, metadata and proposed budgets are in `docs/progress.md`'s Dec 18 2026 entry — not duplicated here.

Decisions 1 and 2 below are answered (yes, and "now", respectively). Decisions 3 (WebKit) and 4 (M24 desk-research-only) are now **answered**, owner decisions recorded verbatim Dec 18 2026 (same turn as the review-fix pass below):
1. "Chromium-only performance benchmarking is accepted, with the limitation documented."
2. "M24 is official-source desk research only. No live API probe."
3. "Wall-clock performance budgets remain reported evidence, not CI gates."

## Review-fix pass (Dec 18 2026, PR 139)

An independent review of PR 139 (the Batch 1 PR, still open at review time) found six correctness/rigor problems before merge: CPU
throttling advertised but unverified; the Loadouts scenario missing the documented network-latency simulation;
no per-run request/byte counts; a non-exact origin check; no validated way to measure a different revision; and
a weak M22 assertion order. All six are fixed on the same `docs/05m-phase4-baseline` branch — see
`docs/progress.md`'s "05M Phase 4 Batch 1 — review fixes and corrected measurement (Dec 18 2026, PR 139)" entry
for the full before/after evidence and the corrected numbers, which supersede Batch 1's original table (kept for
history, not deleted). No scope beyond these six fixes and the owner decisions above was added in this pass.

## 1. What already exists (inventory, with citations)

### M19/M20 — cold/warm performance baselines, page-level budgets

Ten `tests/perf_*.py` scripts and `tests/bench/` exist, but methodology is inconsistent:

| Script | Samples | Percentiles | Mocked Bungie delay | Covers |
|---|---|---|---|---|
| `perf_05k.py` / `perf_05k_opt.py` | 10 runs (5 at 4x CPU throttle) | p50/p95 | 250ms + gzip-at-20Mbps | manifest/cache load, before/after comparison |
| `perf_roll.py`, `perf_load.py`, `perf_move.py`, `perf_pull.py` | 2–3 raw samples | none | partial | roll card, Vault open, character-to-character move, postmaster pull |
| `perf_studio.py`, `perf_05l.py`, `perf_05j.py` | 3–15 samples | none | partial | Loadout Studio, workflows |

`perf_roll.py` is confirmed (by its own 3-sample arrays) to be the source of CLAUDE.md's cited "Speed" numbers (e.g. 344/241/223 ms) — **those numbers are single-machine, single-run samples, not a baseline methodology**, and should not be cited as Phase 4's starting point.

None of these run in CI or through `run_all.py` — it says so explicitly: perf scripts are "run by hand" and compare against an older checkout, not an absolute truth.

**Gap:** no unified, percentile-based baseline exists across Vault, Loadouts/Studio, Armor Optimizer and navigation. `perf_05k.py`'s methodology (10 runs, throttled + unthrottled, p50/p95, explicit "don't read as real-world" caveat) is the only one worth generalizing.

### M21/M22 — Activity Stream freshness and new-drop/enrichment decoupling

**M22 is functionally already satisfied today**, undocumented as such: `stream.js`'s `trackDrops` renders a new drop immediately from basic item info (type/tier/power only) and never blocks on wishlist/god-roll enrichment; enrichment backfills later through `bgLabel`'s hidden iframe and a `storage` event. The fixture needed for M22 is a verification/regression test confirming this ordering, not new product behavior.

`responseMintedTimestamp` is already captured (`state.bungieTime`) on index.html, armor.html, vendors.html, tower.html, and in loadouts.js/gameloadouts.js/applyloadout.js — but nothing today compares it against local poll-start/render time to produce a latency number. **M21's actual gap is a measurement and display layer, not new data collection.**

### M23 — adaptive refresh, throttling, API-call budget

A bigger asset exists than the roadmap text implies: `core.js`'s `opsNote`/`opsFlush`/`opsReport` already keep, per Bungie endpoint class, 7 days of request counts, error/timeout/throttle/retry counts, **and p50/p95 computed from up to 40 observed real latencies per class**. This is a ready-made M23 budget evidence source requiring no new instrumentation.

Every existing recurring timer, inventoried (no single doc lists them together today — that's the actual gap):
- `autoRenew` — ~30s, every page, sign-in renewal
- Tower refresh — 60s with exponential backoff (PR 114's refresh-storm fix)
- Labeler iframes (`bgLabel`) — 3-minute/150s dedupe, at most once per kind
- `pmWarn` — once per session per character, not periodic

**No existing timer runs anywhere near 15–20s.** The spec's own text says not to enable that without benchmarks and approval — noted as a hard constraint below.

### M24 — official activity-completion signal (PGCR) feasibility

`docs/deep-scan-api-audit.md` mentions PGCR only as the storage/retention basis for milestone 07's activity history — not completion-signal timing or publication lag. No lag evidence exists anywhere in the repo today. `docs/deep-scan-bungie-question-DRAFT.md` is confirmed still **not sent**, and is scoped to API-derived-data redistribution terms generally, not PGCR lag specifically.

**M24 needs net-new desk research from official Bungie sources.** It does not need, and must not use, a live API probe — the Deep Scan live probe remains unauthorized, and measuring PGCR lag against live Bungie data would itself be new, unauthorized API usage.

### M29 — regression reporting (Activity Stream / performance half)

`run_all.py`'s `write_job_summary`, `ASSERTION_ALLOWLIST` and first-attempt preservation are confirmed production-complete and already generic (keyed by file name, not perf-aware). Since `perf_*.py` scripts are explicitly excluded from `run_all.py`'s discovery, there is no wiring today for perf-threshold-aware regression cases. This confirms the roadmap's "not started" with no surprises — the infrastructure to hang new cases on already exists; the cases themselves don't.

## 2. Design decision this plan surfaces (needs owner sign-off before coding)

**Wall-clock p50/p95 thresholds must not become CI gates.** On shared `ubuntu-latest` runners they will flake under load; under M07 (no retry for an unlisted assertion signature), that would force either weakening M07's guarantee or adding new allowlist entries — eroding a milestone already closed. Proposed split instead:

- **Deterministic CI gates** (safe to assert on): bytes transferred per page load, request count per page load, simulated API calls per hour of polling, and the M22 ordering assertion ("drop rendered before delayed enrichment resolves").
- **Timing distributions**: measured as an owner-run or local benchmark on a declared profile (mocked Bungie at the existing 250ms convention, Playwright 1.63 Chromium — WebKit optional, a stated machine, N ≥ 20 runs, cold = fresh context/empty IndexedDB/no service-worker cache, warm = second load). Reported in `docs/progress.md`, never gated in CI.

**M20 also needs an equivalence check before any optimization lands**: a golden snapshot of saved state and item results (the `verdicts:*` maps and the storage keys they write) from a fixture run, diffed before and after any change. This protects the hard rule that performance work never alters player state or item results.

## 3. Proposed PR batches (small, independently reviewable, in order)

1. **Baseline measurement + report. DONE (Dec 18 2026).** Generalized `perf_05k.py`'s methodology (N=20, p50/p95/min/max/IQR, explicit caveat) across Manifest, Vault, Loadouts, Armor Optimizer (delegated to `optimizer_bench.js`) and navigation. No app code changed. Output: measured baseline in `docs/progress.md`'s Dec 18 2026 entry, with proposed regression budgets (reported, not gated) for owner review.
2. **M21 — Activity Stream latency measurement only.** Compare existing `responseMintedTimestamp` capture against local poll-start/render time; display only. No new API calls, no polling change. Recommended next (not started).
3. **M22 — decoupling verification. DONE (Dec 18 2026), folded into Batch 1.** `tests/e2e_m22_drop_enrichment.py` proves the existing immediate-render/delayed-enrichment behavior deterministically, in CI. No product behavior change (it already worked); this closes M22 by evidence.
4. **M23 — adaptive refresh proposal.** Batch 1 completed the *assessment* half (opsTelemetry sufficiency, plus a `page.clock`-driven calls-per-hour scenario in `perf_05m.py`: Tower's existing 60s refresh makes 113 mocked calls/hour) but proposed **no refresh policy change**. The adaptive-refresh *candidate* itself is still to come: uses `opsReport`'s existing per-endpoint p50/p95/error data plus the new calls-per-hour evidence. Needs explicit owner budget approval before any polling cadence change, and an advisor consult before touching `bungie()` or account-binding paths (per CLAUDE.md's Advisor Escalation Policy). **No cadence at 15–20s will be proposed.**
5. **M24 — desk research document.** Official Bungie sources only (dev blog, API docs, TWIDs already partially reviewed by Deep Scan). No live probe, no new API usage.
6. **M29 — regression cases.** Wire the M21/M22/M23 deterministic assertions from steps 2–4 into `run_all.py`'s existing reporting infrastructure.

## 4. What this plan deliberately excludes

Per operating constraints: #125 (manual-recovery UX), #136 (Bounties), #137 (PvE/PvP labels), Web Locks remediation, real-account write-safety acceptance, the degraded scheduled-data-sync investigation, and anything from milestone 06. None of these are touched by Phase 4.

## 5. Decisions needed from the owner before PR batch 1 starts

1. Approve the CI-gate / reported-only split in section 2 (deterministic assertions in CI; timing distributions reported, never gated).
2. Approve running PR batch 1's baseline measurement now (local only, mocked Bungie, no live calls) — or hold until this whole plan is reviewed in writing first.
3. ~~Confirm WebKit should or shouldn't be included in the baseline measurement profile...~~ **Answered Dec 18 2026, verbatim: "Chromium-only performance benchmarking is accepted, with the limitation documented."**
4. ~~Confirm M24 stays desk-research-only, with no path to a live probe without separate authorization.~~ **Answered Dec 18 2026, verbatim: "M24 is official-source desk research only. No live API probe."**
5. ~~Confirm the master-roadmap.md M19–M24 rows get updated... as a standalone docs PR before batch 1 lands.~~ **Done, folded into this PR instead** of a standalone one, per the owner's instruction to keep Batch 1 to one baseline PR.
6. **Added Dec 18 2026, answered verbatim: "Wall-clock performance budgets remain reported evidence, not CI gates."**

No code has been changed. No optimization has begun. This plan and the inventory above are the baseline for that review.
