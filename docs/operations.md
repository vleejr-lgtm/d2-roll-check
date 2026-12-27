# Autonomous operations (PR 4)

D2 Command Center (repository d2-roll-check) watches itself on free infrastructure: GitHub Actions, the optional Cloudflare keepalive
worker and the clan Discord. It fixes what is safe to fix, keeps the last good data when it can't, and tells the
administrator only when a person is needed. What to do for each alert: [operations-runbook.md](operations-runbook.md).

> **Dec 23 2026: the monitor watches the live Cloudflare Worker**, not the retired GitHub Pages site: that the site opens for a signed out
> player, serves one stamped build and answers game data, and the owner checks (`operations-runbook.md`). It has **no deploy, rollback or hosting action at all**. Releases and rollbacks are the owner's
> (`production-setup.md` 9.0 and 9.7).

## 1. Operational architecture

```
                 every 6 h (xx:17)                         every 6 h (xx:41), daily 03:53, Tue 17:30 UTC
 roll-intelligence-sync.yml ──► intel-data branch ◄──read── ops-monitor.yml ──► ops-data branch ──► owner dashboard
   engine checks gate publish        (snapshots)               │   │   │            (status.json)        (admin only)
   self-healing sources              │                          │   │   └─► GitHub issues (label automation)
   validation gate before publish    ▼                          │   └─────► Discord #d2-system-health (alerts)
                          raw.githubusercontent.com             │           Discord #d2-command-center (new weapons, weekly)
                                     │                          ├─► starts a missed data sync, re-enables its paused schedule
                                     ▼                          └─► reads the live site and its admin protection (never changes it)
              Cloudflare Worker (production) ──► browsers: core.js telemetry (Bungie throttles, latency, perk runs)
 Cloudflare worker cron (twice a day): re-enables both workflows when GitHub pauses them; starts a sync if none for 12 h
```

No new service, server, database or paid API. Every piece already existed (Actions, the worker, the two Discord
webhooks); this PR adds one workflow, one branch of status files and a few hundred lines of plain Node.

> Since 05I the monitor's status is no longer shown in the website's Settings. Until the owner dashboard is deployed, read
> `ops/status.json` on the `ops-data` branch, the workflow runs, Discord and the `automation` issues.

| Piece | File | Role |
|---|---|---|
| Ops engine | `tools/ops/ops.js` | Pure functions: health classification, incident lifecycle, dedupe and cooldown, Discord bodies, maintenance reports, Claude Code prompt, change classes, sanitizing |
| Ops runner | `tools/ops/run.js` | Probes, safe recovery, issues, Discord, writes `ops-data` |
| Smoke check | `tools/ops/smoke.py` | Live site, signed out, Bungie and the site's own Bungie gateway answered with a maintenance message, uncaught script errors and missing files |
| Secret scan | `tools/ops/secretscan.js` | Tracked files, on every pull request and daily |
| Workflow | `.github/workflows/ops-monitor.yml` | Schedules, modes, saves the `ops-data` branch |
| Browser telemetry | `core.js` (`opsNote`, `opsPerk`, `opsReport`) | localStorage `opsTelemetry`, aggregated, 7 days |
| Perk monitoring | `perkpanel.js` (`track`, `confirmAfterThrottle`), `stream.js` | Perk run outcomes, KI-03A-1 recheck |
| Dashboard | `worker/app/src/adminpage.js` (owner only, `docs/admin-operations.md`) | The monitor's status, incidents and recovery |
| Browser diagnostics | `index.html` (`renderOpsDash`, `#opsBox`, `#opsDash`) | Settings, Developer diagnostics, This browser |
| Worker | `worker/keepalive-worker.js` (cron only) | Keepalive for both workflows |

## 2. Monitoring architecture

- **Server side** (no account, no player data): `ops-monitor.yml` runs `tools/ops/run.js`. It reads the sync's own state
  from the `intel-data` branch (no second wishlist download), makes 2 Bungie calls (manifest, global alerts) and 1 to the
  sign-in page, 3 site files, about 8 GitHub API calls. The daily integrity run adds the snapshot checksum and shape
  check, the unit suites (under 2 s), the live site smoke check and the secret scan.
- **Browser side** (what only a signed-in browser can see): `core.js` records every Bungie answer by endpoint class
  (`read:profile`, `read:item`, `action:InsertSocketPlugFree`, ...): count, latency samples, errors, timeouts, throttled
  answers (ErrorCode 36, 37, 51, 1672 or a throttle message; 38 `ExternalServiceUnknown` counts as an error), the `ThrottleSeconds` Bungie asked for, and retries by
  `bungieAction`. Never a path, an id, a token or a payload. Perk runs are counted by outcome. Kept 7 days.
- **Joining them**: Settings, Developer diagnostics, This browser has *Copy report*. To have the monitor evaluate it, run
  *Operations monitor* on GitHub in report mode and paste it as the browser report. The runner sanitizes it and
  evaluates it with the rest. (05I removed the browser button and the worker route that did this: they had no second
  factor.)

## 3. Health check definitions

Statuses: **Operational**, **Degraded** (works, worse than normal), **Stale** (data older than it should be),
**Unavailable** (not answering), **Maintenance required** (a person must act), **Unknown** (Regression tests only: there is
no result to judge; not healthy, sends no alert or reminder, neither opens nor closes an incident; the weekly summary does not count
it as available). Origin: *outside service* (Bungie,
GitHub, a source host), *this app*, *configuration*, *Bungie change*. A cause is labelled "Probable cause (uncertain)"
unless the evidence is direct.

| Component | Checked | Degraded / Stale | Unavailable / Maintenance |
|---|---|---|---|
| Bungie API | 6 h | slower than 4 s, or `ThrottleSeconds` > 0 | no answer, 5xx, SystemDisabled or a maintenance alert (external); API key refused (configuration) |
| Bungie sign-in | 6 h | | sign-in page 5xx or no answer (external). Token exchange needs a real sign-in: not tested |
| Each source (wishlists, news, Clarity) | 6 h, from the sync state | rejected or failed with a last good copy; paused | Stale: no good download for 3 days. Clarity off by design = Operational |
| Bungie manifest | 6 h | | Stale: Bungie has a newer version for 12 h and the data is not rebuilt |
| Community recommendations | 6 h | Stale: no successful sync for 24 h | Maintenance: none for 72 h, or no state at all |
| Sync schedule (Actions) | 6 h | no success for 9 h (missed run) | Stale 24 h; Maintenance when the workflow is paused |
| Unit suites | daily | | Maintenance when a suite fails |
| Regression tests | 6 h, from the page test runs on main (weekly, or started by hand) | Degraded: the last run did not finish and no newer run replaced it. Unknown: no answer from GitHub, no completed run, a run repeated without a new result, or the last good one is older than 8 days | Maintenance when the last run failed, ran out of time or could not start. A newer run that is queued, running or cancelled does not hide that, and repeating an older commit does not clear it |
| Website (Cloudflare Worker) | 6 h | more than one build served, an unexpected answer, or no game data while Bungie is fine | Unavailable: does not load, or players are asked for an Access login |
| Owner checks | 6 h | a check could not be completed (told on the second observation) | Maintenance (critical, first observation). What is wrong is told only in the private channel, because everything else the monitor writes is public |
| Secret scan | daily | a file could not be read, or no complete scan for 36 h | Maintenance (critical), told like Owner checks. Both are one public line, Security checks |
| Published data for the site | 6 h | Stale: GitHub delivers an older snapshot than the branch for 2 h; not readable | |
| Weapon and perk dataset | daily | entries failing validation | checksum or shape mismatch |
| Website scripts | daily | uncaught script errors on any page | |
| Required configuration | every run | a Discord webhook secret missing | a Bungie secret missing |
| Sandbox changes | 6 h | | Maintenance: Bungie changed text of a perk or frame that has a mechanics tag |
| Bungie answers in browsers | when a report arrives (kept 7 days) | over 10% throttled (20+ calls); socket changes p95 over 8 s | a perk run shown differently from what Bungie read back (KI-03A-1) |

A check a run does not perform (daily checks on a 6 hourly run) shows its last result with its time and never opens
or resolves an incident.

## 4. Self-healing capabilities

| Problem | Automatic action | Where |
|---|---|---|
| Failed download, 429, 5xx | retries with exponential backoff and jitter (1, 2, 4 s) | sync.js `fetchRetry`, run.js `req` |
| Empty, HTML, shrunken (>40%) or exploded list | rejected, last good copy kept | sync.js `checkList` |
| Incomplete download (shorter than Content-Length) | rejected, last good copy kept | sync.js `incomplete` |
| Corrupted cached copy (after a 304) | cache dropped, downloaded again without conditional headers | sync.js `syncList` |
| Optional source fails 3 syncs in a row | paused 24 h with its last good copy, restored on the first good sync | sync.js `pauseOrRestore` (never for `required` sources) |
| Snapshot fails validation (shape, counts, markup in picks) | not published, last good data stays live | sync.js `validateSnapshot` |
| Engine suites fail before a sync | new data held (not published), alert | roll-intelligence-sync.yml "Engine checks" |
| Weapon or pick counts halve | not published (server) and not used (browser) | sync.js, core.js `loadIntel` |
| Overlapping syncs or monitor runs | queued by `concurrency` groups | both workflows |
| Missed scheduled sync (9 h) or new manifest not picked up (12 h) | starts a catch-up sync on main (once per 6 h, never while one is queued or running, checked again right before) | ops.js `recoveryPlan`, run.js `wfBusy` |
| GitHub paused a schedule | re-enables it (monitor for the sync, worker cron for both) | ops.js, worker |
| Perk change answered after a rate limit, then contradicted by Bungie | the card is redrawn from the confirming read, verdict marked out of date | perkpanel.js `confirmAfterThrottle` |
| Resolved problems | incident closed, issue closed, one recovery notice | ops.js `lifecycle` |

Never automated: code changes, merges, deploys of new code, secret changes, scoring rule changes, authentication
changes, inventory writes. When recovery fails, the last good data stays live and the alert says what was tried.

**Deployment and loop safeguards** (final review, Nov 29):
- The monitor starts nothing but the data sync. It cannot deploy, roll back or re-enable hosting: there is no such action in its plan,
  its runner refuses unknown actions, and its workflow holds no Cloudflare credential or tool (`tests/ops_tests.js`).
- The sync's own "Deploy the site with the new data" step is off and goes with the GitHub Pages cleanup.
- Each recovery kind: once per 6 h and at most 2 unsuccessful attempts in 24 h; after that it stops ("automatic recovery
  ... stopped") and the incident gets an issue. Failed attempts count too. A catch-up sync for a missed schedule that a
  successful sync followed is not counted (the 6 h wait still applies). The smoke check has its own time limits, so a
  stalled browser install or page loses only that check.
- Writes to the GitHub API (dispatch, enable, issues) are sent once, never retried (a retried dispatch could start two
  runs); reads retry at most 3 times with backoff. Both workflows have `concurrency` groups.

## 5. Alerting configuration

- **Severity**: info (never sent), warning, error, critical. Outside service problems are info when degraded and warning
  when unavailable (nothing for the admin to fix, but worth knowing after 12 h). Maintenance is error; security and
  internal unavailability are critical.
- **Confirmation**: most incidents alert only after 2 bad checks in a row (about 6 h); configuration and Bungie changes
  after 1.
- **Dedupe and cooldown**: one incident per component; the same open incident is repeated at most once a day, at once
  if its severity rises. Alerts that fail to send are retried next run (never marked sent).
- **Security alarms** (Owner checks, Secret scan) are the exception: they never close by themselves. Detected, acknowledged, cleared,
  resolved; a return is a new occurrence (`operations-runbook.md`, Close a security alarm). The public files show both as one line,
  Security checks, with "Security attention required". Which check and what it found is told only in the private channel.
- **Recovery notices**: one "Recovered" message per incident that had alerted, sent only when this run performed the
  check and it passed. A check that was skipped, could not run, or is missing from a run never resolves an incident
  (an aged out browser report, Bungie not answering, no review file, a daily check on a 6 hourly run).
  Blips that never alerted resolve quietly.
- **Batching**: one Discord message per run (up to 10 embeds, under Discord's 6000 character limit).
- **Every alert has**: severity, component, timestamp, error summary, cause or "Probable cause (uncertain)", automated
  recovery attempts, current status, recommended action, links to the run, the runbook and the issue.
- **Issues**: when an incident needs a person or a code change and lasts 3 checks or 12 h: one issue (labels
  `automation`, `maintenance` plus `upstream-change`, `data-source`, `scoring-engine`, `regression`, `security`,
  `needs-review` as fitting), found again by a fingerprint marker, commented at most once a day, closed with a comment
  on recovery. Body: the maintenance report and a Claude Code prompt. The sync keeps its own `intel-sync` issue for
  failed syncs and stale sources; the monitor does not duplicate it.
- **Thresholds** live in `tools/ops/ops.js` (`T`).

## 6. Discord setup

Existing webhooks, already verified with *Discord webhook test*:

| Channel | Webhook name | Repository secret | Gets |
|---|---|---|---|
| `#d2-system-health` (private) | D2 Operations | `DISCORD_HEALTH_WEBHOOK_URL` | alerts, recovery notices, weekly operations summary |
| `#d2-command-center` (community) | D2CC Intelligence | `DISCORD_UPDATES_WEBHOOK_URL` | new weapons in the god roll data (at most once a day, only with news), weekly "This week in god rolls" |

URLs stay in GitHub secrets. The runner checks their format, sends them only to Discord, never prints or stores them,
and messages never mention anyone (`allowed_mentions: none`). To mute a channel, remove its secret: the configuration
check then reports it as Degraded, nothing else changes.

## 7. GitHub Actions workflows

| Workflow | Triggers | Permissions | Notes |
|---|---|---|---|
| `roll-intelligence-sync.yml` | `17 */6 * * *`, Run workflow (force, rollback, unpin), PR dry run | top level none; job `sync` contents, issues, actions: write (never on PRs); job `sync (dry run)` contents: read (PRs only) | engine checks before publish |
| `ops-monitor.yml` (new) | `41 */6 * * *` health, `53 3 * * *` integrity, `30 17 * * 2` weekly, Run workflow (mode, notify, client_report), PR dry run | top level none; job `monitor` contents, issues, actions: write (never on PRs); job `monitor (dry run)` contents, actions, issues: read (PRs only) | notify off for manual runs unless ticked |
| `pages.yml` (retired, turned off by the owner) | push to main, Run workflow (`expected_sha` optional) | contents read, pages, id-token | refuses any ref but main, and a commit other than `expected_sha` when given |
| `tests.yml` | pull requests, Run workflow, `23 6 * * 1` (new) | contents: read | secret scan step (new) |
| `discord-webhook-test.yml` | Run workflow | none | unchanged |
| Dependabot (`.github/dependabot.yml`, new) | weekly | | GitHub Actions SHA updates as reviewable PRs, never merged automatically |

All actions are pinned to commit SHAs (`# v5` comments). **Scheduled runs**: GitHub starts them late or drops them under
load, and pauses schedules after 60 days without repository activity. Measured on Nov 29: the 6 hourly sync started on
schedule once out of three slots (the 12:17 slot ran at 15:39; 06:17 and 18:17 never ran). The monitor runs at a
different minute, detects a missing success after 9 h and starts a catch-up run; the worker cron (Cloudflare, independent
of GitHub's scheduler) re-enables paused workflows and starts a sync after 12 h without a success. The dashboard says
when the last health check itself is over 9 h old.

## 8. Required secrets

| Secret | Used by | Required |
|---|---|---|
| `BUNGIE_API_KEY` | pages.yml (production browser key, written into config.js) | yes |
| `BUNGIE_AUTOMATION_API_KEY` | sync, monitor's own outbound Bungie probe (separate Bungie application from the production key -- owner decision Dec 4 2026, finally executed; never a fallback to `BUNGIE_API_KEY`). **Not a repository secret** -- add it only in Settings, Environments, `automation` (branch policy restricted to `main`), which both workflows' real jobs already reference; a plain repository secret of the same name would defeat the isolation this change provides | yes |
| `BUNGIE_CLIENT_ID` | pages.yml (writes it into `config.js`, a public OAuth client id, not confidential by Bungie's own design); its PR dry-run job only checks presence (`BUNGIE_CLIENT_ID_SET` boolean); the real monitor job still reads the raw value for its own "required configuration" check, same as before this change | yes |
| `DISCORD_HEALTH_WEBHOOK_URL` | monitor | for alerts |
| `DISCORD_UPDATES_WEBHOOK_URL` | monitor | for clan posts |
| Worker: `GITHUB_TOKEN` (fine-grained, this repo, Actions read and write) | keepalive cron | optional |

`GITHUB_TOKEN` in workflows is the automatic token, scoped by each workflow's `permissions`. No new secret is needed.

## 9. Recovery procedures

See the runbook sections *Rollback*, *Sync stopped*, *Site behind*, *Dataset invalid*. In short: data rolls back with
the sync's `rollback` input (pins until `unpin`); code rolls back with a revert PR (main is protected); the ops state can
be reset by deleting the `ops-data` branch and one run by the owner with **first_run** (without it the monitor stops; open issues are found again by their marker).

## 10. Security considerations

- Nothing leaves a browser on its own. A report an admin copies holds numbers per endpoint class only. The runner
  re-encodes it from a whitelist; ids (16 to 20 digit numbers), tokens, keys, emails and webhook URLs are
  stripped from every text that is posted, stored or logged (`sanitize`).
- `ops-data` and `intel-data` are public branches of a public repository: they hold component health, versions and
  counts, never secrets or player data. The dashboard is shown only with developer tools on; that is a display choice,
  no privileged action is available from the browser (05I).
- Workflow inputs and external data reach scripts through environment variables, never interpolated into shell;
  `mode`, `rollback` and `expected_sha` are checked against strict patterns; the browser report is parsed as JSON and
  rebuilt from a whitelist. Webhook URLs are format-checked before use and only ever sent to Discord.
- Pull requests: separate jobs with read only tokens; the monitor's dry run gets no Discord secrets (only "is it set"
  flags) and runs with `--dry-run --no-notify` (no Discord, no issues, no dispatch, no workflow settings, no ops-data
  push); the sync's dry run pushes nothing. Fork PRs get no secrets at all (GitHub default; no `pull_request_target`).
- No browser request can start a workflow (05I removed the worker's `/sync` and `/ops/report` routes). The dashboard
  only reads public files and this browser's own numbers.
- Bungie throttling: a throttled refusal is retried at most 3 times waiting at least `ThrottleSeconds` / `Retry-After`;
  when Bungie asks for more than 10 s the error goes back to the player. A timed out write is never retried (unchanged).
  The KI-03A-1 recheck is one read, after at least 2.5 s and what Bungie asked for (at most 10 s), never a write.
- Untrusted data: wishlist text is reduced to plain text before publishing (`cleanText`) and the snapshot is refused if
  markup remains; the browser escapes everything it shows as well.
- Secret scan on every PR and daily. GitHub's own secret scanning, push protection and Dependabot alerts are free for
  public repositories but currently off: turn them on in Settings, Code security (an owner setting; not changed here).
- Authentication failures are visible as `read:user` errors and sign-in page availability; inventory safeguards
  (Apply god perks opt in, review, bounded waits, account isolation) are unchanged.

## 11. Maintenance runbook

[operations-runbook.md](operations-runbook.md).

## 12. Automated testing

`tests/ops_tests.js` (node: classification, page test runs, sanitizing, lifecycle, dedupe, cooldown, recovery notices,
recovery plan, Discord limits, clan noise rules, weekly summary, reports, prompt, issues, change classes, sync
self-healing, the runner end to end with every service faked, secret scan), `tests/worker_tests.mjs` (the keepalive
cron, and no web routes), `tests/e2e_ops.py` (dashboard for admins only, telemetry without ids, perk monitoring and the KI-03A-1
recheck, mobile). Results: docs/progress.md.

## 13. Known limitations

- Scheduled workflows are best effort on GitHub; detection and catch-up are bounded by the monitor's own schedule and
  the worker cron (if deployed).
- Bungie sign-in is checked for availability only; a full token exchange needs a person.
- Browser telemetry reaches the monitor only when an admin pastes it into a monitor run; nothing is collected.
- KI-03A-1 is monitored and the display self-corrects after a recheck, but the root cause is not confirmed (no live
  reproduction).
- Weekly summary availability is computed from the monitor's own history (120 runs, about 30 days).

## 14. Estimated operating costs

$0 a month. Public repository Actions minutes are free; the monitor uses about 1 minute per health run and 3 to 4 per
integrity run (Playwright install), roughly 2 hours a month. Pages, Discord webhooks and the Cloudflare worker free
plan are unchanged. No paid AI: the Claude Code prompt is text for the admin to paste.

## 15. Deployment

> **Out of date since Dec 21 2026:** a merge or a revert no longer changes the live site. Use `disaster-recovery.md`, "Roll back a release".

Sequence at that time:

1. **Merge PR #58** (squash, approval required). The push to main runs *Deploy site* (pages.yml): the site gets the
   new core.js telemetry, perk monitoring and the Operations dashboard. No secret changes are needed.
2. **Check the deploy**: the *Deploy site* run is green; open the site, Settings, turn on developer tools,
   Administration, Operations: it says "No operations data yet" until step 3.
3. **First diagnostics run**: Actions, Operations monitor, Run workflow, mode `diagnostics`, notify **off**. Expect
   Operational everywhere (Bungie, sign-in page, sources, manifest, schedule, deploy, site, published data, dataset,
   scripts, configuration). With **first_run** the run creates the `ops-data` branch; reload the dashboard.
4. **Discord validation**: run *Discord webhook test* (both) to confirm the two webhooks; then Operations monitor,
   mode `weekly`, notify **on**, once: `#d2-system-health` gets the weekly summary and `#d2-command-center` gets
   "This week in god rolls" only if there was news. Alerts themselves only appear when something is wrong.
5. **Scheduled workflow verification** (next day): Actions shows Operations monitor runs at xx:41 every 6 h and one at
   03:53; Roll intelligence sync runs (scheduled or catch-up) with success at least every 9 h; the dashboard's
   "Checked" is under 6 h old.
6. **Worker (optional, Cloudflare)**: only the keepalive cron remains (`worker/README.md`, which also says how to
   remove an earlier sign-in worker).
7. **Optional repository settings** (owner): Settings, Code security: secret scanning, push protection, Dependabot
   alerts (free for public repositories, currently off).

Required existing secrets: `BUNGIE_API_KEY` (production), `BUNGIE_CLIENT_ID`, `DISCORD_HEALTH_WEBHOOK_URL`,
`DISCORD_UPDATES_WEBHOOK_URL` -- repository secrets, Settings, Secrets and variables, Actions.
`BUNGIE_AUTOMATION_API_KEY` is separate from this list: an **environment secret** in the `automation`
environment (Settings, Environments), never a repository secret -- see section 8's table. Required permissions: Actions enabled with
"Read and write" allowed per workflow (each job declares its own); Pages source = GitHub Actions; issues enabled.

Costs: GitHub Actions on a public repository are free (about 2 hours a month for the monitor, Playwright included);
Cloudflare Workers free plan (two cron triggers a day, a handful of requests); Discord webhooks free. $0 a month.

## 16. Rollback

- Monitor: disable *Operations monitor* in the Actions tab (nothing else depends on it), or revert the PR. Open
  `automation` issues can be closed by hand; deleting the `ops-data` branch and one run with **first_run** resets the monitor's memory.
- Worker: `wrangler rollback` in `worker/` (or delete the worker).
- Data: Roll intelligence sync, Run workflow, rollback `<version>` (see the runbook).
- Code of the live app: `disaster-recovery.md`, "Roll back a release". Reverting main alone changes nothing live.
