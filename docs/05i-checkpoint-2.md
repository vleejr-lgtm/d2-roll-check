# 05I checkpoint 2: app worker, sessions, sync (local only), for independent review

Branch `feature/cloud-auth-sync-dim-migration` from `f4c39c84`, in one draft pull request for independent review
(approved Dec 1 2026). Not merged, not deployed. No Cloudflare resource, credential, secret or account was used. No Bungie request was made: every Bungie answer in the tests is a
fake. Owner approval for this checkpoint: topology B and preflight items 2 to 5, local implementation only
(Nov 30 2026), with nine added requirements (section 1).

## 1. The approval's requirements

| Requirement | How | Evidence |
|---|---|---|
| GitHub Pages production and the Public OAuth client keep working | `pages.yml` only drops the proxy setting; `cloud/`, `worker/` and `tests/` are not copied to the site; the Bungie app is untouched | `tests/e2e_signin_public.py`, full page suite |
| Remove the dormant `tokenProxy` refresh path | Section 2 | `tests/worker_tests.mjs`, `tests/e2e_signin_public.py` |
| Allow In-Game Changes and account identity enforced on the server | `actions.js`: server record (no row = off), session account must equal the request's `owner`, server fills the membership, fresh character and exact copy check, setting / session / grant re-checked right before sending, one send | `tests/cloud/api_tests.mjs` sections 2 to 7 |
| Refresh lease and version check: concurrency, expired leases, ambiguous answers | Section 3 | `tests/cloud/refresh_tests.mjs` (48) |
| Expired deletion records cannot resurrect builds | Section 4 | `tests/cloud/sync_tests.mjs` 5 and 6, `client_tests.mjs` 5 and 6 |
| Admin endpoints need server authorization and verified MFA | `admin.js` gate before routing; no MFA verifier exists, so everything under `/admin` and `/api/admin` is refused; no admin handler exists | `api_tests.mjs` 8 |
| Access MFA and retention are proposals only | Nothing provisioned; retention variables unset = keep | `sync_tests.mjs` 5, `auth_tests.mjs` 7 |
| Measure Worker CPU before proposing a paid plan | Section 6. No plan change is proposed | `tests/cloud/cpu_bench.mjs` |
| Local, mocked Bungie | Miniflare (workerd, D1), fake Bungie | all of the above |

## 2. Removed: the browser refresh path

- `core.js`: `tokenProxy`, `refreshQuietly`, the proxy branch of `exchangeCode` and of `autoRenew`. `auth` now holds
  `{token, exp, bnetId}` only. A leftover `refresh` / `rexp` is deleted on page load without ending the sign-in.
- `pages.yml`, `ops-monitor.yml`, `tools/ops`: `BUNGIE_TOKEN_PROXY` and the "Sign-in worker" health component.
- `worker/token-worker.js` is deleted. `worker/keepalive-worker.js` keeps only the cron; every web request is 404.
  The browser admin routes `/sync` and `/ops/report` went with it (no second factor, bearer token from the page).
- Settings no longer renders `#intelSync` ("Run sync now") or `#opsSend`. Both were only drawn when the proxy was
  configured, which production never was. They return behind the admin gate in checkpoint 3.
- **Owner check:** whether an earlier sign-in worker was ever deployed cannot be seen from the repository. If it was,
  follow `worker/README.md` to remove it and its secrets.

## 3. Sessions and the refresh design

- Sign-in: same origin `POST /auth/login`, 256 bit state stored hashed, bound to a `__Host-` pre cookie, 10 minutes,
  consumed by one `DELETE ... RETURNING`. Code exchanged once with Basic auth. Account taken from Bungie's answer and
  required to equal the token's `membership_id`. No `scope`, `redirect_uri` or PKCE is sent (not documented).
- Session: 256 bit cookie, only its SHA-256 stored, `__Host-`, HttpOnly, Secure, Lax. Trusted: idle 14 days,
  absolute 90 days capped by Bungie's `refresh_expires_in`. Other: 12 h idle, 24 h absolute, browser session cookie.
  New id at every sign-in. Every API call needs the CSRF header; writes need the exact Origin.
- Tokens: one grant per Bungie account, AES-256-GCM, additional data = account, grant, version, field.

Refresh rules (D1 is the only coordinator):

| Situation | Result |
|---|---|
| Token has more than 5 minutes | used as is |
| Several requests, devices or isolates | one takes the lease; others use the current token or wait up to 8 s |
| Lease expired, token never sent | another request takes over |
| Lease expired after `sent_at` was set (crash, hang, lost write) | `reauth_required`; the token is never sent again |
| Timeout, network failure, 5xx, unreadable answer | `reauth_required`; old tokens discarded, not used as fallback |
| `invalid_grant`, or the answer names another account | `reauth_required` and every session of the account ends |
| `invalid_client` | grant untouched, lease released (the token was not processed), 503 |
| Late answer from a lost lease, or after a new sign-in | dropped by the conditional write |
| D1 write of the new tokens fails | retried (conditional); the provider is not called again |
| Success without a new refresh token | access token used, then sign in again |

Tested with 25 concurrent requests, crashes at each step, stale writers, a re-sign-in during an in-flight refresh,
failing writes, and 120 randomized rounds asserting that no refresh token value is ever sent twice.

Trade-off to accept: a Bungie outage that hits during a refresh costs those players one sign-in.

## 4. Sync and why deleted records stay deleted

Per account: change numbers, per record revisions, operation ids, one guarded D1 transaction per push (the batch aborts
if anything changed since it was read). Conflicts return both versions; nothing is last writer wins; no device clocks.

1. A deletion keeps its row. No push turns it back into a live record, whatever base revision it claims.
2. Retention (only if configured) replaces the row with a **hash of the id** kept until the account's data is deleted.
   That id can never be created again, even by a client that lies about its cursor or replays an old create.
3. Purging raises the account's `floor`. A device below it cannot push or pull a delta; it must read everything, which
   shows what is gone.
4. Deleting the account's data removes everything; the next account row has a new random `epoch`. Old devices are
   refused, turn sync off and upload nothing until the player chooses again.

Cost of 2: one small row per purged deletion, kept for the life of the account. This is the one thing retention does not
remove; the privacy notice must say so.

Browser engine (`cloud/cloudsync.js`, `cloudapi.js`): off until enabled per account, preview first, uploads only what is
chosen, operations persisted as sent before they leave, conflicts with Keep this device / Keep cloud / Keep both,
removed versions kept (last 50), unconfirmed creates never resent after a full read. It uses the 05A store through two
additions in `loadouts.js`: `applySynced` (exact expected revision, protection added before the write) and a protection
hold (`loCloudHold`) so the items of a version waiting in a conflict stay protected.

## 5. What is not in this checkpoint

- **No page uses the cloud origin yet.** No sign-in button, sync status, conflict screen or device list; `core.js`
  `bungie()` is not routed through the worker; the worker does not serve the site's files or their security headers
  (CSP for pages is still to do). `cloud/*.js` is loaded by no page. The pieces are tested against each other and, in
  Chromium, with real cookies through a test page.
- Browser sync adapters exist for **builds only**. The server accepts tag, note, setting (`rollPrefs`, `optSettings`)
  and search records; their browser adapters are not written.
- Live changes through the worker are implemented but off (`WRITES_ENABLED = "false"`), and nothing calls them.
- DIM migration center, admin dashboard, Settings separation, patch note filter, documentation set: checkpoint 3 / 4.

### Remaining requirements

Checkpoint 3 (not started):

- The worker serves the site, with page security headers (CSP and the rest) verified on real responses.
- Screens: sign-in and reconnect, trusted device, device list and revoke, sign out everywhere, disconnect, export and
  delete, sync status, Sync now, conflict review, local only mode, the server's Allow In-Game Changes.
- `core.js` reads through the worker on the cloud origin; moving local data from the old origin by backup and import.
- Browser sync adapters for tags, notes, preferences, optimizer settings and opted in searches; sync triggers.
- DIM Import and Migration Center (JSON and CSV, preview, per category, recoverable commit, large and hostile files),
  native backup additions.
- Admin dashboard with an approved second factor, Settings separation, the patch note watcher fix (Marathon articles).
- Live change parity through the worker; it stays off until proven and approved.
- Security and performance validation: ASVS Level 2 matrix, threat model, CodeQL, dependency review and secret
  scanning in CI where available, local or staging ZAP scan, browser benchmarks, quota tests, Firefox, Edge, Safari and
  phones.

Checkpoints 4 and 5: the documentation set of spec section 10.4, the privacy notice, SOC 2 readiness gaps, screenshots,
diagram, cost estimates, rollback plan and the owner's live validation checklist. Staging, then production, each with
its own approval.

## 6. Worker CPU (local measurement, no plan change proposed)

**Open concern: whether the Workers Free plan is enough is unresolved.**

Ryzen 7 7800X3D, workerd 2026-11-27, local D1, fake Bungie. "Isolate" = V8 profiler busy time of the worker's own
isolate per request. This is **not** Cloudflare's billed CPU time; the profiler and local D1 binding add overhead and
production cores are probably slower. Free limit: 10 ms per request.

| Request | Isolate ms (avg) |
|---|---|
| Router only | 0.1 |
| Session | 0.9 |
| Bungie read (small / 3 MB / 12 MB streamed) | 1.0 / 1.1 / 2.3 |
| Read that refreshes the token | 5.7 |
| Sign-in callback | 8.0 |
| Live change | 8.4 |
| Sync push: 1 / 5 / 10 builds | 7.6 / 8.1 / 10.1 |
| Sync push: 20 / 50 builds | 12.0 / 17.3 |
| Sync pull, 50 builds | 6.4 |

Final code, Dec 1 2026. Between runs the same request moves by about 2 ms (live change 8.4 to 10.0, one build push
7.3 to 9.4).

- Reads, which are most of the traffic, are far inside the limit because answers are streamed unparsed.
- **Pushes, the sign-in callback and live changes sit at or near 10 ms here, so Free feasibility for them is not
  proven.** A push costs about 7 to 9 ms before the first record: fixed overhead, mostly D1 calls and JSON.
- Done now: the browser sends small batches (25 records or 32 kB, about 10 builds).
- Not measured: the retention cron, export, account deletion, and behaviour under the real limit (Error 1102).
- Next, still free: measure real CPU time in an approved staging deployment; merge the session, rate limit and account
  queries into fewer D1 round trips; move rate limits to the binding. Only if staging still exceeds the limit would
  options be brought to the owner.

## 6a. Test results

### Corrected results for the accepted head `f38dedf`

The head first pushed for review (`097aa13`) was incomplete: the root `.gitignore` rule `config.js` kept
`worker/app/src/config.js` out of the commit, so the app worker did not load and CI failed (page tests 46606707038:
93 files, 89 passed, 1 passed on retry, 3 failed with `ERR_MODULE_NOT_FOUND`). The local results first written here came
from a working tree that held the file and did not describe that commit. Commit `f38dedf` added the file and one
`.gitignore` exception.

| Run on `f38dedf` | Result |
|---|---|
| GitHub page tests (46608973751, Linux, Node 22.23.5) | 93 of 93, no failures, no retries |
| GitHub operations monitor dry run (46608973694) | success |
| Fresh local clone (LF), page tests | 93 of 93, no retries |
| Fresh local clone, `tests/cloud` auth / refresh / api / sync / client | 83 / 48 / 89 / 60 / 62 = 342, 0 failed |
| Fresh local clone, 15 existing Node suites / CI guard | 1,310 / 19, 0 failed (baseline 1,311: `worker_tests.mjs` 28 to 27) |
| Secret scan | 348 tracked files, 0 findings |

A fresh Windows clone with `core.autocrlf=true` failed the cloud test setup (`D1_ERROR: incomplete input`): the test
harness stripped SQL comments with a pattern that missed lines ending in CRLF. Fixed in checkpoint 3
(`tests/cloud/harness.mjs` `splitSql`, regression `tests/cloud/schema_tests.mjs`: LF, CRLF and CR give the same
statements and the same database). Worker code was not affected.

Checkpoint 2 was accepted by independent review as a development foundation, not a production release (Dec 1 2026).

Changes to tests:

- `worker_tests.mjs` was rewritten because its subject was removed: the checks for `/token`, `/refresh`, `/sync` and
  `/ops/report` became checks that those routes answer 404 and call nothing. The cron checks are kept.
- `ops_tests.js`: the "sign-in worker is optional" check became "there is no sign-in worker component".
- New cloud tests only: the refresh suite has its own page test (own time limit); the rate limit check starts on a
  window boundary so it cannot straddle two; one check's description was corrected. No assertion was weakened.

**Intermittent test on `main`, left as it is.** `loadout_tests.js`, check "no account or instance ids anywhere in the
template": it searches every template value for the text `123` (the test's private item id), including the timestamps
`createdAt`, `updatedAt` and `provenance.at`, so it fails when the clock value contains `123`. Seen once in an earlier
local run (then 70 passes; the final run passed 65 of 65), and reproduced against `origin/main`'s `loadouts.js` with a
fixed clock. The test and its coverage are unchanged and nothing was added to hide it. `run_all.py` already retries a
failed test file once and prints "passed on retry". Proposed fix, not applied: a longer private id that a clock cannot
contain.

No speed benchmark of the website was run. Shipped changes: `core.js` (smaller), `loadouts.js` (one method and one
protection lookup), `sw.js` (one early return).

## 7. Known limitations and risks

- Bungie behaviour is unverified: PKCE, rotation, error shapes during maintenance, what `invalid_client` implies,
  whether a new sign-in cancels older refresh tokens. Verify in staging before relying on section 3.
- A revocation made on bungie.net is noticed at the next refresh (up to an hour). After an ambiguous refresh, other
  devices' app sessions stay and regain Bungie access when any device signs in again.
- Required OAuth scopes cannot be checked by the server (Bungie does not report them); Bungie refuses what is missing.
- Reads are rate limited only when a `READ_LIMITER` binding is configured. Sensitive routes use D1 counters.
- A push that creates records counts the account's live rows (D1 rows read); at thousands of records revisit it.
- Many pushes for one account at the same moment: about one applies per attempt round (4 rounds); the rest answer 503
  and are retried by the next sync. One device serializes its own pushes.
- The cloud origin has no page security headers yet (CSP and the rest for static pages).
- A cloud record this app version cannot read (saved by a newer version) stops that device's pull with an error.
- Browser evidence is Chromium on Windows only. Firefox, Edge, Safari, iOS and Android are not tested.
- 90 days is enforced by simulated time, never observed.
- Existing, unchanged: the production sign-in's OAuth `state` comes from `Math.random`.
- Live changes: the server checks the account, setting and copy; it does not re-implement the browser's plan, review,
  energy or socket rules. Bungie remains the authority on what is allowed.

## 8. Decisions

**Approved (owner, Dec 1 2026): Allow In-Game Changes is off by default on the new server.** The worker keeps its own
per account record; no record means off. Only an explicit signed-in request with the CSRF token turns it on. Sign-in,
sync, import and the website's setting never do, it is not a synced record, and deleting the account's data removes it.
`WRITES_ENABLED` is `"false"` besides, so nothing can be sent today either way. The website keeps its 05H setting and
default, unchanged. Tests: `api_tests.mjs` sections 2, 3 and 9.

Still to decide:

1. Before checkpoint 3: admin second factor (Cloudflare Access) or a read only dashboard; retention periods.
2. Staging (separate approval) is needed for CPU time, real Bungie behaviour and device tests.
3. Whether to keep the Cloudflare repository secrets in a protected environment (section 8a).

## 8a. CI isolation (checked Dec 1 2026, read only)

| Check | Result |
|---|---|
| Workflows that read a Cloudflare secret, use a Cloudflare action or run `wrangler` | none |
| Workflows a pull request from this branch starts | `tests.yml` (no secrets, read token) and the `ops-monitor.yml` dry run (read tokens; the existing Bungie API key; no Discord, issue, dispatch or branch writes) |
| Site deploy | `pages.yml`: push to `main` or by hand, refuses other branches; the `github-pages` environment allows only `main` and `gh-pages` |
| Default workflow token | read only; cannot approve pull requests |
| Other automation seen | no webhooks or deploy keys; recent commits carry checks from GitHub Actions only and deployments are `github-pages` only, so no Cloudflare git integration was seen. Installed GitHub Apps cannot be fully listed from here |
| Kept by | `tests/ci_guard_tests.js` |

**Limit of this guarantee:** `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are repository level secrets. GitHub
gives such secrets to any workflow on a branch of this repository that asks for them (not to forks). Nothing here asks,
and review would show a change that did. Enforcing it needs the owner to move them into an environment limited to
`main` with required approval. Not changed: no secret or setting was touched.

## 9. Tooling used and one disclosure

- Installed with the approval of item 3: `wrangler 4.169.1` and `miniflare 5.20261127.1-beta` (the version wrangler
  depends on) in `worker/app`, with a lock file; `npm audit` reported 0 vulnerabilities. About 224 MB of
  `node_modules`, ignored by git. The tests also use `esbuild`, which comes with wrangler.
- `tests.yml` installs them (`npm ci`) before the page tests, with telemetry off and no stored git credential.
- **Disclosure:** during checkpoint 2, one local `wrangler deploy --dry-run` (bundling only, nothing uploaded) created
  wrangler's per user settings file with usage telemetry enabled, and may have sent an anonymous usage event despite
  `send_metrics = false` in the project. Early emulator runs also fetched Cloudflare's public `cf.json` sample. Neither
  used an account or credential.
- **Since Dec 1 2026:** telemetry is disabled for the user (`wrangler telemetry disable`, confirmed "Disabled"), in
  both `wrangler.toml` files and for the CI workflow; the tests run without wrangler and with the `cf.json` fetch off.

## 10. Where to review first

`worker/app/src/grants.js`, `sync.js`, `actions.js`, `auth.js`, `admin.js`; `cloud/cloudsync.js` (`fullRead`,
`applyRemote`, `reset`); the removal diff in `core.js`, `index.html`, `pages.yml`, `worker/`.
