# Worker CPU: limits, measurements and proposals

## Limits (Cloudflare documentation, read Dec 1 2026)

| | Free | Paid |
|---|---|---|
| CPU per HTTP request | **10 ms** | 30 s default, up to 5 minutes |
| CPU per cron run | 10 ms | up to 15 minutes for hourly or longer intervals |
| Over the limit | Error 1102 | |

Waiting on network and database calls does not count
([platform limits](https://developers.cloudflare.com/workers/platform/limits/)).

## Local measurements (Dec 1 2026, `tests/cloud/cpu_bench.mjs`)

> **Not CPU time (found Dec 28 2026).** The bench of that time added up profiler samples that contained waiting: with a fake
> Bungie that answered 40 ms later one equip "cost" 82 instead of 22 ms. Do not use this table, nor the passkey figures
> taken with it in `docs/05i-webauthn-design.md`, against a limit. The corrected bench is described at the end of this page.

V8 profiler busy time of the worker's isolate, Ryzen 7 7800X3D, local D1. **Not Cloudflare's billed CPU time**; it
includes local binding overhead, and runs vary by 2 to 3 ms. Production may be faster or slower.

| Request | ms | Against 10 ms |
|---|---|---|
| Router / session | 0.2 / 0.5 | well within |
| Bungie reads up to 12 MB, streamed | 0.8 to 2.9 | within |
| Read with a token refresh | 6.8 | close |
| Live change (writes are off) | 7.8 | close |
| **Sign-in callback** | **8.0 to 11.4** | **at or over** |
| Sync push 1 / 5 / 10 builds | 7.1 / 9.0 / 9.4 | close |
| **Sync push 20 / 50 builds** | **10.9 / 15.6** (earlier run 12.0 / 17.3) | **over** |
| Sync pull / export page | 5.6 / 5.5 | within |
| Dashboard / daily cleanup | 2.0 to 4.8 / 1.6 | within |

**Free plan feasibility is not proven.**

## Cloudflare figures: staging (supplied Dec 23 2026)

Read by the owner from the Cloudflare dashboard for the Worker `d2rc-app-staging` and supplied as screenshots, which
are not in this repository. They are Cloudflare's figures, unlike the local measurements above, and they are **for the
whole Worker, all routes together**. The two sets below cover different things; do not combine them, and do not compare
either with the local CPU figures or with browser timings. The time window of the first set was not recorded.

### Current version only

Worker version `5ce5cca0-39cb-400b-8601-c374abf148e7`, application build `037b7d2f`.

| Measure | P50 | P90 | P99 |
|---|---|---|---|
| CPU time | 2.7 ms | 5.9 ms | **25 ms** |
| Wall time | 110 ms | 1.37 s | 8.56 s |
| Startup time | 30 ms | 44 ms | 58 ms |
| Memory | 4.53 MB | 5.56 MB | 7.16 MB |

297 HTTP invocations, 10 cold starts. Status: 200 285, 303 5, 403 4, 308 1, status 0 2, 429 0, 5xx 0. Exception rate
0.0%. Client disconnected 2. Subrequests: Bungie 136 (P99 response time 4.46 s), Cloudflare Access 63 (P99 283 ms).

No exceeded resources outcome was displayed. **The exact error 1102 count has not been verified as zero.** The Top
Errors panel had no data, and it is not filtered by Worker version.

### Seven days, all deployed versions

| Measure | P50 | P90 | P99 |
|---|---|---|---|
| CPU time (detailed latency panel) | 3.2 ms | 6.3 ms | **17 ms** |
| Wall time (detailed latency panel) | 255 ms | 1.61 s | 6.9 s |

The overview panel showed a CPU P99 of 15 ms and a wall time P99 of 9.61 s. The differences from the detailed panel are
recorded as shown; their reason is not known. About 6,210 invocations. Exception rate 0.0%, HTTP 5xx rate 0.02%, client
disconnected 19. Bungie subrequest P99 response time 5.18 s. About 2,810 HTTP 429 responses, concentrated on December
21 and absent from the current version's figures; **their source is not confirmed.**

### What this settles, and what it does not

- The bar is p99 below 8 ms with no error 1102 (below). **The CPU acceptance gate for each route remains open:** these
  figures are not per route.
- The aggregate P99 is above the project's target in both sets, and above the 10 ms per request limit in the table at
  the top. How Cloudflare treats those requests is not established here.
- **No Phase 2A performance regression has been established.** There is no before and after comparison under the same
  conditions.
- No paid plan, new infrastructure, database migration or CPU optimization is authorized.

## Fewer database trips for item changes and signed in reads (Dec 28 2026)

The checks are the same and are judged in the same order; some now travel together. No migration, nothing cached.

| Request | Trips before | Now |
|---|---|---|
| Equip, lock, transfer, Postmaster pull | 10 | **6** |
| The same, refused after the item read | 7 | **5** |
| Profile, item, vendor and membership read | 3 | **2** |
| A read that renews the token | 7 | **6** |

Now and then a request takes one more, to update when the session was last seen.

- Before an item change: the setting, the counter and the grant in one batch. Right before sending: session, setting and
  grant in one statement, so all three are from the same moment. A signed in read: the counter and the grant in one batch.
- The order of refusals is part of the contract: changes off, too many requests, sign in again; right before sending sign in,
  changes off, sign in again. No token is renewed before the setting and the counter passed.
- The grant row from the batch serves only the first look. Every later look reads it again, and every write to it depends on
  the row still being the one that was read.
- A failing batch before an item change is answered as `storage_unavailable`: nothing is claimed or sent.
- The operation id is still claimed in a step of its own before the item check, and the outcome and the security event are
  still saved apart.
- Rows written are the same (6 or 7 for an item change). An item change reads 2 more rows (13 instead of 11), because the
  counter asks for the setting itself: a request refused because changes are off is still not counted, and writes no more
  than before. Such a refusal reads 7 rows instead of 3. A read costs the same 4 rows.
- Tests: `tests/cloud/trips_tests.mjs`.

Local comparison of the old and the new code (Dec 28 2026, V8 profiler, 360 requests for each side in alternating batches, two
runs with the sides swapped, medians in ms). The same code against itself differs by up to 0.4 ms.

| Request | Run 1 | Run 2 |
|---|---|---|
| Equip | 11.5 to 9.5 | 12.2 to 10.1 |
| Transfer | 12.4 to 9.5 | 12.8 to 10.9 |
| Equip refused after the item read | 10.4 to 9.6 | 11.2 to 9.8 |
| Profile read, small answer | 3.2 to 2.4 | 3.9 to 3.1 |
| Session (code unchanged) | 1.25 to 1.34 | 1.59 to 1.38 |

**This is not shown to meet the bar below** (p99 below 8 ms for each route). These are local medians, not Cloudflare's CPU time;
only Cloudflare's own figure for each route on staging decides, and it was not measured for this change.

## Proposals (none implemented; expected savings unmeasured)

### Sign-in callback

What it does now: a rate limit write, the state delete, two Bungie calls, two key imports and two encryptions, then
separate database calls for the grant, ending the old session, the new session and the event.

| # | Change | Trade-off |
|---|---|---|
| C1 | Write grant, old session removal, new session and event in one `batch` | one transaction (also more correct); error handling must keep "the grant is saved before the session" |
| C2 | Cache imported encryption and HMAC keys per isolate | small gain; cache must follow key rotation |
| C3 | Use the platform rate limit binding for the callback instead of a database counter | approximate and per location; availability on the free plan not stated |
| C4 | Import the HMAC key once per request for address and actor hashes | trivial |

Order: C1, C2, then measure.

### Large sync pushes

The cost has a fixed part of about 7 ms and grows per record: two hashes, building the body text, a full build
normalization, and two prepared statements per record.

| # | Change | Trade-off |
|---|---|---|
| S1 | **Lower the browser's batch** to about 5 records or 16 kB for builds, and the server maximum from 50 to 15 | smallest change; keeps each request near 9 ms but not far below; more requests, so a first upload hits the push limit sooner (raise it with the same total work in mind) |
| S2 | Build the body text once and hash that | small gain |
| S3 | Multi row inserts (fewer statements; D1 limits bound values per statement) | more complex SQL; keep the guard |
| S4 | Move the rate limit and account row reads into the first batch | fewer round trips |
| S5 | Replace full normalization on the server with a narrow shape check | **not recommended** without equal validation tests |
| S6 | Check the rate limit before reading the body | protects CPU under abuse (also a threat model item) |

Order: S6 and S1, then S2 and S4, then measure.

### If staging still exceeds the limit

Bring the numbers to the owner. Options: the paid plan (from $5 a month), or fewer server side features. No change of
plan is proposed now.

## Staging measurement plan

Deploy to staging (approval needed), run the benchmark scenarios against it, read CPU time percentiles per route from the
Cloudflare dashboard, count 1102 errors over a week of real use. Pass: p99 below 8 ms and no 1102.

## One Bungie call and one database trip less for an item change (Dec 28 2026)

| | Before | Now |
|---|---|---|
| Outcome and security event | two trips | one batch, both or neither, the event only while the change has no outcome yet. If that fails: once more, then each by itself; still one event. The player's answer waits at most 3 seconds for it, the rest is stored after the answer |
| Whose character it is | character list, then the item read | the item read. The list only when that answer does not name the character of the request |

| Request | Trips | Bungie calls |
|---|---|---|
| Equip, lock, move to the vault, Postmaster pull | 6 to **5** | 3 to **2** |
| Vault to character; lock of a copy in the vault | 6 to **5** | 3 |
| Refused after the item read, that character's copy | 5 to **4** | 2 to **1** |

The item read is asked for under the session's own account, fresh for every change, and names the character that holds the copy.
Only a complete answer that names exactly that copy counts. Everything else (in the vault, on another character, not found, throttled, a
stack) is decided by the list as before, and a list that cannot be read stops the change. An item read without a readable answer
stops it at once. What is different: a failing list no longer stops a change that does not need it. One call more than before: a
character of somebody else, and an item in the vault that can never be moved (both refused).

**Confirmed on staging (Dec 29 2026):** Bungie's real answer names the copy. The browser's own counts show one Bungie read for 39 of 40
equips and 13 of 20 locks, and 5 trips for all 60; before that build one read was impossible. The others asked for the list or for an
item's rules (kept for an hour per instance). Moves out of the vault always ask for the list.

Tests: `tests/cloud/ownership_tests.mjs`, `trips_tests.mjs`. All checks before sending, the claim, the one send and the last
check right before it are unchanged.

### Measured locally

`node tests/cloud/cpu_bench.mjs --against <main before> --n 300 --cold 40` on commit `aba78d5`, Ryzen 7 7800X3D, Windows. CPU of the
event loop thread in ms, waiting not included.

**What these figures show, and what not.** They compare two versions on one machine. A good part of what a trip or a call costs
here is workerd's own HTTP and sockets on the same thread, and whether Cloudflare counts that is not known. So neither the
milliseconds nor the percentages are a forecast for Cloudflare, and they say nothing about the acceptance gate. Certain is: one
trip and, where the item read is proof, one call less.

| Warm, n 300 each | Before: p50 / p90 / p95 / max | Now: p50 / p90 / p95 / max | p50 |
|---|---|---|---|
| Equip | 2.62 / 2.97 / 3.26 / 24.88 | 2.21 / 2.44 / 2.60 / 4.83 | **-16 %** |
| Lock | 2.61 / 2.88 / 3.02 / 11.34 | 2.19 / 2.47 / 2.63 / 4.55 | **-16 %** |
| Move to the vault | 2.62 / 2.90 / 3.06 / 29.27 | 2.19 / 2.41 / 2.53 / 6.41 | **-16 %** |
| Postmaster pull | 2.59 / 2.84 / 2.99 / 5.05 | 2.18 / 2.46 / 2.61 / 6.61 | **-16 %** |
| Vault to character | 2.61 / 2.94 / 3.14 / 6.97 | 2.39 / 2.68 / 2.90 / 6.52 | **-8 %** |
| Refused after the item read | 2.17 / 2.46 / 2.57 / 4.54 | 1.75 / 1.98 / 2.30 / 15.88 | **-19 %** |
| Profile read (a small profile) | 1.24 / 1.44 / 1.53 / 3.70 | 1.22 / 1.41 / 1.49 / 3.72 | the same |

| New process, n 40 each | Before: p50 / p90 / p95 / max | Now: p50 / p90 / p95 / max | p50 |
|---|---|---|---|
| Equip, first request | 8.39 / 9.03 / 10.22 / 11.11 | 8.02 / 8.40 / 8.69 / 9.78 | -4 % |
| Equip, second request | 3.42 / 3.89 / 4.19 / 4.53 | 3.00 / 3.29 / 3.38 / 3.60 | -12 % |
| Move to the vault, first request | 8.52 / 8.83 / 8.91 / 10.19 | 8.03 / 8.31 / 8.40 / 9.45 | -6 % |
| Move to the vault, second request | 3.49 / 3.68 / 3.75 / 4.24 | 3.01 / 3.28 / 3.39 / 3.47 | -14 % |

- Session, item read, token renewal and sync state are unchanged (within 2 %). The same code measured twice differed by up to 0.07 ms
  in the median in any warm run, and by about 0.1 ms on a new process.
- The first request of a new process costs about 3.5 times a warm one. That is hardly touched by this change. Starting the process and
  loading the code come before it and are not in it.
- Single high values (up to 48 ms) appear in both versions and any route, and not in every run. Their cause is not known.

### What the bench does

`tests/cloud/cpu_bench.mjs` runs the bundled worker alone in a workerd process; the database and the fake Bungie are outside it.
`cpu_clock.py` reads the CPU time of its event loop thread before and after each request. The versions take turns, and the new
one runs twice, which shows the noise. Answers 40 ms later (`--wait 40`) make one equip last 332 instead of 4 ms and cost 0.75 ms
more CPU (2.69 to 3.44), so waiting is not counted; the rest is probably the cost of being woken up. Not counted: garbage
collection on other threads. The bench has no large profile, sign-in callback, sync push or passkey request: there is no valid CPU
figure for those now.

## Two more database trips less for an item change (Dec 29 2026)

| Trip | Before | Now |
|---|---|---|
| 1 | session | **one batch:** session, claim of the operation id, setting, limit, grant |
| 2 | setting, limit, grant | the last check right before sending |
| 3 | claim | outcome and security event |
| 4 | the last check | |
| 5 | outcome and event | |

Equip, lock, move and Postmaster pull: 5 to **3** trips. Refused after the item read: 4 to **2**. Bungie calls are the same.

- Setting and grant are read through the session row, never by the account the request names. Nothing is counted or claimed unless the
  session is live and is that account's; the claim also needs the setting, room within the limit and a token that needs no renewal.
- In every other case the older order follows: refusals as before, renewal first, then the claim. A token renewal costs 8 trips.
- It applies only where item changes can be sent (`WRITES_ENABLED` is `"true"`). With writes off a request takes the older path.
- A database that fails or loses its answer in the first trip: nothing is sent, and an id that was stored is never used again.

Tests: `tests/cloud/claim_tests.mjs`, `trips_tests.mjs`, `privacy_tests.mjs` (an account deleted at that moment).

Measured with the bench described above on commit `3f7b485` against `68e780a`, same machine, waiting not included:

| Warm, n 300 each | Before: p50 / p90 / p95 / max | Now: p50 / p90 / p95 / max | p50 |
|---|---|---|---|
| Equip | 2.24 / 2.51 / 2.66 / 4.61 | 1.77 / 2.02 / 2.24 / 4.16 | **-21 %** |
| Lock | 2.25 / 2.56 / 2.70 / 5.75 | 1.76 / 2.03 / 2.18 / 3.81 | **-22 %** |
| Move to the vault | 2.23 / 2.63 / 2.81 / 12.23 | 1.77 / 2.07 / 2.41 / 13.06 | **-20 %** |
| Vault to character | 2.45 / 2.79 / 3.04 / 19.93 | 1.97 / 2.32 / 2.63 / 22.22 | **-20 %** |
| Postmaster pull | 2.21 / 2.53 / 2.63 / 5.04 | 1.75 / 1.96 / 2.12 / 4.10 | **-20 %** |
| Refused after the item read | 1.74 / 2.01 / 2.14 / 5.08 | 1.27 / 1.48 / 1.54 / 3.64 | **-27 %** |

| New process, n 40 each | Before | Now | p50 |
|---|---|---|---|
| Equip, first request | 8.17 / 8.50 / 8.62 / 9.64 | 7.61 / 8.05 / 8.30 / 9.45 | -7 % |
| Move, first request | 8.17 / 8.59 / 8.69 / 8.82 | 7.49 / 8.27 / 8.73 / 9.41 | -8 % |

Session, reads, token renewal (2.53) and sync are unchanged. As above: a comparison on one machine, no forecast for Cloudflare. The first
request of a new process stays about four times as expensive as a warm one, and this change hardly touches that.

**The acceptance gate is unchanged and still open:** p99 below 8 ms per route, measured by Cloudflare.
