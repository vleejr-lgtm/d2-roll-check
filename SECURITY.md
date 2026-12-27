# Security

D2 Command Center is a free, non-commercial Destiny 2 companion app with one maintainer. It is independent and is not affiliated with, endorsed by or sponsored by Bungie or DIM. It holds no security certification.

## Reporting a problem

Report security problems privately on GitHub: open this repository's **Security** tab and choose **Report a vulnerability**. You need a GitHub account. Please do not open a public issue for a security problem.

Please include what you found, what someone could do with it, the steps to reproduce it, the page, and the time of your test. Never send tokens, cookies, keys or another person's data. If you came across someone else's data, stop, do not keep a copy, and say so.

No response or fix times are promised. There is no bounty program.

## What is covered

| Part | State |
|---|---|
| The live app: https://d2rc-app-production.d2commandcenter.workers.dev | supported, newest version only |
| The code on the `main` branch | supported |
| Older versions, forks and your own copies | not supported |
| The old GitHub Pages address | retired |

Problems in Bungie, Cloudflare, GitHub or DIM belong with those services. If the way this app uses them causes the problem, report it here.

We would especially like to hear about access to another player's account, session, builds or notes; a way to read or use Bungie tokens; script injection, including through imported files, share links or recommendation lists; any way to make the app change something in a player's game; and keys or personal data in the repository or on the live site.

## Please do not

- test with accounts or data that are not yours
- run load tests, denial of service tests or automated scans against the live app
- try to get into the administration area or the test environment. If you notice a weakness there, report it without using it
- use phishing or social engineering, or test Bungie or other services through this app

A local copy with your own test data is the best place to try things.

## How the app protects players

- **Sign-in** takes place at Bungie. The app never receives your password.
- **Bungie tokens** stay on the server and are encrypted in the database. The browser gets a session cookie that page scripts cannot read. The database holds only a hash of that cookie.
- **Accounts are kept apart.** The server takes the account from the session, not from what the browser claims.
- **Requests** to the app's API from other websites are refused.
- **In-game changes are switched off** on the live server.
- **No Bungie API key** is sent to the browser by the live app.
- **Page scripts** are limited to the app's own files by a content security policy.
- **Code changes** go through a pull request with required page tests, CodeQL and a dependency review. The page tests include a scan for secrets.

## Limits you should know about

- Token encryption protects a copied database. It does not protect against someone who controls the running server.
- Synced builds, tags and notes are not encrypted by the app. The operator can technically read them.
- Signing out does not delete the stored Bungie tokens. **Disconnect Bungie** or **Delete cloud data** in Settings does.
- Deleting your cloud data does not remove security log entries. See `docs/data-retention.md`.
- After you sign out, tags, notes, builds and saved results stay in the browser. Clear the site's data on a shared computer.
- We know of no external penetration test.

## If you think your account is affected

1. In Settings, use **Sign out everywhere**, then sign in again and use **Disconnect Bungie**.
2. On bungie.net, open Settings, Accounts and Linking, and remove the app.
3. Report what you saw through the private channel above.
