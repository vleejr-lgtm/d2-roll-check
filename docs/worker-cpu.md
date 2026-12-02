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
