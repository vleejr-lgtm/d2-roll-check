# What the server stores, and for how long

*Describes the live app after the return from build `62a8b523` to the earlier build `b71a91a3`. The browser compatibility measurements start with the first later release that contains them.* The app runs on a Cloudflare Worker with a D1 database. "Set to" means that a cleanup is scheduled once a day to remove rows after that time. We have seen that it is started. We have not yet confirmed that every run happened and removed everything it should. If a run is missed or fails, rows stay longer.

| Data | What it is | How long | Removed by |
|---|---|---|---|
| Bungie sign-in | access and refresh token, encrypted | no time limit | a new sign-in, a failed or unclear renewal, Disconnect Bungie, Delete cloud data |
| Sessions | hash of the cookie, account ids, times | 90 days (14 unused) on a trusted device; otherwise 24 hours (12 unused); an expired row is set to go with the next daily cleanup | Sign out, Sign out everywhere, Disconnect Bungie, Delete cloud data, a renewal Bungie refuses, the daily cleanup |
| Started sign-ins | hashes, your trusted-device choice, the page to return to, expiry | usable for 10 minutes; the row is set to go with the next daily cleanup | use, the daily cleanup |
| Synced data | builds, tags, notes, preferences, searches | until deleted; a deleted build leaves an empty entry for at least 180 days | the app, Delete cloud data |
| Hashes of deleted build ids | keep a deleted build from coming back | no time limit | Delete cloud data |
| Sync records | account entry (account ids, counters, creation time); operation id, content hash, time | no time limit | Delete cloud data |
| In-game change setting and records | choice; operation id, result, time. Changes are switched off on the live app | no time limit | Delete cloud data |
| Request counters | a count under the kind of request and **the IP address** (public game data), a code made from it (sign-in), a session id or an account id. Entries made while build `62a8b523` was live hold a code only | the count covers a minute, for some account actions an hour; the row is set to go with the next daily cleanup | the daily cleanup |
| Security log | time, kind, result, a code made from the account id | set to 90 days | the daily cleanup. **Not** removed by Delete cloud data |
| Browser compatibility measurements (not active yet) | how many requests for the state of synced data came from older and from current versions of the app: normally two numbers a day (UTC) for all players together, counted up to 200 and 20. A number at its limit means "at least". No account id, IP address, device id or browser fingerprint. See the [privacy notice](privacy.md#browser-compatibility-measurements) | in the request counters until the daily cleanup after that day, then in the security log, set to 90 days | the daily cleanup. **Not** changed by Delete cloud data: nothing in them belongs to an account |
| Administrator passkeys | the operator's own public keys, and records of their use, recovery and reviews | until removed by the operator | the operator |
| Database history | the whole database as it was. It can include request counters with plain IP addresses, session ids or account ids | 7 days on the present plan ([Cloudflare](https://developers.cloudflare.com/d1/reference/time-travel/)) | ages out |

Not stored: your inventory as a whole, passwords, files you import, tracking of your play.

Request logging and tracing for the app (Cloudflare Workers Logs and Traces) are switched off. Cloudflare keeps its own operating data under its own terms.

Tokens are encrypted by the app. Other data is not. Encryption of the database by the provider has not been verified for this project.

The browser also keeps data on your device. See the privacy notice.

## Deleting your cloud data

In Settings, in the Cloud and devices panel, choose **Delete cloud data** and type DELETE. You need a sign-in from the last 15 minutes. It covers every Destiny account on your Bungie account.

| Deleted at once | Stays for a while | Not touched |
|---|---|---|
| synced builds, tags, notes, preferences and searches | security log entries: set to 90 days. They hold a code made from your account id, which is the same if you sign in again | tags, notes, builds and saved results in your browser: clear the site's data to remove them |
| your encrypted Bungie sign-in and all sessions | request counters: set to go with the next daily cleanup | the permission at Bungie: bungie.net, Settings, Accounts and Linking |
| your in-game change setting, sync records and records of in-game changes | the history of the whole database at our host: 7 days | |

The dialog in the app says that everything on the server is deleted. That is not exact; this table is. A deletion is final in the app: there is no undo, and we do not restore single accounts. If you sign in again, you start with an empty account.

There is one exception. If the whole database had to be repaired after a serious failure, it could be set back to a moment within those 7 days. Data deleted since that moment would come back at first, and we would have to delete it again.
