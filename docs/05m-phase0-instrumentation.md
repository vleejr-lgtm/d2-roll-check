# 05M Phase 0: timing instrumentation

Measurement only, to get a baseline before anything changes (`docs/05m-inventory-reliability-proposal.md`,
section 19). No inventory behavior, request to Bungie, database schema or configuration changes.

## What is measured

Names are the keys under `opsTelemetry.lat` and in Command Operations, Browser Diagnostics. `<op>` is `lock`,
`unlock`, `equip`, `transfer`, `pull` or `move`; `<w>` is one write: `lock`, `equip`, `transfer`, `pull`.

| Asked for | Key | From, to | Where |
|---|---|---|---|
| Client preparation | `prep.<op>` | the action asked, to its first write leaving (eligibility reads, Make room) | browser |
| Queue wait | `queue.<w>`, `throttle.<w>` | waiting for the item's write lock; pauses after a throttle refusal. **There is no queue today**, so this is near zero by construction | browser |
| Mutation acknowledgment | `ack.<w>.<outcome>` | request to answer, per attempt | browser |
| Whole operation | `total.<op>.<outcome>` | asked to finished | browser |
| UI rendering | `render.<op>` | last answer, to the second frame after the action returned (successes only) | browser |
| Independent verification | `verify.<w>`, `verifyreads.<w>` | outcome known, to the first independent read showing it; reads looked at on this page | browser |
| Worker processing | `server.<call>.worker` | request entering `api()` to answer. Waiting time only: Workers do not advance the clock on CPU work | Worker |
| D1 round trips and time | `server.<call>.d1n`, `.d1` | round trips (a batch of several statements is one), and time waiting | Worker |
| D1 execution | `server.<call>.d1sql` | SQL time as D1 reports it, only for `run`, `all` and `batch` (`first` reports none), so it is a lower figure. Since checks travel in batches (Dec 28 2026, `worker-cpu.md`) more statements are included: not comparable with figures from before | Worker |
| Bungie preflight | `server.<action>.read` (and `.readn`) | Bungie reads before the write, including a cold item definition | Worker |
| Bungie write | `server.<action>.write` | the POST itself | Worker |

`<call>` is the action name (`transferItem`, `equipItem`, `setLockState`, `pullFromPostmaster`) or `read`.

## Outcomes

`op.<op>.<outcome>` counts every operation, failures included: `ok`, `rejected`, `partial`, `ambiguous`,
`notsent` (refused before any write, eligibility refusals too). `write.<w>.<outcome>` counts each attempt:
`ok`, `refused`, `ambiguous`, `notsent`. `accepted.<w>` and `verified.<w>`: their difference is the writes never
seen verified (still open, or the page was left).

A move's inner legs are not counted as operations. The Postmaster drawer's own run is counted per write only.

## Cache indicators and mint times (recorded, nothing changed)

| Key | Meaning |
|---|---|
| `cache.<WORD>` | Cloudflare's `CF-Cache-Status` on the Worker's Bungie read; `NONE` if Bungie or the edge sent none |
| `server.read.cacheage`, `.cachemax` | `Age` and `Cache-Control: max-age` of that answer, in seconds |
| `mint.<kind>.newer`, `.same`, `.older`, `.missing`, `.ahead` | a profile answer's `responseMintedTimestamp` against the newest seen before it **of the same kind** (`ahead`: newer than this computer's clock) |
| `mintage.<kind>` | how old the answer was on arrival (two clocks: indicative) |
| `mintlag.secondary.<kind>` | gap between the primary and secondary component mint times |

`<kind>` is `complete` (the answer holds the vault, character inventories and equipment: components 102, 201 and 205,
all present) or `partial`. Each has its own baseline, and the baselines start again on an account change, so neither a
narrow read nor another account can make an answer look older. The indicators of one request are those of its latest
signed-in account read, all three from that one answer; public definition reads are left out.

`mint.older` and `mint.same` show how often late or repeated answers really happen; Phase 1's design depends on
it. Nothing is filtered or reordered yet.

## How it cannot change an operation

- **Server** (`worker/app/src/timing.js`): the same D1 and fetch calls with the same arguments; results and errors
  pass through; nothing is retried or added; bookkeeping errors are swallowed. Only `/api/bungie/*` and
  `/api/actions/*` are wrapped, and the header is added only after session and CSRF passed.
- **Browser** (`core.js`, "05M Phase 0"): side listeners on the promise the caller already has; no `await` added,
  the caller receives the same promise; every call into the timing code, and every callback of it, is in a `try`.
  Tests make each one throw, and the clock fail, during a real action: one write, the same result.
- If the server's timing cannot even start, the request runs without it.
- Authentication, consent, CSRF, rate limits, `opId` idempotency and audit code are untouched.

Overhead was not measured in isolation; it is a few timestamps per request.

## Lifecycle

Tracking maps are memory only and bounded (100 operations, 100 writes, 200 cards). `opsClear()` and an account change
stamp `latSince`: anything that began before it is dropped when it finishes, so work in flight never enters the new
period. A read made after the stamp is new and counted, even if it verifies older work.

## Privacy

Durations, counts and fixed words. No account, membership, character, item or vendor id, item hash or name, path,
token or request body is stored, shown or put in a header. Ids used to match a write to its operation are held in
memory only. Kept 7 days in this browser (`opsTelemetry`), with the last mint times in `sessionStorage.latMint` and the
time of the last fresh start in `localStorage.latSince`.
Nothing is uploaded. The `Server-Timing` header goes only to the signed-in browser that made the request.

## Limits

- Verification is recorded only if some open page reads the change while the card exists.
- Rendering is approximated by the next frames; it is not measured in a hidden tab.
- Numbers come from one browser. p95 is shown from 20 samples.
