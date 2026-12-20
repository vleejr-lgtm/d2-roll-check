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
monitor's own probe key, separate from the production `BUNGIE_API_KEY` pages.yml ships -- it lives in the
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

## Site deploy: Degraded
**Not applicable while GitHub Pages is intentionally retired** (see below) -- the *Deploy site* workflow is
owner-disabled, so this run cannot fire at all; a "Degraded" here would only be meaningful again once the
owner re-enables Pages (or its replacement) deliberately. If it is re-enabled: open the failed *Deploy site*
run. "secret missing or malformed": check `BUNGIE_API_KEY` / `BUNGIE_CLIENT_ID`. "No artifacts named
github-pages" twice: rerun the workflow.

## Website: intentionally retired (not an incident)
As of Dec 19 2026, the owner has manually disabled GitHub Pages' *Deploy site* workflow and unpublished the
production site, indefinitely, for the Cloudflare production migration. This is a deliberate decision, not an
outage or a misconfiguration -- **do nothing, and do not rerun *Deploy site* or change the Pages source
setting.** The monitor's own `site`, `published` and `actions-pages` (historical deployment run) checks all
report this state directly (summary names "intentionally retired"), stay **Operational** (never "Maintenance
required" or "Unavailable"), open no incident, and carry no redeploy action text or aging "last deploy N days
ago" line.

**If the site unexpectedly answers anyway** (something is still serving it -- a cache, a stray redeploy from
elsewhere, stale DNS) the `site` check flags this distinctly, as **Maintenance required**, specifically so a
human looks into *why* it's still reachable -- its own action text never suggests redeploying or re-enabling
Pages, only investigating the unexpected traffic path. This is the one case in this whole section that *is*
meant to open an incident.

Automatic recovery cannot override the intentional pause: the sync job's own post-publish deploy step and the
monitor's own `dispatch-pages` recovery path are both gated off while this state holds -- they do not attempt,
retry, or get "stuck trying," they simply do not run. This is a pause of that automation, not a failure state
for it to recover from.

**Two separate flags control this, not one -- both must be changed together to resume normal Pages reporting
and automation:** `tools/ops/ops.js`'s own `PAGES_RETIRED` constant (gates the monitor's own checks and
recovery plan) and `.github/workflows/roll-intelligence-sync.yml`'s own `PAGES_RETIRED` env var on its "Deploy
the site with the new data" step (gates the sync job's own dispatch attempt). They do not share state; flipping
one and not the other leaves the pause half-lifted. See the code comments at each one's own definition, which
cross-reference each other. Nothing here needs the runbook's "Resetting the monitor" procedure.

## Published data on the site: not checked while Pages is retired
Not applicable while GitHub Pages is intentionally retired (above) -- the published-data check reports "not
checked" rather than comparing against a site that cannot be reached by design. Once Pages (or its
replacement) is live again and the flag is flipped back, this reverts to its normal behavior: the monitor
starts *Deploy site* (same code, new data) when the site falls behind; if it stays stale, open that run.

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
Not Pages-related while GitHub Pages is intentionally retired (see "Website: intentionally retired" above) --
that state is an intentional pause, never a "tried and failed" condition, so it never appears here. The
monitor refused a recovery on purpose:
- *main is not the revision last deployed*: a Pages-specific reason, dormant while GitHub Pages is
  intentionally retired (it can only appear once the owner flips the retirement flag back off). When active:
  main has a newer commit that has not been deployed (its push deploy failed or is pending). Open *Deploy
  site*; rerun the failed run for main, or push a fix through a PR. The monitor never deploys an undeployed
  revision.
- *automatic recovery tried 2 times in 24 h without success; stopped*: the catch-up sync or redeploy keeps failing
  (catch-up runs that a successful sync followed are not counted).
  Open the latest run of that workflow and fix the cause; the monitor tries again after 24 h.
- *a deploy / sync is already queued or running*: nothing to do; the next check looks again.

## Resetting the monitor
Delete the `ops-data` branch. The next run starts fresh; open issues are matched again by their marker.
