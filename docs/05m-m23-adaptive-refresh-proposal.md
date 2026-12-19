# 05M Phase 4 Batch 3 (M23) — adaptive refresh / API-call budget: inventory, measured evidence, proposal

**Status: proposal and measurement document (this file, and the measurement-only scenarios it cites, change
nothing by themselves). Levers #1 and #2 of §5's candidate list below were subsequently implemented, under
separate owner approval, in a narrowly-scoped follow-up PR (`feat/05m-m23-refresh-backoff`) — see "Implementation
status" at the end of this document for exactly what landed, the measured before/after evidence, and which
levers (#3–#6, and cross-tab coordination) remain deferred and unimplemented.**

This is Batch 3 of 05M Phase 4. Batch 1 (`docs/progress.md`, Dec 18 2026) established that `core.js`'s existing
`opsTelemetry` (`opsNote`/`opsFlush`/`opsReport`) is **sufficient** for per-endpoint-class latency/error evidence
over the last 7 days, but **not sufficient alone** for a per-hour call budget, because it is bucketed per calendar
day and not attributed to which timer or trigger made the call. Batch 1 added one `page.clock`-driven scenario to
`tests/perf_05m.py` to supply that missing figure for Tower's own 60 s refresh (113 calls/hour). This document
completes the M23 assessment: a full recurring-timer inventory verified against the actual code (not just the
CLAUDE.md summary), three further measured `page.clock` scenarios, the multi-tab finding, the Bungie-published-
budget research result, and the adaptive-refresh proposal itself.

## 1. Complete recurring-timer inventory (verified against code, not assumed from CLAUDE.md)

Every `setInterval` in the repository was enumerated (`grep -rn "setInterval"`, excluding `tests/`) and each one's
actual body was read. Table below; "Bungie cost" means whether a Bungie.net API request can result from that timer
firing, not whether the timer itself always fires a request.

| Timer | File(s) | Period | Visibility-gated? | Backoff on failure? | Bungie cost |
|---|---|---|---|---|---|
| Auto-scan (`tickRefresh`) | index.html, armor.html, vendors.html, today.html | 1 s tick, `REFRESH_SECS=60` threshold with `-500 ms` slack | Yes (`autoRefreshOk`'s `!document.hidden`) | **No** on any of these four pages | Full scan: membership (cached after first) + manifest/defs (cached) + one profile read (+ vendor fan-out on vendors.html, see §1a) |
| Auto-scan (`tickRefresh`) | character.html, vault.html, shaders.html | 5 s tick, `REFRESH_SECS=60` threshold, strict `>` | Yes | **No** | One profile read per firing |
| Auto-scan (`tickRefresh`) | tower.html | 5 s tick, `REFRESH_SECS=60` threshold, strict `>` | Yes | **Yes** (`failCount`/`nextTry`, 1/2/4…15 min exponential) | One profile + one Tower-vendors read per firing |
| Auto-scan (`tickRefresh`) | loadouts.html | 5 s tick, `REFRESH_SECS=90` threshold, strict `>` | Yes (plus busy/editor/import/export/apply/optimizer guards) | **Yes** (`scanFailCount`/`scanNextTry`, same 1/2/4…15 min pattern, different field names) | One full Armor-3.0 profile read per firing |
| Focus/visibility re-scan | index.html only: `window.addEventListener('focus', ...)` and `document.addEventListener('visibilitychange', ...)` | event-driven, **15 s** minimum age (`autoRefreshOk(15e3)`) | N/A (the event itself requires the tab to be in front) | No | One scan per qualifying event — see §2.2, this is the one existing path already near the spec's flagged "15–20 s" rate |
| Focus/visibility re-scan | tower.html: `visibilitychange` only (two listeners: one for scan, one for `autoRenew`) | event-driven, 60 s minimum age (same as the timer) | N/A | No | At most one scan per becoming-visible event, see §2.1 |
| Auth-state poll | every page (`index.html`, `armor.html`, `character.html`, `loadouts.html`, `migrate.html`, `shaders.html`, `today.html`, `tower.html`, `vault.html`, `vendors.html`) | 20 s | **No** — reads `document.body.classList`/`auth.valid()` unconditionally regardless of tab visibility | N/A | Zero by itself (`updateAuthUi()`/`render()`, no `bungie()` call) **except** tower.html, where a flip calls `scan()` directly — see §2.3 for why that is still zero Bungie calls in the common case |
| `autoRenew` | every page | 30 s | **Yes** (`document.hidden` is one of several early returns) | N/A | Not a Bungie API call at all — see §2.4 |
| `sweepHolds` | core.js | 20 s | No explicit gate, but the body is `if (writeHold.size) sweepHolds();` | N/A | **Zero** — only inspects an in-memory/localStorage write-hold set; no request |
| Vendors "Xûr flip" redraw | vendors.html | 60 s | No explicit gate | N/A | **Zero** — `if (state.vend[state.vchar]) render();`, a pure redraw of already-held data |
| `renderStream` | stream.js, every page | 30 s | No explicit gate | N/A | **Zero** — redraws the in-memory stream array only, confirmed by reading the body (no `bungie()`/`fetch` call inside `renderStream`) |
| Home countdown labels | index.html | 1 s | No explicit gate | N/A | **Zero** — `textContent` update on `[data-hcd]` elements from an already-known timestamp |
| `is-loading` class toggle | shell.js | 300 ms | No explicit gate | N/A | **Zero** — `root.classList.toggle('is-loading', ...)` from `state.scanning`, no request |
| `tickRefresh`'s own 1 s clock display | tower.html/loadouts.html/etc. (the 5 s-tick pages' own countdown text, where present) | n/a, covered above | — | — | — |
| `pmWarn` | stream.js | **not periodic** — called once per completed profile read, dedupe is per-session-per-character via `sessionStorage pmWarn_<charId>` | N/A | N/A | **Zero** — a one-time status message, confirmed by reading the body: no `bungie()` call, writes only to `sessionStorage` and calls `setStatus` |
| `optimizerview.js` progress bar | `optimizerview.js` | 100 ms, only while a search runs | N/A | N/A | **Zero** — local engine progress redraw |

### 1a. Vendors fan-out is not a per-tick cost (resolved, not just flagged)

`vendors.html`'s `scan()` only calls `loadVendors()` — the function that can fan out to **up to 40** per-vendor
`GetVendor` reads when Bungie's bulk `GetVendors` answer comes back without sockets for sale items — when
`opts.vendors || !v || Date.now() >= v.due` (`vendors.html:600`). `v.due` is set once per vendor read to
`Math.min(...soon) + 60e3`, where `soon` is every vendor's own `nextRefreshDate` (`vendors.html:754`) — i.e. the
next Bungie-side reset time, not the next 60 s tick. So the steady-state 60 s `tickRefresh` on vendors.html costs
**one profile read per tick** (component 300 only); the up-to-41-call fan-out only happens again once vendor data
is actually due to refresh (typically the next daily reset, or Xûr's own arrival/departure window), which is well
outside a single simulated hour in the common case. This was confirmed by reading the gating code, not by building
a fixture with socketless sale items — flagged here as a **burst risk at the moment vendor data goes stale**, not a
per-tick repeat.

### 1b. The 05J Command Operations dashboard and `tools/ops/smoke.py`

Neither is a recurring in-browser timer; they are server-side cron and a CI/owner-run smoke script respectively,
out of scope for a per-tab API-call budget.

## 2. Measured evidence (`page.clock`, `tests/perf_05m.py`, `--only m23`)

Four scenarios, run under this file's existing conventions (mocked Bungie endpoints only, `service_workers='block'`,
250 ms RTT / 20 Mbps simulated network, CPU throttle ×1, Chromium only — see the file's own methodology header).
Raw JSON from an actual run (not reproduced from memory) is in the PR; headline numbers below.

### 2.1 Tower, visible, healthy (re-confirmed from Batch 1, scenario `m23_calls_per_hour_tower`)

**113 Bungie calls/hour**: 55 `read:profile` + 55 `read:vendors` + 3 `read:manifest-def`. 3600/55 ≈ 65.5 s average
interval — slightly over the nominal 60 s threshold, because the 5 s-tick check uses a strict `>` comparison, so a
firing can land anywhere in `(60 s, 65 s]` after the previous scan. This is the existing, already-shipped cadence,
not a new measurement result changing anything.

### 2.2 Tower, hidden tab for the whole simulated hour (new, scenario `m23_calls_per_hour_tower_hidden`)

`document.hidden`/`document.visibilityState` were overridden with a getter, installed **before** `page.clock`
and **before** `goto()` (so every one of tower.html's own already-shipped `!document.hidden` checks — in
`autoRefreshOk` and in the two `visibilitychange` listeners — see them for the whole hour, not just checks that
happen to run after a later injection).

- **While hidden: 3 total requests, all `read:manifest-def`, zero `read:profile` and zero `read:vendors`.** The
  dominant poll (profile + vendors) is confirmed to produce **zero** calls while the tab is backgrounded — this is
  existing, already-shipped gating working as designed, not new behavior.
- **The 3 `read:manifest-def` calls are an unexplained residual**, not accounted for by any timer in the §1
  inventory while `document.hidden` is true (the 20 s auth-poll interval was checked directly — see §2.3 — and does
  not call `bungie()` under a stable, non-expiring token). This batch could not fully root-cause the source of
  these 3 calls within its time box; it is reported honestly as an open item rather than attributed to a guessed
  cause. It is small (3/hour vs. 113/hour visible) and does not change the headline finding that visibility gating
  works for the dominant poll, but a future pass should trace it (candidate suspects: `entMany`/`ent()` cache
  revalidation inside `readVendors()`'s definition lookups, though `readVendors()` itself should not run at all
  while `scan()` is gated off — this needs an actual trace, not a guess, before anyone treats it as explained).
- **On becoming visible again: exactly 2 requests** (1 `read:profile` + 1 `read:vendors`), from tower.html's own
  `visibilitychange` listener (`if (!document.hidden && autoRefreshOk(...)) scan({silent:true})`) — a normal,
  single catch-up scan, not repeated, not zero. Also already-shipped behavior.

### 2.3 Auth-state poll (20 s) does not add Bungie cost while a token is valid, and tower.html's flip-triggered `scan()` call makes zero Bungie calls once the token has actually expired

Read directly from `tower.html`'s own `scan()`: `if (!auth.valid()){ await defsP; state.vend = []; state.tower =
null; render(); setStatus(...); return; }` — this check runs **before** any `bungie()` call for a profile or
vendor read. So even in the case the 20 s auth-poll's `was !== auth.valid()` comparison does flip and call `scan()`
(which it does not in the §2.1/§2.2 scenarios, since the token's `exp` was set 2 hours out, well past the simulated
hour), the resulting `scan()` call makes zero network requests once the token is actually invalid. This was
confirmed by reading the code path rather than guessed; a dedicated expired-token variant was not run as a
separate scenario since the code makes the early-return unconditional and unambiguous.

### 2.4 `autoRenew` — stated limitation, not measured

`autoRenew()` (`core.js`) returns `false` immediately when `location.protocol !== 'https:'`. This harness — like
every `tests/*.py` script in this repository — serves the app over plain `http://127.0.0.1` (`tests/localserver.py`),
so `autoRenew` can never be exercised under this measurement harness. This is a stated limitation, not a silent
omission. Separately: `autoRenew` is not a Bungie API data call at all — it is a full-page `location.href` redirect
to `bungie.net/en/OAuth/Authorize`, which returns immediately for an already-approved app and lands back on
`handleOAuthRedirect`, which then runs a normal page scan. Its real cost is one OAuth exchange plus one full page
load's worth of calls, at most once per token lifetime (~1 hour) per tab, additionally bounded to at most once per
3 minutes by its own `sessionStorage renewAt` loop guard.

### 2.5 index.html's uncontrolled 15 s focus/visibility path (new, scenario `m23_focus_scans_index`) — the most important finding in this batch

index.html's own `window.addEventListener('focus', () => { if (autoRefreshOk(15e3)) scan({silent:true}); })` (and
an equivalent `visibilitychange` listener) is gated at only **15 seconds**, far looser than every page's own
60–90 s auto-refresh timer, and **this is already-shipped code, not something this batch adds**. A synthetic
`focus` event was dispatched every 16 s for the simulated hour (16 s, not 15 s, so the gate's strict `>` comparison
is not fighting measurement-boundary jitter on every tick) — the native rate a person who alt-tabs quickly can
already produce today, no exploit, no new trigger invented for this measurement.

**Result: all 225 dispatched focus events (3600/16 = 225) triggered a scan: 225 `read:profile` calls/hour, plus 4
`read:manifest-def`, 229 total.** Compared like for like: **225 `read:profile` calls/hour versus Tower's own 55
`read:profile` calls/hour is approximately 4.1×**; **229 total calls/hour versus Tower's own 113 total calls/hour
is approximately 2.0×** (Tower's total includes 55 `read:vendors` calls that this path never makes, which is why
the profile-only ratio is roughly double the total-call ratio). From a single tab, from behavior a
player can already produce by alt-tabbing, with no app change. This is the single clearest piece of evidence that
the spec's own concern — "no 15–20 s polling... without benchmarks/approval" — already has a loophole in shipped
code, via an **event-driven** path rather than a timer. The fix for this (see §5) is not a new cadence; it is
raising the **existing** 15 s floor to match the other pages' own steady-state cadence, which only ever makes this
path **slower**, never faster.

### 2.6 One `bgLabel` trigger's real cost — measured, not estimated (new, scenario `m23_bglabel_trigger_cost`)

`bgLabel()` (stream.js) loads the other kind's own page (`index.html` for `weapons`, `armor.html` for `armor`) in a
hidden 1px iframe, which runs that page's own full `scan()` — this was driven through the exact same technique
`tests/e2e_m22_drop_enrichment.py` already uses deterministically: scan armor.html with one item, then call
`window.trackDrops(profile(2))` directly to introduce one new weapon item, which schedules `bgLabel('weapons')`
~2 s later. Bungie (`bungie.net`) and non-Bungie (`raw.githubusercontent.com` wishlist) requests were counted
**separately**, since the M23 budget question is Bungie-only — a new item is usually outside `wlSlim.covered`, so
it pulls the full wishlist lists, which is GitHub bytes, never a Bungie call.

- **First 10 s (the iframe's initial load and scan): 3 Bungie calls** (1 `read:manifest`, 1 `read:profile`, 1
  `read:manifest-def`) **+ 5 wishlist (GitHub) requests** (the full `PRESETS` list, not the slim cache, since the
  new item falls outside `wlSlim.covered`).
- **Through the iframe's own 150 s forced teardown: 7 Bungie calls total** (3 `read:manifest`, 3 `read:profile`, 1
  `read:manifest-def`) — **more than the first-10s figure**, confirming that the iframe's own `tickRefresh` (it is
  a normal index.html page load, so it registers index.html's own 1 s-tick, 60 s-threshold auto-scan exactly like
  any other index.html tab) fires at least one additional scan before the iframe is torn down at 150 s. **The cost
  of one `bgLabel` trigger is therefore not a flat one-time charge of ~3 Bungie calls; it is up to ~7**, bounded
  only by the iframe's own 150 s lifetime and whatever that inner page's auto-scan does in that window. Capped,
  per `bgLabel`'s own `sessionStorage relabelAt:*` dedupe, to at most once per kind per 3 minutes — i.e. at most 20
  triggers/hour per kind (weapons and armor are the only two kinds), a theoretical ceiling of ~40 triggers/hour if
  a stream of continuously-arriving new, unrated-kind drops kept re-triggering it (an edge case, not a steady
  state), which would add up to ~280 Bungie calls/hour on top of whatever page is actually open — this is reported
  as a bound, not claimed as a typical outcome.

## 3. Multi-tab multiplier — confirmed structurally, not implemented

Grepped the whole repository for `BroadcastChannel` (zero matches anywhere) and `navigator.locks` (seven matches:
`cloud/cloudsync.js`, `core.js` ×3, `gamedata.js`, `gamedata.worker.js`, `loadouts.html` ×2, `loadouts.js`,
`migrate.html`). Every one of those `navigator.locks` uses is for **write serialization** —
`d2rc-apply:<owner>` (Apply Loadouts / Apply god perks), `d2rc-write:<key>` (per-item write holds), `d2rc-cloud:
<owner>` (cloud sync) — never for polling coordination or leader election among tabs. There is **no mechanism
anywhere in this codebase that elects one tab to poll on behalf of others.**

**Conclusion, stated plainly: N tabs of the same page (or any mix of pages, each independently polling) produce
N× the single-tab call rate for every timer in §1, with no coordination.** A user who leaves a Tower tab and an
index.html tab open, each in front at different times (so each independently satisfies its own `!document.hidden`
gate), is already paying both pages' steady-state cost simultaneously: 113 + ~60 (index.html's own 60 s steady
cadence, not the 15 s focus-triggered one) ≈ 173/hour just from two ordinary tabs, before any focus-cycling or
`bgLabel` bursts are added. **This is almost certainly the single largest avoidable source of API load in the
app** — but implementing cross-tab coordination (a `BroadcastChannel`- or `navigator.locks`-based leader election
for polling) is explicitly **out of scope for this proposal**. It overlaps the separately-held Web Locks
remediation work referenced in project memory (`05h-acceptance-failure-01.md` and related entries) and must not be
designed or started here. This document only states the finding and defers the fix.

## 4. Bungie-published API budget — research result

Checked first whether this repository already has this research (it does): `docs/deep-scan-api-audit.md` line 28,
verbatim:

> No numeric rate limit is documented in any page read. Bungie's account policy only says that accessing the
> public Bungie.net and Companion web APIs is allowed in a manner that "does not create an unreasonable load"
> (https://help.bungie.net/hc/en-us/articles/360049517431). The only documented number is `InsertSocketPlugFree`
> "initially rate limited to 2 socket actions per second per user" (changelog, 2021). The 25 requests per second
> figure in our notes is community knowledge, **not confirmed by an official source**; do not state it as fact in
> code or UI.

A single reconfirmation attempt (one `WebFetch`, as instructed — not a research spree) against that same
`help.bungie.net` URL today returned **HTTP 403** (the site's own bot protection, not a content change — the same
family of block every automated client already hits against Bungie-adjacent help pages). This does not overturn
the existing, already-reviewed citation; it only means today's attempt could not independently re-verify the exact
wording a second time. The finding stands as already documented in this repository:

- **No numeric Bungie-published read-call budget exists**, anywhere this project has found, in `help.bungie.net`,
  the API documentation, or the Terms of Use (`docs/deep-scan-api-audit.md` line 189: "No numeric rate limit found
  in any official source"; the ToU's own requirement is cited as "reasonable request volumes, with no number").
- The only official number anywhere is **`InsertSocketPlugFree`: 2 socket actions/sec/user** (a *write* throttle,
  already reflected in this project's own CLAUDE.md "Bungie action limits" section and `core.js`'s
  `ACTION_RETRY`/throttle handling) — not a read budget, and not comparable to the read-polling numbers in §2.
- The commonly-cited **25 requests/second figure is community knowledge, not an official Bungie source**, and
  must not be stated as fact.

**Any proposed read-call budget in this document is therefore explicitly self-imposed, based on observed
behavior and the "does not create an unreasonable load" guidance, pending owner approval — never framed as a
Bungie requirement.**

## 5. The adaptive-refresh proposal (not implemented)

Mapping the spec's own M23 acceptance language to what already exists vs. an actual gap, from the evidence above:

| Spec condition | Status |
|---|---|
| Respects visibility | **Already exists**, every page, verified by §2.2's measured zero-while-hidden result — not new |
| Account binding | Already exists (`acctTicket`/`ticketLive`, checked on every `scan()` before acting on a late answer) |
| Dedupe | Already exists (`state.scanning` guard on every page; `myMemberships` sessionStorage cache; `bgLabel`'s 3-min per-kind dedupe) |
| Bounded API volume | **Partial** — bounded per-page by each page's own threshold, but §2.5 and §3 show two paths (index.html's 15 s focus floor, and the lack of cross-tab coordination) that are not bounded against a determined or merely fast-alt-tabbing user |
| Rate/backoff | **Partial** — only tower.html and loadouts.html back off on failure (§1); the other seven pages keep polling at full nominal rate through repeated 5xx/throttle answers |
| Stale-data conditions | Already exists and was strengthened in Batch 2/M21 (`responseMintedTimestamp`-based freshness, `streamFreshness()`) |

**Candidate levers for a future, separately-approved implementation PR — every one of these only ever makes a
cadence slower or unchanged, never faster, per the owner's explicit constraint; none is implemented here:**

1. **Raise index.html's 15 s focus/visibility minimum age** to match its own 60 s steady-state threshold (or at
   minimum, to Tower's 60 s pattern for the same kind of event). This directly closes the §2.5 finding — the
   single clearest actionable item in this batch.
2. **Add failure backoff to the seven pages that currently have none** (index, armor, vault, character, shaders,
   vendors, today), reusing the exact `failCount`/`nextTry` (or `scanFailCount`/`scanNextTry`) pattern tower.html
   and loadouts.html already ship, rather than inventing a new one.
3. **Back off further when `responseMintedTimestamp` hasn't advanced between two reads** (Bungie is answering from
   its own cache; polling faster cannot produce fresher data in that case) — builds directly on the M21 freshness
   capture already in `core.js`/`stream.js`.
4. **Slow down (never speed up) while the tab is visible but idle** — e.g. no input and no account activity for
   some minutes — using the same kind of idle signal `autoRenew()` already reads (`lastInput`).
5. **On Tower specifically, consider reading vendor data less often than profile data**, since vendor contents
   mostly change at daily reset (already evidenced by §1a's `due` gating for the per-vendor fan-out) — profile
   (for drops/postmaster/freshness) may have more reason to stay at the current cadence than the bulk vendor read
   does.
6. **Cap `bgLabel`'s total cost explicitly** if a future review of real usage shows the theoretical ~40
   triggers/hour ceiling (§2.6) is ever approached in practice — not needed today on the evidence gathered, flagged
   for monitoring via `opsTelemetry` rather than acted on now.

**Explicitly out of scope for this proposal:** any cross-tab coordination (`BroadcastChannel`/`navigator.locks`
leader election) to address §3's multi-tab multiplier. That work is held separately per project memory and must
not be started, designed in detail, or implemented from this document.

**No cadence at 15–20 s is proposed, anywhere, for anything.** Every lever above is a slowdown, a cap, or an
unchanged status quo.

## Awaiting owner approval before any implementation

This document is measurement and proposal only. The companion `tests/perf_05m.py` scenarios it cites make no live
Bungie calls and change no application behavior (confirmed by `perf_05m.py`'s own baseline-authorization check,
which refuses to run if any app file outside the M21-authorized `stream.js`/`core.js` diff has changed since
`d81cfe0`). No lever in §5 is implemented here. Any actual refresh-policy change — including the single clearest
item (#1, the index.html 15 s floor) — needs separate owner approval before a future implementation PR, per the
Advisor Escalation Policy's requirement to consult before touching `bungie()`/account-binding paths and before any
Bungie-write-adjacent change.

## Implementation status (Dec 18 2026, follow-up PR `feat/05m-m23-refresh-backoff`)

Owner approved exactly levers #1 and #2 of §5's candidate list for implementation, with the other four levers and
cross-tab coordination explicitly held out. What landed:

- **Lever #1**: index.html's `window.addEventListener('focus', ...)` and `document.addEventListener('visibilitychange',
  ...)` call sites now gate at `autoRefreshOk(60e3)` instead of `autoRefreshOk(15e3)` — matching the 60-90 s order
  every other page's own steady-state auto-refresh timer already uses. No other page's own 15 s focus-listener
  floor (armor.html, vendors.html, today.html, character.html, vault.html, shaders.html) was touched: the measured
  finding and the owner's approval were specific to index.html.
- **Lever #2**: the exact `failCount`/`nextTry` pattern tower.html already ships (reset to 0 on success; on
  failure, `nextTry = Date.now() + Math.min(15*60e3, 60e3*2**(failCount-1))`; checked only for a **silent** ambient
  trigger, never for an explicit user-initiated refresh) was added to the seven pages §1's table marked "No":
  index.html, armor.html, vendors.html, today.html, character.html, vault.html, shaders.html. Three of those pages
  (index.html, armor.html, character.html) pass `opts.silent: true` for a deliberate, non-ambient rescan too (a
  Refresh-button click that stays quiet when data is already on screen, or a rescan that follows a confirmed write
  such as a mod apply, a move, or a postmaster pull) — those call sites now also pass `opts.manual: true`, and the
  backoff gate checks `opts.silent && !opts.manual`, so none of them is newly held back by a backoff earned by an
  unrelated earlier ambient failure. This is the one deliberate deviation from a literal tower.html copy, made
  necessary by index.html's/armor.html's/character.html's own pre-existing call patterns (tower.html's own manual
  refresh never passes `silent: true` at all, so it never needed this distinction).

**Measured before/after (`tests/perf_05m.py --only focus`, scenario `m23_focus_scans_index`, same synthetic 16 s
focus cadence for a simulated hour, same mocked endpoints)**:

| | read:profile calls/hour | total calls/hour |
|---|---|---|
| Before (commit `cf974e9`, measured via `--root`/`--rev`) | 225 | 229 |
| After (this PR) | 59 | 63 |

A ~3.8x reduction, now close to `m23_calls_per_hour_tower`'s own 55 read:profile calls/hour baseline. The
backoff fix (lever #2) was verified numerically for index.html with a new deterministic test,
`tests/e2e_scan_backoff_sevenpages.py`: a failing silent scan is held back while `failCount>0` and
`Date.now() < nextTry`; the five-failures-in point lands at the 15-minute cap (`Math.min(15*60e3,
60e3*2**(failCount-1))` with `failCount=5` would be 16 min, capped to 15); a manual `scan({force:true})` and a
silent-but-manual `scan({silent:true, manual:true})` both bypass an active backoff; and a single success resets
`failCount` to 0 so the next failure restarts the doubling sequence at roughly one minute, not a stale escalated
value. The same four code pieces (init, guard, success reset, failure increment) were added identically to the
other six pages; a smoke check confirmed each of the seven loads, auto-scans successfully under the mocked
fixtures, and exposes `state.failCount` as a number, with zero page errors — full behavioral backoff coverage
matching `tests/e2e_scan_backoff_sevenpages.py`'s depth was not repeated six more times, since all six pages copy
the identical four-piece pattern from the same tower.html source as index.html.

**Explicitly still deferred, not implemented by this PR:** lever #3 (back off further when
`responseMintedTimestamp` hasn't advanced), lever #4 (slow down while visible but idle), lever #5 (read Tower's
vendors less often than its profile), lever #6 (cap `bgLabel`'s total cost), and cross-tab/multi-tab polling
coordination (`BroadcastChannel`/`navigator.locks`), which remains explicitly out of scope and untouched. §3's
multi-tab multiplier finding therefore still applies to the fixed code exactly as it did before this PR; it is
unaffected by either lever landing.

The Advisor Escalation Policy's central-dispatch consultation trigger (`bungie()`/`bungieAction()`) was not
triggered: every change in this PR is page-level `scan()`/`autoRefreshOk()` logic and initial-state-object fields,
confirmed by a diff review limited to those regions in each of the seven files; no shared dispatch code
(`core.js`, `stream.js`) was touched.

### Corrective commit (Dec 18 2026, same PR): today.html's rotation-backoff gap

Found by owner/independent review of the implementation above, not by this batch's own prior measurement.
today.html is the one page, of the seven lever #2 touched, with a *second* independently-scheduled fetch inside
its own `scan()`: the public weekly rotations (`/Destiny2/Milestones/`), reloaded only once `Date.now() >=
state.pubDue` (`pubDue` set by `nextReset()`), separately from the character Profile read the ambient
`failCount`/`nextTry` pair above actually protects. The Milestones fetch was wrapped in its own inner
`try { ... } catch (e){ state.pubErr = e.message || 'unavailable'; }` that never re-threw. So when Milestones
failed repeatedly but the character Profile read (right after it, in the same `scan()` call) kept succeeding,
execution still reached the unconditional `state.lastScan = Date.now(); state.failCount = 0;` near the end of
`scan()` — resetting the *shared* ambient counter despite the Milestones failure, and leaving `pubDue` stuck in
the past (it only advances on the Milestones success branch). `tickRefresh()`'s own per-second check
(`if (state.pub && Date.now() >= state.pubDue && !state.scanning){ scan({silent:true}); return; }`) had nothing
else gating it, so nothing ever stopped a fresh Milestones attempt from firing roughly once a second,
indefinitely, for as long as Milestones kept failing and the character read kept succeeding.

Reproduced first as a failing test (`tests/e2e_today_rotation_backoff.py`) against the unpatched head
(`11204e2`): `state.pubDue` forced into the past, Milestones failing on every call, Profile succeeding on every
call — **6 real Milestones requests measured in ~6.5 seconds of wall-clock time**. Fixed with an independent
`state.rotFailCount`/`state.rotNextTry` pair (identical 1/2/4…15-minute doubling formula), gating both the
Milestones fetch attempt itself and `tickRefresh()`'s `pubDue`-passed retrigger, plus a visible stale-rotations
note (This week's section header and the footer timestamp line) once backed off past the due date, following
tower.html's own "last good read, overdue" wording pattern. Same test, same scenario, after the fix: **1 request
in the same ~6.5 s window**; later checks in the same run confirm the 15-minute cap and the reset-then-restart
behavior. The ambient `failCount`/`nextTry` (character-read) path was confirmed unaffected in both directions —
a concurrent Milestones failure never touches it, and this fix doesn't change its own formula or gating.

**Automatic rotation retries back off on this schedule; the "Load today" button's own explicit refresh always
bypasses the delay.** The gate is `opts.force || ((!state.pub || due) && now >= rotNextTry)`, so a manual click
— which calls `scan({ force: true })` directly — always attempts the Milestones fetch immediately, never waiting
out an active backoff window, while an ambient (silent, tick-driven) attempt still respects it. This was not true
of the gate's first version, which required `now >= rotNextTry` unconditionally and so also held back the manual
click during backoff — a regression caught by owner/independent review and fixed in a second commit on the same
PR. The fix was proven with a regression test that calls `scan({ force: true })` directly (via `page.evaluate`,
not a simulated button click) while the rotation-backoff window is open and Milestones is still failing: the
call's own Milestones attempt is confirmed to reach the network (the request counter advances by exactly one)
even though the backoff timer has not yet expired.

The other five pages lever #2 touched (armor.html, vendors.html, vault.html, character.html, shaders.html) were
individually audited for the same bug shape — an inner swallowed failure combined with its own due-date field
and an unconditional tick-level retrigger — and none has it: their own swallowed inner failures (`readSpace`,
`readInventory`, `loadStatDefs` on vault.html/character.html) have no independent due-date field and retry only
at the normal `REFRESH_SECS`-gated `tickRefresh()` cadence, bounded regardless of the sub-read's own outcome.
today.html remains the only one of the seven with a second, independently-scheduled fetch inside `scan()`.

Coverage is now precisely: index.html has full behavioral coverage (60 s floor plus ambient backoff,
`tests/e2e_scan_backoff_sevenpages.py`); today.html has full behavioral coverage for **both** its ambient
character-read backoff and its independent rotation backoff (`tests/e2e_today_rotation_backoff.py`, this
commit); the remaining five pages still have only the smoke check described above — no deeper coverage was added
to them, because no equivalent bug was found. This does not change M23's overall status (still a partial
implementation of the six-lever proposal); it closes the today.html rotation-backoff gap specifically. Not
consulted: the Advisor Escalation Policy's trigger, for the same reason as above — the change stays confined to
today.html's own `scan()`/`tickRefresh()` and initial state, plus the new test file.

## M23 acceptance evidence against the literal spec text (05M M19/M20/M23/M29 completion batch, Dec 19 2026)

The owner approved deferring levers #3–#6 and cross-tab coordination (unchanged by this entry). This section
assembles direct, cited evidence that the *literal* M23 acceptance sentence from
`docs/05m-revision-2.1-specification.md` — **"Candidate adaptive refresh respects visibility, account binding,
dedupe, bounded API volume, rate/backoff and stale-data conditions; no 15–20 s polling enabled without
benchmarks/approval"** — is independently satisfied by what is now merged, point by point. This is a narrower
claim than "the six-lever proposal is complete": it is not.

1. **Visibility handling.** Every page's own `autoRefreshOk(minAge)` includes `!document.hidden` (confirmed by
   grep across index.html, armor.html, vendors.html, today.html, character.html, vault.html, shaders.html,
   tower.html, loadouts.html — nine of nine; e.g. `index.html:2298`, `armor.html:1677`,
   `tower.html:1033`). Predates this PR, unchanged by it. Confirmed as still present and unweakened: `git diff
   cf974e9 37a37d0 -- index.html armor.html vendors.html today.html character.html vault.html shaders.html` shows
   no line removing or altering a `document.hidden` check.

2. **Account binding.** Out of scope for this specific refresh-cadence work; the mechanism this spec clause
   protects is `bungieAction`'s `actBind()`/`acctTicket()`/`actLive()` (core.js:936, :1008, docs in CLAUDE.md's
   "Every write is bound to the account that started it" note) and, on the read side, each page's own
   `acctTicket()`/`ticketLive()`/`staleAccount()` check inside `scan()`. Confirmed `git diff cf974e9 37a37d0 --
   core.js` is empty: this PR touched core.js not at all, so the binding mechanism is provably untouched.
   Separately, every one of the seven pages' own new `opts.silent && !opts.manual && state.failCount && ...`
   backoff gate sits strictly *after* the page's own `e.stale` branch, which returns early on a stale account
   ticket before `state.failCount` is ever incremented (confirmed by reading each page's own `scan()` catch
   block) — so a backoff count never gets attributed to the wrong account's read. One minor, non-blocking
   observation found while checking this: the seven pages' own `failCount`/`nextTry` fields are not reset by
   `accountReset()`/`clearPersonal()` on an account switch (tower.html's own original pattern has the same
   property — confirmed by reading `clearPersonal()` on tower.html, which does not touch `state.failCount`
   either). The practical effect is that a failure streak on account A can delay the first *ambient* (silent,
   non-manual) refresh for account B by up to the remaining backoff window (capped at 15 minutes) after a
   switch — manual refreshes are never affected (`opts.manual`/`opts.force` always bypass the gate, per item 7
   below). This is a pre-existing property of the pattern this PR copied from tower.html, not a regression
   introduced here, and it only ever *slows* a read, never multiplies or mis-attributes one — it does not violate
   "account binding" as the spec clause means it (a write landing on the wrong account), so it is recorded here
   as an observation, not treated as one of the seven gap items, and left unfixed in this batch per the
   explicit instruction to apply only the smallest correction for a genuine finding, not a speculative one.

3. **Request deduplication.** The `state.scanning` guard (`if (state.scanning) return;`, the first line of every
   page's own `scan()`) predates this PR and is unchanged by it (confirmed: none of the eight touched files'
   diff against d81cfe0/cf974e9 removes or alters this line).

4. **Bounded API volume.** Measured directly, not estimated: `tests/perf_05m.py`'s `m23_focus_scans_index`
   scenario shows index.html's own focus/visibility rescan path at **225 `read:profile` / 229 total calls per
   simulated hour before this work's fix, 59 / 63 after** (same 16 s synthetic alt-tab cadence, same mocked
   endpoints, `--root`/`--rev` before/after comparison against `cf974e9`). See item 7 below for why this same
   bound did not, until this batch's own corrective commit, actually apply to the other seven non-index pages.

5. **Rate limiting and failure backoff.** The `failCount`/`nextTry` exponential pattern (1/2/4…15 min, reset on
   success, `opts.manual`/`opts.force` always bypass) now covers index.html, armor.html, vendors.html,
   today.html, character.html, vault.html, shaders.html and (pre-existing) tower.html and loadouts.html — nine
   of nine pages. today.html additionally has its own independent `rotFailCount`/`rotNextTry` pair for its
   separately-scheduled Milestones fetch. Deterministic, request-count-asserting regression tests:
   `tests/e2e_scan_backoff_sevenpages.py` (index.html's floor and backoff, end to end) and
   `tests/e2e_today_rotation_backoff.py` (today.html's two independent backoffs), both wired into
   `tests/run_all.py` (glob-discovered, `tests/e2e_*.py`) and passing.

6. **Stale-data handling.** today.html's This week's section header and footer line show a stale-rotations note
   once backed off past the due date (`rotFailCount > 0 && Date.now() >= state.pubDue`), following tower.html's
   own existing "last good read, overdue" wording pattern (`armor.html`/`vault.html`/etc. have no independent
   second fetch inside `scan()`, so they need no equivalent note — confirmed by the same per-page audit recorded
   in the "corrective commit" entry above, not reasserted here).

7. **No unauthorized faster polling — gap found, and corrected in this batch.** Re-reading the merged diff
   directly (`git diff cf974e9 37a37d0 -- index.html armor.html vendors.html today.html character.html
   vault.html shaders.html`, plus the two corrective commits `d14976d` and `870646d`) confirms the PR's own
   change was exactly one increase (index.html's focus/visibilitychange floor, 15 s → 60 s) plus backoff
   additions (which only ever slow a retry down, never speed one up) — never a decreased floor and never a new,
   faster timer anywhere. **However**, assembling this evidence surfaced a genuine gap the M23 implementation
   PR's own "full recurring-timer inventory" table had missed: that inventory's own §2.1 row described the
   uncontrolled 15 s focus/visibility re-scan path as **"index.html only"**, but the exact same
   `window.addEventListener('focus', () => { if (autoRefreshOk(15e3)) scan({silent:true}); })` pattern was, in
   fact, *also* present and unfixed on armor.html, vendors.html, today.html, character.html, vault.html,
   shaders.html and tower.html (armor.html had a second copy of the same pattern on its own `visibilitychange`
   listener too) — confirmed directly by `grep -n "autoRefreshOk(15e3" *.html` against the pre-fix tree, not
   assumed from the inventory's own prose. That means the exact unbounded 15 s path the index.html fix (lever
   #1, item 4 above) addressed and measured was, until this correction, still live and unaddressed on seven
   other pages — the same "15–20 s polling enabled without benchmarks/approval" condition the spec clause
   names, simply on different pages than the ones already fixed.

   **Correction applied in this same batch** (smallest possible fix, mirroring the exact, already-approved,
   already-measured index.html change, never a new pattern or a redesign): `autoRefreshOk(15e3)` →
   `autoRefreshOk(60e3)` on each of the seven pages' own `focus` listener, and on armor.html's own extra
   `visibilitychange` listener (tower.html's own `visibilitychange` listener was already correctly gated at its
   own `REFRESH_SECS * 1000` = 60 s and needed no change). Left deliberately unchanged: armor.html's own
   `pageshow`-triggered `autoRefreshOk(15e3)` check (armor.html, the `if (!e.persisted) return;` handler) — this
   fires only once, on a user-driven back/forward navigation restoring the page from the browser's bfcache, not
   on any periodic timer, so it is not "polling" in the sense this spec clause means, and widening this specific
   fix to touch it would have gone beyond the smallest correction for the actual gap found.
   `tests/perf_05m.py`'s own baseline-authorization exclusion list was widened to add `tower.html` (the only one
   of the seven not already listed there for the earlier M23 implementation PR's own backoff-pattern changes),
   with the reasoning recorded inline in that file.

**Net**: items 1, 2, 3, 5, 6 and 7 (after its own correction) are satisfied by what is now merged; item 4 is
measured and bounded for index.html and, by the same already-proven fix pattern plus a deterministic regression
test (below), now applies to the other seven pages too. The four deferred levers (#3–#6 of the six-lever
proposal) and cross-tab coordination remain owner-approved deferrals, not open gaps against this literal spec
sentence: nothing in the sentence requires them, only that no *unapproved* 15–20 s polling exist, which is now
true everywhere this inventory can find it.

**What was measured, and what was not.** This batch did not re-run the full `m23_focus_scans_index`-style
`page.clock`, simulated-hour, request-per-hour scenario against each of the other seven pages individually (that
would need seven more hour-long `page.clock` fixtures, one per page, each with its own mocked profile/manifest
shape, purely to re-confirm a number already known from index.html's own measured fix). What was added instead,
deterministic and request-count-based rather than wall-clock (`tests/e2e_scan_focus_floor_sevenpages.py`, wired
into `tests/run_all.py`): for each of the seven pages, a negative control (a focus event 16 s after the last
scan must NOT trigger a rescan — confirming the 15 s floor is genuinely gone, not merely untested) paired with a
positive control (a focus event 65 s after the last scan DOES trigger exactly one rescan — confirming the 60 s
floor itself genuinely works), plus armor.html's own extra `visibilitychange` listener checked the same way. All
twenty-two checks (three per page, four for armor.html, across seven pages) pass. This is the same style of
proof `tests/e2e_scan_backoff_sevenpages.py` already uses for index.html, applied to the other seven pages for
the one piece of that pattern (the floor itself) that had not actually been fixed on them until this batch.
