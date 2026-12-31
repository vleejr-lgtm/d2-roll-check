# The global write switch

Whether this app can change anything in the game is decided on the server, for every single change. All of these must hold:

1. The deployment sends changes (`WRITES_ENABLED = "true"` in `wrangler.toml`; production has `"false"`).
2. The global switch is open for this account.
3. The account turned changes on for itself. New accounts are read only.
4. The account has no change the server never finished.
5. The checks on the session, the character and the exact item copy pass (`worker/app/src/actions.js`).

## The switch

| Position | Who can change gear |
|---|---|
| Off (the default) | nobody |
| Owner only | the accounts in `ADMIN_BNET_IDS`, told apart by the Bungie account of the sign-in |
| Everyone | every account that turned changes on |

It is one row in the database. No row, any other value, or a database that cannot be read means off. Turning it needs no
deployment and no rollback.

**To set it:** the admin console, Cloudflare Workers, Write control. It needs the owner's Bungie sign-in of the last 15
minutes, Cloudflare Access and the passkey. Off is one press. Opening it asks first, and is written only while the switch is
still as the page saw it, so an old page cannot reopen it after an emergency off. Every change is written to the security events.

**If the console cannot be used** (for example the passkey check fails), turn it off in the Cloudflare dashboard, D1, the
database's console. This way is not written to the security events:

```sql
UPDATE game_changes SET allow = 0, updated_at = unixepoch() * 1000 WHERE owner = '*';
```

After a database restore, run `worker/app/ops/post-restore.sql` as always: it closes the switch.

## What off does, and what it does not

- Every change whose last check comes after it is refused, and nothing is sent to Bungie. There is no cache: the next request
  sees it.
- A change that already passed its last check is on its way. It is **not cancelled**. It ends as ok, refused or unknown, and
  is reported as that. This can take up to 20 seconds.
- Open pages learn it from their next refused change or their next read of the setting.
- While the switch is closed to an account, the server stores no new "on" for it.
- A player can turn their own setting off at any time. While changes are closed and the setting is still on, the pages with
  gear, the account menu and Settings offer that, and nothing else.

## A change the server never finished

The server records a change before it sends it and completes the record afterwards. A record that is still open after two
minutes means the server was stopped in the middle (for example by the CPU limit) or could not store the result. What
happened in the game is then not known to the server.

- That account gets no further change until the owner presses **I checked these** in Write control.
- Turning changes off or on does not do that, so an emergency off never hides what caused it.
- "Checked" covers only what the page showed. A later one pauses the account again.
- Pressing it releases every paused account at once.
- The server stores no item and the console names no account. For your own account, compare with the game. For another
  player you only learn which one if they tell you, so with Everyone this is an acknowledgement rather than an investigation.
- The player's page holds the item concerned as unknown, and nothing is ever resent. That hold is per browser.

## Noticing a problem

| What | Where |
|---|---|
| Unfinished changes, and changes without a clear answer in 24 hours | console, Write control |
| Requests stopped for CPU | Cloudflare dashboard, Workers, this app, Metrics, errors "exceeded CPU time limits". The app cannot see these itself |
| A wrong or duplicate item, a wrong "Verified" | only the player sees these: compare with the game |
| Private message | prepared, off: with the secret `ALERT_WEBHOOK_URL` (a Discord webhook) the server sends a count, at most once an hour |

**Turn changes off** on: a wrong or duplicate item, a wrong "Verified", a CPU stop on a change, or an unfinished or unclear
change nobody can explain.

## Limits

- Workers Free gives 10 ms of CPU for each request. Some changes have taken more. Cloudflare may stop such a request. The
  protection above makes a stopped change safe to live with; it does not make stops impossible.
- Stops were tested by simulation (the request fails at each step), never by a real CPU stop.
- A change keeps running to its record when the player closes the page, but Cloudflare limits that time (about 30 seconds).
  A very slow one can then be left unfinished and pause the account.
- For the first two minutes after a stopped change the server does not refuse the account. Only the hold in that browser does.
- A change with no clear answer from Bungie does not pause the account on the server. The hold in that browser does.
- A wrong item, a duplicate or a wrong "Verified" is not detected by the server. The player sees it in the game.
- Deleting cloud data removes the account's records, unfinished ones included, so it also ends its pause. The account is then
  read only until it turns changes on again. Deletion is not held back for this.
- A version of the app from before the switch does not read it. Never go back to such a version with `WRITES_ENABLED` on.
- Migration `0004` adds an index so that the check before a change stays cheap. Nothing else depends on it.

## When it is deployed

Changes are off until the switch is set, also where they were on before.
