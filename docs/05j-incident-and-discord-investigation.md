# Read-only investigation: staging "Sync schedule" degraded, and the quiet #d2-command-center (Dec 2 2026)

Everything below was read with `gh` and `curl`. Nothing was run, forced, dispatched or sent. No webhook value was read (only secret names and update times).

## 1. The degraded sync incident is a stale snapshot, not a current failure
- `ops-data/ops/status.json` was written 2026-12-02 14:34 UTC, by the last Operations monitor run. It says the sync missed its schedule (last success 11 h ago) and that it started a catch-up run (`dispatch-sync`, HTTP 204, 14:34:51).
- That catch-up ran, and the scheduled run at 15:10 UTC also succeeded. `intel-data/intel/state.json` shows `lastSuccess` 15:10:41 UTC. The incident text is the 14:34 view.
- The monitor has not run since 14:33 UTC. Health runs are due every 6 h at :41, and the 18:41 slot never started. At 21:52 UTC the console was therefore showing a snapshot more than 7 hours old. GitHub also dropped the sync's 18:17 slot (no sync run after 15:10). Dropped scheduled runs are documented GitHub behaviour under load. The Cloudflare keepalive cron is the designed backstop; whether it fired is a Cloudflare dashboard check (owner only).
- Both workflows are `active`. D1 is not involved: the only incident is `Sync schedule (GitHub Actions)`.
- Verdict: **stale operational snapshot.** The data itself is fresh. The underlying cause (dropped scheduled runs) is real and recurring. The next monitor run clears the incident. Starting a run is an owner decision (`workflow_dispatch`); not done.
- 05J change (presentation only): Home now says "This snapshot is old: the monitor has not run since" when the snapshot is over 9 hours old; Needs attention already lists "The last health check is N hours old".

## 2. Why #d2-command-center has been quiet since Nov 29: no qualifying events; delivery is not shown to be failing
Message path: `tools/ops/run.js` (Operations monitor) calls `clanUpdate` after each run (new weapons, or 5 or more pick changes, at most one post per 20 h) and `weekly` after the Tuesday run (the community post "This week in god rolls" only if the week had new weapons or pick changes). Community posts use `DISCORD_UPDATES_WEBHOOK_URL`; private operations alerts use `DISCORD_HEALTH_WEBHOOK_URL`. The sync itself never posts to Discord.

| Evidence | Value |
|---|---|
| `intel-data/intel/changes.json` | `fresh` 0, `changes` 0 (it accumulates across syncs, so nothing was overwritten) |
| `intel-data/intel/history.json` | every sync since the first publish (Nov 29 01:48 UTC): `published: false, changed: 0` |
| `state.json` sources | `voltron`, `aegis`, `gigpve`, `gigpvp`, `manifest`: status `unchanged` (same ETags). Upstream lists have not changed |
| `ops/state.json` `clan` | `lastAt`, `lastFresh`, `lastChange` all empty: the production community path has never had anything to post |
| #d2-system-health | received the degraded alert (`actions-sync`, 14:34:51) and the weekly summary, so the Discord path works |
| Secret names (`gh secret list`) | `DISCORD_HEALTH_WEBHOOK_URL` (set 2026-11-29 02:07 UTC), `DISCORD_UPDATES_WEBHOOK_URL` (set 2026-11-29 02:06 UTC); the monitor's own check "Required secrets present" passes |

The first publish (Nov 29) had no earlier snapshot to compare with, so it produced no "new weapons" event either.

Verdict: **no qualifying events occurred.** Delivery is not shown to be failing. One honest gap: the community path in production has never run, so its first real post is the first proof beyond the Nov 28 and 29 test messages. A live test message needs your approval (the existing "Discord webhook test" workflow is the reviewed way); none was sent.

Product choice for the owner (not implemented): a short weekly "no pick changes this week" community digest, so a quiet channel is not mistaken for a broken one.

## 3. Branding and channels
The message embeds already read "D2 Command Center", with footers naming `#d2-command-center` and `#d2-system-health`. Outdated names remained only in code comments, the workflow header and `docs/operations.md` (`#d2-roll-check`, "D2 Roll Intelligence"); those are corrected in this PR. Secret names and the repository name are unchanged. Community notifications (new weapons, picks) stay on the updates webhook. Operations, security and the credential reminders in the credential plan use the health webhook only.

## Update Dec 2 2026: live webhook test (owner approved)
One run of the existing `Discord webhook test` workflow (run 46986120227, `target=updates`) delivered HTTP 200 to #d2-command-center at 2:33 PM, and the owner confirmed it arrived with the D2CC Intelligence sender and avatar. **Webhook connectivity: passed.** Regular automated event delivery (new weapons, pick changes, weekly summary) remains **unverified**: no qualifying event has happened since. No further test messages are needed.

That message still showed the footer "D2 Roll Check · #d2-roll-check" because `workflow_dispatch` runs the workflow file from `main`, and `main` still has the old text. The corrected footers ("D2 Command Center · #d2-command-center" and "#d2-system-health") are in this PR's `discord-webhook-test.yml` and `tools/ops/ops.js` (checked: no old branding remains under `.github` or `tools/ops`); they reach production messages when the PR merges.

## Design: concise weekly community digest for weeks with no changes (proposal, not built)
Today `ops.js` `clanUpdate` posts only for new weapons or 5 or more pick changes, and the weekly summary goes to the private health channel. A quiet week posts nothing to #d2-command-center, which looks like a failure. Proposal: on the existing Tuesday weekly run, if no community post was made in the last 7 days, post one short embed "Roll Intelligence: weekly check" (sender D2CC Intelligence, footer "D2 Command Center · #d2-command-center") with the data refresh time, weapons tracked, "0 new weapons, 0 pick changes this week" and whether every source answered. No operational detail (incidents, workflow names, credentials, security text), only public roll data facts. At most once per ISO week (dedupe in the `ops-data` state), skipped when a real update was posted that week, same retry rules as today. It reuses the existing updates webhook, no new secret. Needs owner approval before code.
