# 05I checkpoint 5: final security and release readiness review

Status: **held at the staging deployment approval gate.** No Worker is deployed beyond the unchanged static
placeholder; production and `WRITES_ENABLED` are unchanged; no GitHub secret, repository-level credential, or
new Cloudflare credential has been created or used anywhere in this review. Rounds 1 to 10 are summarized at the
top of each later section that reuses them; round 11 (section 23) is the latest: the attested audience MFA path,
its mandatory read only policy drift check, and both application-level safeguards are now implemented and
tested (44 admin tests, 478 app worker tests, 98 of 98 page tests), with the path left entirely disabled until
the owner creates one new, narrow, read-only Cloudflare API token and enters two secrets (section 23.7).

| Item | Value |
|---|---|
| Pull request | vleejr-lgtm/d2-roll-check#79, draft, branch `feature/cloud-auth-sync-dim-migration` |
| Initial review's head | `7e7efd14be5da08dc0cb4a14bea2c6d9f09cdd77` (sections 1 to 13 below) |
| Round 2 (staging prep) head | see section 14 |
| Round 3 (dependency fix) head | see section 15 |
| Round 4 (staging preflight) | see section 16; no code change, no new head |
| Round 5 (D1 + subdomain) head | see section 17 |
| Round 6 (Zero Trust, Independent MFA) | see section 18; no code change, no new head |
| Production baseline | `f4c39c84` (GitHub Pages, unchanged) |
| Specification | 05I v2 recovered copy, 165 of 165 lines read (`docs/05i-traceability.md` records its hash) |
| Date | Dec 1 2026 |
| Reviewer | the same author as the code (Claude). **This is a self review, not an independent one.** |

05H signed-in acceptance items stay open and deferred to 05L by the owner. They are not marked complete here.
05J, 05K, 05L and Prompt 06 were not started.

Sections 1 to 13 are the initial review, unchanged below except where section 14 explicitly updates a status.

## 1. Evidence used, and what kind it is

| Evidence | Kind | Result |
|---|---|---|
| Source review of every file in `worker/app/src` (20 modules, about 1,900 lines), both migrations, `ops/post-restore.sql`, `wrangler.toml`, `build-site.mjs`, `cloud/cloudmode.js`, `cloud/cloudapi.js`, the sync engine's lock and journal paths, the migration journal, the `core.js` and `sw.js` changes, all workflows | **Read in this checkpoint** | findings in section 3 |
| Node suites, `tests/*_tests.js` and `tests/worker_tests.mjs` (17 files) | **Run in this checkpoint**, local Windows, Node 26.13.1, at `7e7efd1` | **1,436 passed, 0 failed** |
| App worker suites, `tests/cloud/*_tests.mjs` (10 files: schema 12, auth 83, api 89, sync 68, client 62, adapter 17, admin 32, restore 12, refresh 48, robust 30) | **Run in this checkpoint**, local workerd D1, fake Bungie | **453 passed, 0 failed** |
| Page tests | **Reused CI** (the owner asked not to repeat full runs): `page-tests` run 46713402208 on `7e7efd1` | passed (98 files, per the checkpoint 3 local runs) |
| Security checks | **Reused CI**: run 46713402232 on `7e7efd1` | CodeQL (actions, javascript-typescript, python), Dependency review, Lockfile audit: all passed |
| Ops monitor and intel sync dry runs | **Reused CI**: runs 46713402695, 46713402186 | passed; production jobs skipped on the PR as designed |
| Repository security settings | **Read through the GitHub API** (read only) | Dependabot security updates enabled; **secret scanning and push protection disabled** |
| Worker CPU, page timings, migration timings | **Reused** from `docs/05i-checkpoint-3.md` section 7 and `docs/worker-cpu.md` (local profiler time, not Cloudflare billed time) | section 6 |
| Cloudflare token settings | **Owner reported**, visually confirmed by the owner, never accessed | section 7 |
| Real Bungie, real Cloudflare Access token, browsers other than Chromium, phones, real DIM files, ZAP | **Not available.** Everything about them is an assumption until staging | section 9 |

## 2. Verdict

**Recommendation: GO for an invitation-only staging deployment, only after preconditions P1 to P6 (section 8.1) are
approved and done. HOLD for production, for any rollout beyond the allowlisted clan members, and for enabling server
side writes.**

No Critical finding. Two High findings, both about who can reach staging and whether the Free plan can run it; both
are settled by configuration or by measurement in a closed staging, which is what staging is for. Nothing found
undermines the token, session, sync or protection design.

## 3. Findings

Severity is judged for the configuration as it would be deployed to staging (`WRITES_ENABLED = "false"`). A finding
that only matters once writes are enabled says so.

### High

**H1. Any Bungie account can sign in and fill the free database.** `worker/app/src/auth.js:32-62` accepts every
Bungie account that completes OAuth; there is no allowlist. Per account quotas (`worker/app/src/kinds.js:11-24`: 500
builds of 64 kB, 5,000 tags, 5,000 notes...) allow roughly 75 MB per account, so about six full accounts reach D1's
500 MB (`docs/capacity-and-cost.md`, threat T12). Sign-in is limited per IP only (30 a minute, `auth.js:20`).
*Impact:* strangers can use staging, use up the 100,000 daily writes or the storage, and lock the clan out.
*Remediation (owner approval needed):* (a) **no code**: a Cloudflare Access application over the whole staging host
with an e-mail allowlist of invited players (Access then also fronts `/auth/callback`; its cookie is first party
there); (b) **small code change**: a `SIGNIN_ALLOW_BNET_IDS` secret checked in `callback` before `saveGrant`, default
deny when set. Recommended: (a) for staging now, (b) before any wider rollout. Release impact: **blocks staging until
(a) or (b) is in place.**

**H2. The Free plan's 10 ms CPU limit is not shown to hold for sign-in and sync pushes.** Local profiler time:
sign-in callback 8.0 to 11.4 ms, push of 20 builds 10.9 ms, 50 builds 15.6 ms (`docs/05i-checkpoint-3.md` section 7).
The browser sends up to 25 records or 32 kB per push (`cloud/cloudsync.js:31`). *Impact:* Error 1102 would break
sign-in or a first upload for real players. *Remediation:* measure in staging (`docs/worker-cpu.md` pass rule: p99
under 8 ms, no 1102 over a week); if it fails, apply proposals C1 (one batch in the callback) and S1 (smaller pushes),
each with its own approval. No paid plan is proposed. Classification: **Staging Validation Required, High impact.**

### Medium

**M1. The Cloudflare deployment token is broader than needed and stored at repository level.** Owner reported:
`D2-Roll-Check-CI-CD`, Workers Admin, D1 Write, Account Settings Read, account-wide, all IP addresses, expiry Feb 27
2027; `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` are repository secrets. No workflow uses them today (checked
over `.github/workflows`; `tests/ci_guard_tests.js` refuses them in the test and security jobs). *Impact:* any
workflow change that reaches `main` could read the token; with Workers edit rights an attacker can deploy a Worker
that reads `TOKEN_KEY_V*` and D1, which is full compromise of stored Bungie grants. *Remediation:* do not use this
token for 05I staging. Either the owner deploys staging from their own machine (`wrangler login`, no CI token at
all), or a new staging-only token (Workers Scripts Edit and D1 Edit for this account, short expiry) lives in a GitHub
**Environment** `staging` with a required reviewer. Revoke or narrow the current token once resources exist. IP
filtering is not practical for GitHub hosted runners; accept that part. Release impact: **precondition P2.**

**M2. The server side write path does not enforce the website's plug and plan rules.**
`worker/app/src/actions.js:22-40,100-118` checks owner, Allow In-Game Changes, op id, character and exact copy, then
sends. It does not repeat `ApplyPlan.plugCheck` (free, selectable, reversible weapon perk only), the reviewed plan
signature, or socket type checks: `insertSocketPlugFree` accepts any socket index 0 to 63 and any plug hash. Writes are
off (`wrangler.toml:25`, `actions.js:83`, and `cloud/cloudmode.js:75,119-120` refuse in the page). *Impact today:*
none. *Remediation:* parity work before writes are ever enabled (already listed as not done in
`05i-traceability.md`). Release impact: **blocks enabling `WRITES_ENABLED`; does not block staging.**

**M3. The owner dashboard shares the player app's origin** (ASVS 3.5.4 not met, threat T9). Script injection in any
player page would run on the same origin as the owner's cookie and could call `/api/admin/*`; it would still need the
Access token and a fresh sign-in. Mitigations present: strict admin CSP (`adminapi.js:11`), page CSP without
`unsafe-inline` scripts (`build-site.mjs:18-22`), Access MFA required, default deny. *Remediation:* a separate admin
hostname (owner decision, already open). Release impact: acceptable for staging with one admin; decide before
production.

**M4. A restore brings back data deleted after the restore point.** `ops/post-restore.sql` correctly invalidates
grants, sessions, Allow In-Game Changes and epochs, but records and accounts deleted after the restore point return
(documented, manual reconciliation only, `docs/disaster-recovery.md`). *Impact:* an account deletion could be undone by
a restore, which is a privacy problem. *Remediation:* keep a small deletion ledger outside the restored scope (for
example a hashed list exported with each deletion) and replay it after a restore; until then the procedure must name
who checks it. Classification: **Accepted Limitation for staging** (invited data only); owner acceptance or a fix
before production.

### Low

| # | Finding | Source | Remediation |
|---|---|---|---|
| L1 | Sign out in cloud mode reloads the page without waiting for `/api/auth/logout`; on a slow network the request can be cancelled and the server session stays | `cloud/cloudmode.js:111-117,126` | `fetch(..., {keepalive: true})` or await before the reload. The local test passes (`e2e_cloud_app.py:211-216`); verify on staging over a real network |
| L2 | The read limiter does nothing unless a `READ_LIMITER` binding exists; none is configured | `limits.js:13-17`, `wrangler.toml` | add a rate limiting binding to the staging config, or accept it with H1 in place |
| L3 | The push rate limit runs after the 512 kB body is read and hashed | `sync.js:94-104` | move `limit()` before `readJson` (proposal S6) |
| L4 | Refused requests (CSRF, origin, account mismatch, validation, rate limit) are not recorded | `app.js:25-41`, ASVS 16.3.3 | counted events without payloads |
| L5 | No limit on concurrent sessions per account; no admin action to end sessions | `sessions.js`, ASVS 7.1.2, 7.4.5 | cap sessions per account (for example 20, oldest ended) |
| L6 | Secret scanning and push protection are off | GitHub API read | the owner enables them (free for public repositories) |
| L7 | Access certificates are fetched on every admin request, uncached | `access.js:45` | cache them for a few minutes per isolate |
| L8 | The page CSP keeps `style-src 'unsafe-inline'` and `connect-src https:` | `build-site.mjs:18-22` | accepted for now (wishlist URLs are user supplied); revisit in 05J |
| L9 | Bungie auth errors on reads are passed through; the page shows a generic error instead of asking to sign in again | `bff.js:42-45`, `cloudmode.js:83-91` | map Bungie auth error codes to `reauth_required` |
| L10 | Existing website (not 05I code): OAuth `state` from `Math.random`, no CSP on Pages | `index.html` sign-in, threats T22, T23 | follow up outside 05I |
| L11 | Login and callback limits are per IP; shared networks can lock each other out | `auth.js:17-20` | accepted with H1 in place |

### Staging Validation Required

| # | Item | Why it cannot be settled locally |
|---|---|---|
| S1 | A Cloudflare Access token carries `amr` with `mfa`, `hwk` or `swk` | `access.js:43` refuses without it; Cloudflare does not document the claim. If it is absent the dashboard stays closed: correct, but unusable. Never relax it to e-mail alone |
| S2 | D1 statement count of a push batch (up to 103 statements, `sync.js:149-153`) against the Free per invocation query limit | the preflight read that a `batch()` counts as one; confirm on Cloudflare |
| S3 | Real Bungie: token answer fields, `refresh_expires_in`, whether refresh tokens rotate, a reused refresh token, the Origin rule for the cloud host | Bungie documents little (`05i-preflight.md` section 3); the code fails safe on every unknown (`grants.js:1-13`) |
| S4 | Cookies on Safari, iOS, Firefox, Edge, Android Chrome, with privacy settings | Chromium only so far |
| S5 | Deployed security headers (`_headers` and Worker headers), HSTS, TLS | not deployed |
| S6 | ZAP baseline and authenticated scan, staging only | plan in `staging-validation-plan.md` |
| S7 | Restore drill with Time Travel on the staging database, then `post-restore.sql` | needs a real D1 |
| S8 | D1 data location and encryption at rest | not examined (`05i-traceability.md` section 2) |
| S9 | Free plan request, write and storage use under clan traffic and a burst | estimates only |

### Accepted Limitations (documented; owner to confirm)

- The Worker sees plaintext tokens while it runs; encryption at rest protects a copied database only (`vault.js:5`).
- Bungie has no revoke endpoint; disconnect deletes the grant here and tells the player where to revoke on bungie.net
  (`account.js:89-99`).
- Bungie scopes are coarse: the move or equip scope covers every write.
- An unknown refresh outcome means the player signs in again; the app never replays a possibly spent refresh token.
- "Up to 90 days" is a cap, not a promise: limited by Bungie's `refresh_expires_in`, the 14 day idle limit and the
  browser clearing its cookies.
- Fixed window rate limits allow up to twice the limit across a window edge.

## 4. Review by area (items 1 to 12 of the request)

| # | Area | Verified in source | Test evidence | Open |
|---|---|---|---|---|
| 1 | OAuth, encrypted tokens, session lifecycle, refresh concurrency, replay | Code flow only, server side; state 256 bit, hashed, bound to a `__Host-` pre cookie, consumed by one `DELETE ... RETURNING` (`auth.js:43`); identity from Bungie twice and compared (`auth.js:50-52`); return path allowlisted (`auth.js:15`). Session id 256 bit, only its SHA-256 stored, `__Host-`, HttpOnly, Secure, Lax, rotated at sign-in (`auth.js:58`), idle and absolute limits on every read (`sessions.js:27-45`). AES-256-GCM, fresh nonce, AAD binds account, grant, version and field (`vault.js`). Refresh: D1 lease plus `sent_at`; every write conditional on grant, version and lease; an unknown outcome means reauth, never a replay (`grants.js`) | auth 83, refresh 48 (concurrent isolates, lost answers, crash between steps, stale writers) | S3, S4; PKCE not documented by Bungie |
| 2 | Account isolation, CSRF, CSP, XSS, revocation, authorization | Owner always from the session; `requireOwner` on reads, sync, settings and actions. CSRF header derived from the session, plus exact Origin and `Sec-Fetch-Site`, on every API call including GET (`app.js:25-41`). No CORS grant. Revoke and sign out everywhere scoped to the Bungie id. Page CSP hashes every inline script; admin CSP `script-src 'self'` | api 89, client 62, `e2e_cloud.py` (cross site read and form post refused), `e2e_cloud_app.py` (no token in storage, cookies or responses; no CSP violation) | M3, L1, L5, L8 |
| 3 | Sync revisions, cross-tab, crash recovery, no resurrection | Server: per account `seq`, `baseRev` conflicts, optimistic `ver` guard inside one batch, idempotent op ids with a content hash, tombstones, retired id hashes, floor and epoch (`sync.js`). Client: Web Lock, else a timed lease; run generation; the journal is finished first; protection is added before and released after (`cloudsync.js:1-27`) | sync 68, robust 30, adapter 17, client 62 | S2; restore M4 |
| 4 | DIM migration integrity | Bounded parsing in a Web Worker, ids as strings, exact copy matching against a fresh read only, foreign accounts as templates, journaled commit with before and after values, undo that never overwrites later edits, idempotent repeat (`migration.js:558-690`) | migration 79; `e2e_migrate.py` (CI) | no real DIM export was ever supplied; armor stat, energy, set and mod comparison not done (`05i-traceability.md` 5.2) |
| 5 | Private administration, MFA, player transparency | Gate order: session 401, allowlist 403, fresh sign-in 403, verified Access token 403 (`admin.js`); RS256 against the team's certificates, issuer, audience, age, e-mail, `amr` (`access.js`); closed when unconfigured. Settings keeps the source health table; admin only data moved | admin 32; `e2e_cloud_admin.py`, `e2e_intel.py`, `e2e_ops.py` (CI) | S1, M3, L7 |
| 6 | Server side Bungie mutation enforcement | Off by `WRITES_ENABLED`. When on: owner, server Allow In-Game Changes (no row = off), op id claimed before the checks, fresh character and copy read, session, setting and grant checked again just before sending, sent once, ambiguous never retried (`actions.js`) | api suite (fake Bungie); `e2e_cloud_app.py` counts zero writes | M2 blocks enabling |
| 7 | Restore, token invalidation, deleted data | `post-restore.sql`: every grant to reauth, sessions, states and limits removed, Allow In-Game Changes off, new epochs | restore 12 | M4, S7 |
| 8 | Dependencies, Actions isolation, secrets | Every action pinned to a commit SHA; `permissions: {}` at the top of the security workflow; `persist-credentials: false`; no `pull_request_target`; no secret in test or security jobs (`ci_guard_tests.js`, 26 checks); the site has no runtime dependencies; worker dev dependencies pinned with a lockfile, audited, Dependabot weekly | CI run 46713402232 green | M1, L6 |
| 9 | CPU, D1 capacity, rate limits, abuse | Body caps, per kind quotas, D1 fixed window limits on login, callback, push, pull, export, settings, actions, dangerous account routes and admin | `cpu_bench.mjs` (local) | H1, H2, L2, L3, S2, S9 |
| 10 | Invitation-only staging | Not in the code today | | H1 remediation (a) recommended for staging |
| 11 | ASVS gaps | section 5 | | |
| 12 | Specification completeness | section 10 | | |

## 5. ASVS 5.0.0 L2: unmet, partial and unassessed controls

Counts from `docs/asvs-l2.md` (self assessment; ids still to be spot checked against the source): 101 met locally, 42
partial, 5 not met, 8 not assessed, 97 not applicable. This review agrees with the counts and adds where each gap goes.

| Group | Controls | Disposition |
|---|---|---|
| Not met | 3.5.4 separate hosts | M3, owner decision before production |
| | 7.1.2 session limit, 7.4.5 admin ends sessions | L5 |
| | 16.3.3 log bypass attempts, 16.4.3 separate log system | L4; the log destination is an owner choice (no paid tool) |
| Not assessed | 4.1.2, 4.2.1, 12.1.1, 12.1.2, 12.2.2 | edge and platform settings: S5 |
| | 13.2.2 least privilege, 13.3.1 secrets in a vault | M1 (owner reported token, unverified); Worker secrets only at staging |
| | 1.2.9 regex escaping | no user text becomes a regular expression in the worker; client side not audited. Stays not assessed |
| Partial, staging closes | 6.3.3, 6.8.4 (Access `amr`), 7.6.1 (Bungie behaviour), 14.1.2 (encryption at rest) | S1, S3, S8 |
| Partial, small code changes | 2.4.1, 15.2.2 (sign-in allowlist, read limiter, push limit order), 16.3.1, 16.3.2 (refusal events), 7.5.2 (re-auth before revoking other devices) | H1, L2, L3, L4; each needs approval |
| Partial, documentation or policy | 1.1.1, 1.1.2, 2.1.1 to 2.1.3, 2.2.3, 2.3.2, 7.1.1, 8.1.2, 11.1.1, 14.2.4, 15.1.1 to 15.1.3, 16.2.1, 16.2.3, 16.2.4, 16.3.4, 16.4.2 | owner approval of `SECURITY.md` time frames and retention; independent review |
| Partial, accepted by design | 11.2.2, 11.2.3 (RSA chosen by Cloudflare), 13.2.1 (Bungie static secret), 13.2.4 and 1.3.3 (user wishlist URLs), 13.3.2 (repository level secrets: M1), 14.2.1 (ids in API query strings: keep request URL logging off), 14.3.1, 14.3.3 (local first data stays in the browser), 15.1.2 (no SBOM) | Accepted Limitations |
| Partial, existing website only | 10.2.1, 11.5.1 (`Math.random` state on Pages) | L10 |
| Partial, rendering | 1.2.1, 1.2.2, 3.2.2 (escaped `innerHTML` widespread) | hostile text tests exist; a full audit belongs with 05J's UI work |

## 6. Performance and Free plan feasibility

Reused measurements, local Windows, not Cloudflare billed time (`docs/05i-checkpoint-3.md` section 7,
`docs/worker-cpu.md`, `docs/capacity-and-cost.md`). Not re-measured: no code changed.

| Path | Measured | Free limit or target | Assessment |
|---|---|---|---|
| Router, session check | 0.2 / 0.5 ms | 10 ms CPU | fine |
| Bungie read through the worker, 3 MB / 12 MB streamed | 0.8 / 2.9 ms | 10 ms | fine |
| Read that refreshes the token | 6.8 ms | 10 ms | small margin |
| Sign-in callback | 8.0 to 11.4 ms | 10 ms | **H2** |
| Push 1 / 5 / 10 / 20 / 50 builds | 7.1 / 9.0 / 9.4 / 10.9 / 15.6 ms | 10 ms | **H2** from 20 |
| Pull 50 builds, export page | 5.6 / 5.5 ms | 10 ms | fine |
| Migration preview, 60 builds, 5,000 tags, 3,000 searches | about 185 ms, no long task | progress without blocking | fine |
| Requests per day, 10 / 100 active players | about 2,100 / 21,000 | 100,000 | fine |
| D1 storage | about 75 MB per full account | 500 MB per database | **H1** without an allowlist |

Not measured anywhere: cloud API latency on a real network, idle CPU, memory, mobile, search and picker timings on the
cloud origin. **Feasibility: plausible for an invited clan, not proven.** The CPU limit is the first constraint.

## 7. Staging plan

### 7.1 Exact resources (proposed names; nothing exists)

| Resource | Name or value |
|---|---|
| Worker | `d2rc-app-staging` |
| Host | `https://d2rc-app-staging.<account subdomain>.workers.dev` (the owner reads the account subdomain in the dashboard) |
| D1 database | `d2rc-staging` (its own id; never the local placeholder) |
| Wrangler configuration | a reviewed `[env.staging]` section in `worker/app/wrangler.toml`: `workers_dev = true`, `preview_urls = false`, the staging D1 binding, `WRITES_ENABLED = "false"`, `TOMBSTONE_DAYS = "180"`, `AUDIT_DAYS = "90"`, cron kept. **Not written yet: a configuration change for approval** |
| Rate limiting binding | `READ_LIMITER` (L2), if available on Free |
| Bungie application | a new **Confidential** app, for example "D2 Roll Check Staging": redirect exactly `<host>/auth/callback`, Origin exactly `<host>`, the same scopes as production (read inventory, move or equip) and no more. The production Public app is not touched |
| Cloudflare Access | app 1: the whole staging host, allow policy for the invited e-mails (H1 a). App 2: `/admin*` and `/api/admin*`, owner e-mail only, an identity provider with MFA. Free seat count to confirm |
| Worker variables | `APP_ORIGIN` (the exact host), `BUNGIE_CLIENT_ID`, `TOKEN_KEY_CURRENT = "1"`, `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `WRITES_ENABLED = "false"` |
| Worker secrets (the owner enters them with `wrangler secret put`; never in chat or files) | `BUNGIE_CLIENT_SECRET`, `BUNGIE_API_KEY`, `TOKEN_KEY_V1` (32 random bytes, base64), `HASH_KEY` (32 random bytes, base64), `ADMIN_BNET_IDS`, `ADMIN_ACCESS_EMAILS` |
| Site build | `node worker/app/build-site.mjs --api-key <staging app's public key> --build <sha>` |

### 7.2 Credentials and permissions

- Do **not** use `D2-Roll-Check-CI-CD` (M1). Preferred: the owner deploys staging from their own machine with
  `wrangler login` (OAuth on an MFA account). Alternative: a new token limited to Workers Scripts Edit and D1 Edit on
  this account, expiring within 30 days, kept in a GitHub Environment `staging` with a required reviewer and used by no
  pull request job.
- Claude does not access or use any Cloudflare credential and never sees the Bungie secret.

### 7.3 Steps (each after approval)

1. Owner: enable secret scanning and push protection (L6).
2. Review and approve the staging wrangler section (a configuration change pushed to PR #79 for review).
3. Owner: create the D1 database, then `wrangler d1 migrations apply d2rc-staging --env staging --remote`.
4. Owner: create the Confidential Bungie app, then put the secrets.
5. Owner: create the two Access applications.
6. Deploy the Worker with writes off; confirm `/api/session` answers 200 `signedIn: false`, and that a missing key
   answers 503.
7. Run the owner live validation checklist (7.5), then invite the allowlisted players.

### 7.4 Validation, recovery and rollback

- **Validation:** the checklist below plus `staging-validation-plan.md` (ZAP baseline and authenticated scan of
  staging only, header check, browsers), CPU and 1102 counts for a week (H2), the D1 batch limit (S2).
- **Recovery:** D1 Time Travel restore to a point, then `ops/post-restore.sql` before traffic, then the manual check of
  deletions since the restore point (M4). Players sign in again; local data stays in each browser.
- **Rollback:** staging is a separate host. Disable or delete the Worker and the Access apps, delete the D1 database,
  delete the Confidential app on bungie.net. GitHub Pages production is untouched throughout, so nothing there needs a
  rollback. Rotate `TOKEN_KEY_V1` and `HASH_KEY` only if a compromise is suspected (`incident-response.md`).

### 7.5 Owner live validation checklist (staging; nothing ticked yet)

- [ ] An account that was not invited is stopped by Access before sign-in (H1)
- [ ] Sign in on two devices, trusted and not trusted; close and reopen each browser
- [ ] Renewal after one hour without a page change; record whether refresh tokens rotate (S3)
- [ ] Sign out here, sign out everywhere, revoke one device; the other device asks to sign in
- [ ] Disconnect, then delete account data; the data is gone from a second device and from the export
- [ ] Account switch (two Destiny memberships or two Bungie accounts): nothing of the first is shown
- [ ] Import a real DIM backup and the three CSVs; preview equals commit; undo; a repeat import changes nothing
- [ ] Offline edit, reconnect, a conflict on two devices, keep both
- [ ] The owner dashboard opens only with Access MFA and a fresh sign-in; an invited player gets 403; a real Access token has `amr` (S1)
- [ ] Settings still shows the source health table and no admin controls
- [ ] Safari on iPhone, Chrome on Android, Firefox and Edge on desktop (S4)
- [ ] No in-game item change at any point; Allow In-Game Changes stays off on the server
- [ ] One restore drill on staging data with `post-restore.sql` (S7)

## 8. Release readiness

### 8.1 Preconditions for the staging GO

| # | Precondition | Who |
|---|---|---|
| P1 | Invitation-only access: Access on the whole host, or approve the sign-in allowlist change (H1) | owner decision |
| P2 | A staging credential plan without the account-wide token (M1) | owner |
| P3 | Approve the staging wrangler configuration section | owner review |
| P4 | `WRITES_ENABLED = "false"` confirmed in the deployed configuration | review at deploy |
| P5 | Accept or fix L1 to L3 for staging | owner decision |
| P6 | Secret scanning and push protection on (L6) | owner |

### 8.2 Checklist

| Gate | State |
|---|---|
| No unresolved Critical | met |
| No unresolved High before production | **not met** (H1, H2) |
| All CI green on the reviewed head | met (runs 46713402208, 46713402232, 46713402695, 46713402186) |
| Dependency graph and dependency review | met (passing since Dec 1 2026) |
| Secret scanning and push protection | not met (L6) |
| Live writes off everywhere | met (code, configuration, page) |
| Server write parity before enabling writes | not met (M2) |
| Staging deployed and validated | not started |
| Independent security review and penetration test | not started |
| Sanitized before and after screenshots committed | **not done** (section 11) |
| Production approval | not requested |

## 9. Test evidence versus assumptions

- **Tested here, locally:** the 1,436 node checks and 453 app worker checks above, at `7e7efd1`.
- **Tested in CI on the same head:** page tests, CodeQL, dependency review, lockfile audit, monitor and sync dry runs.
- **Tested earlier, reused:** CPU and page timings (checkpoint 3), real cookie behaviour in Chromium (`e2e_cloud.py`).
- **Assumed until staging:** every behaviour of Bungie, Cloudflare Access, D1 on Cloudflare, other browsers and phones,
  deployed headers, Free plan accounting and real DIM exports.

## 10. Specification completeness (sections 3 to 10)

`docs/05i-traceability.md` lists every requirement. This review confirms its statuses from the source, with these
corrections and additions:

- 6 (CodeQL, dependency review): dependency review now passes; Gitleaks is replaced by the project scanner in CI, and
  GitHub secret scanning is still off. Partial.
- 3.2 (proxy and server write checks): add M2 to the parity work already listed as not done.
- 4 (no resurrection of deleted data): holds for stale clients; a database restore is the exception (M4).
- 6 (rate limits, abuse): open sign-in is now High for staging (H1); it was "decision needed".
- 7 (performance): CPU feasibility is High impact and unproven (H2); no new measurements.
- 8.1 (step-up): mocked only (S1).
- 10.5 (screenshots): still not committed.

Unsupported or deferred by design: PKCE (not documented by Bungie), provider wide revoke (no Bungie endpoint), live
server writes (off), DIM display preferences and triumph tracking (no equivalent, reported), a destructive DIM full
restore export (not offered). Deferred by the owner: 05H signed-in acceptance and the 05L items. Untested: section 9.

## 11. Remaining tasks (not done in this checkpoint)

1. Sanitized desktop and mobile screenshots of Settings, sign-in, the device list, sync states, the migration center
   and the dashboard. The browser tests already produce them in `tests/out`; they were not reviewed or committed.
   Deferred to save usage, as the owner asked.
2. Architecture and data flow diagrams: the ones in `docs/security-architecture.md` sections 2 and 3 are the current
   set; no new diagram was drawn.
3. Fresh performance measurements: not repeated (no code change).
4. Any fix for H1 to L11: each needs owner approval; none was made.
5. Independent review of this report.

## 12. Stale CI notes corrected (history kept)

`docs/05i-checkpoint-4.md` (a dated note added, the original rows kept), `docs/05i-traceability.md`,
`docs/acceptance-checklists.md`, `docs/progress.md`, `docs/runbooks.md`, `docs/soc2-controls.md` and
`docs/threat-model.md` now say dependency review passes since Dec 1 2026 (`7e7efd1`, run 46713402232). The comment in
`.github/workflows/security.yml` is left as it is (a documentation only change); it still correctly describes what
happens when the dependency graph is off.

## 13. Decisions for the owner

1. Approve the staging GO with preconditions P1 to P6, or HOLD.
2. H1: Access on the whole staging host (no code), the sign-in allowlist change, or both.
3. M1: deploys from the owner's machine, or a new staging-only token in a protected Environment.
4. M4: accept the restore limitation for staging; decide the fix before production.
5. Whether to approve the small fixes L1 to L5 as one reviewed change before staging.

## 14. Owner-approved staging preparation (Dec 1 2026, second round)

**Scope held to exactly what the owner approved.** No provisioning, deployment, real credential, GitHub secret,
OAuth setting, live Bungie write, merge, or start of 05J/05K/05L/06. This round stops again at the staging
configuration approval gate; it did not perform another broad audit.

### 14.1 Owner decisions recorded

1. H1: Cloudflare Access across the whole staging site (owner to configure; runbook below) **and** a server-side
   Bungie identity allowlist as a second, independent layer, implemented in code and wired into the staging
   configuration.
2. M1: staging deploys from the owner's own machine with `wrangler login`; the repository-level
   `D2-Roll-Check-CI-CD` token is not used for this.
3. The `[env.staging]` section of `worker/app/wrangler.toml` is prepared with the exact names given (worker
   `d2rc-app-staging`, D1 `d2rc-staging`, preview URLs disabled, `WRITES_ENABLED = "false"`, `TOMBSTONE_DAYS = "180"`,
   `AUDIT_DAYS = "90"`), every resource identifier a placeholder until the owner provisions it.
4. L1 fixed: sign-out now requires server confirmation; a failed one reports the failure and keeps the session
   instead of silently reloading as signed out.
5. L2 fixed: Bungie reads are now bounded by a D1 fixed-window counter on every request, independent of the
   optional platform rate limiting binding.
6. L3 fixed: the push rate limit now runs before the request body is read, so an oversized or hostile body cannot
   be processed past the limit.
7. M3 accepted for restricted staging only (unchanged; no code change needed for an invitation-only deployment).
8. M4 accepted for synthetic staging data only (unchanged); deleted-data reconciliation after a restore remains a
   production blocker.
9. Admin MFA verification (`worker/app/src/access.js`, `admin.js`) is unchanged: still fail-closed, still refuses
   without a verified `amr` claim, still closed while Access is unconfigured.
10. The exact owner runbook is `docs/staging-setup.md`: Cloudflare Access (the new whole-site application and the
    existing admin one), `wrangler login`, D1 creation and migration, the Confidential Bungie application, and
    secret entry with `wrangler secret put`.

### 14.2 Code changes

| Finding | File | Change |
|---|---|---|
| H1 | `worker/app/src/auth.js` | `signinAllowed()` checks the resolved Bungie id against `SIGNIN_ALLOW_BNET_IDS` (comma separated, optional; unset allows every account, unchanged default) right after identity is confirmed and before any grant or session is created. Refusal reason `not_allowed`, audited, same single-use state consumption as every other refusal |
| L1 | `cloud/cloudmode.js` | `root.signOut()` is now async: it awaits `/api/auth/logout`, clears local state only on a confirmed 200, and reports `false` otherwise. `localSignOut()` is a separate, local-only helper for the four flows that already got their own server confirmation (sign out everywhere, disconnect, delete, revoking the current device) |
| L1 | `cloud/cloudapi.js` | `logout()` clears the in-memory CSRF token only on a confirmed 200 (found while testing the L1 fix: the old unconditional clear meant a failed sign-out broke every later authenticated call on the page, including a retry, with an unrelated CSRF mismatch) |
| L1 | `cloud/cloudui.js` | the plain "sign out this device" action awaits the same confirmation; the four already-confirmed flows call `localSignOut()` instead of re-asking the server |
| L2 | `worker/app/src/limits.js`, `bff.js` | `readLimit()` always applies a 300 requests / 60 second D1 counter per session, in addition to the optional `READ_LIMITER` binding when configured |
| L3 | `worker/app/src/sync.js` | the push rate limit check moved to the first line of `push()`, before `readJson()` |
| H1 config | `worker/app/wrangler.toml` | `[env.staging]` section added (placeholders only) |
| — | `docs/staging-setup.md` | new: the owner's exact setup steps |

### 14.3 Targeted tests added

- `tests/cloud/auth_tests.mjs` section 8 (7 checks): empty allowlist signs in anyone; a listed id outside the
  allowlist is refused before any grant or session exists, with no live cookie and an audited refusal; the consumed
  state cannot be replayed; a listed id signs in normally.
- `tests/cloud/api_tests.mjs` section 1b (1 check): the 301st Bungie read in a 60 second window is refused even
  with no `READ_LIMITER` binding configured.
- `tests/cloud/sync_tests.mjs` section 8 (1 check): the 61st push in a 60 second window is refused before its
  oversized, invalid body is ever read (proves the reordering, not just the limit).
- `tests/e2e_cloud_app.py` (1 check, browser): a server error on `/api/auth/logout` leaves the page's own global
  state untouched (no reload), the session marked signed in, and an error status shown; this is the check that
  caught the CSRF-clearing bug above, by then failing on the very next, successful sign-out attempt.

### 14.4 Test evidence, this round's exact head

| Suite | Result |
|---|---|
| Node suites (16 files, unaffected by this round) | 1,436 passed, 0 failed (rerun to confirm no regression) |
| App worker suites (10 files) | 462 passed, 0 failed (453 before this round, +9 new: 7 auth, 1 api, 1 sync) |
| `tests/ci_guard_tests.js` | 26 passed, 0 failed (the new `[env.staging]` section was checked against every existing guard: no real account, route or zone name; no secret value; `workers_dev = false` and the all-zero database id still present for local; nothing turns writes on) |
| Page tests (`run_all.py -j 4`, 98 files) | **98 of 98 passed, 0 failed** (full regression, run because this round changed code; a Chromium `file://` resolution junction had to be repaired first, see below) |

Local environment note, not a code finding: `tests/run_all.py` runs each test with its working directory set to
`tests/out`; on Windows, Chromium resolves a bare `file:///home/...` URL against that working directory. The
junction chain documented in `CLAUDE.md` was missing one link (`tests/out/home` pointing back at `C:\home`) in this
checkout, which made every page test that opens a page directly fail with `ERR_FILE_NOT_FOUND`; the targeted
browser tests (which use a local server, not `file://`) were unaffected and had already passed. Recreating the
missing junction fixed the whole suite; no test or application file was changed for this.

GitHub Actions CI on the exact head pushed from this round, `ba06cce058ad055f481064d6f2b4a1c5b3b8ea2a` (run
46737722782 and related): CodeQL (all three languages) pass, Dependency review passes, the dry-run intel-sync and
ops-monitor jobs pass. `page-tests` and CodeQL (javascript-typescript) were still running when this was last
checked and are not recorded here; see the pull request for their result on this exact head.

**New finding, found by this CI run, not part of the original checklist: the Lockfile vulnerability audit now
fails. Resolved with a non-breaking fix, section 15.** `npm audit --audit-level=high --package-lock-only` in
`worker/app` reports a high severity advisory in
`ws` (GHSA-37g9-w4hg-h9qr, memory exhaustion from unbounded pong responses), reached through the pinned `wrangler`
4.169.1 &rarr; `miniflare` dependency chain. Nothing in `worker/app/package.json` or `package-lock.json` changed in
this round; the advisory was published after the checkpoint 4/5 CI runs recorded it passing. `npm`'s suggested fix
(`npm audit fix --force`) would **downgrade** `miniflare` to `3.20250129.0`, a breaking change to the pinned dev
tooling this project's tests run against (never shipped: `worker/app/package.json` already says "local development
and tests only"). That downgrade is outside this round's approval and is not applied. Classification: **Medium**
for release impact (a dev-only, local-emulator dependency, not deployed anywhere), but it blocks this CI check
until the owner decides: wait for a non-breaking fix upstream, accept the advisory for now (`docs/runbooks.md`
already has a place for CI security check decisions), or approve the breaking downgrade as its own change. Added
to decisions for the owner below.

### 14.5 Precondition P6: owner-confirmed complete

Checked read-only through the GitHub API on Dec 1 2026, after the owner's second message:

| Setting | State |
|---|---|
| `secret_scanning` | enabled |
| `secret_scanning_push_protection` | enabled |
| `dependabot_security_updates` | enabled |
| Dependabot alerts (`vulnerability-alerts`) | enabled, 0 open |
| Private vulnerability reporting | enabled |
| Secret scanning alerts | **0** (`GET /secret-scanning/alerts` returned an empty list) |

**P6 is complete.** There are no resulting secret scanning alerts to review. `secret_scanning_non_provider_patterns`
and `secret_scanning_validity_checks` remain off; neither was asked for and neither blocks staging.

### 14.6 Updated release readiness

| # | Precondition (section 8.1) | State after this round |
|---|---|---|
| P1 | Invitation-only access | Code ready (`SIGNIN_ALLOW_BNET_IDS`); the Cloudflare Access application itself is an owner action, not yet done (`docs/staging-setup.md` step 2) |
| P2 | Staging credential plan without the account-wide token | Decided: `wrangler login` on the owner's machine (`docs/staging-setup.md` step 1); not yet run |
| P3 | Approve the staging wrangler configuration section | **Done**, this change: `worker/app/wrangler.toml` `[env.staging]`, for review in this pull request |
| P4 | `WRITES_ENABLED = "false"` confirmed in the deployed configuration | Set in the prepared configuration; confirm again at actual deploy time |
| P5 | Accept or fix L1 to L3 | **Done**: all three fixed in code and tested |
| P6 | Secret scanning and push protection on | **Done** (section 14.5) |

Remaining before an actual staging deploy: the owner runs `docs/staging-setup.md` steps 1 to 6 (Cloudflare Access,
D1, the Confidential Bungie application, secrets), then a separate explicit approval to run `wrangler deploy
--env staging`. H2 (Free plan CPU) and every item under Staging Validation Required (section 3) still need a real
deployment to settle; none of this round's changes measure them differently.

### 14.7 Decision for the owner, added this round

6. ~~The new Lockfile vulnerability audit failure (section 14.4): wait, accept for now, or approve a breaking
   `miniflare` downgrade as its own change.~~ **Resolved without a breaking change, section 15.**

### 14.8 Still not done

- Sanitized screenshots (still deferred, as in section 11).
- Independent review.
- Any fix for M1 to M4, L4 to L11, or the Staging Validation Required items beyond H1's defense in depth: not in
  this round's approval.
- The Cloudflare Access application itself, the D1 database, the Confidential Bungie application, and every
  secret: all owner actions, none performed.

## 15. Dependency remediation: the `ws` advisory, and the allowlist fail-closed check (Dec 1 2026, third round)

**Scope held to exactly what the owner approved: investigate the advisory, apply a fix only if it is non-breaking,
and verify the staging allowlist's unset behaviour.** No broad audit, no `npm audit fix --force`, no `miniflare`
downgrade, no weakened or suppressed check, no provisioning, deployment, real credential, merge, or start of
05J/05K/05L/06.

### 15.1 The advisory, exactly

| Item | Value |
|---|---|
| Advisory | [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr), "ws: Memory exhaustion DoS via unbounded automatic pong responses" |
| CWE | CWE-400 (uncontrolled resource consumption), CWE-770 (missing resource limit) |
| CVSS | 7.5, `AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H` (network reachable, no privileges, availability only) |
| Affected range | `>=8.0.0 <8.23.0` |
| Patched version | `8.23.0` (latest at the time, `8.23.1`) |
| Installed version (before this round) | `8.21.0` — inside the affected range |

### 15.2 The dependency chain, exactly

```
d2rc-app (devDependencies)
 +-- miniflare@5.20261127.1-beta --declares--> "ws": "8.21.0" (an exact pin, not a range)
 `-- wrangler@4.169.1 --depends on--> miniflare@5.20261127.1-beta (deduped: the SAME node, confirmed with
                                       `npm ls miniflare --all`; there is exactly one copy of `ws` in the tree)
```

`npm ls ws --all` showed one path (`miniflare` &rarr; `ws`); `npm ls miniflare --all` confirmed `wrangler`'s own
`miniflare` dependency resolves to the identical, deduplicated node, so a single fix for that one `ws` reaches both
paths.

### 15.3 Not in any deployed Worker bundle

`worker/app/src/*.js` (every module `app.js` transitively imports) was re-checked file by file: every `import`
resolves to another file in `worker/app/src`, never to `ws`, `miniflare`, `wrangler`, or any other `node_modules`
package. The bundle step that produces what would actually run on Cloudflare
(`esbuild.build({ entryPoints: ['worker/app/src/index.js'], bundle: true, platform: 'neutral', ... })`, in
`tests/cloud/server.mjs` and `tests/cloud/cpu_bench.mjs`) was run again after this fix
(`node tests/cloud/server.mjs --bundle`): **133,927 bytes, unchanged from before this fix**, confirming `ws` was
never bundled in. `ws` is miniflare's own WebSocket server for its local dev proxy and inspector port, used only
by `wrangler dev` / the Miniflare test harness, on this machine, never shipped anywhere.

**Conclusion: this advisory never reached a deployed artifact. It was real exposure in local development and CI
tooling (a denial-of-service against whoever is running `wrangler dev` or the test suite locally, from whatever can
reach that process's WebSocket port), not in the application.**

### 15.4 The fix: a narrowly scoped `npm` override, no downgrade

`miniflare`'s own `package.json` pins `"ws": "8.21.0"` exactly, so a plain `npm update` could never move it.
`worker/app/package.json` now carries:

```json
"overrides": {
  "miniflare": { "ws": "^8.23.0" }
}
```

This forces only the `ws` that `miniflare` depends on to the patched `8.23.x` line; `miniflare` and `wrangler`
themselves are untouched (same exact pinned versions as before). After `npm install` (not `audit fix`, not
`--force`): `ws` resolves to `8.23.1`, `npm audit --audit-level=high --package-lock-only` reports **0
vulnerabilities**, and the `package-lock.json` diff is two lines (`ws`'s version, resolved URL and integrity hash).
This is removable the moment `miniflare` itself declares a patched `ws`.

### 15.5 Staging allowlist: verified, and hardened to fail closed

Verifying `SIGNIN_ALLOW_BNET_IDS`'s unset behaviour (checkpoint 5, H1) found that the round 2 implementation failed
**open**, not closed: an unset or empty list meant every Bungie account could sign in, by design, so that local
development and today's production (which would use this same code unchanged) kept working. For a defense-in-depth
control on an invitation-only staging deployment, failing open if the control is itself left unconfigured defeats
its purpose: if the owner forgot to run `wrangler secret put SIGNIN_ALLOW_BNET_IDS`, staging would rely on
Cloudflare Access alone with no second layer behind it, silently.

Fixed with a second, narrowly scoped flag, `SIGNIN_ALLOWLIST_FAIL_CLOSED`, read only in `worker/app/src/auth.js`:

```js
export function signinAllowed(env, bnetId){
  const allow = signinAllowList(env);
  if (allow.length) return allow.includes(bnetId);
  return env.SIGNIN_ALLOWLIST_FAIL_CLOSED !== 'true';
}
```

- Unset (local development, every existing test, and today's production if this code were ever reused there):
  unchanged, an empty list is open. Not a single existing test needed to change.
- `worker/app/wrangler.toml`'s `[env.staging.vars]` now sets `SIGNIN_ALLOWLIST_FAIL_CLOSED = "true"`: on staging,
  and only on staging, an unset or empty `SIGNIN_ALLOW_BNET_IDS` refuses **every** sign-in instead of allowing
  every account. A populated list behaves identically either way (the flag only changes what an *empty* list means).
- `docs/staging-setup.md` step 6 updated to state this plainly.

### 15.6 Targeted tests added

`tests/cloud/auth_tests.mjs` section 8, four new checks:
- an empty list with the flag set refuses an otherwise valid, correctly identified account;
- a *missing* `SIGNIN_ALLOW_BNET_IDS` variable (not merely an empty string) is refused the same way;
- the flag never weakens a populated allowlist: a listed id still signs in with the flag set;
- and an unlisted id is still refused the same way with the flag set (confirming the flag only changes the empty
  case, nothing else).

### 15.7 Test evidence, this round's exact head

| Suite | Result |
|---|---|
| `tests/cloud/auth_tests.mjs` | 94 passed, 0 failed (90 before this round, +4 new) |
| App worker suites, all 10 files | 466 passed, 0 failed (462 before this round) |
| `tests/ci_guard_tests.js` | 26 passed, 0 failed (the new `wrangler.toml` line and the `package.json` override were checked against every existing guard) |
| `node tests/cloud/server.mjs --bundle` | 133,927 bytes, byte-identical to before this fix |
| `npm audit --audit-level=high --package-lock-only` (`worker/app`) | **0 vulnerabilities** (was 3 high findings for the one `ws` advisory) |
| Node suites (16 files, unaffected) | 1,436 passed, 0 failed |
| Page tests (`run_all.py -j 4`, 98 files) | 98 of 98 passed, 0 failed (full regression, run again because this round changed the test toolchain itself) |

GitHub Actions CI on the exact head pushed from this round: recorded once the push completes and CI reports (see
the pull request); the Lockfile vulnerability audit is expected to pass for the first time since checkpoint 5's
second round.

### 15.8 Still not done

- The advisory is fixed for local development and CI only, which is also the only place it was ever reachable
  (section 15.3); there is nothing to fix in a deployment, since nothing is deployed.
- Everything listed as not done in sections 11 and 14.8 is still not done.
- This override should be revisited (and likely removed) once `miniflare` itself bumps its declared `ws` version.

## 16. Staging setup preflight (Dec 1 2026, fourth round)

**Scope held to exactly what the owner approved: owner-initiated authentication and read-only verification.
Nothing was created, changed, deployed, or exposed.** No GitHub secret or repository-level credential was used;
the existing `D2-Roll-Check-CI-CD` token was not touched.

### 16.1 Owner-initiated Wrangler login

Run in the user's own Terminal panel, in `worker/app` (not by Claude in any sandboxed shell): `npx wrangler login`.
This is the OAuth browser flow `docs/staging-setup.md` step 1 already described: `wrangler` opened the Cloudflare
authorize URL in the owner's own default browser; the owner's existing Cloudflare session completed it without a
password being entered anywhere I could see. Claude never saw a password, a one-time code, or the OAuth token's
value (the token is stored by `wrangler` itself at
`C:\Users\vmfle\AppData\Roaming\xdg.config\.wrangler\config\default.toml`; a short script read it to make the two
authenticated API calls below and printed only their JSON results, never the token).

`npx wrangler whoami` confirmed:

| Item | Value |
|---|---|
| Logged in as | `vmflee@gmail.com` (the owner's own Cloudflare account) |
| Account name | Vmflee@gmail.com's Account |
| Account ID | `b7b5adde7dba378b5a2df06858b14006` |
| Token permissions | `wrangler`'s standard default OAuth scope set (broader than this project needs: it includes, among others, `billing:write`, `zone:read`, `email_routing:write`). None of those scopes were exercised beyond the read-only calls below. If the owner later provisions staging with a narrower, purpose-made token instead (`docs/05i-checkpoint-5-review.md` M1/P2), this broad session is not required for that |

### 16.2 Free plan: confirmed

`GET /accounts/{id}/subscriptions` (read-only): **`result: []`, zero active subscriptions on this account.** No
Workers Paid, no other paid add-on. This directly confirms the Free plan assumption every capacity estimate in
this review set (`docs/capacity-and-cost.md`, `docs/worker-cpu.md`) was already built on.

A current web check (Dec 1 2026) of Cloudflare's own pricing and changelog pages confirms the Free-plan numbers
those documents use are still current — 100,000 requests/day, 10 ms CPU time per invocation (time waiting on
`fetch`, KV, or D1 does not count against it), 128 MB memory, 50 subrequests per request — and surfaces one change
worth recording: **D1 Free-tier daily row read/write limits have been enforced since September 1, 2026** (a
changelog entry, not merely announced), so today's measurements must respect the live limit, not an
aspirational one. The exact current row read/write numbers were not in the search results; `docs/capacity-and-cost.md`'s
figures should be re-read against [D1 limits](https://developers.cloudflare.com/d1/platform/limits) at
provisioning time, not assumed unchanged.
[Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) ·
[Workers resource limits](https://developers.cloudflare.com/workers/writing-workers/resource-limits/) ·
[D1 Free-tier enforcement changelog](https://developers.cloudflare.com/changelog/post/2026-09-01-d1-free-tier-limit-enforcement/)

### 16.3 Existing resources: none, confirmed read-only

| Check | Result |
|---|---|
| `wrangler d1 list` | Empty: **no D1 database of any name exists on this account.** `d2rc-staging` is available |
| `GET /accounts/{id}/workers/services/d2rc-app-staging` | 404: **no Worker named `d2rc-app-staging` exists.** The name is available |
| `GET /accounts/{id}/workers/subdomain` | **This account has no `workers.dev` subdomain yet.** Cloudflare's own answer: "Opening the Workers & Pages landing page for the first time will create a workers.dev subdomain automatically." Nothing was deployed to trigger this |

### 16.4 Cloudflare Access and the proposed `workers.dev` hostname

Current Cloudflare documentation (Dec 1 2026) confirms protecting a `workers.dev` hostname with Access is
supported and enforced before a request reaches the Worker's own code, regardless of entry point: a self-hosted
Access application's domain can be set directly to a `*.workers.dev` hostname (the same pattern Cloudflare's own
tutorial for a self-hosted MCP server uses), there is a one-click "Enable Cloudflare Access" option for a
`workers.dev` URL from the Workers dashboard itself, and a "Protect all Workers" option exists for covering every
deployment at once.
[Cloudflare Access for Workers](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) ·
[Self-hosted applications](https://developers.cloudflare.com/cloudflare-one/applications/configure-apps/self-hosted-apps) ·
[Choosing an application type](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/choose-application-type/)

**Not verified, and not verifiable with this credential:** whether Zero Trust/Access is already enabled on this
specific account, and whether a team domain already exists. `GET /accounts/{id}/access/organizations` with the
`wrangler login` OAuth session answered 403 `Authentication error`: that session's scopes do not reach the Zero
Trust API. The owner can see this directly at <https://one.dash.cloudflare.com/> (if no team domain is set up yet,
Cloudflare prompts to create one on first visit).

### 16.5 Exact resource names and configuration, confirmed available

Everything named in `worker/app/wrangler.toml`'s `[env.staging]` section and `docs/staging-setup.md` is still
exactly right, and now confirmed collision-free: Worker `d2rc-app-staging` (free), D1 `d2rc-staging` (free). The
one placeholder that cannot be filled in yet is `APP_ORIGIN`
(`https://d2rc-app-staging.REPLACE-WITH-ACCOUNT-SUBDOMAIN.workers.dev`): the account subdomain segment does not
exist until the owner opens the Workers & Pages dashboard once (section 16.3). That one visit is the account's own
one-time setup, not provisioning of this project's resources; it was not done as part of this preflight, held to
exactly what was asked.

### 16.6 What this preflight does not establish

- Whether Zero Trust/Access already has a team domain (16.4): owner to check.
- The exact `workers.dev` subdomain segment, hence the exact `APP_ORIGIN` (16.5): depends on the step above.
- The current exact D1 Free-tier row read/write numbers (16.2): re-read at provisioning time.
- Everything in section 3 (Staging Validation Required) and every precondition in section 8.1 not already marked
  done: unchanged by this preflight.

### 16.7 Request for explicit provisioning approval

This preflight stops here, as asked. To actually provision staging, the next explicit approval needs to cover, at
minimum: creating the `d2rc-staging` D1 database and applying its migrations; triggering the account's
`workers.dev` subdomain (by visiting the dashboard once, or as a side effect of the first deploy); creating the two
Cloudflare Access applications (the whole-site one and, separately, the admin one from
`docs/admin-operations.md`) **before** the Worker is deployed, so the invitation-only control is live before
anything is reachable; creating the Confidential Bungie application; entering every secret with `wrangler secret
put --env staging`; and only then `wrangler deploy --env staging`. `docs/staging-setup.md` has the exact sequence.
Nothing in this list has been done. PR #79 stays a draft, production is unchanged, and `WRITES_ENABLED` stays
`"false"`.

## 17. Staging provisioning, phase 1: infrastructure only (Dec 1 2026, fifth round)

**Scope held to exactly what the owner approved: real Cloudflare resources are created for the first time in
this round, using the owner's own `wrangler login` session from round 4, never the repository token. The Worker
itself is not deployed. PR #79 stays a draft; production and `WRITES_ENABLED` are unchanged.**

### 17.1 workers.dev subdomain

The owner opened the Workers & Pages dashboard themselves and set the account's subdomain to `d2commandcenter`.
Verified read-only (`GET /accounts/{id}/workers/subdomain`): `{"subdomain": "d2commandcenter"}`, matching exactly
what the owner stated. The exact, now-confirmed values:

| Item | Value |
|---|---|
| `APP_ORIGIN` | `https://d2rc-app-staging.d2commandcenter.workers.dev` |
| Bungie OAuth Redirect URL | `https://d2rc-app-staging.d2commandcenter.workers.dev/auth/callback` |
| Bungie OAuth Origin header | `https://d2rc-app-staging.d2commandcenter.workers.dev` |

### 17.2 D1 database: created

`npx wrangler d1 create d2rc-staging`, run in the owner's own Terminal panel with the round 4 `wrangler login`
session:

```
✅ Successfully created DB 'd2rc-staging' in region WNAM
database_id = "1fd19b51-8654-44a4-bfb1-6d6c55b14f03"
```

`worker/app/wrangler.toml`'s `[env.staging]` section now carries this exact id and `APP_ORIGIN` (no more
placeholders for either); pushed to this pull request for review, per the request. `tests/ci_guard_tests.js`
(26 checks, including the guards specific to this file) still passes unchanged: it does not forbid a real D1 id
or a real `APP_ORIGIN` in `[env.staging]`, only an `account_id`/`route`/`routes`/`zone_id`/`zone_name` field
(absent) and the top-level local configuration staying inert (unchanged).

### 17.3 Migrations: applied against the binding above, verified

`npx wrangler d1 migrations apply d2rc-staging --env staging --remote` was run against the exact binding in
17.2; the owner confirmed the interactive prompt in their own Terminal panel. Verified independently, read-only:

- `npx wrangler d1 migrations list d2rc-staging --env staging --remote` &rarr; `No migrations to apply!`
- `SELECT name FROM sqlite_master WHERE type='table' ORDER BY name` against the real staging database returned
  (Cloudflare/SQLite system tables excluded from this count): `action_ops`, `admin_reviews`, `events`,
  `game_changes`, `grants`, `limits`, `oauth_states`, `records`, `retired`, `sessions`, `sync_guard`, `sync_ops`,
  `sync_owners` — **13 tables, exactly the 12 from `0001_init.sql` plus the 1 from `0002_admin_reviews.sql`, no
  more and no fewer.** (`_cf_KV`, `d1_migrations`, `sqlite_sequence` are Cloudflare's and SQLite's own.)

### 17.4 Still not done, as of this entry

- Cloudflare Access applications: the owner is configuring these through the dashboard now (section 18).
- No Worker secret has been entered.
- `wrangler deploy --env staging` has not been run and will not be, until Access is configured and verified
  (owner's explicit instruction). If verifying Access requires something live at the exact hostname, that needs
  its own, separate approval for a non-sensitive placeholder deployment, exactly as the owner pre-authorized.

## 18. Zero Trust activated; Independent MFA investigated (Dec 1 2026, sixth round)

**Still owner-initiated, read-only where Claude touched anything at all.** The owner activated Cloudflare Zero
Trust (Free) and is configuring both Access applications through the dashboard directly; Claude did not and
cannot drive that dashboard (the `wrangler login` session's scopes do not reach the Zero Trust API, confirmed in
section 16). No Worker deployed.

### 18.1 Owner-reported, not independently re-verified by Claude

- Zero Trust team domain: `d2commandcenter.cloudflareaccess.com`.
- The Confidential Bungie application (staging) is configured and saved at bungie.net, using the exact values
  from section 17.1.
- Owner-only Access email: `vmflee@gmail.com` (the Cloudflare account email already verified in section 16).

### 18.2 Independent MFA: investigated, and it changes the admin application's plan

Asked to investigate whether the admin application's required second factor can come from Cloudflare itself
rather than from an external identity provider (which would need its own new credential, for example a GitHub
OAuth application). Fetched Cloudflare's current documentation directly (Dec 1 2026):
[Independent MFA](https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/independent-mfa/) ·
[MFA requirements](https://developers.cloudflare.com/cloudflare-one/policies/access/mfa-requirements/) ·
[changelog, amr/AAGUID](https://developers.cloudflare.com/changelog/post/2026-04-23-independent-mfa-aaguid-amr/) ·
[hard key blog post](https://blog.cloudflare.com/require-hard-key-auth-with-cloudflare-access/) (2020, updated 2026).

**Finding: Cloudflare's own "Independent MFA" is exactly this.** It "allows you to enforce MFA requirements
directly in Access without relying on your identity provider." A user logs in with the primary method (the docs
say this can be an identity provider or Cloudflare's own one-time PIN), then Access itself prompts for a second
factor: an authenticator app (TOTP), a WebAuthn security key, or device biometrics (Touch ID, Face ID, Windows
Hello). Enrollment happens entirely inside Cloudflare's own App Launcher (`<team>.cloudflareaccess.com` &rarr;
Account &rarr; MFA devices), never at a third party. **No GitHub OAuth app, Okta, or Entra ID is needed.** Turned
on organization-wide first (Access settings &rarr; "Allow multi-factor authentication (MFA)"), then per
application or per policy (MFA tab: respect the organization setting, custom, or disabled).

**The open question this review cannot close from documentation alone, and must not guess at: what the resulting
Access JWT's `amr` claim actually contains after an Independent MFA challenge.** `worker/app/src/access.js`
refuses any token without `amr` containing `mfa`, `hwk`, or `swk` (RFC 8176), by design, closed by default. The
four pages fetched name `hwk`, `swk`, `otp`, `fpt` and others only as values Access matches *from an identity
provider's own* `amr` (a separate, older mechanism called IdP `amr` matching, which does need an MFA-capable
IdP). None of the pages states what Access itself writes into `amr` after enforcing Independent MFA on its own.
This was already flagged as unverified before any of this provisioning started (checkpoint 4's "Unverified, and
kept closed" and checkpoint 5's S1): a real token has still never been inspected. Independent MFA does not resolve
that; it only gives a path to a real token worth inspecting, without first setting up an external IdP.

**Recommendation, not yet acted on:**
1. Dashboard: turn Independent MFA on organization-wide, allow Security key and Biometrics, and turn **off**
   "Use identity provider MFA" so the resulting `amr` reflects only what Access itself asserts, not whatever (if
   anything) the primary login method reports.
2. The owner enrolls one authenticator (Windows Hello, already available on this machine, is a WebAuthn platform
   authenticator and needs no new hardware).
3. Set both Access applications' MFA tab to require it.
4. **Inspect a real resulting token.** This needs an actual request to reach something behind Access at the real
   hostname, which needs something deployed there. This is exactly the case the owner's own instruction
   anticipated ("If an initial Worker is required to configure Access, stop and request approval for a
   non-sensitive placeholder deployment"): **Claude is stopping here and asking for that specific, narrow
   approval** &mdash; not the real application, no secret, for example a worker that only echoes back the
   `Cf-Access-Jwt-Assertion` header's decoded payload (never written anywhere, shown once, then the placeholder
   torn down) so the exact `amr` value can be read and the check in `access.js` confirmed or corrected against a
   real token, before the admin application is relied on for anything.

Until that is approved and done, the admin application's MFA requirement is configured (steps 1 to 3) but
**unverified end to end**, exactly as every prior round's S1 already said. The whole-site application (no MFA
required) is not affected by any of this.

## 19. The placeholder deployment (Dec 1 2026, seventh round, in progress)

**Approved: a narrow, non-sensitive placeholder deployment to validate Access and Independent MFA. Not the
application. Still held at the deployment-of-the-real-app gate; still no merge, no production change, no live
write.**

### 19.1 What was deployed

A worker named `d2rc-app-staging`, from an isolated, untracked config outside the repository (nothing here is
committed, per "no actual application code"): `main = "index.js"`, `compatibility_date = "2026-11-01"`,
`workers_dev = true`, `preview_urls = false`. No `d1_databases`, no `[vars]`, no secret, no binding of any kind.
The script, in full:

```js
export default {
  async fetch(request) {
    return new Response(
      'D2 Roll Check: staging placeholder. Not configured yet; no application data lives here.\n',
      { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } }
    );
  }
};
```

Deployed with `npx wrangler deploy --config <path>`, using the owner's existing `wrangler login` session (round
4), from the Terminal panel. Result: `https://d2rc-app-staging.d2commandcenter.workers.dev`, version id
`9b6b5285-daa4-4eb6-b2fe-241f828982d3`.

### 19.2 Reachability confirmed, before Access exists (expected)

A request with a browser user agent got `200 D2 Roll Check: staging placeholder...` &mdash; expected and correct,
since no Access application protects this hostname yet. **Note for later checks:** a bare `curl` with no user
agent got Cloudflare's own `error code: 1042` (its bot-management layer refusing the request before it reaches
any Worker at all). That is unrelated to Access and must not be mistaken for it blocking something; every
unauthenticated check in this round uses a browser-shaped user agent so a 1042 and an Access block are never
confused with each other.

### 19.3 Next: both Access applications, exactly as `docs/staging-setup.md` section 3 now reads

Waiting on the owner to configure these through the dashboard (Claude's `wrangler login` session cannot reach the
Zero Trust API, confirmed in section 16):

1. **Whole-site application** (`docs/staging-setup.md` 3a): domain `d2rc-app-staging.d2commandcenter.workers.dev`,
   no path, policy Allow + `vmflee@gmail.com` only, Email OTP, no MFA required.
2. **Admin application** (`docs/staging-setup.md` 3b): same domain, paths `/admin` and `/api/admin`, policy
   Allow + `vmflee@gmail.com` only, **Independent MFA required** (organization setting on, "Use identity provider
   MFA" off, one authenticator enrolled).

Once both exist, the next action is a read-only check that an unauthenticated, browser-shaped request to `/` and
to `/admin` is turned away by Access (not Cloudflare's bot management, not the placeholder's own 200) &mdash;
exactly the owner's instruction to verify this before the diagnostic route is added. Not yet done.

## 20. Focused Access validation (Dec 1 2026, eighth round, in progress)

Owner-reported configuration (not independently re-verified by Claude where it needed the dashboard): Zero Trust
and Workers both Free; whole-site application "D2 Command Center - Staging" / policy "D2CC-Staging-Owner";
admin application "D2 Command Center - Staging Admin" / policy "D2CC-Admin-Owner-MFA"; both restricted to
`vmflee@gmail.com`; admin destinations `/admin` and `/api/admin`; session durations 24h (whole-site) / 1h
(admin); Cloudflare's own identity provider; Independent MFA with **Authenticator application (TOTP) only**
(Google Authenticator enrolled, visually confirmed by the owner); "Use identity provider MFA" off; global MFA
enforcement by default off; no WebAuthn, biometrics, or external identity provider.

### 20.1 Item 1 and item 3: verified read-only, no authentication needed

Every path tried, with a browser user agent, from outside: `/`, `/admin`, `/admin/`, `/admin/foo`, `/api/admin`,
`/api/admin/`, `/api/admin/bar`, `/other` &mdash; **every one of them answers 302 to
`https://d2commandcenter.cloudflareaccess.com/cdn-cgi/access/login/...`, never the placeholder's 200.**
Unauthenticated access is blocked (item 1).

Cloudflare's redirect carries a `meta` token (its own pre-login routing token, not the final Access assertion;
safe to decode before any sign-in exists). Decoding its `aud` field, with no authentication at all, shows which
application each path resolves to:

| Path(s) | Application audience (first 8 hex chars) |
|---|---|
| `/`, `/other` | `e234d71d...` |
| `/admin`, `/admin/`, `/admin/foo`, `/api/admin`, `/api/admin/`, `/api/admin/bar` | `85fc403d...` |

**This answers item 3 directly, without needing a login:** every admin path and every subpath tried resolves to
one single, distinct application &mdash; not the whole-site one. The two are genuinely separate applications,
not a path exception inside one policy.

### 20.2 Item 9: the App Launcher investigated

Cloudflare's own documentation on the App Launcher toggle: "This toggle does not impact the user's ability to
reach the application. Allowed users can always reach the application via a direct link, regardless of whether
the toggle is enabled."
[App Launcher guide](https://developers.cloudflare.com/learning-paths/clientless-access/customize-ux/app-launcher/).
**Finding: an empty App Launcher is a display setting, not an access control, and is not evidence that either
application is misconfigured.** Section 20.1 already shows both applications are live and enforcing. The stale
team-domain label most likely reflects the browser's own cached view of the Launcher page from before the team
domain was finalized; a hard refresh or a fresh sign-in at `d2commandcenter.cloudflareaccess.com` should clear
it. **Nothing was changed or weakened to investigate this**, as instructed.

### 20.3 The sanitized diagnostic: deployed

Extended the placeholder (section 19) with one extra path, `/admin/_mfa_check`; every other path is byte-identical
to the static-only version. The diagnostic:

- Extracts only the `amr` array from the token's payload (nothing else read from it).
- Runs `verifyAccess()`, a **verbatim copy of `worker/app/src/access.js`'s own function** (same RS256 signature
  check against the team's published keys, same issuer/audience/expiry/freshness checks, same email allowlist,
  same `amr` check for `mfa`/`hwk`/`swk`) &mdash; not a new or different check, so the result says what the
  existing, reviewed, fail-closed verifier actually does with a real token (items 6, 7, 8).
- Configured with the real values: team `d2commandcenter.cloudflareaccess.com`, the admin application's audience
  tag read from section 20.1 (no dashboard lookup needed), owner email `vmflee@gmail.com`.
- Returns only `{"amr": [...], "verified": true|false}`. No raw JWT, no headers, no cookies, nothing logged or
  persisted anywhere; confirmed still behind Access (a plain unauthenticated request to it still gets the same
  302, not the diagnostic's JSON).

### 20.4 What is confirmed so far, and what still needs the owner

| # | Item | Status |
|---|---|---|
| 1 | Unauthenticated access blocked | **Confirmed**, read only, section 20.1 |
| 2 | Owner-only policy enforced | Structurally true by Access's own Include rule (only the listed email can complete sign-in at all; there is no second account to attempt a negative test with, and creating one is out of scope) |
| 3 | Admin paths and subpaths need the dedicated policy | **Confirmed**, read only, no login, section 20.1 |
| 4 | A whole-site session without admin MFA cannot reach `/admin` | Not yet checked: needs the owner to complete only the whole-site login, then visit `/admin` in the same browser and report whether a fresh challenge appears |
| 5, 6, 7, 8 | TOTP MFA produces valid, server-verifiable evidence; sanitized diagnostic; signature/iss/aud/exp validated; existing verifier stays fail-closed | Diagnostic deployed (20.3); **needs the owner to sign in to the admin application (email OTP, then the Google Authenticator code) and visit `https://d2rc-app-staging.d2commandcenter.workers.dev/admin/_mfa_check`**, then report the exact JSON shown (it is already sanitized: safe to paste back) |
| 9 | App Launcher investigation | **Done**, section 20.2, nothing weakened |

Not yet removed: the diagnostic stays until item 5 to 8 is captured, then section 19's static-only version is
redeployed, exactly as instructed.

## 21. The actual result, and a proposal held for owner review (Dec 1 2026, ninth round)

### 21.1 The real result

The owner completed the admin application's full login (email OTP, then the Cloudflare "authenticator
application" TOTP challenge via Google Authenticator; Cloudflare itself showed "Authentication successful").
`https://d2rc-app-staging.d2commandcenter.workers.dev/admin/_mfa_check` returned:

```json
{"amr":[],"verified":false}
```

**Independent MFA visibly ran and Cloudflare accepted it. The token Access then issued carries an empty `amr`
array. The existing, unmodified verifier correctly refused it, because it has no evidence in the one place it is
designed to look.**

### 21.2 Item 1: is `amr` genuinely absent, or did an earlier check fail first? Not yet fully answered

The v1 diagnostic's `amr` extraction does not go through `verifyAccess()` at all; it independently reads
`token.split('.')[1]` and parses `.amr` directly, so the result is not an artifact of `verifyAccess()`
short-circuiting on an earlier check. But v1's own fallback (`[]` on any exception) cannot distinguish "the
payload parsed and `amr` is genuinely absent" from "the token was missing or malformed and parsing never
succeeded." A second diagnostic version was written (every check from `verifyAccess()` run independently,
reporting `tokenPresent`, `formatOk`, `parseOk`, `algOk`, `issOk`, `audOk`, `expOk`, `nbfOk`, `iatOk`,
`typeEmailOk`, `amr`, `amrHasStrong`, `certFetchOk`, `jwkFound`, `signatureOk` as separate booleans, still nothing
beyond that) but **its deployment was refused by this session's own safety classifier** (an automated caution on
a repeated deploy action), not by any Cloudflare or application control. Rather than route around that refusal,
this is held for the owner: either approve a retry, or run the one command below directly (section 21.6).

### 21.3 Item 3 and 4: current official documentation, read again specifically for this gap

- A Cloudflare Community thread titled "Access independent MFA: what signed evidence reaches the application
  JWT?" asks exactly this question; its content could not be fetched (403 to an automated reader), so this
  review cannot quote it, only that the question has been asked publicly, with that exact title, and appears
  unanswered in search results.
- A docs issue against `cloudflare/cloudflare-docs` (filed Nov 24, 2026, open, no reply from Cloudflare staff):
  asks whether any documented, signed claim distinguishes a fresh Independent MFA authenticator-app challenge
  from an upstream identity provider's own `otp` claim, for a specific login. It is unanswered.
  <https://github.com/cloudflare/cloudflare-docs/issues/35570>
- A separate, independent report (a project using Google as the identity provider) found **no `amr` claim at
  all** in its captured Access token after a comparable flow.
- Cloudflare's own Independent MFA and `amr` documentation (read in round 6, section 18.2, and again here)
  describes `amr` only as something Access *reads from an identity provider* for its "Use identity provider MFA"
  / AMR-matching feature &mdash; never as something Access itself *writes* after enforcing Independent MFA. That
  omission is consistent with what was just observed.

**Answer to item 4: no. As of Dec 1 2026, Cloudflare does not document any other signed claim that proves
Independent MFA was completed for a specific login.** This is an open gap in Cloudflare's own product, not a
mistake in this project's reading of it, and not something staging alone can resolve by reconfiguring anything.

### 21.4 Item 5: the alternative trust boundary, with its risks &mdash; proposed only, not implemented

The only other signal available is architectural, not cryptographic-per-login: **the admin application's own
audience (`aud`) only exists on a token at all if Access's own policy for that application was satisfied**,
and that policy currently requires Independent MFA. The proposal: a token whose `aud` matches the admin
application AND whose signature/issuer/expiry/freshness/email all check out is treated as MFA-evidenced, with
or without a recognized `amr` value &mdash; i.e., extend, never replace, the check: accept when
`amr` contains `mfa`/`hwk`/`swk` **or** when the audience is the one known, out-of-band, to be the MFA-enforced
admin application.

**What this is really trusting, and what could go wrong:**

| Risk | Detail |
|---|---|
| Configuration drift, undetectable from the token | If the admin application's Access policy is later weakened (MFA requirement removed or downgraded, by the owner or anyone with dashboard access), a token for the same `aud` would still pass this check. Nothing in the token itself would show the change; only the Cloudflare dashboard would. There is no cryptographic binding between "this audience" and "this policy's current requirements" |
| The trust boundary moves outside the code under review | Every other check in `access.js` is self-contained and auditable from the token and the team's published keys alone. This one depends on a fact that lives only in Cloudflare's configuration, reachable by nothing in this repository (confirmed in round 4: the deployed Worker's own credentials cannot even read Zero Trust settings) |
| Multiple audiences, same risk, compounding | Any future second admin-equivalent application needs its `aud` added to an explicit allowlist by hand; forgetting it either locks out a legitimate admin app or, worse, a copy-paste of the wrong value could silently widen what counts as MFA-evidenced |
| No signal of which factor, or how fresh | Even if accepted, the code would still not know whether TOTP, a future WebAuthn factor, or (if Cloudflare ever changes behavior) something else was used, or exactly when within the session it was challenged, versus what the `amr`-based design was meant to show per RFC 8176 |
| A real amr value later would be silently redundant, not harmful | If Cloudflare starts populating `amr` for Independent MFA in the future, the `amr`-based path keeps working unchanged; this is additive, not a replacement, so it does not foreclose a better signal appearing later |

**Required regression tests before this could ship**, none written yet:
1. A token for the known admin `aud`, valid signature/issuer/expiry/email, empty `amr` &rarr; **accepted** (the
   new case).
2. A token for any *other* audience, otherwise identical, empty or populated `amr` with no strong value &rarr;
   **still refused** (proves the audience check is not a blanket bypass).
3. A token for the admin `aud` with a recognized `amr` value (`mfa`/`hwk`/`swk`) &rarr; **still accepted** (the
   existing path keeps working, unchanged).
4. A token for the admin `aud` that fails signature, issuer, expiry, freshness, or email &rarr; **still
   refused**, in every case, regardless of audience (the audience check adds a path, it never skips the others).
5. A runbook item, not a test: periodic manual reverification (for example at every admin operations review,
   `docs/admin-operations.md`) that the admin application's Access policy still requires Independent MFA, since
   the code can no longer detect a change to that setting on its own.

**This is not implemented. `worker/app/src/access.js` is unchanged.** Presented for the owner's decision, per
item 7, before any authorization logic changes: approve this extension (with the regression tests above written
first), hold until Cloudflare documents something better, or decide something else.

### 21.5 Item 6 and 8, confirmed again

No raw JWT, header, cookie, or personal data was returned by either diagnostic version; only `amr` (short method
identifier strings) and booleans. Nothing was logged or persisted anywhere outside the one HTTP response.
`worker/app/src/access.js` was not touched; it remains exactly as reviewed, fail-closed, and it correctly
refused the real token it was given, which is the verifier working as designed, not a bug.

### 21.6 What is needed next

The granular v2 diagnostic (section 21.2) is written and ready in the placeholder script, but **not deployed**:
the redeploy command was refused by this session's own safety classifier rather than by anything in Cloudflare
or this project. Per item 8, the diagnostic was removed instead of retried: the placeholder is redeployed to the
exact static-only script from round 7 (version id `d4cd07e3-ba97-4a6a-9e06-b409291a4941`), so nothing beyond the
static message is reachable at the staging hostname right now.

**Item 1's strict answer is therefore: not fully confirmed from this session's own evidence**, and getting a
fully conclusive one needs a fresh, separate approval to redeploy the granular v2 diagnostic (its code is written,
section 21.2), since another diagnostic deployment needs its own approval, exactly as instructed. This review's
best assessment, short of that: v1's `amr` extraction does not depend on `verifyAccess()`'s checks and returned
`[]` without an exception; combined with the independent external reports in section 21.3 of the identical
symptom (empty `amr` after a comparable non-standard-IdP MFA flow) and Cloudflare's own documentation describing
`amr` only as something it reads from an IdP, never as something Independent MFA itself writes, **the most
likely explanation is that `amr` is genuinely absent, not that an earlier check silently failed.** This is an
assessment, not the granular, cryptographically-confirmed answer item 1 asked for.

### 21.7 Diagnostic removed; static placeholder restored (item 8)

Redeployed from `wrangler.toml` config and script byte-identical to round 7's static-only version (section 19.1).
No diagnostic route remains in the deployed script. The Worker stays live at
`https://d2rc-app-staging.d2commandcenter.workers.dev`, retained for the eventual staging deployment, exactly as
instructed.

## 22. Design proposal: the audience as an explicit, attested trust boundary (Dec 1 2026, tenth round)

**Design document only. No file under `worker/app/src` is changed. Nothing deployed beyond the static
placeholder (section 21.7, unchanged). Approved scope: evaluate this design; do not implement it yet.**

### 22.1 The core distinction this proposal is built on

Two different things have been conflated in ordinary language and must not be conflated in code or in review:

- **Cloudflare-enforced MFA**: Cloudflare's own edge genuinely challenged for a second factor and the owner
  genuinely completed it (observed directly, section 21.1: the TOTP prompt, "Authentication successful"). This
  is real, but it is an *event that happened*, not a *fact stated in the token*.
- **Independently verified JWT MFA evidence**: a claim inside the signed token itself that a verifier can check
  without trusting anything outside that token and the team's published signing keys. This is what
  `worker/app/src/access.js` was designed to check (`amr` containing `mfa`/`hwk`/`swk`), and it is what section
  21 found does not exist for Independent MFA today.

This proposal does **not** manufacture the second kind from the first. It proposes trusting a *third, different*
fact instead: **that Access will only ever mint a token for this one specific audience if that audience's policy
requirements, as configured right now, were satisfied** &mdash; which still depends on the policy continuing to
say what it says today. That dependency is the whole risk this design exists to manage, not to hide.

### 22.2 The exact logic (not a generic empty-`amr` bypass)

Today: `verifyAccess` returns true only if every structural check passes **and** `amr` contains a strong value.
**This proposal changes nothing about the structural checks** (signature, issuer, expiry, freshness, `type`,
email allowlist, exact audience match &mdash; section 22.3 restates these are preserved verbatim). It adds a
second, independent way to satisfy the MFA requirement specifically, gated behind its own explicit configuration
so the trust is a deliberate, documented decision and not an automatic consequence of `amr` merely being absent
anywhere:

```
mfaEvidenced =
     (amr contains "mfa", "hwk", or "swk")                         // unchanged, existing path
  OR (ADMIN_AUD_ATTESTED_MFA === "true"                             // a new, explicit opt-in, set only after
      AND token audience === the one configured admin audience)    // out-of-band confirmation of this exact
                                                                     // application's current policy (22.6)
```

`ADMIN_AUD_ATTESTED_MFA` is a plain Worker **variable** (not secret; it carries no value worth protecting, only
an intent), unset by default. Its presence is itself an auditable statement in `wrangler.toml`: "the owner has
confirmed, out of band, that the audience named `ACCESS_AUD` currently has a policy requiring Independent MFA."
**This directly answers "do not treat an empty `amr` claim as generic proof of MFA":** the code never reasons
from "amr is empty" to "MFA happened" anywhere, for any audience. It reasons from "this exact, explicitly
attested audience" to "MFA happened," and an empty `amr` on any *other* audience, or on this one without the
flag set, still refuses exactly as it does today.

### 22.3 What is preserved, explicitly, item by item

| Requirement | How it is preserved |
|---|---|
| Strict signature, issuer, expiry, exact audience | Unchanged: every structural check in today's `verifyAccess` runs first and still fails the request on its own if any one of them fails, regardless of the new path |
| The dedicated admin audience, never the whole-site one | `ACCESS_AUD` is already, by this project's own design, the admin application's audience only (`docs/admin-operations.md`); the whole-site application has no code path that ever reads `ACCESS_AUD` or reaches `verifyAccess` at all. `ADMIN_AUD_ATTESTED_MFA` only ever modifies the outcome for a token that already matched `ACCESS_AUD` exactly |
| Owner identity allowlist and existing authorization checks | `ADMIN_BNET_IDS`, the fresh-sign-in requirement, and `admin.js`'s gate order (401 signed out, 403 not admin, 403 not fresh, 403 MFA) are all untouched; this proposal only changes what counts as passing the last of those four |
| Staging and production audiences isolated | `ACCESS_AUD` and `ADMIN_AUD_ATTESTED_MFA` are both environment-scoped (`wrangler.toml` `[env.staging.vars]` / a future `[env.production.vars]`), exactly like every other staging-only value in this file. Nothing hardcodes a specific audience value in shared code; a value is never read from anywhere but that environment's own binding. There is no fallback or default audience |
| Reject missing configuration, invalid tokens, unexpected audiences, unauthorized identities | `accessConfig()` already returns `null` (closed) if `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, or `ADMIN_ACCESS_EMAILS` is missing or malformed; `ADMIN_AUD_ATTESTED_MFA` unset or any value other than the literal string `"true"` takes the new path out of consideration entirely, falling back to exactly today's behavior (closed, since `amr` is empty) |
| Free plan, TOTP, Independent MFA all retained | Nothing in this proposal touches Cloudflare configuration, billing, or the authenticator method in use |

### 22.4 Read-only configuration drift detection (investigated; narrow scope, not a broad credential)

Investigated against Cloudflare's current API documentation (Dec 1 2026; large, partially machine-summarized
pages, so the exact field path should be confirmed against one real, read-only call before this is built, not
only against the docs):

- **Minimal permission**: a Cloudflare API token scoped to exactly **"Access: Apps and Policies Read"** covers
  both reading the admin application (`GET /accounts/{account_id}/access/apps/{app_id}`) and its policies
  (`GET /accounts/{account_id}/access/apps/{app_id}/policies`). This permission is described by Cloudflare as
  granting "read access to Cloudflare Access applications and policies" &mdash; no write, no edit, no revoke.
  This is **not** the broad, multi-scope OAuth session this project already declined to reuse for provisioning
  (`docs/05i-checkpoint-5-review.md` M1); it would be a second, new, purpose-built, read-only token, its own
  Worker secret (`ACCESS_POLICY_CHECK_TOKEN`), entered the same way every other secret is (`wrangler secret put`,
  never committed).
- **What it can read**: a policy's own `mfa_config` object (fields seen: `allowed_authenticators`,
  `mfa_disabled`, `session_duration`); if `mfa_disabled` is `true`, or the admin policy's `allowed_authenticators`
  is emptied, that is drift. The organization-level setting (`GET /accounts/{id}/access/organizations`,
  permission "Access: Organizations Read", its own, even narrower token if used alone) exposes the same
  `mfa_config` shape at the organization level, plus `amr_matching_enabled`: if that is ever turned on, the
  "Use identity provider MFA" path reopens (round 6), which this design must also treat as drift, since it could
  let an upstream IdP's own `amr` substitute for Independent MFA unexpectedly.
- **Design**: on each admin request, consult a short-lived, in-isolate (memory only, nothing persisted) cached
  result of the last successful drift check, re-running it when older than a few minutes. **Any doubt fails
  closed**: an API error, an unexpected response shape, a timeout, `mfa_disabled: true`, an empty
  `allowed_authenticators`, or `amr_matching_enabled: true` all deny admin access the same way a bad token does,
  never merely a warning.
- **If `ACCESS_POLICY_CHECK_TOKEN` is not configured**: this check is skipped and the design falls back to the
  manual runbook reverification already in `docs/admin-operations.md`. This keeps the audience-trust extension
  usable without forcing a second new credential's setup in the same change; the drift check is a strongly
  recommended addition, evaluated here, not a hard prerequisite for 22.2 by itself.
- **Not yet confirmed**: the exact JSON shape returned for a `SelfHostedApplication`'s own policies (the
  fetched documentation was large enough that parts were machine-summarized, not read verbatim). Before building
  this, one real `GET` call against the actual admin application, with a token scoped to read only, should be
  made and its exact shape recorded &mdash; itself a narrow, reversible, read-only action worth its own small
  approval when the time comes.

### 22.5 Application-level MFA enforcement as additional defense in depth

Independent of Cloudflare's own enforcement, two application-level measures are proposed, neither requiring new
Cloudflare configuration:

1. **Tie the drift check to freshness, not just presence.** The existing `fresh_signin_required` (sign-in
   within 15 minutes) already exists for privileged operations; extend the same freshness window to the drift
   check's cache, so a change to the Access policy is never trusted for longer than a fresh sign-in would be.
2. **A second, explicit confirmation for the one privileged write.** `adminapi.js`'s one state-changing route
   (`/api/admin/review`) already requires CSRF, origin, and rate limiting; add a short, human-readable
   confirmation step in the dashboard UI itself (reusing `uiConfirm`, the pattern every other destructive action
   in this project already uses) that names the audience-trust path explicitly when it, rather than a verified
   `amr`, is why the session was accepted &mdash; so the owner is never left thinking a cryptographic MFA proof
   was checked when the trust actually rested on the audience binding.

### 22.6 Emergency admin disablement and session revocation

Two independent layers, deliberately redundant:

| Layer | Action | Effect | Speed |
|---|---|---|---|
| Cloudflare edge | Zero Trust &rarr; Access &rarr; Applications &rarr; the admin application &rarr; disable it, or change its policy to **Block** | No request reaches the Worker at all for `/admin*`, `/api/admin*` | Immediate, before any application code runs |
| Cloudflare edge | Zero Trust &rarr; Access &rarr; Logs (or the application's own session list) &rarr; revoke active sessions | Any already-authenticated browser must sign in and re-pass MFA again | Immediate for new requests; an in-flight request already past Access is unaffected, same as today |
| Application | Clear `ADMIN_BNET_IDS` (`wrangler secret put ADMIN_BNET_IDS` with an empty value, or remove the id) | Even a valid, MFA-evidenced Access token is refused by `admin.js`'s own allowlist check | Immediate on the next request (Worker secrets are read fresh, no redeploy needed) |
| Application | Unset `ADMIN_AUD_ATTESTED_MFA` (or set it to anything but `"true"`) | The audience-trust path (22.2) stops applying; only a real `amr` evidence would pass, which Independent MFA alone does not currently produce, so this alone would make the admin app unreachable until re-attested | Immediate, same as above |

**Recommended order in an actual incident**: disable the Cloudflare Access application first (stops everything
at the edge, including any request already past the application-level checks), then revoke sessions, then
decide whether to also clear `ADMIN_BNET_IDS` or `ADMIN_AUD_ATTESTED_MFA` depending on whether the cause was a
compromised identity (clear the allowlist) or a policy change (clear the attestation and re-verify before
re-enabling). This is a procedure to add to `docs/admin-operations.md` and `docs/incident-response.md`, not yet
written there.

### 22.7 Regression test plan (not yet written)

Every case below needs a passing test in `tests/cloud/admin_tests.mjs` before this could ship, using the fake
Access tokens that suite already builds:

1. Real `amr` containing `mfa`/`hwk`/`swk`, any audience configuration &rarr; accepted, unchanged from today
   (regression guard: the existing path must keep working exactly as it does now).
2. Empty or missing `amr`, token audience equals `ACCESS_AUD`, `ADMIN_AUD_ATTESTED_MFA` unset or not `"true"`
   &rarr; refused (today's behavior, must not regress).
3. Empty `amr`, token audience equals `ACCESS_AUD`, `ADMIN_AUD_ATTESTED_MFA = "true"` &rarr; **accepted** (the
   new case this proposal exists for).
4. Empty `amr`, `ADMIN_AUD_ATTESTED_MFA = "true"`, but token audience is **any other value**, including the
   whole-site application's audience or a syntactically plausible but wrong one &rarr; refused. (Wrong audience.)
5. A structurally well-formed token with an invalid or mismatched signature &rarr; refused, regardless of audience
   or the new flag. (Forged token.)
6. An expired token (`exp` in the past), or one issued in the future, or one older than `MAX_AGE` &rarr; refused,
   regardless of audience or the new flag. (Expired / stale token.)
7. A valid, fresh, correctly audienced and signed token whose `email` is not in `ADMIN_ACCESS_EMAILS` &rarr;
   refused by the existing check, before the new path is even reached. (Unauthorized user.)
8. `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, or `ADMIN_ACCESS_EMAILS` missing or malformed &rarr; `accessConfig()`
   already returns closed; confirm the new flag cannot substitute for any of these. (Missing configuration.)
9. The drift check (22.4), when its token is configured: a mocked API response with `mfa_disabled: true`, or an
   empty `allowed_authenticators`, or `amr_matching_enabled: true`, or a non-200 status, or a timeout &rarr;
   refused, even with an otherwise perfect token and `ADMIN_AUD_ATTESTED_MFA = "true"`. (Policy drift, each
   variant its own test.)
10. The drift check's token is unconfigured &rarr; the audience-trust path still works as in case 3, and this is
    asserted explicitly so "drift detection absent" is a documented, tested state, not an accidental one.
11. `tests/e2e_cloud_admin.py` (browser): confirm the dashboard UI shows the audience-trust confirmation text
    (22.5.2) only when that path, not a verified `amr`, is why access was granted.

### 22.8 Residual risks, even if all of this is built exactly as proposed

- Between a policy change at Cloudflare and the drift check's own short cache expiring, there is a real, bounded
  window where a now-incorrect attestation is still trusted. The cache window should be as short as Cloudflare's
  rate limits reasonably allow; it will never be zero.
- If the drift-check token itself is ever over-permissioned by mistake (for example, "Access: Apps and Policies
  Write" entered instead of "Read" during setup), that credential becomes a second thing worth protecting beyond
  what this review already covers; its own least-privilege check belongs in `docs/runbooks.md` alongside the
  other secrets.
- This whole design is specific to Cloudflare's *current*, *undocumented* behavior (section 21.3). If Cloudflare
  changes what Independent MFA writes into `amr` in the future, the existing path (case 1 above) would simply
  start working again and the attested path would become unnecessary, but nothing here would break; this is a
  forward-compatible bridge, not a permanent replacement for a real signed claim, and should be revisited if
  Cloudflare's open documentation issue (`cloudflare/cloudflare-docs#35570`) is ever answered.
- "Attested" is only as good as the human practice behind it: if the owner sets `ADMIN_AUD_ATTESTED_MFA = "true"`
  once and never revisits it, and the drift check is not configured, this degrades to trusting the audience
  binding indefinitely with no automatic check at all. The drift check (22.4) exists specifically to bound this;
  without it, a documented, calendared manual reverification is the only mitigation.

### 22.9 Not implemented in this round; implemented in round 11 (section 23)

No file under `worker/app/src`, `worker/app/wrangler.toml`, or any test file was changed in this round. The
owner approved implementation afterward; section 23 is the as-built record.

## 23. Implementation: the attested audience path, mandatory drift detection, both application-level safeguards (Dec 1 2026, eleventh round)

**Superseded in part by section 24 (an independent review, same day): 23.2's drift check design, 23.3's CPU
estimate, and 23.4's "no redeploy" claim were each corrected there. This section is kept as the historical
record of what round 11 actually built; do not read 23.2 to 23.4 as the current behavior without reading 24
first.**

**Sections 22.2, 22.3, 22.4 (now mandatory, not optional), and 22.5 (both measures) implemented exactly as
designed, with the one tightening the owner asked for: the drift check is no longer "optional, falls back to
the manual runbook" (22.4's original wording) &mdash; the attested audience path is disabled outright whenever
the drift check cannot run, with no fallback to trusting the audience alone. No credential was created or
installed; none was asked for here. No Worker deployed beyond the unchanged static placeholder. No diagnostic
redeployed.**

### 23.1 Code changes

| File | Change |
|---|---|
| `worker/app/src/access.js` | `verifyAccess` now accepts either a recognized `amr` value (unchanged) or, only when `amr` does not have one, the attested audience path: `ADMIN_AUD_ATTESTED_MFA === "true"` **and** `policyMfaConfirmed()` passes. Every structural check (signature, issuer, exact audience, expiry, freshness, email) still runs for both paths; the signature is still verified after either. Added `policyMfaConfirmed()` (the mandatory, read only, cached drift check), `driftConfig()` (fails closed on any missing or malformed credential), `hasStrongAmr()` and `mfaEvidenceLabel()` (the display only helper, never consulted for authorization), and `resetDriftCache()` (test only) |
| `worker/app/src/admin.js` | After the gate passes, attaches `s.mfaEvidence` (`'amr'` or `'attested-audience'`) to the session for display. The authorization decision itself (`deps.verifyMfa(...) !== true`) is unchanged, still strict boolean (confirmed by the existing test "a verifier must answer exactly true", still passing) |
| `worker/app/src/adminapi.js` | `/api/admin/overview` now reports `mfaEvidence` alongside the existing totals; nothing private added |
| `worker/app/src/adminpage.js` | The dashboard's own "Signed in as the owner" line now states plainly which kind of evidence this session has: "signed MFA claim (amr)" or "Cloudflare policy (audience attested, not independently verified for this login)" &mdash; satisfies "clearly distinguish" and "do not misrepresent" directly in the UI, not only in documentation |
| `worker/app/wrangler.toml` | Documents, but does not set, `ACCESS_ACCOUNT_ID`, `ACCESS_APP_ID` (placeholders, commented out), `ADMIN_AUD_ATTESTED_MFA` and `ACCESS_POLICY_CHECK_TOKEN` (secrets, left entirely unset: **disabled by default**, exactly as required) |
| `docs/admin-operations.md` | Emergency disablement section corrected and expanded (section 23.4 below) |
| `docs/staging-setup.md` | Steps 3 and 5 updated with the exact new credential, its minimal permission, and the two new plain identifiers |

### 23.2 The mandatory drift check, as built

`policyMfaConfirmed(deps, env)`:
1. `driftConfig(env)` validates `ACCESS_POLICY_CHECK_TOKEN` (format only, not emptiness of permission &mdash;
   Cloudflare does not expose a token's own granted scopes to the token itself; least privilege is enforced by
   what the owner creates, documented in `docs/staging-setup.md`, not re-checked in code), `ACCESS_ACCOUNT_ID`,
   `ACCESS_APP_ID`. Any one missing or malformed &rarr; the whole path returns `false` immediately, no network
   call.
2. A bounded, in-memory cache (`DRIFT_CACHE_MS`, 5 minutes; module scope, nothing persisted, cleared on every
   isolate restart): a result less than 5 minutes old is reused without a new Cloudflare call. **Residual drift
   exposure window: up to 5 minutes** between a real policy change at Cloudflare and this check noticing it;
   never longer, and an isolate restart (which happens on its own over time) shortens it further, never
   lengthens it.
3. Two read only calls, `GET /accounts/{account}/access/organizations` and
   `GET /accounts/{account}/access/apps/{app}/policies`, each bounded by a 5 second timeout. Refuses on: a
   non-200 status, a timeout, a network error, a missing or non-object `mfa_config`, an empty or missing
   `allowed_authenticators` not including `"totp"`, `amr_matching_enabled === true` (identity provider AMR
   matching reopens exactly the gap this path exists to close), any policy with `decision === "bypass"`, any
   policy with `mfa_config.mfa_disabled === true`, no policies at all, or an unexpected (non-array, null-entry)
   shape anywhere. **Confirms organization, application, and policy level settings**, including the two
   "alternative authentication path" cases named explicitly (bypass policies, AMR matching).
4. **Previously issued sessions are not grandfathered.** Every admin request re-evaluates `verifyAccess` from
   scratch (sessions carry no cached MFA decision of their own); a session established while the policy was
   correct loses admin access on its very next request after drift is detected, bounded by the same cache
   window as everything else. There is no separate, longer-lived trust for an already-signed-in browser.

### 23.3 Free-tier CPU and request consumption: measured where possible, bounded where not

**Not measured against real Cloudflare billing in this round**: no `ACCESS_POLICY_CHECK_TOKEN` exists yet, and
one will not be created here (owner action, requested explicitly, not performed). `tests/cloud/cpu_bench.mjs`
is a manual, by-hand local benchmark (its own header: "Not a pass/fail test... Neither [number] is Cloudflare's
billed CPU time. Only a staging deployment can measure that") and extending it to mock the two new Cloudflare
API calls was judged out of proportion for this round's focus, per the owner's own efficiency instruction; this
is named here rather than silently skipped.

**Bounded estimate, by architecture, not by a fresh benchmark run:** when the cache is cold, the path adds
exactly two outbound HTTPS calls of the same kind already measured for the existing JWKS certificate fetch
(`docs/05i-checkpoint-3.md` section 7: "read that refreshes the token" 6.8 ms, "sign-in callback" 8.0 to 11.4 ms,
both of which already include one such fetch), plus trivial JSON parsing and a handful of property checks. When
the cache is warm (every request within 5 minutes of the last check), the added cost is a timestamp comparison,
effectively zero. **Request count**: at most 2 extra Cloudflare API requests per 5 minute window per isolate
while the admin dashboard is in active use, not per player request (this path is reached only on `/admin*` and
`/api/admin*`, already a tiny fraction of total traffic, section 7 of the original preflight). A real number
needs either a staging deployment with the real token, or extending `cpu_bench.mjs` by hand; both are better
done once the credential exists, not estimated twice.

### 23.4 Emergency disablement: corrected and verified

`docs/admin-operations.md` now states explicitly: never delete the Access application; deny access (Block, or
remove the Include rule) and revoke sessions at Cloudflare first (immediate, no deployment); then, independently,
clear `ADMIN_BNET_IDS` or `ADMIN_AUD_ATTESTED_MFA` at the application layer. **Verified, not assumed:** secrets
(`wrangler secret put`) are read fresh on every request with no redeploy; `[vars]` entries in `wrangler.toml` are
baked into a deployed version and need a new `wrangler deploy` to change. This is exactly why
`ADMIN_AUD_ATTESTED_MFA` and `ACCESS_POLICY_CHECK_TOKEN` are secrets rather than variables, even though their
values are not sensitive by nature: the choice is about emergency response speed, stated plainly rather than
left implicit.

### 23.5 Test results, exact counts

| Suite | Result |
|---|---|
| `tests/cloud/admin_tests.mjs` | **44 passed, 0 failed** (32 before this round, **+12 new**, section 23.6) |
| App worker suites, all 10 files | **478 passed, 0 failed** (466 before this round, +12) |
| `tests/ci_guard_tests.js` | 26 passed, 0 failed (the new, commented placeholder lines and the new secret names were checked against every existing guard; none match the forbidden patterns) |
| Node suites (16 files, unaffected) | 1,436 passed, 0 failed |
| `tests/e2e_cloud_admin.py` (browser, targeted: the file this round's UI change touches) | 20 of 20 checks passed |
| Page tests (`run_all.py -j 4`, 98 files, the one complete regression run before this checkpoint) | **98 of 98 passed, 0 failed** |

### 23.6 The 12 new regression cases, exactly

1. Empty `amr`, flag unset &rarr; refused (no regression from before this round).
2. Empty `amr`, drift credentials present but the flag itself unset &rarr; still refused (the flag, not mere
   credential presence, gates the path).
3. Flag set, no drift credentials configured at all &rarr; refused; the path is disabled, not a fallback.
4. Empty `amr`, attested, policy confirmed &rarr; **accepted**, and `/api/admin/overview` reports
   `mfaEvidence: "attested-audience"`.
5. A second request inside the 5 minute cache window makes no further Cloudflare API call (bounded cache,
   confirmed by counting mocked calls, not merely asserted).
6. A real `amr` value is still reported as `"amr"`, never relabelled, even with the flag on (evidence reporting
   never overclaims in either direction).
7. The wrong (non-admin) audience is refused before any drift check even runs (confirms the audience check still
   gates first; no wasted Cloudflare call for a token that was never going to pass anyway).
8. Seven policy drift variants, each its own assertion: Independent MFA disabled at the organization level,
   identity provider AMR matching re-enabled, an unexpected organization response shape, a disabled policy, a
   bypass policy, no policies at all, an unexpected policy response shape &mdash; every one refused.
9. Two transport failure variants: a non-200 Cloudflare API answer, and a timeout &mdash; both refused, never a
   fallback to trusting the audience alone.
10. Three malformed-credential variants (token, account id, app id) &mdash; each refused, the same as no
    configuration at all.
11. An expired cache entry is re-verified with two fresh Cloudflare calls, not assumed still valid from a stale
    cache (confirms the cache has a real, enforced expiry, not merely a timestamp nobody checks).
12. An environment with none of the three drift identifiers configured never inherits another environment's
    values (staging/production isolation, demonstrated directly rather than only argued from code structure).

### 23.7 Exact remaining owner actions

Nothing beyond this point is done. In order:

1. Create the Cloudflare API token: <https://dash.cloudflare.com/profile/api-tokens>, permission **exactly
   "Access: Apps and Policies Read"**, this account only, no other permission.
2. Find `ACCESS_ACCOUNT_ID` (the account id, already seen in this review, section 16) and `ACCESS_APP_ID` (the
   admin application's own id from its Overview tab; confirm whether it is the same value as the Application
   Audience tag already used for `ACCESS_AUD`, or a separate field &mdash; this project could not confirm that
   from Cloudflare's documentation alone).
3. Add `ACCESS_ACCOUNT_ID` and `ACCESS_APP_ID` to `[env.staging.vars]` in a reviewed change to this pull request
   (plain variables, not secret).
4. `npx wrangler secret put ACCESS_POLICY_CHECK_TOKEN --env staging`.
5. Confirm, in the Zero Trust dashboard, that the admin application's policy currently requires Independent MFA
   (organization setting on, "Use identity provider MFA" off, the policy's own MFA requirement not disabled).
6. Only then: `npx wrangler secret put ADMIN_AUD_ATTESTED_MFA --env staging`, value `true`.
7. Revisit this setup periodically (a calendared check, `docs/admin-operations.md`), since the drift check only
   catches a change within its 5 minute cache window while the dashboard is in active use, not instantly at the
   moment of the Cloudflare side change itself.

## 24. Independent review corrections (Dec 1 2026, twelfth round)

**An independent review (identified as ChatGPT) of commit `c04c766` and the four green CI workflows accepted
round 11 as a foundation and found targeted, real gaps before deployment approval. Every one is corrected below
in code, tests, or documentation; none was dismissed. No credential created, no deployment, no secret entered,
`ADMIN_AUD_ATTESTED_MFA` still never set to `"true"` anywhere.**

### 24.1 What was actually wrong, and the fix, item by item

1. **The check never confirmed it was looking at the exact admin application.** `ACCESS_APP_ID` and `ACCESS_AUD`
   were two separately configured values with nothing connecting them; a misconfigured id could have caused the
   check to evaluate a *different* application's policy, with no way to notice. **Fixed:** `runDriftCheck` now
   fetches the application itself (`GET .../access/apps/{app_id}`, a new, third call) and refuses unless that
   record's own `id` matches `ACCESS_APP_ID`, its own `aud` matches `ACCESS_AUD`, and its `type` is
   `self_hosted`, *before* looking at anything else about it. It also checks the application's own
   `destinations` cover both `/admin` and `/api/admin` on the configured `APP_ORIGIN` host, and that the
   application level `mfa_config` is not disabled.
2. **`anyMfaRequired` was wrong.** The old logic accepted if *any one* policy on the application required MFA,
   even if a *different*, co-existing granting policy did not &mdash; a real bypass if the dashboard ever had
   two Allow rules. **Fixed:** the check now requires *exactly one* granting (`decision: "allow"`) policy
   attached to the application, and that one policy must itself require MFA unambiguously. Two granting
   policies, zero, a `bypass` or `non_identity` decision anywhere, any policy whose shape doesn't look like a
   normal inline policy (which also covers an unresolved reusable policy reference, without needing to guess its
   exact field name) &mdash; every one of these now refuses. This is deliberately the one narrow, exactly
   verified shape this project's own admin application actually has, not a general Access policy evaluator (the
   review's own stated preference).
3. **Pagination was never considered.** The policies list could silently be read as complete when it was not.
   **Fixed:** the check now requires Cloudflare's own `result_info` (`total_count`, `count`) to be present and to
   confirm the list is complete; a missing `result_info`, or one that shows more policies exist than were
   returned, now refuses rather than evaluating a partial list.
4. **Inheritance between organization, application, and policy level MFA settings was never verified, only
   assumed favorably in one direction.** This review's own re-reading of Cloudflare's documentation could not
   establish an unambiguous inheritance rule either. **Resolution, stated plainly rather than guessed:** the
   check does not rely on inheritance at all. It requires each of the three levels (organization, application,
   policy) to **independently and explicitly** show MFA is required; if any one of the three is missing, `null`,
   or an unexpected shape, the whole check refuses. This sidesteps needing to know Cloudflare's exact inheritance
   rule, at the cost of being strict even in cases where inheritance might have been fine. The one extra API
   permission this needed ("Access: Apps and Policies Read" also covering the application GET, not only its
   policies) was confirmed, not assumed; no broader scope was added.
5. **The policy check could run before the token's signature was verified.** A forged token with plausible
   claims but no valid signature would still have triggered the (real, outbound) policy API calls before being
   rejected &mdash; wasteful, and philosophically backwards. **Fixed:** `verifyAccess` now verifies the
   signature immediately after the structural claim checks, and only *then* decides between the `amr` path and
   the attested audience path. A token whose signature does not verify now makes **zero** policy API calls,
   confirmed by a new test that tampers the payload after signing and counts the mocked calls.
6. **The cache had no key at all: one global slot, shared across every possible configuration.** A
   configuration change within the 5 minute window could have reused a decision made under the *previous*
   configuration. **Fixed:** the cache key now binds the account, application id, audience, team, and a one way
   hash of the credential (never the raw token) together; a different key never reads a different key's cached
   result. **Also added:** concurrent requests for the *same* key now share one in-flight check (coalesced)
   instead of each firing its own API calls; a failed refresh of an expired cache entry now correctly replaces
   the old successful result rather than leaving it in place (this was already correct by construction in round
   11's code, and now has an explicit test proving it, per the review's request).
7. **The emergency runbook and code comments claimed `wrangler secret put` needed no deployment.** Verified
   against Cloudflare's own documentation (section 24.2): this was wrong. Corrected everywhere it appeared.

### 24.2 The corrected fact: secrets are a deployment

Cloudflare's own documentation, read again specifically for this: **`wrangler secret put` and `wrangler secret
delete` each create a new Worker version and deploy it immediately to 100% of traffic** (the non-gradual,
default path this project uses; `wrangler versions secret put` exists for gradual rollouts, not used here).
[Deployment management](https://developers.cloudflare.com/workers/versions-and-deployments/deployment-management/).
This is the opposite of what round 11 claimed ("read fresh on every request with no redeploy"). Corrected in
`docs/admin-operations.md` (Emergency disablement), `docs/staging-setup.md`, and the comments in
`worker/app/wrangler.toml`. The practical conclusion does not change much: it is still one fast command, it is
still always the owner's own action, and clearing a secret is still the right emergency lever &mdash; but it is
now described accurately as a deployment, not as something lesser. Separately corrected, and important on its
own: nothing in this project ever claimed, and nothing should ever claim, that clearing `ADMIN_AUD_ATTESTED_MFA`
disables the independent, signed `amr` path; it only disables the attested audience path. The two are, and
remain, unconditionally independent of each other.

### 24.3 Updated free-tier CPU and request estimate

A cold check is now **three** outbound Cloudflare API calls (application, organization, policies), not two, plus
the same JWKS certificate fetch every admin request already needed. Still an architectural estimate, not a fresh
measurement, for the same reason as round 11 (no credential exists): each of the three calls is the same class
of cost as the already-measured JWKS fetch (`docs/05i-checkpoint-3.md`: 6.8 to 11.4 ms including one such call),
so a cold check is roughly on the order of three times that single-call cost, bounded by the same 5 second
timeout per call. **Concurrent requests for the same configuration now share one in-flight check**, so a burst
of simultaneous admin page loads does not multiply the cost. **Request count, revised: at most 3 extra
Cloudflare API requests per 5 minute window per isolate** while the admin dashboard is in active use (was
"at most 2"), still only on `/admin*` and `/api/admin*`, still not per player request.

### 24.4 Test results, exact counts

| Suite | Result |
|---|---|
| `tests/cloud/admin_tests.mjs` | **51 passed, 0 failed** (44 before this round, **+7 net new assertions**, covering 19 of the requested regression cases &mdash; several of the review's requested cases are grouped under one assertion that loops over multiple fixture variants, listed individually in section 24.5) |
| App worker suites, all 10 files | **485 passed, 0 failed** (478 before this round) |
| `tests/ci_guard_tests.js` | 26 passed, 0 failed |
| Node suites (16 files, unaffected) | 1,436 passed, 0 failed |
| `tests/e2e_cloud_admin.py` (targeted, the file this round's code touches indirectly) | 20 of 20 passed |
| Page tests (`run_all.py -j 4`, 98 files, the one complete regression run before this checkpoint) | **98 of 98 passed, 0 failed** |
| `tools/ops/secretscan.js` | 400 tracked files, 0 findings |

### 24.5 Regression cases added this round, mapped to the review's own list

- **Application ID/audience mismatch:** two cases, `wrongid` and `wrongaud`, each refused.
- **Application-level MFA disabled:** `app = 'disabled'`, refused.
- **Public destination/path overrides:** `nodest` (no destinations at all) and `partialdest` (covers `/admin`
  but not `/api/admin`), each refused. (Documented residual: a *separate*, sibling Access application covering
  an overlapping path is not detected by this check at all, section 24 preamble of `access.js`; this was judged
  out of the narrow, named scope and is stated as a residual risk, not silently assumed away.)
- **Mixed granting policies where one does not enforce MFA:** `policies = 'mixed'` (two Allow policies, one
  without MFA) refused; also `twoallow` (two Allow policies, both with MFA) refused on its own, since exactly one
  is the only supported shape.
- **Unknown policy decisions and incomplete policy lists:** `unknowndecision`, `nondecision` (no `decision`
  field at all, the shape an unresolved reusable policy reference would have), `incomplete` (pagination says
  more exist), `noresultinfo` (no pagination metadata at all) &mdash; four separate refused cases.
- **Missing or malformed security-critical MFA fields:** the existing `badshape` variants at the application,
  organization, and policy level, each its own case.
- **Cache configuration changes and concurrent requests:** a new case changes `ACCESS_APP_ID` between two calls
  within the cache window and confirms fresh API calls are made (never reusing the other configuration's cached
  result); a second new case fires two concurrent requests for the *same* configuration and confirms exactly one
  set of calls is made (coalesced), not two.
- **Expired successful cache followed by API failure:** a new case caches a success, lets it expire, forces the
  refresh attempt to fail, and confirms the result is refused, not left at the old success.
- **Invalid JWT signature producing zero policy API requests:** a new case tampers the payload after signing
  (adding an inert field so every other structural check still passes) and confirms the mocked Cloudflare API
  received zero calls.
- **Existing sessions losing attested administrative access after detected drift:** a new case authorizes a
  session normally, then disables the policy and lets the cache expire, and confirms the *same* session's very
  next request is refused.

### 24.6 Exact remaining owner actions, unchanged in substance from section 23.7

The sequence in section 23.7 still holds (create the narrow token, find and enter the two plain identifiers,
`wrangler secret put ACCESS_POLICY_CHECK_TOKEN`, confirm the policy in the dashboard, only then `wrangler secret
put ADMIN_AUD_ATTESTED_MFA`), with two additions now that the check is stricter:
- Confirm the admin application's Overview tab shows **exactly one** policy attached (decision Allow, MFA
  required) before setting `ADMIN_AUD_ATTESTED_MFA` &mdash; if there is a second policy of any kind, including a
  Bypass or Block rule left over from setup, the check will refuse until that is resolved, by design.
- Understand, before running it, that `wrangler secret put ADMIN_AUD_ATTESTED_MFA` (and
  `ACCESS_POLICY_CHECK_TOKEN`, and clearing either later) each create and deploy a new Worker version
  immediately (section 24.2); this is still the owner's own fast, single-command action, now described
  accurately.

### 24.7 Not done, named rather than skipped

- Still no real measurement of the drift check's Cloudflare-billed CPU or request cost (section 24.3 is an
  estimate); needs either the real credential or a hand-extended `cpu_bench.mjs`.
- The "sibling application on an overlapping path" risk (section 24.5) is named, not solved; solving it in
  general would mean listing every Access application on the account, which this review's own instruction to
  prefer a narrow, non-universal check argues against doing automatically.
- No independent review of *this* round's corrections has happened yet.

None of this is required for the rest of staging (the whole-site application, player sign-in, sync, or the
static placeholder); it only gates the owner's own admin dashboard specifically.

## 25. Final targeted adversarial review of the attested audience path (Dec 1 2026, thirteenth round)

**Scope: only whether the attested audience mechanism enforces its stated contract, against a second independent
review of `bd0936e`. No deployment, no credential, no live Cloudflare call, no Bungie call.
`ADMIN_AUD_ATTESTED_MFA` is still unset everywhere; the path is disabled by default exactly as before.**

The contract, stated precisely so it is not overclaimed: the attested audience path accepts a verified Access
token with no `amr` evidence only when Cloudflare's own configuration, read live, says that this one application
cannot mint a token without Independent MFA, within the approved one hour admin session, by no other route, and
the token was minted after that configuration last changed. **It is configuration evidence. It never proves that
an individual login completed MFA.** Only the signed `amr` path (unchanged) is evidence about the login itself.

### 25.1 Findings and dispositions

| # | Finding | Disposition |
|---|---|---|
| 1 | Destinations matched by `includes(host)` and `includes('/admin')` | **Confirmed, fixed.** Exactly two destinations, canonical uri (host lowercased, path exact) equal to `<APP_ORIGIN host>/admin` and `<host>/api/admin`; no wildcard, scheme, port, query, fragment, percent encoding, credentials, trailing slash, duplicate or third destination; `domain` must be one of the two. `APP_ORIGIN` must reduce to one https hostname (`adminHost`). The previous code accepted 17 of the 17 substring variants now tested. Coverage: the router serves exactly `/admin`, `/admin/`, `/admin/app.js`, `/admin/app.css` and `/api/admin/{overview,events,review}` (`adminapi.js`), all inside the two families; a public destination uri covers its subpaths (schema text on `overrides`) |
| 2 | Destination types and overrides not inspected | **Confirmed, fixed.** Only `type: "public"`; private, worker, preview_worker, all_workers, all_preview_workers, via_mcp_server_portal and unknown types refuse. `overrides` (schema: behavior `"public"`, "bypassing Access authentication") must be absent or empty. Any destination property other than `type`, `uri`, `overrides` refuses instead of being dropped. Also refused on the application: WARP authentication (application value, else the organization's, as documented), `options_preflight_bypass`, `skip_interstitial`, `use_clientless_isolation_app_launcher_url`, an `oauth_configuration` not explicitly disabled, `read_service_tokens_from_header` |
| 3 | MFA validation incomplete | **Confirmed, fixed; one defect worse than reported.** The code checked `amr_matching_enabled`, **a field that does not exist in Cloudflare's schema**: AMR matching was never detected. The real field is `amr_matching_session_duration`; it must be absent (`"0m"` means "check on every login", still on). The requirement is now anchored on documented semantics: the organization's "Apply global MFA settings by default" (`mfa_required_for_all_apps === true`), with at least one browser authenticator and an MFA session duration; `mfa_disabled` must be absent or exactly `false` at the application and the policy (documented: disabling at either skips MFA, and a policy cannot re-enable it); every `allowed_authenticators` list that is set is non-empty and holds only documented methods (`totp`, `biometrics`, `security_key`; the organization may also list the SSH-only `piv_key` / `ssh_fido2_key` beside a browser one). Anything of the wrong type refuses |
| 4 | Session durations not verified | **Confirmed, fixed.** Token lifetime: the application's `session_duration` is required (its documented default is 24h) and at most 1h; the policy's, if set (it wins), at most 1h. MFA session: **every** `mfa_config.session_duration` that is set, at organization, application or policy level, at most 1h, so the result does not depend on which level Cloudflare applies. Parsers accept only the documented formats (`2h45m`-style for tokens, minutes or hours for MFA) |
| 5 | Pagination checked only by numeric coercion | **Confirmed, fixed.** The request asks for `?page=1&per_page=50`. `result_info.page === 1`, `count === total_count === result.length` as real numbers (no coercion), `total_pages`, if present, `=== 1`, `per_page`, if present, at least the array length. The application's own embedded `policies` list, if present, must name the same single policy |
| 6 | Report said one policy of any kind; code allowed extra deny policies | **Confirmed, fixed in favor of the simplest shape.** Exactly one policy of any kind, decision `allow`. Also refused: `policy_resolution_account_id` (cross-account WARP identity) and `connection_rules` (infrastructure only) |
| 7 | Cache key missing `APP_ORIGIN` | **Confirmed, fixed.** The key is the rules version, account, application, audience, team, canonical admin host and a hash of the credential |
| 8 | Overlap, pre-existing sessions, identity alternatives, residual risk | **Analyzed (25.4); one real gap fixed:** a token minted before MFA was enforced. The decision now carries `notBefore`, the latest `updated_at` of application, policy and organization, and `verifyAccess` refuses a token whose `iat` is not after it. Missing or malformed `updated_at` refuses |
| 9 | Endpoint permissions and schemas | **Confirmed defect in the permission claim (25.2).** The organization read is not covered by "Access: Apps and Policies Read". Every field in code and fixtures is now from the published schema; the test fixture was rebuilt to that schema (UUID ids, string `aud`, `updated_at`, embedded `policies`, `total_pages`) |
| 10 | A simpler, stronger design | **Yes, explained in 25.5, not implemented** (an architectural change needs the owner's approval first) |

### 25.2 Evidence: Cloudflare's published API schema

Source: `cloudflare/api-schemas`, `openapi.json` on `main` (commit `329dea5`, read Dec 1 2026), the schema the API
reference is generated from. Field descriptions quoted there are Cloudflare's own. Permission groups are each
operation's `x-api-token-group`:

| Call | Response schema | Narrowest read groups |
|---|---|---|
| `GET /accounts/{a}/access/apps/{app_id}` | `access_app_response`, Self Hosted variant: `access_basic_app_response_props` (`id` uuid, `aud` **string**, `created_at`, `updated_at`) + `access_self_hosted_props` + embedded `policies` | "Access: Apps Read", "Access: Apps and Policies Read", "Individual Access App Read" |
| `GET /accounts/{a}/access/apps/{app_id}/policies` | collection of `access_app_policy_response` (`id`, `decision` enum allow / deny / non_identity / bypass, `mfa_config`, `session_duration`, `precedence`, `updated_at`...); query `page` (default 1), `per_page` (default 200, max 1000); `result_info` `page`, `per_page`, `count`, `total_count`, `total_pages`. "Returns both exclusively scoped and reusable policies used by the application" | "Access: Policies Read", "Access: Apps and Policies Read" |
| `GET /accounts/{a}/access/organizations` | `access_organizations`: `mfa_config` (`allowed_authenticators`, `amr_matching_session_duration`, `required_aaguids`, `session_duration`), `mfa_required_for_all_apps` (default false), `allow_authenticate_via_warp` (default false), `session_duration`, `updated_at` | "Access: Organizations Read", "Access: Organizations, Identity Providers, and Groups Read" (or the broad "Zero Trust Read") |

So the narrowest single token is **"Access: Apps and Policies Read" + "Access: Organizations Read"**, both read
only. The documentation now says so (`docs/staging-setup.md` step 3b item 9 and step 5, `worker/app/wrangler.toml`).
With the old single permission the organization call would have answered 403 and the path would always refuse:
safe, but not working.

Semantics from Cloudflare's documentation pages (read Dec 1 2026: Independent MFA, MFA requirements, Session
management): "Policy > Application > Organization" precedence for allowed authenticators and MFA session
duration, a level that is not set inherits the next higher one, "Disable MFA" at the application or a matching
policy skips Independent MFA and a policy cannot re-enable it, the MFA session "determines how long a successful
MFA authentication remains valid", the policy session duration "defaults to the application session duration",
"MFA session durations are only checked during the login flow and do not affect a user's existing session". Not
stated anywhere: whether MFA applies to Bypass or Service Auth, how WARP authentication interacts with MFA, how
"Respect global enforcement" is represented in the API, and whether `updated_at` moves on every MFA change. Each
of those is treated as refuse, or listed as live evidence (25.7).

### 25.3 The one supported configuration

`worker/app/src/access.js` `runDriftCheck`, in full in its header comment: application (id, string `aud`,
`self_hosted`, the two exact public destinations, no overrides, `domain`, session at most 1h, no other way in),
organization (global MFA by default, a browser authenticator, an MFA session at most 1h, AMR matching absent, WARP
not on unless the application says false), exactly one Allow policy (complete list, no cross-account resolution,
sessions at most 1h, MFA not disabled), and `notBefore`. Anything else refuses; nothing is resolved further.

### 25.4 Finding 8: what is an authorization bypass and what is edge only

The application's authorization boundary is the Worker's own verification of the token: RS256 signature from the
team's keys, issuer, `aud === ACCESS_AUD`, `type: app`, an allowed e-mail, issued within the hour. Access tags
every token with the audience of the application that minted it. That separates the cases:

- **Sibling Access applications on overlapping paths: edge only.** A more specific sibling (say `/admin/x`) with a
  weaker policy decides who reaches the Worker on that path, but its tokens carry the sibling's audience, which
  the Worker refuses. Result: a denial of service to the owner, never admin access. The same holds for a public
  override, a Bypass policy, OPTIONS bypass or a missing application: the request reaches the Worker with no
  admin-audience token and is refused. Not detected by the check (it reads one application), and it does not
  need to be for authorization. The destination rules in 25.1 are integrity checks on the admin application
  itself, not the security boundary.
- **What the attested path really rests on:** that every token minted *for this audience* required Independent
  MFA. Only this application's own configuration decides that, so that is what the check reads: its policy, its
  MFA levels, its token lifetime, and every documented alternative way to obtain a token for it.
- **Tokens issued before MFA was enforced: was a real gap, now closed at the application layer.** Cloudflare says
  MFA settings do not affect an existing session, so a token minted for this audience just before enforcement
  stayed valid until it expired (the Worker's one hour `iat` limit bounded it to an hour). Now any token issued
  before the latest `updated_at` of the application, its policy or the organization is refused. Residual: this
  relies on `updated_at` moving when those MFA settings change (a schema field, behavior not documented): a live
  acceptance item, and the runbook adds Revoke existing tokens after enabling.
- **Identity provider alternatives.** Independent MFA runs after any identity provider login, so the provider
  choice (`allowed_idps`, Email OTP) does not weaken it, and the Worker's own e-mail allow list still applies.
  The documented way an identity provider satisfies it instead, AMR matching, is refused. WARP authentication
  (undocumented interaction) is refused. Service Auth tokens carry no allowed e-mail and Service Auth policies are
  refused. Access as an OAuth server (beta, can register clients dynamically) is refused unless explicitly off.
- **Residual risks of configuration evidence**, even when every check passes: a Cloudflare defect or an
  undocumented route that mints tokens without MFA would not be visible; a change is noticed only within the 5
  minute cache window per isolate; the check trusts Cloudflare's API answer (the same trust root as the signing
  keys); a stolen token stays usable for up to an hour (true of the `amr` path too); the Worker holds a standing
  read credential for Access configuration.

### 25.5 Finding 10: a simpler design that is stronger

**Proposal, not implemented.** Keep Cloudflare Access in front of `/admin*` and `/api/admin*` as the edge layer,
and make the second factor the Worker's own: a WebAuthn (passkey) step-up for the admin routes. The owner
registers one platform authenticator (Windows Hello) or security key once; each admin session needs a fresh
assertion over a server challenge, verified in the Worker with WebCrypto (ES256), recorded on the session with
the existing 15 minute freshness rule.

Why it is stronger: it is evidence that **this login** completed a second factor, verified cryptographically in
our own code, which the attested path can never be. It removes the Cloudflare API token, the configuration
evaluator, the cache window, the dependence on `updated_at`, and the dependence on Cloudflare's open `amr` gap.
Cost: a registration ceremony, challenge storage (D1, already present), CBOR / COSE parsing for one key type,
and a recovery path (a second registered key, or the owner's own redeploy). Free: no new service. The signed
`amr` path stays as it is. Recommendation: owner decision on whether to replace the attested audience path with
this before the admin dashboard is enabled on staging; until then the attested path stays disabled.

### 25.6 Tests

`tests/cloud/admin_tests.mjs` section 6 rebuilt on a schema-faithful mock (every body follows 25.2), section 7
new: one group per finding, every unsafe variant refused, plus safe variants that must still be accepted so a
refusal cannot come from refusing everything. Each group counted as one check:

| Group | Unsafe variants refused | Safe variants accepted |
|---|---|---|
| Binding and earlier drift (rebuilt) | 23 | |
| F1 destinations | 17 | 3, plus `adminHost` (8 bad origins) |
| F2 types, overrides, other ways in | 19 | 3 |
| F3 MFA requirement | 18 | 4 |
| F4 sessions | 15 | 4, plus both duration parsers |
| F5 pagination | 14 | 2 |
| F6 one policy | 4 | |
| F7 cache key | APP_ORIGIN, team, credential each checked afresh | |
| F8 older tokens | 6 | a token after the change accepted |

The same suite run against the previous `access.js` (`bd0936e`): **79 of the new unsafe variants were accepted**:
F1 16 of 17, F2 14 of 19, F3 13 of 18, F4 15 of 15, F5 10 of 14, F6 3 of 4, F8 6 of 6, an array `aud`, and an
`http:` APP_ORIGIN. The original signed `amr` path is unchanged and tested (accepted with the
flag off and no Cloudflare call, never relabelled); the flag still needs the literal `"true"`.

Results, one complete run after the final code change (Dec 1 2026):

| Suite | Result |
|---|---|
| `tests/cloud/admin_tests.mjs` | **73 passed, 0 failed** (51 before this round; sections 6 and 7) |
| App worker suites, all 10 files | **506 passed, 1 failed** in the full run: the failure was in `sync_tests.mjs` (68 passed, 1 failed), which passed 69 of 69 rerun alone. **Unresolved, section 26.1**; the full run is not green |
| Node suites (16 files) | 1,410 passed, 0 failed |
| `tests/ci_guard_tests.js` | 26 passed, 0 failed |
| `tools/ops/secretscan.js` | 400 tracked files, 0 findings |

The `sync_tests.mjs` failure is unresolved and unattributed (section 26.1): only its summary line was captured,
and a passing rerun is not a diagnosis. Page tests and `tests/e2e_cloud_admin.py` were not rerun (no page, script or UI changed).

### 25.7 Live acceptance prerequisites and the exact read-only evidence needed

Nothing below has been done; each is an owner action, in order, at the staging approval gate:

1. Configure the admin application and organization exactly as `docs/staging-setup.md` step 3b now reads (global
   MFA by default, MFA sessions and the application session at most 1 hour, AMR matching off, one Allow policy,
   two exact public destinations, the whole-site application's MFA tab on Disable MFA if it should stay OTP only).
2. Create the token with exactly "Access: Apps and Policies Read" and "Access: Organizations Read".
3. **Read-only evidence, before `ADMIN_AUD_ATTESTED_MFA` is ever set:** the three GETs this check makes,
   `GET /accounts/{a}/access/apps/{id}`, `.../apps/{id}/policies?page=1&per_page=50`,
   `.../access/organizations`, with that token, their JSON pasted with ids, e-mails and the auth domain
   redacted. They settle what documentation does not:
   - the application's `destinations` items (keys, uri case and form for a public hostname with a path), `domain`,
     `session_duration` format (`1h` or `1h0m0s`, both parse), and `mfa_config` in "Respect global enforcement"
     (absent, `null`, or an object; the check accepts absent or `null`, an object with `mfa_disabled: false`, and
     refuses anything else) and in "Custom";
   - the organization's `mfa_required_for_all_apps`, `mfa_config` keys, and whether `amr_matching_session_duration`
     is **absent** with "Use identity provider MFA" off (if it is present as `""` or `"0m"`, the check refuses by
     design and the rule must be revised from that evidence, never guessed);
   - `result_info` keys and number types; the policy's `mfa_config` and `session_duration` when not customized;
     `updated_at` on all three.
   - Then one dashboard edit of an MFA setting on the policy (and reverting it), and the three GETs again, to
     confirm `updated_at` moves (the basis of 25.4's pre-enforcement rule).
4. Enter the two plain ids and the token secret; deploy for the real check (a separate approval).
5. Acceptance, on staging, with the flag set: a fresh TOTP login is accepted with "Cloudflare policy" shown; a
   token from before setting the flag is refused; turning MFA off on the policy, or the session to 24h, or adding a
   second policy, is refused within 5 minutes; reverting needs a new login. Then Revoke existing tokens.

### 25.8 Not done, named

- No live Cloudflare evidence (25.7 item 3); the rules are from the published schema and documentation only.
- The WebAuthn design (25.5) is a proposal awaiting the owner.
- No independent review of this round yet. Page tests (`run_all.py`) were not rerun: this round changes no page,
  no browser file and nothing the page tests load; the worker and node suites were.

## 26. Open item: intermittent `sync_tests.mjs` failure; WebAuthn proposal (Dec 1 2026, fourteenth round)

### 26.1 Unresolved: one `sync_tests.mjs` failure in the round 13 full run

**The round 13 full local regression run was not completely green.** In the one complete run after the final code
change (section 25.6), `tests/cloud/sync_tests.mjs` reported **68 passed, 1 failed**. Rerun alone it reported 69
passed, 0 failed. What is known and what is not:

- Which check failed: **unknown.** The run captured only each suite's summary line, so the failing check's name
  and message were not recorded.
- Cause: **unknown.** Round 13 changed only `worker/app/src/access.js`, `tests/cloud/admin_tests.mjs` and
  documentation; `sync_tests.mjs` does not use the admin gate or `access.js`. That makes the change an unlikely
  cause, but it does not establish one: timing (the suite ran right after other miniflare suites on a busy
  machine), shared local state, or a real intermittent defect in sync are all still possible.
- Status: **open, not dismissed, not attributed.** The rerun passing is the project's retry rule (section
  "Testing" of `CLAUDE.md`: a failure retried once alone), not a diagnosis. CI on GitHub runs the same suites;
  its result for `312d723` is the reviewer's, not re-checked here.
- To diagnose (not done, costs repeated full runs): run `node tests/cloud/sync_tests.mjs` in a loop, alone and
  after the other cloud suites, capturing complete output (every `FAIL` line), until it fails or a bound such as
  20 runs passes; then decide from the failing check's own message.
- **Diagnosed in section 27.3** (a rate limit window boundary inside a test loop; test timing fixed, no assertion
  weakened).

### 26.2 WebAuthn step-up: design proposal

At the owner's request, an implementation-ready design for replacing the attested audience path with a Worker
verified WebAuthn step-up is in `docs/05i-webauthn-design.md`. Proposal only: no code, migration, credential or
deployment. `ADMIN_AUD_ATTESTED_MFA` stays unset; PR #79 stays a draft.

## 27. WebAuthn step-up implemented; attested audience path retired (Dec 1 2026, fifteenth round)

**Owner decision (Dec 1 2026), superseding any earlier decision or statement against WebAuthn in the admin path:**
application-level passkeys in addition to Cloudflare Independent MFA (Google Authenticator at the edge). Phone
passkeys and FIDO2 security keys such as a YubiKey; Windows Hello compatible but never required. Synced and device
bound credentials both allowed. At least two authenticators. The attested audience path retired in the same change;
its Cloudflare API token is not created. Separate-origin administration deferred to future hardening.

**Local implementation and mocked tests only.** No deployment, no real database migration, no enrollment or recovery
code set, no Cloudflare or Bungie credential provisioned. PR #79 stays a draft. `ADMIN_AUD_ATTESTED_MFA` stays unset
(and now does nothing). The as-built design is `docs/05i-webauthn-design.md`.

### 27.1 Verified before starting

PR #79 head and this worktree were both `f1fb0eb74bb0291b75d7a315520a2caa44510f6c`, working tree clean.

### 27.2 Requirements and dispositions

| Requirement | Disposition |
|---|---|
| Keep Access, Independent MFA, signed token checks, owner allow list, 15 minute freshness | Kept, in that order (`admin.js`); the token check now also requires a nonempty subject |
| Passkey step-up for protected admin data and actions, no `amr` or attestation bypass | Done: `webauthn_required` on every route but the 7 enumerated exemptions; tested with `amr: mfa/hwk` and `ADMIN_AUD_ATTESTED_MFA=true` |
| Pinned SimpleWebAuthn after checking dependencies and advisories | 14.1.0 exact; 3 published advisories all fixed before it and all about attestation certificates, which this app never parses (`none` only); `npm audit --omit=dev` 0 |
| No custom cryptography | None in the Worker; the browser code only converts JSON and binary fields; the test authenticator (tests only) signs with `node:crypto` |
| UP and UV explicit; RP ID, origin, challenge, ownership, algorithms | Done (design section 3) |
| Refuse iframe ceremonies, malformed client data, unexpected top origin, without blocking cross-device phone passkeys | Done in our own code before the library (14.1.0 accepts `crossOrigin: true` without `topOrigin`); the hybrid flow keeps `crossOrigin: false` |
| Short-lived, single-use, atomically consumed challenges bound to owner, session, Access identity, purpose, RP ID | Done; consumed **before** the origin and signature checks (a gap found while testing: a refused wrong-origin response used to leave its challenge usable) |
| Nonempty Access subject | Done (`access_required`) |
| Replay, stale responses, unauthorized credentials | One-time challenges, 120 s life, compare-and-swap counter, ownership and RP ID in every credential query |
| Synced, backup eligible, backed up states | BE and BS stored separately, BS refreshed per use, three labels |
| Enrollment: out-of-band, single-use, short-lived, bound, atomic | `ADMIN_WA_ENROLL_CODE` (`wa1.<e/r>.<Bungie id>.<RP ID>.<expiry>.<random>`), at most an hour ahead, attached to the challenge, spent in the same batch as the credential |
| Ordinary session not enough | Tested: player, stolen owner session without a code, stepped-up session without a code: refused |
| Destructive recovery needs confirmation; failed recovery revokes nothing | Typed `REVOKE ALL PASSKEYS`; verification happens before the one batch that revokes and enrolls; tested |
| Concurrent removal never removes the last passkey | One conditional statement; tested with two concurrent removals |
| Codes never in logs, URLs, analytics or browser storage | POST body only, field emptied, never audited; checked in the browser test |
| Enrollment-time XSS stated honestly | Design section 7: the code limits enrollment to owner-chosen moments and one use; it does not protect an enrollment from script already running in that page |
| Races between authentication, enrollment, revocation, recovery and counters | Conditional statements with row counts checked (step-up write requires an active credential; tested by revoking at the exact moment between verification and write) |
| Revoked credential cannot step up | Tested (unknown after removal and after recovery; revocation mid-verification) |
| Session lifecycle | Step-up on the session row: ends with logout, logout everywhere, device revocation, expiry, a new sign-in, an account switch, a different Access identity; tested |
| Restore cannot revive revoked passkeys, spent codes or step-ups | `post-restore.sql` revokes all passkeys, clears challenges, records the restore; codes that could predate it are refused; sessions were already deleted; tested; procedure updated (`docs/disaster-recovery.md`) |
| Route exceptions enumerated, other checks kept | `STEPUP_EXEMPT` (7 exact method and path pairs); CSRF, origin, rate limits unchanged for them |
| Player functionality unchanged | Player paths untouched; tested (session, profile, no passkey rows); full player suites below |
| Free tier: measure bundle, CPU, startup, D1; workerd ES256/RS256; dynamic import | Section 27.4 |

### 27.3 The intermittent `sync_tests.mjs` failure (section 26.1): diagnosed

- **Reruns, full output kept** (`docs/evidence/05i-sync-tests-reruns.txt`, unedited): 12 runs alone and 6 runs beside
  two other miniflare suites, before any fix: **18 of 18 passed, 69 of 69 each.** Not reproduced by repetition.
- **Cause found by inspection and then reproduced on purpose** (`tests/cloud/sync_window_repro.mjs`): section 8 of the
  suite sends 61 pushes and expects the 61st to be rate limited. The limit counts in fixed 60 second windows of the
  clock (`limits.js`), and the test clock follows real time. If a window boundary falls inside the loop, the count
  restarts and the 61st push answers **413 `too_large`** (its oversized body is read) instead of 429: exactly one
  failing check, the 68-of-69 signature seen in round 13. Started 0.5 s before a boundary: 413, reproduced. Started just
  after one: 429.
- What is not proven: the round 13 run kept only the summary line, so it cannot be shown that this check, and not
  another, was the one that failed then. It is the only assertion in the suite that depends on where real time falls in
  a window, and its failure has the observed shape.
- **Fix: test timing only, no assertion weakened.** The loop now starts at the beginning of a window (the same line
  `auth_tests.mjs` already used for its sign-in limit). Applied to every loop that counts toward a fixed window:
  `sync_tests.mjs` section 8, `api_tests.mjs` 1b (301 reads), `admin_tests.mjs` section 5, `webauthn_tests.mjs`
  section 10. The application's fixed window behavior is intended and unchanged.

### 27.4 Measurements

Summarized; full tables in `docs/05i-webauthn-design.md` section 11. All local, none billed.

- Wrangler bundle: 143.88 KiB (41.62 gzip) before, 1004.57 KiB (187.09 gzip) after; Free limit 3 MB compressed.
- Dynamic import: does defer evaluation under Wrangler (lazy `__esm` blocks); startup in Node V8 6.2 ms before, 13.6 ms
  as built, 20.7 ms with a static import.
- Library alone: 0.16 to 0.21 ms CPU per authentication verify (ES256, RS256).
- Whole requests in workerd (isolate busy time): passkey options 6.99 ms, step-up verify 14.89 ms (ES256) and 13.04 ms
  (RS256), admin overview 3.24 ms. Dominated by local D1 binding overhead (9 statements in verify), not WebAuthn.
  **The 8 ms p99 target is unverified for the verify route until staging** (as for sign-in and sync push, which also
  measure above 10 ms locally).
- D1: one extra indexed read per protected admin request; 15 statements per step-up; player paths unchanged.
- workerd compatibility: ES256 and RS256 registration and authentication verified inside Miniflare.

### 27.5 Tests

Targeted during implementation (final code):

| Suite | Result |
|---|---|
| `tests/cloud/webauthn_tests.mjs` (new) | 70 passed, 0 failed |
| `tests/cloud/webauthn_workerd_tests.mjs` (new, ES256 and RS256 in workerd) | 6 passed, 0 failed |
| `tests/cloud/admin_tests.mjs` (sections 6 and 7 of round 13 removed with the retired path) | 36 passed, 0 failed |
| `tests/cloud/api_tests.mjs` | 90 passed, 0 failed |
| `tests/cloud/sync_tests.mjs` | 69 passed, 0 failed |
| `tests/cloud/restore_tests.mjs` / `schema_tests.mjs` | 12 / 12 passed, 0 failed |
| `tests/e2e_cloud_admin.py` (Chromium, bundled worker in workerd, virtual USB security key) | errors [] |

**One complete regression run after the final code change** (`python tests/run_all.py -j 4`, Dec 1 2026, with
`PYTHONUTF8=1`): **98 of 98 passed, 0 failed, none retried.** It includes every cloud suite above through
`e2e_cloud_unit.py`, `e2e_cloud_refresh.py`, `e2e_cloud_robust.py`, `e2e_cloud_app.py` (player authentication, cloud
sync and the DIM migration paths), and all page and node suites. `tests/ci_guard_tests.js` 26 passed;
`tools/ops/secretscan.js` 409 tracked files, 0 findings.

The run history, stated fully: a first attempt was aborted by the test runner itself (its parent process decoded the
tests' UTF-8 output with the Windows cp1252 code page; 10 tests had passed, none failed); the second completed with
**96 of 98**: `e2e_intel.py` and `e2e_ops.py` failed because their shared helper `tests/admin_view.py` still expected
the pre-passkey dashboard (7 sections, no passkey routes). The helper was updated (a stepped-up status answer and the
eighth section), both passed alone, and the third, complete run above is the result of record.

### 27.6 Residual risks

- Same-origin script during a live step-up can read the dashboard and mark a review item handled; during an
  enrollment it can read the typed code or swap the registration. Separate admin origin deferred (owner decision).
- Synced passkeys extend trust to the phone's cloud account (Apple, Google); allowed by owner decision and labelled.
- No third-party audit of the WebAuthn library; 25 new packages in the Worker bundle (pinned, audited by `npm audit`
  and dependency review in CI).
- Cloudflare-billed CPU not measured; local numbers only (27.4).
- The browser side relies on `PublicKeyCredential` JSON helpers where present and a plain conversion elsewhere; real
  phones and a real YubiKey are untested until live acceptance.
- Recovery and every enrollment depend on the owner's Cloudflare account (`wrangler secret put`); its compromise is
  out of scope, as before.

### 27.7 Remaining owner actions (none taken here)

1. Independent implementation review of this round.
2. Staging deployment approval (the Worker with D1 migration `0003_admin_webauthn.sql`, a separate approval).
3. On staging: Access admin application as `docs/staging-setup.md` step 3b; then "Admin passkeys" in section 5: a
   code, the first passkey (phone or YubiKey), a step-up, a second authenticator with a second code, delete the code.
4. Live acceptance: `docs/05i-webauthn-design.md` section 14.
5. Never create the retired Cloudflare policy API token; confirm `wrangler secret list --env staging` shows neither
   `ADMIN_AUD_ATTESTED_MFA` nor `ACCESS_POLICY_CHECK_TOKEN`.

## 28. Concurrency correction after independent review; CodeQL finding (Dec 1 2026, sixteenth round)

An independent review of `b13494a` confirmed the approved architecture and asked for four narrowly scoped
concurrency corrections before staging approval; GitHub code scanning (CodeQL) reported one High finding in a test
utility. Both are corrected in one commit. The architecture is unchanged; no new mechanism.

| Item | Correction |
|---|---|
| 1. An in-flight authentication must not write a step-up after End passkey sessions | A persisted per-owner generation (`admin_wa_users.gen`), recorded on each challenge, bumped by End passkey sessions (in the same batch that clears step-ups), recovery, an account switch and `post-restore.sql`. The step-up write requires it unchanged |
| 2. Re-validate at the final write, not from request-start state | Every final write carries, in the same statement: session exists, within idle and absolute limits, fresh; credential active; recent step-up where required (same Access identity, RP ID, active credential); generation unchanged; enrollment code spent only together with the credential it authorizes. Zero rows = `stale_authorization`, nothing changed |
| 3. Removal and recovery cannot complete on stale authorization | Removal revokes only while the session's step-up and the generation still hold and at least two passkeys are active; recovery's revocations, step-up clearing and generation bump all depend on its new credential being inserted under a live, fresh session. A removal racing a recovery is refused and only the recovered passkey remains |
| 4. Tests with actual local D1 behavior | `webauthn_tests.mjs` section 12: 17 checks, each forcing the competing change at a seam right before the final write (`deps.hook('wa_write')`) and then reading D1. Run against the previous code (`b13494a`), 11 of them fail before the run stops; two of those fail by ordering alone, with no seam (a check whose challenge predates End passkey sessions; a removal confirmed after it): the defect the review described |
| CodeQL `js/incomplete-url-substring-sanitization`, `tests/cloud/wa_d1_count.mjs:10` | The mocked fetch now routes by strict URL parsing (`accessTarget` in `tests/cloud/access.mjs`: https only, exact team host, exact `/cdn-cgi/access/certs` path, no port, credentials, query or fragment; malformed URLs refused). The same pattern in `webauthn_tests.mjs` and the prefix checks in `admin_tests.mjs` use it too. Not dismissed or suppressed; tested with lookalike hosts, a host inside a query string, ports and malformed input |

`0003_admin_webauthn.sql` was changed in place (a `gen` column on `admin_wa_users` and on `admin_wa_challenges`):
it has been applied to no real database, only to local test databases built fresh each run.

The local CPU of the step-up verify request (section 27.4) stays a **staging acceptance item**: Cloudflare-billed CPU
is unmeasured; no redesign, no paid infrastructure.

Results (Dec 1 2026, final code): `webauthn_tests.mjs` **87 passed, 0 failed** (70 before, +17 race checks);
`webauthn_workerd_tests.mjs` 6, `admin_tests.mjs` 36, `api_tests.mjs` 90, `restore_tests.mjs` 12, `schema_tests.mjs` 12,
all 0 failed; `e2e_cloud_admin.py` errors []. **Final regression gate** (`python tests/run_all.py -j 4`, with
`PYTHONUTF8=1`): **98 of 98 passed, 0 failed, none retried**; `tests/ci_guard_tests.js` 26 passed;
`tools/ops/secretscan.js` 410 tracked files, 0 findings. The `sync_tests.mjs` timing correction and its evidence
(section 27.3, `docs/evidence/05i-sync-tests-reruns.txt`) are unchanged and passed in the gate.

## 29. Authorization predicate closure after a second independent review (Dec 1 2026, seventeenth round)

A second independent review of `1bdd957` found two remaining inconsistencies in `worker/app/src/webauthn.js`, both at
final writes. Both are corrected; the architecture is unchanged, no new mechanism.

1. **The registration/recovery write checked `SESSION_LIVE` but not the generation.** A stale enrollment or
   recovery authorization (one invalidated after its challenge was minted by End passkey sessions, a recovery, an
   account switch or a restore) could still complete, because `SESSION_LIVE` alone says nothing about whether the
   owner's generation has moved on. **Fixed:** the registration INSERT now also requires `GEN_SAME` and, separately,
   that the enrollment code is still inside its own validity window at the moment of the write (`:now < :exp`,
   bound from the code's own expiry, not only the earlier JS-level `liveCode()` check). **First enrollment
   correctly handled:** `userHandle()` (which creates the owner's `admin_wa_users` row) now runs before the
   challenge is minted, so a brand new owner's very first challenge records the row's real generation, never the
   `-1` placeholder that would otherwise never match once the row exists. Recovery, which may run with zero prior
   passkeys, is unaffected by this change: it has never depended on an existing credential.
2. **`removeWith` re-checked `SESSION_STEPPED` and `GEN_SAME` but not the specific credential that signed the
   removal's own confirmation.** Any active passkey, not only the session's current step-up credential, may confirm
   a removal; `SESSION_STEPPED` only re-reads the session's stored `wa_cred`. If the actual signing credential is
   revoked between its signature check in `assert()` and the final write, `SESSION_STEPPED` alone would not notice
   when the session's own step-up credential is a different, untouched passkey. **Fixed:** `assert()` now passes
   the signing credential's id into `removeWith`, which adds `SIGNER_ACTIVE` (that exact credential, still
   unrevoked) to the same statement.

### Tests

Five new checks in `webauthn_tests.mjs` section 12 (R9–R12, 92 total, was 87): a brand new owner's first enrollment
still succeeds; an account switch racing that first enrollment is refused (nothing stored); recovery as the very
first action still works; a code that expires between the ceremony and the write is refused there and left unspent;
a removal signed by a third, distinct passkey is refused once that specific signer is revoked, even though the
session's own step-up credential is untouched.

Run against the previous code (`1bdd957`): the three exploit-shaped checks fail (account-switch race on first
enrollment, code expiry at the write, the third-signer removal race); the two plain regression checks (first
enrollment itself, recovery as a first action) already passed, as expected, since the previous code never checked
the generation at all. Restored and confirmed no diff before continuing.

One pre-existing test ("two concurrent removals of the last two passkeys") depends on real local D1 I/O timing for
which of two specific guards catches the losing request; its assertion now accepts either `403` or `409` for the
loser while still requiring exactly one success and exactly one credential remaining — re-run 5 times with no
failure.

Targeted: `webauthn_tests.mjs` **92 passed, 0 failed** (87 before, +5), rerun 5 times with no failure;
`webauthn_workerd_tests.mjs` 6, `admin_tests.mjs` 36, `api_tests.mjs` 90, `sync_tests.mjs` 69, `restore_tests.mjs` 12,
`schema_tests.mjs` 12, all 0 failed; `e2e_cloud_admin.py` errors []. **Final regression gate**
(`python tests/run_all.py -j 4`, `PYTHONUTF8=1`): **98 of 98 passed, 0 failed, none retried**;
`tests/ci_guard_tests.js` 26 passed; `tools/ops/secretscan.js` 410 tracked files, 0 findings.

Cloudflare-billed CPU for the passkey verify request remains an unmeasured staging acceptance item (section 27.4);
no redesign, no paid infrastructure introduced here.

## 30. Staging deployment and operational acceptance, in progress (Dec 1 2026, approved GO for staging)

Owner approval: "GO for staging only" on the commit all four GitHub workflows passed
(`1a34bb5f65463e148f8844518b066aff4c86fbfd`). Record of what was actually done, each step read-only or verified
before the next, every mutating step the owner's own typed secret or an explicit `--dry-run`-free command run
with that approval in hand:

- **Preflight:** PR head and working tree confirmed clean against the approved commit. Migration history read
  (`wrangler d1 migrations list --remote`): `0001`/`0002` already applied, `0003_admin_webauthn.sql` pending.
  Real D1 confirmed empty (0 rows, every table). Rollback point recorded (`wrangler d1 export --remote`, schema
  only, kept outside the repository). Both real Cloudflare Access applications confirmed still live and gating
  `/` and `/admin` (read-only redirect check, no credentials entered).
- **Migration and deployment:** `0003_admin_webauthn.sql` applied to the real `d2rc-staging` database; schema
  verified after (5 new `admin_wa_*` tables, 4 new `wa_*` columns on `sessions`). Site assets built
  (`build-site.mjs`) and the worker deployed (`wrangler deploy --env staging`); Access re-verified still gating
  both paths after the deploy. One doc correction found and fixed along the way: `staging-setup.md` wrongly
  claimed `TOKEN_KEY_CURRENT` was already a plain variable; it never was, and without it every route fails closed.
- **Runtime secrets (owner typed every value; never seen in chat):** the 7 core secrets
  (`BUNGIE_CLIENT_ID`/`_SECRET`, `BUNGIE_API_KEY`, `TOKEN_KEY_CURRENT`, `TOKEN_KEY_V1`, `HASH_KEY`,
  `SIGNIN_ALLOW_BNET_IDS`), verified by name only (`wrangler secret list`) after each batch, never by value.
- **Bungie sign-in validated:** the owner signed in through Access (Google Authenticator) and Bungie OAuth in
  their own browser. Verified read-only in D1, no tokens selected: exactly 1 session and 1 grant (`status:
  active`), both the same account, matching Bungie id; nothing else in any other table (`sync_owners`,
  `game_changes`, `records`, `admin_wa_*` all 0); one `signin`/`ok` audit event, actor shown only as a keyed hash.
- **Incident: `HASH_KEY` exposed in a terminal screenshot.** Checked every use of `HASH_KEY` in the codebase
  before responding (`audit.js actorOf`, `auth.js ipKey` only — never session hashing, which is unkeyed SHA-256,
  and never token encryption, which is `TOKEN_KEY_*`, not reported exposed). Blast radius: the admin dashboard's
  keyed audit-actor hash (a privacy/correlation risk if also combined with dashboard access) and the login/callback
  rate-limit bucketing; no session or token impact, so the existing session did not need revoking. Owner rotated
  it (`wrangler secret put HASH_KEY --env staging`, a fresh random value, typed only at Wrangler's own prompt) and
  was advised to delete the screenshot itself (rotation doesn't erase an already-saved image).
- **Admin secrets:** `ADMIN_BNET_IDS`, `ADMIN_ACCESS_EMAILS`, `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` set; all 11 secret
  names verified present afterward, nothing extra.
- **Then:** opening `/admin/` after Access surfaced the JavaScript defect recorded next (section 31).

## 31. Staging acceptance: admin dashboard JavaScript runtime failure, found and fixed (Dec 1 2026, eighteenth round)

During staging acceptance (round 30's secrets configured, Access passed), `/admin/` loaded "Command Operations" but
stayed on "Checking access / Loading" forever. The browser console showed `Uncaught ReferenceError: __name is not
defined`, at `client (app.js:4:29)`.

### 30.1 Root cause, confirmed against the real deployment artifact

`worker/app/src/adminpage.js` ships `client.toString()` to the browser as `/admin/app.js`'s entire content — the
file's own header already says this must "not use anything outside itself," since nothing else accompanies it.
Wrangler's own esbuild bundler keeps function names through bundling **by default** (`keep_names`, undocumented
in `wrangler.toml` until this round, default `true`): it rewrites every named helper inside `client()`'s body into
a call to a helper esbuild defines once, *outside* `client`, elsewhere in the bundle. `client.toString()` reflects
that rewritten body verbatim — the calls, never the outer definition — so the extracted script throws the moment
it runs standalone in the browser.

Reproduced directly against `npx wrangler deploy --dry-run --env staging`'s real output (never the test suites'
own, separately-configured esbuild bundle, which had never enabled this): `client()`'s serialized body contained
44 calls to a helper named `__name`, defined once at the top of the 1 MB bundle, 1093 times in total, with no
trace of that definition inside the extracted text.

**Tried and found unreliable:** patching `client()` from the inside, by declaring a local `__name`. Confirmed
against two more real dry-run bundles: naming a local declaration `__name` makes esbuild's own collision
avoidance rename *that* declaration instead (to `__name2`), leaving the 44 pre-existing calls pointing at the
still-absent outer helper; and even a bare, non-declaring reference to the name (`globalThis.__name`, `typeof
__name`) is enough to make esbuild rename its *own* outer helper (again to `__name2`, again absent once
extracted) throughout the entire bundle. Any source text that so much as mentions the token `__name` perturbs
esbuild's renamer in a way that cannot be pinned down from inside the same compilation unit — this is not a
fixable-from-within hazard.

### 30.2 The fix

`worker/app/wrangler.toml`: `keep_names = false` (a real, documented Wrangler config field, confirmed in its own
source: `config.keep_names ?? true`). Re-verified against a fourth real dry-run bundle: zero `__name` occurrences
anywhere in the 1 MB output; `client()`'s body is exactly its original, unmodified source text. Nothing in this
codebase reads a function's `.name` at runtime for anything but display (confirmed: no `__name`-shaped identifier
appears anywhere in `worker/app/src` except the bundler's own injected calls), so disabling it costs nothing.

`adminpage.js` itself needed no code change: its header now records the hazard and points at the `wrangler.toml`
setting, so a future edit never reintroduces it without re-checking against a real dry-run bundle first.

### 30.3 Regression coverage against the actual deployment build

`tests/cloud/server.mjs`'s `bundle()` (used by `admin_tests.mjs`, `webauthn_workerd_tests.mjs`,
`e2e_cloud_admin.py`) now reads `keep_names` from `wrangler.toml` itself and passes it to its own esbuild call,
rather than relying on esbuild's own, different-from-Wrangler's JS-API default — so this test bundle tracks the
real deployment's configuration, and a future flip of that one line is caught here too, not only by a real
`wrangler deploy --dry-run` nobody runs on every change.

New: `tests/cloud/admin_script_isolation_tests.mjs`. Bundles `adminpage.js` alone the same way Wrangler would (same
`keep_names` source), then actually **runs** the extracted script in a fresh `vm` context with nothing but a
deliberately minimal set of browser-shaped stubs — no outer scope at all. Two sections: the real configuration
runs with no error; a second, explicit case forces `keepNames: true` and confirms the *exact* reported failure
(`ReferenceError`, message containing `__name`) reproduces on demand, proving this is a verified, real bundler
behavior and that `keep_names = false` is the only thing preventing it going forward, not a guess validated only
once. Registered in `tests/e2e_cloud_unit.py`'s suite list.

### 30.4 Verification

- `admin_script_isolation_tests.mjs`: 4 passed, 0 failed.
- `tests/e2e_cloud_admin.py` (real Chromium, the real bundled worker in workerd): passed in full, including the
  exact screen this bug blocked — "Set up your first passkey" renders and a virtual security key enrolls
  successfully through it.
- Targeted: `admin_tests.mjs` 36, `webauthn_tests.mjs` 92, `webauthn_workerd_tests.mjs` 6, `api_tests.mjs` 90,
  `sync_tests.mjs` 69, `restore_tests.mjs` / `schema_tests.mjs` 12 / 12 — all 0 failed.

| Suite | Result |
|---|---|
| `tests/cloud/admin_script_isolation_tests.mjs` (new) | 4 passed, 0 failed |
| `tests/e2e_cloud_admin.py` (real Chromium, real bundled worker in workerd) | errors [] |
| `tests/cloud/admin_tests.mjs` | 36 passed, 0 failed |
| `tests/cloud/webauthn_tests.mjs` | 92 passed, 0 failed |
| `tests/cloud/webauthn_workerd_tests.mjs` | 6 passed, 0 failed |
| `tests/cloud/api_tests.mjs` | 90 passed, 0 failed |
| `tests/cloud/sync_tests.mjs` | 69 passed, 0 failed |
| `tests/cloud/restore_tests.mjs` / `schema_tests.mjs` | 12 / 12 passed, 0 failed |
| **Full regression gate** (`python tests/run_all.py -j 4`) | **98 of 98 passed, 0 failed, none retried** |
| `tests/ci_guard_tests.js` | 26 passed, 0 failed |
| `tools/ops/secretscan.js` | 411 tracked files, 0 findings |

### 30.5 Separate acceptance observations (not defects)

Two things seen during this round's acceptance before the JavaScript error, recorded as expected behavior, not
bugs:

- **`fresh_signin_required` on direct navigation to `/admin/`**: the owner's Bungie sign-in was older than the 15
  minute freshness window `admin.js` requires for every admin route (`requireAdmin`, unchanged since checkpoint
  3). Resolved exactly as designed: signing in to Bungie again.
- **A `cross_site` refusal (403)** is `app.js`'s `sameOrigin()` check (`Sec-Fetch-Site` must be `same-origin` or
  `none` for a GET): it refuses a request whose `Sec-Fetch-Site` header reads `cross-site`, which happens when the
  browser treats the navigation as coming from a different origin (for example, a link followed from another
  page or app, rather than a typed address or a bookmark). This is the existing, intentional hardening
  (`worker/app/src/app.js`); the resolution is simply to open the staging URL directly rather than through a
  cross-origin link.

Neither is a defect in this round's change; both are the application behaving exactly as designed.

### 30.6 Not done; staging deployment still held

**Nothing has been deployed.** The real staging Worker currently live is the pre-fix version; the owner's
staging database and all 11 configured secrets are untouched by this round (no migration, no secret rotation, no
`wrangler deploy` run — every verification above used `--dry-run`, which builds but never uploads). Redeployment
to staging with this fix needs its own, separate approval before the dashboard can actually be used there.

## 32. Staging redeployed with the fix; first passkey live (Dec 1 2026, nineteenth round)

Redeployed with the owner's explicit go-ahead, on the approved commit (`2671c6f`): site assets rebuilt, `wrangler
deploy --env staging` (version `d44cea73-156d-4381-bf2f-134e96a1740f`). Verified immediately after: all 11
secrets still bound (names only), Access still gating `/admin`. **Owner confirmed, live: "Passkey needed" and
"Set up your first passkey" render correctly** (the fix works against the real deployment, not only the dry-run
bundle). No dashboard data was visible yet at that point, correctly — no passkey existed.

First enrollment code generated and set by the owner (`wa1.e.8559908.d2rc-app-staging.d2commandcenter.workers.dev.…`,
`wrangler secret put ADMIN_WA_ENROLL_CODE`), used once to enroll. **Owner confirmed: first passkey enrollment and
step-up succeeded; Command Operations shows live data.**

**Authenticator type, recorded accurately, read-only from D1 (no key material selected):** one active credential,
`alg -7` (ES256), `backup_eligible: 1`, `backed_up: 1` (labelled "synced" by the dashboard, correctly),
`transports: ["internal","hybrid"]`, created on the owner's iPhone. WebAuthn's own flags establish only that it
is syncable and backed up; they do not name a specific credential manager, so this is recorded as a synced
passkey created on an iPhone, not as being in any specific named app.

**YubiKey / physical security key: the owner does not own one. Deferred, not passed.** `docs/05i-webauthn-design.md`
section 14's live acceptance item for a second, different authenticator is not yet met; the current staging state
has exactly one active passkey.

Temporary enrollment secret removed and confirmed gone (`wrangler secret delete ADMIN_WA_ENROLL_CODE --env
staging`; `wrangler secret list` afterward shows the original 11 only).

**Recorded, not implemented** (owner request, before production): streamline passkey enrollment so routine
additions need no manual `wrangler secret` command, while keeping every existing security property. Full
requirement in `docs/05i-webauthn-design.md` section 15.

### 32.1 Remaining staging acceptance (this round, in progress)

1. Passkey session revocation and reauthentication (End passkey sessions, then re-verify).
2. Cloud synchronization.
3. DIM migration validation.
4. Cloudflare Free-tier CPU, billed, where available.

None of these are deployment, migration, credential or production actions; no paid infrastructure.

## 33. Cloud synchronization acceptance; production UX requirements recorded (Dec 1 2026, twentieth round)

### 33.1 Investigation, before any change (desktop "could not be reached"; mobile showed no builds)

Read the full sync path end to end (`cloud/cloudmode.js`, `cloud/cloudsync.js`, `cloud/cloudui.js`,
`cloud/adapters.js`, `loadouts.html`, `worker/app/src/sync.js`) and checked the real database, read-only, counts
and status only, before concluding anything or changing code:

- **Confirmed, not a defect:** `sync_owners` had 0 rows and `records` had 0 rows at the time. `sync.js`'s
  `ownerRow()` unconditionally creates a `sync_owners` row the first time `/api/sync/state` is ever processed for
  an account, whatever the outcome — zero rows meant that request had never once reached the worker's own code.
  Cloud sync is an explicit, separate opt-in ("Turn on sync"), never on by sign-in alone; the owner's build was
  genuinely local-only (IndexedDB) until that action, and the iPhone — a fresh device, sync off — correctly showed
  nothing. Neither symptom was a bug.
- **Confirmed, a real but unrelated display gap:** `loadouts.html`'s "My builds" header is a fixed string
  ("...no cloud sync") that never reads the actual sync state; it would say the same thing even with sync on. It
  did not cause this round's symptom (sync really was off), but it is wrong on its own. Folded into section 33.2.
- **The desktop error itself** ("The cloud service could not be reached", thrown only on a failed `fetch()` in
  `cloud/cloudapi.js`, never on a clean server error response) was not reproduced again once the owner turned sync
  on on both devices; resolved by that action. Root cause not conclusively pinned to a specific request; recorded
  as not fully explained rather than guessed at.

### 33.2 Cross-device sync: passed

Owner turned sync on manually on both devices; the build created on desktop appeared correctly on the iPhone.
Verified in D1, read-only, counts and status only, no record content:

| Table | Result |
|---|---|
| `sync_owners` | exactly 1 row, correct owner, `seq: 1`, `floor: 0`, `ver: 1` |
| `records` | exactly 1 row, `kind: build`, `deleted: 0` |
| `sync_ops` | exactly 1 operation |

No duplicates, no conflicts, no orphaned rows: exactly the one push the owner made, once.

### 33.3 Recorded for production, not implemented (owner request)

1. Cloud sync **on by default** for authenticated players, with a clear privacy disclosure at that point (what
   syncs, where it's stored, that it's per Destiny account).
2. **Automatic synchronization across devices**, no separate "Turn on sync" activation required once on by
   default.
3. **An optional local-only mode retained** — a player who wants device-only storage must still be able to choose
   it (the inverse of today's default, not a removed capability).
4. **A migration preview only when it actually matters**: show the existing "what would change" preview (section
   22.7's upload/download/conflicts breakdown) only when local data needs reconciling against the cloud, not as a
   mandatory extra step when there is nothing to reconcile.
5. **Dynamic sync status everywhere**, replacing every hardcoded "browser only, no cloud sync" label (starting
   with `loadouts.html`'s "My builds" header, section 33.1) with the real, live state.
6. **Saved build stats resolved to readable stat names**, replacing raw numeric stat hashes in the display.
7. **Every existing safeguard preserved exactly**: existing builds, account isolation, conflict handling (both
   sides kept, the owner chooses) and deletion safeguards (tombstones, `retired` hashes, floor/epoch) — this is a
   change to *when and how* sync turns on and *what* the UI shows, never to the sync protocol's own guarantees.

Not decided here: the exact default-on mechanism (a one-time disclosure dialog at first sign-in; a Settings
default flipped; something else), and whether "local-only mode" is a toggle a player reaches from the same place
as today's "Turn on sync," or something else. Both are design questions for the round that takes this up.


## 34. Cloudflare-billed CPU, real data (Dec 1 2026, twenty-first round)

Queried Cloudflare's own GraphQL Analytics API (`workersInvocationsAdaptive`), read only, using the existing
wrangler OAuth session already authenticated to the owner's account — no new credential, no token printed or
logged, only aggregate numbers retrieved. This is the first real, Cloudflare-billed measurement for this Worker
(every number in sections 11 and 27.4 before this was local, never billed CPU).

**Last 24 hours:** 304 requests, **0 errors**, across 16 five-minute buckets with traffic.

| | |
|---|---|
| Buckets with p99 at or under the 8 ms target | 11 of 16 |
| Buckets with p99 over 8 ms | 5 of 16, each during the active testing window (05:55–06:35 UTC today): 11.4, 97.0, 46.6, 11.2 and 10.8 ms |
| Peak | 97.0 ms, in a bucket with 12 requests, immediately after this round's `wrangler deploy` (05:53 UTC) |

**CPU acceptance: open, not passed.** The p99 target is not met across the whole day: 5 of 16 buckets exceed it,
one by more than 10×. **Corrected (independent review):** the first write of this section attributed the five
elevated buckets to deployment-driven cold starts. That is a timing correlation only — the five buckets fall in
the same window as this round's `wrangler deploy` runs and the passkey/sync testing that followed — **not a
measurement of cold start cost itself.** The GraphQL Analytics API used here (`workersInvocationsAdaptive`) has no
field distinguishing a cold-started invocation from a warm one, so this review has no direct evidence for *why*
those five buckets are high, only that they coincide with known deployment timestamps. The cause is recorded as
unconfirmed, not as cold starts. Buckets before and well after that window are consistently under 4 ms p50 and
under 8 ms p99, which is consistent with the cold-start hypothesis without proving it. **Zero requests errored or
were cut off for exceeding the CPU limit**, in any bucket, including the 97 ms one.

**Not claimed:** that the 8 ms p99 target is met under steady-state load, and not claimed that the elevated
buckets are explained. This data mixes an unknown amount of deployment-driven cold-start cost with ordinary
traffic, and 304 requests is a small sample. A clean reading needs either a longer window with
no further deployments, or isolating cold-start buckets from the rest once there is enough data to do that
reliably.

## 35. DIM migration validated with real data; acceptance report (Dec 1 2026, twenty-second round)

### 35.1 DIM backup import, verified in D1 (counts and status only, no record content)

The owner imported a real `dim-data.json` full backup. Server-side ground truth after the import:

| Kind | Rows in D1 | Owner's own count |
|---|---|---|
| `build` (not deleted) | **15** | 14 imported + 1 pre-existing test build = 15 |
| `note` | **47** | 47 |
| `tag` | **31** | 31 |
| `setting` | **1** | 1 (optimizer settings) |
| `search` | **0** | 93 reported by the owner |

- **Account isolation:** exactly 1 distinct `owner` across every row in `records`.
- **Duplicate prevention:** zero `(kind, id)` pairs with more than one row — every id is unique.
- **Consistency:** `sync_owners.seq` = 94 = the exact `sync_ops` row count = 15 + 47 + 31 + 1. Nothing missing,
  nothing double-counted.
- **Zero Bungie equipment mutations:** `action_ops` has 0 rows (no in-game action was ever attempted or recorded)
  and `game_changes` has 0 rows (Allow In-Game Changes was never turned on for this account). The import is
  entirely a D1 write; it never touches Bungie's API.

**Cloud-supported vs intentionally local-only, distinguished precisely from the schema, not guessed:**
`worker/app/src/kinds.js`'s `KINDS` object defines exactly five record kinds the server accepts at all:
`build`, `tag`, `note`, `setting`, `search`. The owner's 93 imported searches have **zero** rows in `records`
server-side, confirmed directly: search sync is gated behind a separate, per-account, client-side opt-in
(`cloudmode.js` `M.searchesOn`/`M.setSearches`) that was never turned on here, so all 93 stayed on this device by
design, not by failure. The 15th build (the owner's "1 private archive") is **within** the 15 `build` rows above,
not a sixth kind: `loadouts.js`'s own build model carries an `archivedAt` field on an ordinary build record
(Archive/Restore in the Loadouts UI); it is a `build`-kind record like any other and synced normally. There is no
`archive` kind in the schema at all.

### 35.2 DIM presentation gaps, recorded for 05J/05L, not implemented

1. **The import summary's own category labels don't map 1:1 to what actually syncs.** "Searches" and the
   archived build are presented as distinct categories, but one genuinely never leaves the device (searches) and
   the other is just an ordinary build (the archived one). Nothing in the import dialog, or anywhere else, tells
   the owner which imported categories are cross-device and which are local-only.
2. **This is the same gap named in section 33.3 item 5**, now with a second, concrete example: `loadouts.html`'s
   static "My builds... no cloud sync" header and the import summary both present sync state without reading it.
3. Not implemented here: no change to the import dialog, the summary wording, or any UI file. Recorded as a
   production requirement alongside section 33.3, same scope (dynamic, accurate sync-state presentation
   throughout the app, not only on the Loadouts page's own header).

### 35.3 Staging acceptance: final status

| Area | Result |
|---|---|
| Admin dashboard, Access, passkey step-up | Passed live (sections 30–32); one real defect found and fixed (`__name`, section 31) |
| Passkey revocation and reauthentication | Passed, verified in D1 (section 32) |
| Cloud sync, same device and cross-device | Passed, verified in D1, after the owner turned sync on explicitly (section 33); one display gap found, not a defect in the sync mechanism |
| DIM migration (real backup) | Passed, verified in D1 by kind, isolation, duplicates and zero Bungie writes (section 35.1) |
| Cloudflare-billed CPU | **Open, not passed.** Real data shows 5 of 16 buckets over the 8 ms p99 target; cause not confirmed (section 34, corrected) |
| YubiKey / physical security key | **Deferred, not passed.** Owner has none (section 32) |

Everything above used the real staging Worker, the real `d2rc-staging` database and real secrets the owner typed.
Nothing here was simulated. No live Bungie write was ever attempted (confirmed, not assumed: `action_ops` empty).

