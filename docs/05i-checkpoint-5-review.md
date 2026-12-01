# 05I checkpoint 5: final security and release readiness review

Status: **review gate. Nothing merged, deployed, provisioned or changed in any external service.** No application code
changed in this checkpoint; the only edits are this report and corrections of stale CI notes in other documents.

| Item | Value |
|---|---|
| Pull request | vleejr-lgtm/d2-roll-check#79, draft, branch `feature/cloud-auth-sync-dim-migration` |
| Reviewed head | `7e7efd14be5da08dc0cb4a14bea2c6d9f09cdd77` (approved head; equal to `origin`, clean) |
| Production baseline | `f4c39c84` (GitHub Pages, unchanged) |
| Specification | 05I v2 recovered copy, 165 of 165 lines read (`docs/05i-traceability.md` records its hash) |
| Date | Dec 1 2026 |
| Reviewer | the same author as the code (Claude). **This is a self review, not an independent one.** |

05H signed-in acceptance items stay open and deferred to 05L by the owner. They are not marked complete here.
05J, 05K, 05L and Prompt 06 were not started.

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
