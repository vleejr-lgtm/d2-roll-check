# 05I preflight and architecture decision record (checkpoint 1)

Status: **proposed, awaiting owner approval**. Nothing in this document has been provisioned, deployed or configured.
Branch `feature/cloud-auth-sync-dim-migration`, baseline `f4c39c842960f49f9c45cd83d88ad7f1b1a9fed2` (= `origin/main`, PR #78).
Date: Nov 30 2026. Spec: Prompt 05I v2 (consolidated). Owner override: 05I starts before the 05H signed-in acceptance is complete; those items stay open (section 11).

## 1. Baseline

| Item | Result |
|---|---|
| `HEAD` / `origin/main` | both `f4c39c84` (fetched, clean tree, isolated worktree) |
| Node suites (15) | 1,311 checks, 0 failed: apply 103, applylo 81, buildopt 73, engine 42, eval 116, gamelo 111, intel 41, interop 155, loadout 65, ops 95, optimizer 106, studio 64, tower 150, view 81, worker 28 |
| Secret scan | 307 tracked files, 0 findings |
| Page tests | 88 of 88 passed, 0 failed, no retries (local Windows, Chromium, `run_all.py -j 4`); same count as CI run 46594285283 |
| Production config | `config.js` served with `apiKey`, `clientId` and an **empty** `tokenProxy` (values not displayed). Production is the Public client with hourly redirect renewal; the legacy refresh token path is not active in production |
| Production headers (GitHub Pages) | HSTS present; `Cache-Control: max-age=600`; no CSP, frame-ancestors, nosniff or referrer policy headers (Pages cannot set them) |
| GitHub secrets (names only) | `BUNGIE_API_KEY`, `BUNGIE_CLIENT_ID`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` (both set Nov 30 2026), `DISCORD_HEALTH_WEBHOOK_URL`, `DISCORD_UPDATES_WEBHOOK_URL`. **No** `BUNGIE_TOKEN_PROXY`. Environments: `github-pages` only |
| Cloudflare | Not contacted. Token scope, expiry (owner reported Feb 27 2027), account, existing Workers / D1 unverified |

## 2. Existing authentication: what is there and what is wrong for 05I

- Every page holds the Bungie **access token in localStorage** `auth` (`{token, exp, bnetId}`), readable by any script on the origin. Public client, about one hour, renewal by a full redirect through bungie.net (`autoRenew`).
- OAuth `state` is `Math.random()` plus time (not cryptographic), kept in sessionStorage. No redirect_uri is sent (Bungie binds one per app).
- `worker/token-worker.js` (not deployed: no `BUNGIE_TOKEN_PROXY`) is a token pass-through: it returns Bungie's **refresh token to the browser**, which `saveTokens` stores in localStorage `auth.refresh` for 90 days. This is exactly what 05I forbids. It also answers by `Origin` match only, with no session, CSRF or rate limit.
- Admin today: `/sync` and `/ops/report` on that worker check the caller's Bungie token against `ADMIN_BUNGIE_IDS` (server side, good), but the token is a JS bearer token, there is no step-up, and the player Settings page carries Run sync now, the Operations dashboard and the `adminMode` toggle.
- No server side session, no cross-device storage; builds live only in this browser's IndexedDB `loadouts:<owner>`.
- What stays: account resolution (`myAccount`, `pickDestinyAccount`), account isolation and stashes, Allow In-Game Changes and the one dispatch guard in `bungie()`, `once: true` single dispatch, exact-instance protection mirror, revision guards in the loadout store.

**Security critical finding to fix or block in 05I:** the `tokenProxy` code path (core.js `saveTokens` / `refreshQuietly`, worker `/token` and `/refresh`) would put a 90 day refresh token in localStorage if the secret were ever set. Proposed: remove the browser side refresh handling and the pass-through routes in checkpoint 2, keep `/sync` and `/ops/report` only behind the new admin gate.

## 3. Verified external facts (read Nov 30 2026)

Bungie (GitHub wiki, pages last edited 2017 to 2021, so re-check in the portal):
- Authorization code grant only. Only **Confidential** clients get a refresh token; client auth by HTTP Basic or body. `scope` must not be sent (set in the portal). One redirect URL per app, exact match; one Origin value per app (`*` or a short list allowed, specific preferred). Up to 10 apps per account.
- Token response: `access_token`, `expires_in` (example 3600), `refresh_token`, `refresh_expires_in` (example 7,776,000 s = 90 days), `membership_id`.
- **Not documented:** PKCE, refresh token rotation, code lifetime, whether a refresh extends the 90 days, a revoke endpoint. Users revoke in bungie.net Accounts & Linking; that takes effect at the next refresh.
- Origin check applies when a request carries an `Origin` header; Worker-to-Bungie calls send none. Resource calls need both the bearer token and the API key of the app that issued it.

Cloudflare Free (developers.cloudflare.com, read Nov 30 2026):
- Workers: 100,000 requests/day (Error 1027 above it; no automatic billing described), **10 ms CPU per invocation**, 50 subrequests, 128 MB, 5 cron triggers per account, 64 vars + secrets per Worker.
- Static assets served by a Worker: free and unlimited (not counted as requests unless they run the Worker first), 20,000 files, 25 MiB each.
- D1: 10 databases, 500 MB each, 5 GB total, 5M rows read and 100,000 rows written per day (queries error above it), 50 queries per invocation (a `batch()` is one), 100 bound parameters, 2 MB rows. `batch()` is one atomic SQLite transaction; interactive `BEGIN/COMMIT` is not supported. Time Travel point-in-time restore 7 days on Free. Read replication is opt-in; without it every query goes to the primary (strongly consistent).
- Rate limiting binding: per location, eventually consistent (not a strict global limit).
- Workers Logs: 200,000 events/day, 3 day retention on Free (pricing changes Dec 1 2026).
- Custom domains need a zone on Cloudflare (a domain the owner controls). `workers.dev` needs none. Cloudflare Access can protect workers.dev, preview and custom domain URLs (Free seat count not confirmed: docs page 404).

Browsers:
- `github.io` and `workers.dev` are both on the Public Suffix List, so `vleejr-lgtm.github.io` and `<name>.<sub>.workers.dev` are **different sites**.
- Safari ITP blocks all third-party cookies by default, no exceptions except the Storage Access API. Firefox partitions them per top-level site. Chrome kept third-party cookies under user choice (Oct 2025). CHIPS support in Safari not confirmed.
- `__Host-` cookies need Secure, Path=/ and no Domain: works on a workers.dev host or a custom domain.

## 4. Topology decision (the key choice)

| | A. Pages frontend + workers.dev API (cross-site) | B. Worker serves app + API on one workers.dev host | C. Custom domain on Cloudflare, Worker serves app + API |
|---|---|---|---|
| HttpOnly session cookie | Third-party cookie: **blocked on Safari/iOS**, partitioned on Firefox, user choice on Chrome. OAuth callback lands top-level on workers.dev, so even a partitioned cookie would not be the one later fetches see | First-party `__Host-` cookie, `SameSite=Lax` | Same as B |
| Meets 05I without JS bearer tokens | **No** (would need a JS-held token, which 05I forbids) | Yes | Yes |
| Security headers (CSP, frame-ancestors, nosniff, HSTS) | Not on Pages | Set by the Worker on every response | Same, plus HSTS preload possible |
| Cost | $0 | $0 (static assets free, Worker only for `/api/*`, `/auth/*`, `/admin/*`) | Domain ~$10 to $15/year (owner purchase) |
| URL | unchanged | new: `https://<worker>.<account-sub>.workers.dev` | new: owner's domain |
| Local data (tags, notes, builds) | stays | per origin: needs a migration (section 6) | same as B |
| Cloudflare guidance | | workers.dev is "for personal or hobby projects" | production recommended path |

**Recommendation: B for staging now; B or C for production (owner choice).** A cannot deliver persistent sign-in on iOS Safari without JS-held tokens, so under the spec it would leave persistent auth blocked. B needs no purchase and keeps the same code as C (only the hostname changes later). GitHub Pages stays the public production site, unchanged, until the owner approves a cutover; afterwards it can stay as the public read-only mirror (Lookup, Today, Vendors, Tower signed out) with a link to the new origin, and keep the hourly Public-client sign-in for anyone who has not moved.

Worker static assets are run "assets first": only `/api/*`, `/auth/*` and `/admin/*` invoke the Worker, so ordinary page loads cost no Worker requests.

## 5. Proposed architecture

```
Browser (new origin)                 Cloudflare Worker "d2rc-app" (one host)                Bungie.net
 pages, IndexedDB, SW  --assets-->   static assets (no Worker run)
 fetch /api/* (cookie) ----------->  router: origin + CSRF + rate limit + session
                                      auth: /auth/login, /auth/callback, /auth/logout
                                      bff:  /api/bungie/<allowlisted op>  ---------------->  Platform API (no Origin header)
                                      sync: /api/sync/pull|push|status
                                      admin:/admin/* (role + step-up)  ---------------->  GitHub dispatch (narrow token)
                                      D1 (primary only) <-> sessions, grants, records, audit
                                      secrets: client secret, API key, token KEK, GitHub token
```

### 5.1 Sign-in and sessions
- New **Confidential** Bungie app for staging (and a second for production at cutover); redirect `https://<host>/auth/callback`; Origin set to that host only. The current Public app and its GitHub Pages redirect stay untouched.
- `/auth/login`: 256-bit random `state` stored in D1 (hash, 10 minute expiry, single use) and bound to a short-lived `__Host-d2rc_pre` cookie; redirect to Bungie authorize. PKCE not documented by Bungie: send nothing Bungie may reject; test in staging whether `code_challenge` is ignored, and record it.
- `/auth/callback`: exact path, state match and consume (atomic `UPDATE ... WHERE used = 0`), exchange the code server side (Basic auth), resolve the account through `GetMembershipsForCurrentUser` with the new token (never a client supplied id), then create a session.
- Session: `__Host-d2rc_s` opaque 256-bit id; D1 stores only `SHA-256(id)`. HttpOnly, Secure, Path=/, `SameSite=Lax`. Trusted device: persistent cookie, idle limit 14 days, absolute limit 90 days capped by `refresh_expires_in`. Not trusted: session cookie, idle 12 h, absolute 24 h. Rotated on login and on reauth; logout deletes the row; "sign out everywhere" deletes all rows for the Bungie id.
- Bungie tokens live only in D1 `grants`, encrypted with AES-256-GCM (Web Crypto), random 96-bit nonce, AAD = `grant_id | bnet_id | version`, key version stored per row, KEK in a Worker secret (two-key rotation window). Never returned to the browser, never logged.
- Refresh only when a BFF call needs a token with under 5 minutes left. Concurrency: a D1 lease (`UPDATE grants SET lease_until = now+20s, lease_owner = ? WHERE id = ? AND version = ? AND (lease_until < now)`); the winner refreshes, writes the new tokens with `version + 1` in one statement checked on the old version; losers wait briefly and re-read. A lost or ambiguous refresh answer marks the grant `reauth_required` (never replays a possibly consumed refresh token). `invalid_grant` = reauth.
- Legacy migration: the new origin starts clean (no old localStorage there). On the old origin, nothing is uploaded; the dormant `auth.refresh` field is deleted on load and the tokenProxy code removed.

### 5.2 BFF proxy
- Allowlist by operation name, not URL: the read endpoints the pages use today (profile components, item, vendors, memberships, manifest pointer) and the existing write actions (TransferItem, EquipItem, SetLockState, PullFromPostmaster, InsertSocketPlugFree, the four loadout actions). The server fills the membership from the session's account and checks character and instance ownership against a fresh read where the write path needs it.
- The browser's existing guards stay in front (Allow In-Game Changes, `gcAssert`, `once: true`, review and read back). The Worker never retries a write; a timeout or non-JSON answer returns `ambiguous` so the page reads back, as today. Write routes ship **disabled** until checkpoint 3 proves parity; reads first.
- Public manifest and Lookup stay direct to bungie.net with the API key (no cookie, no Worker).
- In the new origin, `core.js bungie()` sends authenticated calls to `/api/bungie/...` with the cookie and a CSRF header instead of a bearer token; signed-out calls are unchanged. One switch point, so the dispatch guard keeps working.

### 5.3 Cloud sync
- D1 tables (all keyed by `owner = bnetId:membershipId` derived from the session, never from the request): `records(owner, kind, id, rev, seq, body, deleted, updated_at)`, `ops(owner, op_id)` for idempotency, `seq` counter per owner for cursors. Kinds: build, tag, note, setting, search (opt-in). Bodies validated against the existing `d2rc.loadout` v1 normalizer and size caps (64 kB per build, counts per owner).
- Push: batch of up to 50 ops, each with `op_id` and `baseRev`; one `batch()` transaction; a `baseRev` mismatch becomes a conflict returned with both versions (no last writer wins, no device clocks). Tombstones kept 180 days; a client whose cursor is older gets a full resync.
- Pull: `seq > cursor`, ordered, 200 per page. Triggers: sign in, focus/resume, network back, after a push, Sync now. No idle polling.
- Local first: IndexedDB stays the working copy; a durable outbox in IndexedDB; protection mirror `loIds:<owner>` gains ids before a remote apply and loses them only after the local store confirms (existing 05A rule). First sync shows a preview and merges without deleting either side.
- Never synced: inventory, manifest, tokens, raw import files.

### 5.4 DIM migration center (client side)
Parsing stays in the browser (Web Worker for CSV), extending `loadoutio.js`: `dim-data.json` categories (loadouts, tags/annotations, itemHashTags, settings subset, searches) and the three CSVs, detected by headers, ids kept as strings, exact matching against a fresh read only. Commits go to the local store (and then sync as normalized records). No raw file leaves the browser.

### 5.5 Private administration
- `/admin/` served by the Worker only after: valid session, Bungie id in the `ADMIN_BNET_IDS` secret, fresh auth (under 15 minutes) and, for privileged writes, Cloudflare Access on `/admin/*` with an MFA identity provider (owner's GitHub or a one time PIN). If Access is not approved, the dashboard is read-only and Run sync now stays a GitHub action.
- 401 signed out, 403 not admin; `Cache-Control: no-store`; CSRF and origin checks; audit rows for every privileged action.
- Settings keeps the source health table and status cards; Run sync now, the ops dashboard, Needs a human, detailed Recent syncs and engine estimate lists move to `/admin/`. `adminMode` stays only as a local developer display toggle, relabelled.
- Patch-note fix (cause confirmed in `tools/intel/sync.js syncNews`): the filter is a keyword regex on title and description, so any Bungie news post that says "update" (Marathon included) passes. Fix: require positive Destiny identification (category / tag / link path / title match on Destiny 2 or This Week in Destiny), quarantine ambiguous items, mark existing Marathon entries excluded with a reason.

### 5.6 Headers and CSP (Worker responses)
`Content-Security-Policy` (start in report-only: the pages use inline scripts, so a nonce or hash migration is needed before enforcing), `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, HSTS, `Cache-Control: no-store` on every `/api`, `/auth`, `/admin` answer. The service worker must skip `/api`, `/auth`, `/admin`.

## 6. Data migration to the new origin
localStorage and IndexedDB are per origin, so tags, notes and builds on `vleejr-lgtm.github.io` are not visible on the new host. Proposed: on the old site, "Move to cloud sync" downloads the existing private backup (`d2rc.backup`, extended with tags, notes and settings); on the new site the Import & Migration Center reads it with the same preview and merge. No cross-origin postMessage handoff (it would need a trust channel between the two origins). The old site keeps working unchanged.

## 7. Free tier estimate (assumptions stated)
Clan scale, 10 active users, each 3 sessions/day, 60 BFF reads and 10 sync calls per session: ~2,100 Worker requests/day (2% of 100k), D1 ~20k rows read, ~2k rows written per day. 100 users: ~21k requests (21%), ~20k writes (20%). Bulk DIM import of 50 builds + 2,000 tags ≈ 2,050 writes once. The first binding limit is **10 ms CPU per request**: AES-GCM and SHA-256 are native and small, but JSON validation of large sync batches must be bounded (batch size 50) and measured in staging. Above 100k requests the Worker answers 1027 (no bill); the app falls back to local-only mode. Cost exposure on Free: $0. Optional: domain (C) ~$10 to $15/year.

## 8. Threat model summary (full version in checkpoint 3 docs)
Main risks and mitigations: XSS stealing tokens (tokens never in JS; CSP), session theft (HttpOnly, hashed ids, rotation, idle/absolute limits), CSRF (SameSite Lax + `X-D2RC-CSRF` header bound to the session + exact Origin check), OAuth callback forgery/replay (single use state in D1), IDOR across accounts (owner from session on every query, tests per endpoint), SSRF (operation allowlist, no URLs from the client), refresh races (D1 lease + version), malicious imports (bounded parsers, no HTML rendering of notes, formula escaping on CSV export), compromised CI (no secrets on PR jobs, no `pull_request_target`, pinned actions), admin abuse (server role + Access MFA + audit). Residual: Bungie scopes are coarse (MoveEquip covers every write), the Worker runtime sees plaintext tokens while running, Bungie offers no revoke endpoint.

## 9. Checkpoint plan (one branch, one draft PR)
1. **This preflight** (no code). Stop for approval.
2. Worker skeleton in `worker/app/` (separate from the old `token-worker.js`): router, headers, D1 migrations `0001_init.sql`, sessions, OAuth with mocked Bungie, token encryption, refresh lease, BFF reads; local `wrangler dev` + Miniflare tests only. Remove the browser refresh token path. Then sync API + client outbox, conflicts, tombstones, protection invariants.
3. Import & Migration Center (JSON + CSV, Web Worker), `/admin/` dashboard, Settings separation, patch-note filter, BFF writes behind parity tests, performance and security validation, phone widths.
4. Documentation set (spec section 10.4) and progress updates.
5. Screenshots, diagrams, evidence, draft PR; stop at merge decision.
6. Staging provisioning and production cutover, each only after its own approval.

Dev dependency: `wrangler` (and its Miniflare) as a pinned devDependency in `worker/app/package.json` for local emulation only; the site itself stays dependency free.

## 10. Owner approvals needed

| # | Decision | When |
|---|---|---|
| 1 | Topology: B (workers.dev, $0) or C (custom domain, owner buys it); A is not recommended | before checkpoint 2 ends |
| 2 | Accept a new site URL for signed-in cloud features, with GitHub Pages kept unchanged as the public site until a cutover approval | now |
| 3 | Add `wrangler` as a pinned dev-only dependency for local emulation | now |
| 4 | Remove the legacy tokenProxy refresh path (browser + worker pass-through) | now |
| 5 | Session limits: trusted device idle 14 d / absolute 90 d; other 12 h / 24 h | now (changeable) |
| 6 | Admin step-up: Cloudflare Access with an MFA identity provider, or read-only admin without it | before checkpoint 3 |
| 7 | Tombstone retention 180 days; audit log retention 90 days; deleted account data purged at once from D1, Time Travel copies age out in 7 days | before checkpoint 3 |
| 8 | Staging provisioning (separate approval): one Worker `d2rc-app-staging`, one D1 `d2rc-staging`, secrets entered by the owner with `wrangler secret put`, a new Confidential Bungie app with the staging callback; verify then narrow the Cloudflare API token | after checkpoint 3 |
| 9 | Production provisioning, migration and cutover (separate release approval) | after staging validation |

Owner actions only the owner can do (never in chat): create the Confidential Bungie app(s) and enter their secrets with `wrangler secret put`; confirm the current scopes of the production Public app; confirm the Cloudflare token's permissions and expiry in the dashboard.

### Recorded decisions

- Nov 30 2026: topology B and items 2 to 5 (new origin for cloud features with Pages unchanged, `wrangler` as a pinned
  dev dependency, removal of the tokenProxy path, session limits) approved for local implementation only. Access MFA
  and retention stay proposals for checkpoint 3.
- Dec 1 2026: checkpoint 2 push and one draft PR approved. The server's Allow In-Game Changes default of **off** is
  approved. No merge, deployment, provisioning, secret or Worker removal.

## 11. Open items carried forward (not done by 05I)
- 05H signed-in production validation (Loadout Studio section 12, hotfix 11a, readonly enforcement 11b) and real iOS Safari / Android Chrome: still open. The 12/11 energy refusal for retained mods is correct behaviour, not a failure.
- 05L (deferred by the owner): update a private build from optimizer results, DIM templates to editable private builds, keep weapons / subclass / notes / artifact / fashion when armor changes, mod replacement and energy resolution, clear save vs apply separation.
- Prompt 06: single dispatch for the remaining legacy writes (Apply God Perks, Pull, Vault, Lock). In 05I the BFF write routes keep these paths' current semantics and add no retries; they are not newly enabled anywhere.
