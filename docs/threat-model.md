# Threat model (05I)

Prepared Dec 1 2026 by the author of the code. Not independently reviewed. Scope: the website, the proposed app worker,
D1, Bungie, CI, the owner dashboard, imports and third party content (`docs/security-architecture.md`).

Assets: Bungie tokens and the client secret; sessions; players' builds, tags, notes and account ids; in-game items;
the code that players run; the free service quota.

Attackers considered: a website a player visits; a malicious file or link given to a player; another signed-in player; a
stranger with a Bungie account; someone who steals a device, a database copy or a repository credential; a compromised
dependency or action. Not defended against: a compromised Cloudflare account, GitHub owner account, Bungie, or the
player's own device or browser extensions.

Risk = likelihood and impact after controls: **High**, **Medium**, **Low**. No High risk is accepted for a release.

| # | Threat | Controls | Residual | Risk |
|---|---|---|---|---|
| T1 | Forged, replayed or cross-browser OAuth callback | single use hashed state bound to a pre sign-in cookie, 10 minutes, account taken from Bungie | Bungie documents no PKCE | Low |
| T2 | Session theft or fixation | `__Host-` HttpOnly cookie, hashed at rest, new at sign-in, idle and absolute limits, revoke per device | a stolen device stays signed in until revoked; no admin revoke | Medium |
| T3 | Cross site request forgery | SameSite Lax, CSRF header, exact Origin, Sec-Fetch-Site | none known | Low |
| T4 | Script injection in the cloud pages reaching the session | CSP with hashes, escaping, no eval; cookie unreadable | injected script could act as the player through the API; escaping is per page; styles allow inline; any https connection allowed | Medium |
| T5 | Reading or changing another account's data (IDOR) | owner from the session in every query; unknown fields refused; cross account tests | none known | Low |
| T6 | Refresh token reuse or loss through races and crashes | conditional lease in D1, `sent_at`, never replayed, unknown outcome = sign in again | a Bungie outage during a refresh costs one sign-in | Low |
| T7 | Stolen database copy | tokens sealed, session ids and states hashed | builds, notes and account ids readable (platform encryption at rest not verified) | Medium |
| T8 | **Database restore brings back spent tokens, old sessions and deleted data** | `worker/app/ops/post-restore.sql`, tested (`restore_tests.mjs`) | the script must be run by hand; records and accounts deleted after the restore point return until re-deleted by hand | Medium |
| T9 | Dashboard reached through the player app (same origin) | five server checks including a verified Access token; counts only; one harmless action | a script injected into the player app, running in the owner's browser while Access is signed in, could read dashboard totals and mark review items. A separate hostname removes this | Medium |
| T10 | Forged Access token or wrong second factor assumption | RS256, issuer, audience, time, type, e-mail, `amr`; fail closed | the `amr` claim is **unverified**; if absent the dashboard is unusable (safe) | Low (security), blocks use |
| T11 | In-game changes without intent | disabled (`WRITES_ENABLED`), server setting off by default, owner and fresh item checks, one dispatch | not enabled; enabling needs its own review | Low |
| T12 | Abuse by anyone with a Bungie account: quota or storage exhaustion | per route rate limits, body caps, per account record quotas | **sign-in is open to every Bungie account**; one account can store about 78 MB, about 6 such accounts fill the free 500 MB database; read limit needs a binding; push is counted after its body is read | Medium |
| T13 | Malicious import file or share link | bounded parsers in a worker, key filtering, text only output, exact id checks, preview, undo | real DIM files untried; no fuzzing | Low |
| T14 | Spreadsheet formula injection in exports | exports prefix formula characters | none known | Low |
| T15 | Server side request forgery | fixed hosts, redirects refused | none known | Low |
| T16 | SQL injection | bound parameters | none known | Low |
| T17 | Compromised dependency or CI action | no runtime dependencies on the site; pinned actions; lockfile audit; CodeQL; read only tokens | dependency review works since Dec 1 2026 (it failed while the dependency graph was off); secret scanning and push protection are off in repository settings | Medium |
| T18 | Merge to `main` publishes hostile code to players | branch protection with a pull request | no required review or required status checks verified; one maintainer | Medium |
| T19 | Secrets in the repository, logs or build | secret scan on pull requests and history, fixed log fields, public values only in the build | Cloudflare CI secrets are repository level: a same repository branch workflow could read them | Medium |
| T20 | Stale device resurrects deleted data | tombstones, retired id hashes, floor, epoch | see T8 for restores | Low |
| T21 | Lost protection leads to cleanup advice on saved gear | protect first, release after confirm, conflicts protect, unknown blocks cleanup | none known | Low |
| T22 | Website token in the browser (existing) | one hour life, no refresh token | readable by injected script; no CSP on Pages | Medium |
| T23 | Weak randomness in the website's OAuth state (existing) | state compared on return | uses `Math.random` | Low to Medium |
| T24 | Privacy leak through URLs in platform logs | tokens never in URLs | ids appear in API query strings: keep request logging off | Low |
| T25 | Loss of the single maintainer or account access | public repository, documented procedures | no second administrator | Medium |

## Open items before any release

1. T12: decide on a sign-in allow list or a global storage guard.
2. T17: dependency graph enabled (Dec 1 2026); still consider secret scanning and push protection.
3. T18, T19: owner reviews branch protection and moves Cloudflare secrets to a protected environment.
4. T9: decide on a separate dashboard hostname.
5. T8: script the re-application of deletions after a restore.
6. T22, T23: schedule the website fixes (not part of this checkpoint).
7. A penetration test and ZAP scan in staging (`docs/staging-validation-plan.md`).
