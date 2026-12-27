# Operational runbooks (05I)

Website monitoring and roll data: `operations.md` and `operations-runbook.md`. Incidents: `incident-response.md`.
Recovery: `disaster-recovery.md`. The app worker serves the live app and the test environment.

## CI security checks

| Check | Failing means | Do |
|---|---|---|
| `Dependency review` says **Forbidden** | the repository's dependency graph is off | **Owner:** repository Settings, in the Security section open **Advanced Security**, next to **Dependency graph** click **Enable**; then re-run the failed job. Do not remove the job or add `continue-on-error` |
| `Dependency review` lists advisories | a change adds a vulnerable dependency | update or drop it |
| `Lockfile vulnerability audit` | a known high or critical issue in the app worker's development dependencies | update the lockfile in a pull request |
| `CodeQL` (the combined check) | a new alert in changed code, even when the three language jobs pass | read the alert, fix the code; dismiss only with a written reason |
| Secret scan | a possible credential in a tracked file | rotate it, then remove it |

State on Dec 1 2026 (read through the GitHub API, nothing changed): dependency graph appears **off** (the comparison and
SBOM endpoints refuse for the repository owner), Dependabot alerts off, secret scanning and push protection off. The last
three are free for public repositories and recommended; they are the owner's settings.

Update Dec 1 2026 (checkpoint 5): the dependency graph is enabled; `Dependency review` passed on `7e7efd1` (Security checks run 46713402232). Dependabot security updates are on.

Update Dec 26 2026 (read through the API): secret scanning and push protection are on.

## App worker

| Symptom | Likely cause | Do |
|---|---|---|
| 503 `not_configured` | a required binding, variable or secret is missing or malformed | compare with `worker/app/README.md` |
| 421 `wrong_host` | request not on `APP_ORIGIN` (preview address, other host) | use the configured address |
| Sign-in returns `reason=state` | took over 10 minutes, another browser, cookies blocked | try again; check the callback address |
| `reason=exchange` or `identity` | Bungie refused the code, client credentials wrong, or answers disagree | check the Bungie app is Confidential, its redirect and secret; Bungie status |
| 401 `reauth_required` for many | refresh outcome unknown, `invalid_grant`, or key removed too early | check `refresh` events; players sign in again |
| 503 `signin_unavailable` | Bungie refused the client credentials | check the secret; nothing was consumed |
| 503 `storage_unavailable` | D1 error or daily limit | Cloudflare status and D1 usage |
| 429 `rate_limited` | a limit was hit | wait; investigate repeated hits |
| Error 1102 | over 10 ms CPU | `worker-cpu.md`; find the route in metrics |
| Error 1027 | over 100,000 requests a day | wait for midnight UTC; find the source |
| Dashboard `access_unavailable` | Access settings missing | `admin-operations.md` |
| Dashboard `access_required` | Access token missing, invalid, older than an hour, or with no subject | open the page again through Access; `admin-operations.md` |
| Dashboard `webauthn_required` | no passkey step-up on this session (or it ended) | Verify with a passkey; lost every passkey: recovery, `docs/staging-setup.md` section 5 |
| Dashboard `fresh_signin_required` | sign-in older than 15 minutes | sign in again |

## Routine

| When | Task |
|---|---|
| Weekly | read dashboard events and CI security results; merge or close dependency updates |
| Monthly | D1 size and daily usage; error counts |
| Quarterly | who has access to GitHub, Cloudflare, Bungie app; MFA on each; admin allow list |
| Twice a year | restore exercise, key rotation exercise |
| Per release | acceptance checklist |

## Rotate the token key

1. Add `TOKEN_KEY_V<n+1>` (32 random bytes, base64). 2. Set `TOKEN_KEY_CURRENT` to `n+1`, deploy. 3. Rows are rewritten
at the next refresh or sign-in. 4. Remove the old key when `SELECT COUNT(*) FROM grants WHERE access_enc LIKE '<n>.%'`
is 0. If the key leaked, remove it at once and clear grants and sessions.

## Rotate the Bungie client secret

Generate it on the Bungie application page, set the Worker secret, deploy. Whether existing refresh tokens survive is
not verified: expect that players may need to sign in again.
