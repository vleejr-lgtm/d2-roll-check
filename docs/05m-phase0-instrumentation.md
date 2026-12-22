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
| D1 round trips and time | `server.<call>.d1n`, `.d1` | statements sent (each is one round trip), and time waiting | Worker |
| D1 execution | `server.<call>.d1sql` | SQL time as D1 reports it, only for `run`, `all` and `batch` (`first` reports none), so it is a lower figure | Worker |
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
| `mint.newer`, `.same`, `.older`, `.missing`, `.ahead` | each complete profile answer's `responseMintedTimestamp` against the newest seen before it (`ahead`: newer than this computer's clock) |
| `mintage.read` | how old the answer was on arrival (two clocks: indicative) |
| `mintlag.secondary` | gap between the primary and secondary component mint times |

`mint.older` and `mint.same` show how often late or repeated answers really happen; Phase 1's design depends on
it. Nothing is filtered or reordered yet.

## How it cannot change an operation

- **Server** (`worker/app/src/timing.js`): the same D1 and fetch calls with the same arguments; results and errors
  pass through; nothing is retried or added; bookkeeping errors are swallowed. Only `/api/bungie/*` and
  `/api/actions/*` are wrapped, and the header is added only after session and CSRF passed.
- **Browser** (`core.js`, "05M Phase 0"): side listeners on the promise the caller already has; no `await` added,
  the caller receives the same promise; every entry point is in a `try`.
- Authentication, consent, CSRF, rate limits, `opId` idempotency and audit code are untouched.

Overhead was not measured in isolation; it is a few timestamps per request.

## Privacy

Durations, counts and fixed words. No account, membership, character, item or vendor id, item hash or name, path,
token or request body is stored, shown or put in a header. Ids used to match a write to its operation are held in
memory only. Kept 7 days in this browser (`opsTelemetry`), with the last mint time in `sessionStorage.latMint`.
Nothing is uploaded. The `Server-Timing` header goes only to the signed-in browser that made the request.

## Limits

- Verification is recorded only if some open page reads the change while the card exists.
- Rendering is approximated by the next frames; it is not measured in a hidden tab.
- Numbers come from one browser. p95 is shown from 20 samples.
