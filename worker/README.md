# Workers

Two separate things live here. The live app is the second one.

## 1. Keepalive cron (optional): `keepalive-worker.js`

GitHub pauses scheduled workflows in a public repo after 60 days with no activity. Twice a day this worker turns the
roll intelligence sync and the operations monitor back on if they were paused, and starts a sync when the last good one
is over 12 hours old. It answers no web requests.

Everything keeps working without it. The operations monitor already starts a missed sync from GitHub itself.

1. Create a fine-grained GitHub token: github.com, Settings, Developer settings, Fine-grained tokens. Repository
   access: only `d2-roll-check`. Permissions: Actions read and write. Nothing else. Pick an expiry and put a reminder
   in your calendar.
2. Add the secret and deploy, from the repo folder (the first line keeps wrangler usage telemetry off):

   ```powershell
   $env:WRANGLER_SEND_METRICS = 'false'
   cd worker
   wrangler secret put GITHUB_TOKEN
   wrangler deploy
   cd ..
   ```

To turn it off: delete the `d2rc-signin` worker in the Cloudflare dashboard.

### If you deployed the earlier sign-in worker

Until 05I this folder held a worker that exchanged sign-in codes and passed Bungie's refresh token to the browser,
plus two admin routes (`/sync`, `/ops/report`). All of that was removed from the repository. Changing the repository
does not change a worker that is already deployed. If you ever deployed it:

- deploy this version over it (same worker name), or delete the worker in the Cloudflare dashboard;
- delete its secrets there (`BUNGIE_CLIENT_ID`, `BUNGIE_CLIENT_SECRET`, `BUNGIE_API_KEY`, `ADMIN_BUNGIE_IDS`);
- delete the repository secret `BUNGIE_TOKEN_PROXY` if it exists (nothing reads it any more);
- if the Bungie app was switched to Confidential for it, switch it back to Public, which the website needs.

Run the sync by hand on GitHub: Actions, Roll intelligence sync, Run workflow.

## 2. App worker: `app/`

The live app: pages, server side Bungie sign-in, cloud sync and the gated Bungie proxy. A separate test environment runs the same code. See
`app/README.md` and `docs/05i-checkpoint-2.md`.
