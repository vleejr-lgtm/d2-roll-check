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
minutes, Cloudflare Access and the passkey. Off is one press. Opening it asks first, and is refused if the switch was
changed since the page was read. Every change is written to the security events.

**If the console cannot be used** (for example the passkey check fails), turn it off in the Cloudflare dashboard, D1, the
database's console:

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

## A change the server never finished

The server records a change before it sends it and completes the record afterwards. A record that is still open after two
minutes means the server was stopped in the middle (for example by the CPU limit) or could not store the result. What
happened in the game is then not known to the server.

- That account gets no further change until the owner sets the switch again. Setting it is the owner's review.
- The player's page holds the item concerned as unknown, and nothing is ever resent. That hold is per browser.
- Check in Destiny 2 what happened before setting the switch again.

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
- Deleting cloud data removes the account's records, unfinished ones included. The account is then read only until it turns
  changes on again. A browser keeps its own holds.
