# Privacy notice

*Describes the live app from build `5c31ccec` on.*

D2 Command Center is a free, non-commercial fan app for Destiny 2, run by one person. It is independent and is not affiliated with, endorsed by or sponsored by Bungie.

## The short version

- You sign in on bungie.net. We never see your password.
- Our server keeps your Bungie sign-in in encrypted form, so it can read your account for you.
- Your inventory passes through our server to your browser. The app does not save it in its database, except for what you sync in builds, tags and notes.
- Tags, notes and builds stay in your browser unless you turn on cloud sync.
- **To limit abuse, our server counts requests under a code made from your IP address.** It does not save the address itself in its database. Entries from before build `62a8b523` could contain it, see [Older request counters](#older-request-counters).
- There is no advertising and no analytics script.
- **In-game changes are switched off on the live app.** If the operator switches them on, the app changes your gear only after you turned changes on for your account, and only when you ask it to.

## If you do not sign in

Our server handles some public game data for you. To limit abuse, it counts requests under a code made from your IP address with a secret key. The app uses the address to make the code and does not save the address in its database. The code changes every day (UTC). This is not anonymous: someone with both the key and the database could test whether a certain address is in it. The count covers one minute. The entry itself is set to be removed by a cleanup that is scheduled once a day. If that works as planned, it is gone within about a day.

If you open another player's profile, our server asks Bungie for it. Bungie returns what that player's privacy settings allow.

### Older request counters

Before build `62a8b523`, the app counted requests for public game data under the plain IP address, and some requests of signed-in players under a plain session id, Bungie.net id or Destiny account id. What became of those entries:

- In the database, they are gone: after the daily cleanup of December 29, 2026 (UTC) none was left.
- Until January 5, 2027 (UTC), they can still be in the history of the whole database, which goes back 7 days on our present plan. See "Database history" below.

If a serious problem makes us go back to a build from before `62a8b523`, that build saves plain IP addresses, session ids and account ids in the request counters again while it runs. Changing this page would be part of going back.

## If you sign in

| What we store | Why | How long |
|---|---|---|
| Your Bungie.net id | to know whose data is whose | while we hold your sign-in or synced data |
| Your Bungie access and refresh tokens, encrypted | to read your account without asking you to sign in every hour | until you disconnect or delete, sign in again, or a renewal fails or gets no clear answer. **Signing out does not remove them.** There is no time limit if you simply stop using the app |
| Your sign-ins: a hash of the cookie, your Destiny account ids and platforms, times | to keep you signed in and show your devices | up to 90 days on a device you chose to trust (14 days without use); otherwise up to 24 hours (12 hours without use). An expired entry is set to go with the next daily cleanup |
| A started sign-in: hashes, your trusted-device choice, the page to return to, expiry | to finish the sign-in safely | usable for 10 minutes; set to be removed by the next daily cleanup |
| Security log: time, kind of event, result, and a code made from your Bungie.net id | to see when and how often something went wrong | set to 90 days |
| Request counters, under a code made from your IP address, your sign-in or your account. The code changes every day | to limit abuse | set to be removed by the next daily cleanup |
| Browser compatibility measurements: daily totals for all players together, see below | to see whether old versions of the app are still in use | in the request counters until the daily cleanup after that day, then in the security log, set to 90 days |
| Your setting for in-game changes | to respect your choice | until you delete your cloud data |
| Records of in-game changes you asked for: your account ids, a random request id, the kind of change (for example move or lock), its result and time. No item | so that one request is never sent twice, and to notice a change the server could not finish | until you delete your cloud data |

The security log holds no IP address and no Bungie name. Its code is the same each time for the same account, so entries of one account can be matched with each other.

"Set to" means that a cleanup is scheduled once a day to remove these entries after that time. The app records the result of each run, and we have seen a successful one. We have not checked every run. If a run is missed or fails, entries stay longer.

## If you turn on cloud sync

Sync is off until you turn it on. You see a list first and choose what to upload. After that, changes sync automatically.

It can store builds, item tags, item notes, weapon preferences and optimizer settings, and saved searches if you tick their box. This can include ids of your items, characters and Destiny account, and anything you write in a note or build. Please do not put sensitive information there.

- **Turning sync off** stops that device. The copy on our server stays.
- **Deleting a build** removes its content. An entry with its id stays for at least 180 days. After that, a scrambled form of the id stays until you delete your cloud data. This keeps an old device from bringing the build back.
- **Clearing a tag or note** empties it. The item's id stays until you delete your cloud data.
- **Technical sync records** (an entry for your account with counters and its creation time; for each change an id, a content hash and a time) have no time limit.

Opening the sync preview creates an empty entry for your account, even if you cancel. Inactive accounts are not deleted automatically.

## Browser compatibility measurements

**What we store:** how many sync requests came from older and from current versions of the app. These are normally two numbers a day (UTC), for all players together.

We count one kind of request: the one that asks our server for the state of your synced data. The app sends it, for example, at the start of a sync or when you open the sync preview. It is counted only while you are signed in.

Counting stops at 200 requests a day from older versions and 20 from current ones. A number at its limit means "at least that many". The numbers count requests, not players, devices or browser tabs: one open tab can send many. A request can also be missed, so a number can be too low. A day without a number for older versions does not prove that no old tab is open.

**Why:** to see whether older versions of the app still send sync requests, so that we can handle browser compatibility safely.

**How long:** the numbers stay in the request counters until the daily cleanup after that day. Then they move to the security log, where they are set to be removed 90 days after the day they count.

Current versions send a fixed marker with their sync requests. It is the same for everybody and does not identify you. Older versions do not send it.

The measurements contain no account ids, IP addresses, device ids or browser fingerprints. This is true of these numbers only. Other records can be linked to you, such as the other request counters and the other entries in the security log. They are described above.

## What stays in your browser

Your browser keeps tags, notes, builds, settings, saved results, drop history, public game data and some request timings. The timings are not sent to us. If you use cloud sync, it also keeps the state of the sync and copies of builds that sync removed. If in-game changes are on, it keeps a record of a change whose result is unknown until you review it.

Signing out does **not** erase this data. On a shared computer, clear the site's data in the browser settings as well. That also deletes tags, notes and builds you have not synced or exported. "Clear my cached account data" in Settings removes saved results, drop history, timings, character choices, and your favourites, protection marks and own calls on weapons. It does not remove tags, notes or builds.

## Cookies

Two cookies, both for signing in: `__Host-d2rc_pre` protects a sign-in in progress for 10 minutes, and `__Host-d2rc_s` keeps you signed in.

## Other services

| Service | When | What it can see |
|---|---|---|
| Cloudflare | always: it hosts the app and its database | your IP address and requests, and the data stored on our server. Supporting browsers may also report failed connections to Cloudflare |
| Bungie | when you sign in, and when game data or images load | your sign-in, our server's requests for your account, and your IP address when your browser loads images or game files |
| GitHub | when roll recommendations load | your IP address, and that the request came from this site |
| A list address you add yourself | when that list loads | the same as GitHub |
| DIM (Destiny Item Manager) | when you paste a dim.gg link and press Read | your IP address and the share id |

We have switched off our own request logging at Cloudflare. Cloudflare keeps its own operating data under its own terms. Other sites are contacted only when you open a link to them. If you open a DIM link for a build, the link contains that build.

## Who can see your data

The operator can technically read what is in the database, including synced builds and notes. The administration page, which only the operator can open, shows totals, the browser compatibility measurements of the last 7 days and the security log. Whoever controls the server and its keys could technically use the stored Bungie tokens.

## Your choices

In Settings, in the Cloud and devices panel:

- **Download cloud data**: the synced data and in-game change setting of the Destiny account you have selected, and your sign-ins. If you have several Destiny accounts, repeat it for each. It does not include the security log, counters or technical sync records.
- **Show devices, Sign out, Sign out everywhere**: ends sign-ins. The encrypted Bungie tokens stay.
- **Disconnect Bungie**: deletes the Bungie tokens and all sign-ins. Synced data stays.
- **Delete cloud data**: deletes synced data, Bungie tokens, sign-ins, your in-game change setting and sync records.

Disconnect and Delete need a sign-in from the last 15 minutes. To remove the app's permission at Bungie, go to bungie.net, Settings, Accounts and Linking.

If the server was stopped in the middle of a change, your account takes no further change until the operator has looked into it. Delete cloud data removes that record too, and in-game changes are then off until you turn them on again.

**After Delete cloud data**, some things remain for a while: security log entries (set to 90 days), request counters (set to go with the next daily cleanup) and the database history below. The browser compatibility measurements do not change, because nothing in them belongs to an account.

**Database history.** A deletion is final in the app: there is no undo, and we do not restore single accounts. Cloudflare keeps the history of the whole database for 7 days on our present plan, so deleted data stays in that history until then. It would be used only to repair the whole database after a serious failure. Data deleted since the restored moment would then come back at first, and we would have to delete it again.

## Contact

Security and privacy problems can be reported privately as described in `SECURITY.md`. GitHub issues are public, so do not post personal data there.
