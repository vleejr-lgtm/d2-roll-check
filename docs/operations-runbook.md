# Operations runbook

What to do when `#d2-system-health` or an issue labelled `automation` asks for you. Most alerts need nothing: the
monitor already retried, kept the last good data and will post "Recovered". Act when the alert says
**Maintenance required**, when a "Still open" reminder arrives, or when an issue opens.

Every maintenance item in Settings, Administration, Operations has **Copy Claude Code prompt**: paste it into Claude
Code in the repository for a guided fix (it already names the files, tests and guardrails).

General rules: never push to main, never edit the `intel-data` or `ops-data` branches by hand, never paste a token or
webhook URL into an issue or chat.

## Bungie API: Unavailable (outside service)
Bungie maintenance (usually Tuesday around the weekly reset) or an outage. **Do nothing.** The site keeps the last good
data; players see Bungie's own message. If it lasts over a day, check help.bungie.net / @BungieHelp.
If the origin says **Configuration** (API key refused): check the `BUNGIE_API_KEY` secret and the Bungie app's Origin
(`https://vleejr-lgtm.github.io`) at bungie.net/en/Application.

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

## Sign-in worker: Degraded
Players fall back to the redirect sign-in renewal. Open the Cloudflare dashboard, check the `d2rc-signin` worker is
deployed and `ALLOWED_ORIGIN` is `https://vleejr-lgtm.github.io`. Redeploy with `wrangler deploy` in `worker/`.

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

## Site deploy: Degraded
Open the failed *Deploy site* run. "secret missing or malformed": check `BUNGIE_API_KEY` / `BUNGIE_CLIENT_ID`. "No
artifacts named github-pages" twice: rerun the workflow.

## Website: Unavailable
404: Settings, Pages, source must be GitHub Actions; rerun *Deploy site*. Other errors: githubstatus.com.
**Maintenance required (no Bungie configuration)**: the deploy wrote an empty config.js. Check both Bungie secrets and
rerun *Deploy site*.

## Published data on the site: Stale — site behind
The monitor started *Deploy site* (same code, new data). If it stays stale, open that run.

## Weapon and perk dataset: Maintenance required — dataset invalid
The latest snapshot fails its checksum or shape. Browsers keep their last good copy.
**Rollback**: Actions, Roll intelligence sync, Run workflow, `rollback` = the previous version (listed in the sync summary
and in `intel-data` `intel/state.json` snapshots, format `20261128-1717-abc123`). This pins it. When fixed, run again
with `unpin` ticked.

## Regression tests: Maintenance required
A unit suite fails on main (daily) or the weekly page tests failed. New data is held while engine suites fail.
Run `node tests/<name>_tests.js` locally, or open the *Page tests* run and download `test-screenshots`. Fix in a PR.

## Website scripts: Degraded
The daily smoke check saw an uncaught script error on a page (with Bungie answering "maintenance"). Open that page,
F12 Console, reproduce; fix in a PR and add a test.

## Required configuration: Maintenance required
Missing Bungie secret: add it in Settings, Secrets and variables, Actions.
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
- *main is not the revision last deployed*: main has a newer commit that has not been deployed (its push deploy failed
  or is pending). Open *Deploy site*; rerun the failed run for main, or push a fix through a PR. The monitor never
  deploys an undeployed revision.
- *automatic recovery tried 2 times in 24 h without success; stopped*: the catch-up sync or redeploy keeps failing.
  Open the latest run of that workflow and fix the cause; the monitor tries again after 24 h.
- *a deploy / sync is already queued or running*: nothing to do; the next check looks again.

## Resetting the monitor
Delete the `ops-data` branch. The next run starts fresh; open issues are matched again by their marker.
