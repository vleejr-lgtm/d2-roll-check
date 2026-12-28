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
