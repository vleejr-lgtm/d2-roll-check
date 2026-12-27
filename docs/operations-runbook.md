# Operations runbook

What to do when `#d2-system-health` or an issue labelled `automation` asks for you. Most alerts need nothing: the
monitor already retried, kept the last good data and will post "Recovered". Act when the alert says
**Maintenance required**, when a "Still open" reminder arrives, or when an issue opens.

Every maintenance item on the owner dashboard (and in `ops/status.json` on the `ops-data` branch, field `prompt`) has **Copy Claude Code prompt**: paste it into Claude
Code in the repository for a guided fix (it already names the files, tests and guardrails).

General rules: never push to main, never edit the `intel-data` or `ops-data` branches by hand, never paste a token or
webhook URL into an issue or chat.

## Bungie API: Unavailable (outside service)
Bungie maintenance (usually Tuesday around the weekly reset) or an outage. **Do nothing.** The site keeps the last good
data; players see Bungie's own message. If it lasts over a day, check help.bungie.net / @BungieHelp.
If the origin says **Configuration** (API key refused): check the `BUNGIE_AUTOMATION_API_KEY` secret (the
monitor's own probe key, separate from the site's own key in Cloudflare -- it lives in the
`automation` GitHub Environment, Settings, Environments, never as a plain repository secret) and its own
Bungie app's Origin at bungie.net/en/Application.

## Bungie API: Degraded (throttled or slow)
Nothing to do unless it repeats for days. Item actions already retry with backoff.

## Bungie answers in browsers: Degraded
More than 10% of Bungie answers in your browser were throttled, or socket changes are slow. Avoid bulk lock / move
actions for a while. If it lasts, look at the endpoint table in the dashboard to see which kind of request is limited.

## Bungie answers in browsers: Maintenance required (KI-03A-1)
A perk change was shown as applied, then a recheck after a rate limit read something else from Bungie (the known
Yeartide Apex issue). The app already redrew the card from Bungie's later answer and marked the verdict out of date.
1. Check the weapon in game.
2. In the dashboard, note the run under "This browser: perk changes" (time, weapon, recheck result).
3. Use the Claude Code prompt from the maintenance queue (it points at perkpanel.js, applyplan.js, stream.js and
   docs/apply-god-perks.md Known issues).
4. Clear the browser numbers (dashboard, Clear) after the fix so the incident can resolve.

## Bungie sign-in: Unavailable
Outside service. Players stay signed in until their token ends. Nothing to do.

## A source: Degraded / Stale (wishlists, patch notes)
Degraded with "last good copy": nothing to do. Paused: the sync tries again after 24 h on its own.
Stale for 3 days, or "Download rejected" repeating: open the source URL from intel/sources.json. If it moved, update the
URL in a PR. If its format changed, ask Claude Code with the prompt (tools/intel/sync.js `checkList`).
The sync's own `intel-sync` issue tracks this too.

## Bungie manifest: Stale
Bungie released a new manifest and the data was not rebuilt within 12 h. The monitor already started a sync. If it did
not help, open the latest *Roll intelligence sync* run and read the failure (often a new manifest shape: use the prompt).

## Community recommendations: Stale / Maintenance required
No successful sync for 24 h / 72 h. Open the latest sync run. Common causes: a source failing (see above), engine checks
failing (see Regression), the schedule paused (see Sync stopped).

## Sync schedule: Degraded (missed run) — sync stopped
GitHub delayed or dropped a scheduled run; the monitor started a catch-up run. Nothing to do.
**Maintenance required (workflow paused)**: Actions tab, Roll intelligence sync, *Enable workflow*. The monitor and the
worker try this first; it needs you only when both could not.

## Website: the live site
The monitor opens the public Cloudflare Worker like a signed out player. **It never deploys, rolls back or changes anything.** First see for
yourself, from a clean checkout of `main`:

```powershell
.\tools\deploy\deploy-production.ps1 -LiveCheck
```

- **Did not load, 404**: the Worker or its address was turned off. Cloudflare dashboard, Workers, `d2rc-app-production`.
- **Did not load, no answer or 5xx**: check cloudflarestatus.com. If Cloudflare is fine and a release was just made, decide on a rollback.
- **Players are asked for a Cloudflare Access login**: an Access application covers the public site. Take the site out of it; keep the one
  for `/admin` and `/api/admin`.
- **More than one build, or an unexpected answer**: usually a release in progress. If it lasts, compare with the last release.
- **No game data while Bungie is fine**: the Worker's own Bungie key, its limit or its database. "Bungie refuses the key": check that key and
  its origin at bungie.net/en/Application. Otherwise look at the Worker's logs.

Rollback: `production-setup.md` section 9.7. "main is at X: newer changes wait for a release" is information, not a problem.

A 404 from the old GitHub Pages address is expected: it is retired. Do not turn *Deploy site* back on.

## Owner checks
Two things only the owner can fix: Cloudflare Access stops `/admin` and `/api/admin`, and no Bungie key is in the public files. The status
files, issues and run logs of this repository are public, so they only say that a check needs the owner. **What is wrong is in
`#d2-system-health`**, or see it yourself:

```powershell
.\tools\deploy\deploy-production.ps1 -LiveCheck
```

- **Critical, an admin address is not stopped**: act now. Cloudflare dashboard, Access, restore the application for both paths on the
  production host. If that takes time, take the Worker's address offline first. The app's own checks (Access token, passkey) are still
  there, but must never be the only thing in front. Then run the live check, and open the admin console in a private window to confirm that
  the second factor is asked: no check can see that from outside.
- **Critical, a Bungie key in config.js**: a build made without `build-production-site.ps1` is live. Roll back, then replace that key.
- **Degraded, could not be completed**: usually Cloudflare or the network; nothing shows that the console is open. Run the live check.

Do not write the details into a public issue.

### Secret scan
- **Critical, a possible secret in a tracked file**: replace that secret at its provider first, then remove it from the file. The history
  stays public, so removing the text alone does not help. `node tools/ops/secretscan.js` in your checkout names kind and file.
- **Degraded, could not read everything** or **Degraded, no complete scan**: nothing was found, but nothing is proven either. Read the last
  integrity run, or start one.

### Close a security alarm
An alarm from Owner checks or the Secret scan closes only when its check has passed again **and** you have acknowledged it, in any order:
Actions, Operations monitor, Run workflow on main, **ack** = the id from the private message (also shown on the dashboard). It counts only
from the repository owner's account (anything signed in as the owner can do it), needs the `DISCORD_HEALTH_WEBHOOK_URL` secret, and only
for that occurrence. Look that the run finished: a waiting run can be replaced by the next scheduled one, then start it again. If the problem comes back or something new appears, you get a new alarm
with a new id.

### The monitor stopped
The state of earlier runs could not be read or saved. Read the run. Usually GitHub did not answer once and the next run
works. If it does not, because `ops/state.json` is broken or missing, or the `ops-data` branch is gone: Run workflow with **first_run**
(owner only; if the branch is there without its `ops` folder, delete the branch first). A state that can be read is always used, also then. Incidents that were open are then forgotten, so look at the
last private messages first.

## Published data for the site: Stale / Degraded
The pages read the roll data from GitHub (`intel-data` branch). GitHub delivers an old copy, or none. Nothing to do: browsers keep their last
good copy, and it clears on its own.

## Weapon and perk dataset: Maintenance required — dataset invalid
The latest snapshot fails its checksum or shape. Browsers keep their last good copy.
**Rollback**: Actions, Roll intelligence sync, Run workflow, `rollback` = the previous version (listed in the sync summary
and in `intel-data` `intel/state.json` snapshots, format `20261128-1717-abc123`). This pins it. When fixed, run again
with `unpin` ticked.

## Regression tests: Maintenance required
A unit suite fails on main (daily) or the last page test run on main failed. New data is held while engine suites fail.
Run `node tests/<name>_tests.js` locally, or open the *Page tests* run and download
`test-screenshots-<shard>-<attempt>`. Fix in a PR.

The page tests run in shards, as many as the matrix in `tests.yml` lists; `page-tests` is the gate behind them and one of the five required checks (with the three CodeQL scans and Dependency review). `page-tests` says in one line what is
wrong: a shard that failed, was cancelled or skipped, or a completion receipt that is missing or belongs to another run,
attempt, commit or split. The failed test itself is in the summary and log of its shard. A cancelled run usually means that a
newer push replaced it: look at the newest run. A shard that reaches its 30 minute limit may show up the same way.
Do not start *Security checks* by hand on a pull request branch: Dependency review is skipped there, and GitHub counts skipped as passed.
What the monitor makes of the runs on main:
- **Degraded, did not finish**: cancelled by hand or by a time limit, with no newer run in its place. Open the run and read which
  job stopped. It closes with the next good run on main.
- A run that GitHub cancelled because a newer one started counts for nothing: the newer one decides. Repeating an older run can cancel a newer one; that
  shows as Degraded, because the newer commit has no result. Start a new run on main.
- **Unknown**: no usable result (GitHub did not answer, no completed run, a run repeated without a new result, or no good run for 8 days: the weekly
  one is missing). No alert and no reminder is sent; an open incident stays open and visible. If it lasts, open *Page tests* in the Actions tab.
**"Re-run failed jobs" stays red** unless every shard runs again, because the
other receipts are from the earlier attempt. Find the cause first; if a rerun is justified, use **"Re-run all jobs"**.

### Ubuntu packages (`tools/ci/ubuntu-packages.sh`)
WebKit needs about 190 Ubuntu packages (140 MB) that GitHub's machines do not have. Usually that takes seconds. Sometimes the mirror only
trickles, and apt never leaves a mirror that is slow, only one that is silent (actions/runner-images#14823): Dec 27 2026 one machine needed 20 of
the job's 30 minutes. So the packages are downloaded first, with limits:

| Step | First mirror (the machine's own) | Second mirror (archive.ubuntu.com) |
|---|---|---|
| Package lists | 60 s | 60 s |
| Packages | 60 s | 180 s |

Together at most 6 minutes, up to 5 seconds more for each of the four steps to stop, and a few seconds to ask Playwright what is missing and to
switch. What is complete stays; the second mirror fetches the rest. Then everything is installed from these files, without the network and without a limit: an
installation is never stopped. apt checks Ubuntu's signatures and every file as always. The browsers themselves come from Playwright's own
server afterwards, and `pip` from PyPI before: these limits do not cover them.

In the log of a shard, lines with `UBUNTU PACKAGES`: how long each step took, whether the second mirror was used, `complete`. **`FAILED`** says why and
makes the shard red: neither mirror delivered (look at status.canonical.com; it says nothing about the change under test; the
package lists also come from packages.microsoft.com, which the machines have set up), Playwright did not name its packages (said in a line of its own before it), or the runner image has changed. Nothing is skipped and no test is left out.

## Website scripts: Degraded
The daily smoke check saw an uncaught script error on a page (with Bungie answering "maintenance"). Open that page,
F12 Console, reproduce; fix in a PR and add a test.

## Required configuration: Maintenance required
This check covers the legacy repository-level secrets only: `BUNGIE_API_KEY`, `BUNGIE_CLIENT_ID`,
`DISCORD_HEALTH_WEBHOOK_URL`, `DISCORD_UPDATES_WEBHOOK_URL`. Missing one: add it in Settings, Secrets and
variables, Actions. **`BUNGIE_AUTOMATION_API_KEY` is not a repository secret and is never fixed here** -- it
lives in the `automation` GitHub Environment (Settings, Environments), with its own distinct finding under
Bungie API above when it is missing or refused; do not add it as a repository secret to silence that finding,
which would defeat the isolation it exists for.
**Possible secret committed (critical)**: rotate the secret at its provider first (Discord: delete and recreate the
webhook, then update the repository secret; GitHub token: revoke). Then remove it from the file in a PR. Git history
stays public, so rotation is what matters.

## Sandbox changes: Maintenance required
Bungie changed the text of a perk or frame the engine has a mechanics tag for. Affected weapons are already kept out of
cleanup suggestions. Read the new text (Settings, Roll Intelligence, Sync status, *Needs a human*), update the tag in
rollengine.js `MECH` if needed and bump `MECH_VERSION` in a PR; the next sync closes the item.

## Weekly summary
Tuesday after reset. Read "Needs you"; if it says Nothing, you're done.

## "Not automatic" in an alert
The monitor refused a recovery on purpose:
- *automatic recovery tried 2 times in 24 h without success; stopped*: the catch-up sync keeps failing
  (catch-up runs that a successful sync followed are not counted).
  Open the latest run of that workflow and fix the cause; the monitor tries again after 24 h.
- *a sync is already queued or running*: nothing to do; the next check looks again.

## Resetting the monitor
Delete the `ops-data` branch. The next run starts fresh; open issues are matched again by their marker.
