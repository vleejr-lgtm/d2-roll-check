# App worker (05I): local development only

Server side Bungie sign-in, account scoped cloud sync and a gated Bungie proxy. **Nothing here is provisioned or
deployed.** `wrangler.toml` holds a placeholder database id and no secrets. Creating any Cloudflare resource, entering
any secret or deploying needs the owner's approval (`docs/05i-preflight.md` section 10).

Design, security decisions and test evidence: `docs/05i-checkpoint-2.md`, `docs/05i-checkpoint-3.md` and
`docs/05i-checkpoint-4.md`. Owner dashboard: `docs/admin-operations.md`. **After any database restore, run
`ops/post-restore.sql` before serving traffic** (`docs/disaster-recovery.md`).

## Run the tests

```powershell
cd worker/app
```

```powershell
npm ci
```

```powershell
cd ../..
```

```powershell
python tests/run_all.py cloud
```

To build the files the worker serves (into the ignored folder `.site`; this deploys nothing):

```powershell
node worker/app/build-site.mjs --local-development
```

A staging or production build needs `--api-key <the environment's public API key>` (32 hex characters); without it, or with the placeholder, the build refuses.  It never prints the key. To compare the deployed key with the portal, use the read only scripts in `tools/diag/`.

The tests run the real worker against a local D1 inside workerd (Miniflare) with a fake Bungie. They need no
Cloudflare account and make no request to Bungie or Cloudflare. `node tests/cloud/cpu_bench.mjs` measures local CPU
time (by hand; not a pass or fail test).

Use Miniflare through the tests rather than `wrangler`. Wrangler usage telemetry is kept off three ways: `send_metrics =
false` in both `wrangler.toml` files, `WRANGLER_SEND_METRICS: 'false'` for the CI workflow, and the per user setting
(`npx wrangler telemetry disable`, run once on each computer). Before any `wrangler` command:

```powershell
$env:WRANGLER_SEND_METRICS = 'false'
```

## Allow In-Game Changes on this worker: off by default

Approved security default (owner, Dec 1 2026). It differs from the website on purpose.

- The worker keeps its own setting per account (`bnetId:membershipId`). **No record means off.**
- It is turned on only by an explicit, signed-in, same origin request with the CSRF token
  (`POST /api/settings/game-changes`). Signing in, syncing, importing or the website's setting never turn it on, and it
  is not a synced record.
- Deleting the account's data removes it, so it is off again afterwards.
- Even when on, nothing is sent while `WRITES_ENABLED` is not `"true"`, which it is nowhere.
- No screen turns it on: the pages this worker serves hide the website's switch and refuse every in-game change.
  The website at GitHub Pages keeps its own 05H setting and default, unchanged.

## Layout

| File | Role |
|---|---|
| `src/app.js` | Router, origin, host and CSRF checks, error answers, the daily cron, the site files |
| `src/auth.js` | `POST /auth/login`, `GET /auth/callback` |
| `src/sessions.js` | Opaque `__Host-` session cookie, idle and absolute limits |
| `src/grants.js` | Bungie tokens and the one coordinated refresh |
| `src/vault.js` | AES-GCM with account, grant, version and field as authenticated data |
| `src/bff.js` | Allow listed Bungie reads, streamed |
| `src/actions.js` | Live change boundary (off unless `WRITES_ENABLED` is `"true"`) |
| `src/sync.js`, `src/kinds.js` | Revisioned sync, deletion safety, record validation |
| `src/account.js` | Account pick, devices, server side Allow In-Game Changes, export, disconnect, delete |
| `src/admin.js`, `src/access.js` | Admin gate; Cloudflare Access token check. Closed unless Access is configured |
| `src/adminapi.js`, `src/adminpage.js` | Owner dashboard data, the one action, and its page |
| `build-site.mjs` | The pages plus `cloud/` scripts and the security headers, into `.site` |
| `migrations/` | D1 schema |

## Variables

| Name | Kind | Meaning |
|---|---|---|
| `APP_ORIGIN` | variable | The one exact https origin served. Anything else is refused |
| `BUNGIE_CLIENT_ID`, `BUNGIE_CLIENT_SECRET`, `BUNGIE_API_KEY` | secret | A **Confidential** Bungie app made for this worker. Never the public site's app |
| `TOKEN_KEY_V1` (V2...), `TOKEN_KEY_CURRENT` | secret, variable | 32 byte base64 keys and which one seals new values |
| `HASH_KEY` | secret | 32 byte base64 key for hashing addresses and account ids in limits and events |
| `WRITES_ENABLED` | variable | Only `"true"` enables live changes. Leave `"false"` |
| `ADMIN_BNET_IDS` | secret | Bungie.net ids allowed past the first admin check |
| `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `ADMIN_ACCESS_EMAILS` | secret | Cloudflare Access team, application audience and owner e-mail. Missing = dashboard closed |
| `TOMBSTONE_DAYS`, `AUDIT_DAYS` | variable | Approved: 180 and 90. Unset or invalid = keep |
| `OPS_DAYS` | variable | Retention of applied operation ids. Unset = keep (not decided) |

Any required value missing: every request answers 503.

## Key rotation

Add `TOKEN_KEY_V2`, set `TOKEN_KEY_CURRENT = "2"`, keep V1. Rows are rewritten on their next refresh or sign-in.
Remove V1 once no `grants` row starts with `1.`. If a key leaked, remove it at once: affected accounts get an error
until they sign in again, and removing their `grants` rows forces that cleanly.
