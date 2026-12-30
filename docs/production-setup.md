# Production setup: the owner's exact steps (pre-Milestone-06 migration, Phase A + Phase B merged)

**Production is live** since Dec 21 2026: the Worker `d2rc-app-production`, first build `905ef605`, in-game writes off. The
player site is **public** (owner decision that day); `/admin` and `/api/admin` stay behind Cloudflare Access. GitHub Pages is
retired. **For a release now, read section 9.0.** Sections 0 to 8 and 9.1 to 9.6 are how the first deployment was prepared
and made; they stay as the record. Where they say production is not deployed, or the whole site is owner-only, that was true
then and is superseded. Nothing in this document is an authorization to deploy.

**Two-phase migration, owner-approved Dec 20 2026, both phases now on `main`:**
- **Phase A (`main` `a8c63c02893e0ad798620e36d5329c3d1e5dab8a`, PR #158):** configuration only -- reusing the
  same server-side architecture `worker/app` already implements and staging already exercises (Confidential
  Bungie OAuth, server-held tokens, D1-backed sessions, the admin console behind Cloudflare Access with a
  Worker-verified passkey). Live Bungie writes stay off (`WRITES_ENABLED = "false"`) until their own,
  separate, later approval. Sign-in stays open to any Bungie account (no invite allowlist) -- see step 6 for
  why this differs from staging on purpose.
- **Phase B (`main` `b04aabc50eb77a31705a103085433e6293288175`, PR #159, merged Dec 20 2026):** closes the
  browser-key-exposure gap that reusing staging's architecture as-is would not have closed on its own --
  the signed-out and signed-in read gateway, `build-site.mjs --gateway-reads`, and
  `site-inventory.js`'s `checkNoBrowserKey`. See section 7 for the guarded build step this makes possible,
  and for everything that still has to exist before any of this is actually deployed.

## 0. Before starting

- This is a **new, separate** Confidential Bungie application, a **new, separate** Worker, and a **new,
  separate** D1 database from both local development and staging. Nothing here reads, writes, or depends on
  any staging or local value; nothing staging-side changes.
- The owner has confirmed (Dec 20 2026): the production D1 database (`d2rc-production`, id
  `62c220c3-42c6-4f62-81df-657e6064b2ae`, already in `[env.production.d1_databases]`), the planned Worker
  name (`d2rc-app-production`) and hostname (`d2rc-app-production.d2commandcenter.workers.dev`, already in
  `APP_ORIGIN`), the OAuth callback path (`/auth/callback`, standard, already assumed below), and that the
  whole-site and admin Access applications already exist. The production Worker itself has not yet been
  created or deployed. Steps 3 and 5 below still need the Access application's own team domain and audience
  tag, entered as secrets -- those are not guessed here.
- GitHub Pages stays retired throughout this work (see the separate, standing Pages-downtime decision) --
  nothing in this document touches, re-enables, or depends on `pages.yml`.
- Have ready: the Cloudflare account already used for staging (same `wrangler login` session works for both --
  `--env` picks the target, not a different login), and a Bungie.net developer account that can register
  applications at <https://www.bungie.net/en/Application>.

## 1. Wrangler authentication (owner's machine, no CI token)

Already done for staging; the same login works here (`wrangler login` is account-wide, not per-environment).
Confirm before continuing:

```powershell
cd worker/app
npx wrangler whoami
```

Expect the same account already used for staging. If a different account is intended for production, that is
a materially different decision from everything below -- stop and say so rather than proceeding.

## 2. D1 database -- confirmed, already in `wrangler.toml`

Done: `[env.production.d1_databases]` already carries `database_name = "d2rc-production"` and
`database_id = "62c220c3-42c6-4f62-81df-657e6064b2ae"`, the owner's own confirmed values. Optional sanity
check before the next step:

```powershell
cd worker/app
npx wrangler d1 list
```

Confirm the listed `d2rc-production` database's id matches the one already in `wrangler.toml` exactly. If it
does not, stop and say so -- do not edit the file to match a different id without review.

Migrations (the same files already tested locally and already applied to staging --
`0001_init.sql`, `0002_admin_reviews.sql`, `0003_admin_webauthn.sql`):

```powershell
npx wrangler d1 migrations apply d2rc-production --env production --remote
```

Never run a destructive reset; this command only applies forward migrations. Run this only once the database
id above is confirmed correct -- applying migrations to the wrong database id is not reversible by this
command.

## 3. Cloudflare Access: two separate applications -- owner reports already prepared

The owner reports the production whole-site Access application and the production Admin Access application
already exist. This step is only to wire their identifiers into this repository's config -- nothing here
creates or changes an Access application.

**Superseded Dec 21 2026: the site is public, only the admin application remains in front of `/admin` and `/api/admin`.** As it was
before the launch: **Resolved, confirmed by the owner Dec 20 2026:** the whole-site Access application's own policy is
intentionally owner-only for now, for initial production validation -- not a misconfiguration, and not yet
open to players. It is expected to widen at launch. Until then, step 6's "sign-in stays open to any Bungie
account" describes the application-level check only (`worker/app/src/auth.js`), not what is actually
reachable today -- the whole-site Access policy is the stricter of the two gates right now.

**Do not recreate a whole-site application now: it would lock players out.** Steps 1 to 5 are the record of the first setup; for the
admin application (steps 2 to 4) they still describe how it must look.

1. (Before the launch only.) Confirm the whole-site application's domain matches `[env.production.vars]`'s own `APP_ORIGIN`
   (`d2rc-app-production.d2commandcenter.workers.dev`, already confirmed and in `wrangler.toml`) -- if a
   custom domain is used instead, update both `APP_ORIGIN` and this application's domain together, in a
   reviewed PR, before any deploy.
2. Confirm the Admin Access application covers exactly `/admin` and `/api/admin` on that same host (no
   wildcard, no trailing slash, no path override), matching `worker/app/src/admin.js`'s own two guarded paths
   -- the same shape as staging's own admin application (`docs/staging-setup.md` section 3b), just on the
   production host.
3. From that Admin Access application's Overview tab: note the team domain (`<team>.cloudflareaccess.com`)
   and this application's **Application Audience (AUD) tag**. These become `ACCESS_TEAM_DOMAIN` and
   `ACCESS_AUD` in step 5 below.
4. Confirm Independent MFA is required on the admin application specifically (not "Disable MFA"), matching the
   owner's own report that owner-only MFA policies are already in place.
5. The Worker's own second factor -- an admin passkey -- is a separate, later step (step 5's own passkey
   enrollment procedure), after the Worker is actually deployed. Nothing here enrolls one yet.

## 4. Confidential Bungie OAuth application -- new, production-specific

At <https://www.bungie.net/en/Application>:

1. Create a new application, for example "D2 Roll Check Production" -- **not** the existing Public
   application GitHub Pages used, and **not** staging's own Confidential application. A third, separate
   application.
2. **OAuth Client Type: Confidential** (the server holds the refresh token, never the browser --
   `docs/authentication.md`, same model as staging).
3. **Redirect URL, exactly:** `https://d2rc-app-production.d2commandcenter.workers.dev/auth/callback`
   (the owner's confirmed hostname and callback path). If a custom domain is used instead, update this to
   match, in step with `APP_ORIGIN` in `wrangler.toml`.
4. **Origin header, exactly:** `https://d2rc-app-production.d2commandcenter.workers.dev`, no wildcard
   (`docs/05i-preflight.md` section 3).
5. Scopes: the same ones the existing production Public application and staging's Confidential application
   already use (read inventory, move/equip) and no more.
6. Save, then copy the **OAuth client_id** and **OAuth client_secret**. The client secret is shown once; if
   missed, it must be regenerated.
7. Neither the existing production Public application (GitHub Pages' own, separate from this Worker) nor
   staging's own Confidential application is touched by any of this.

## 5. Worker secrets (owner only, never committed, never in chat)

Run each of these from `worker/app`, once the database id (step 2) and the Access identifiers (step 3) are
confirmed in `wrangler.toml`:

```powershell
npx wrangler secret put BUNGIE_CLIENT_ID --env production
npx wrangler secret put BUNGIE_CLIENT_SECRET --env production
npx wrangler secret put BUNGIE_API_KEY --env production
npx wrangler secret put TOKEN_KEY_CURRENT --env production
npx wrangler secret put TOKEN_KEY_V1 --env production
npx wrangler secret put HASH_KEY --env production
npx wrangler secret put ACCESS_TEAM_DOMAIN --env production
npx wrangler secret put ACCESS_AUD --env production
npx wrangler secret put ADMIN_BNET_IDS --env production
npx wrangler secret put ADMIN_ACCESS_EMAILS --env production
```

- `BUNGIE_CLIENT_ID` / `BUNGIE_CLIENT_SECRET`: from step 4.
- `BUNGIE_API_KEY`: the production Confidential application's own API key (same portal page as step 4) --
  a separate key from the existing GitHub Pages production application's own, and never staging's key.
- `TOKEN_KEY_CURRENT`: the literal value `1` (which key version is active).
- `TOKEN_KEY_V1`, `HASH_KEY`: 32 random bytes, base64, generated fresh for production, never copied from
  local development, staging, or anywhere else:

  ```powershell
  node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
  ```

  Paste the output only into the `wrangler secret put` prompt, never into a file, commit, or message.
- `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`: from step 3.
- `ADMIN_BNET_IDS`: the owner's own Bungie.net membership id(s), comma separated, no spaces -- who the admin
  console's own application-level check (`worker/app/src/admin.js`) allows in, in addition to Access itself.
- `ADMIN_ACCESS_EMAILS`: the owner's own email(s) as they appear in the Access policy, comma separated.

**`ADMIN_WA_ENROLL_CODE` (admin passkeys), after the Worker is deployed with an approval of its own:** identical
procedure to `docs/staging-setup.md` section 5's own passkey steps, generated for the production host
specifically (the code embeds the exact hostname, so a staging or local code cannot be reused here, and this
one cannot be reused there). Do not skip ahead to this step before the Worker is actually live -- the
enrollment flow needs a reachable `/admin` behind the real Access application to complete.

## 6. Sign-in allowlist: deliberately not used in production

Unlike staging (`docs/staging-setup.md` section 6), **no `SIGNIN_ALLOW_BNET_IDS` secret is set for
production, and `[env.production.vars]` deliberately does not set `SIGNIN_ALLOWLIST_FAIL_CLOSED`.** This
preserves today's existing behavior at this application-level check (any Bungie account can sign in, same as
the current GitHub Pages Public-client flow and the existing threat model's own accepted posture, T12) rather
than silently narrowing production to an invite list nobody asked for. If the owner later wants an allowlist
on production too, that is its own, separate decision -- do not add it as a side effect of any other change.

**This is the application-level check only -- see section 3** (superseded at the launch, Dec 21 2026: this check now describes what
is reachable). Before that: the whole-site Access application's own policy
is confirmed owner-only for now, so this setting describes the eventual target behavior once that policy
widens at launch, not what is reachable today.

## 7. The guarded production build, and what still blocks a real deploy

**Phase B is merged** (`main` `b04aabc50eb77a31705a103085433e6293288175`, PR #159, Dec 20 2026): the
signed-out and signed-in read gateway, upstream/operation restrictions, abuse controls, and
`build-site.mjs --gateway-reads` + `site-inventory.js`'s `checkNoBrowserKey` all exist in `main` now. Full
architecture detail stays in a private record, not this public document, per the owner's own standing
decision to keep security architecture and exposure detail out of the public repository.

**The production build step now exists and is guarded**: `tools/deploy/build-production-site.ps1`.

```powershell
cd worker/app
..\..\tools\deploy\build-production-site.ps1 -Build <build id>
```

It always passes `build-site.mjs`'s `--gateway-reads` option and refuses an `-ApiKey` outright (a second,
independent gate on top of `build-site.mjs`'s own refusal to mix the two) -- a production build ships no
Bungie API key to the browser at all, by construction, not by a reviewer remembering to pass the right flag.
Before building anything it also refuses unless `[env.production.vars].WRITES_ENABLED` in `wrangler.toml` is
the literal string `"false"` -- a cheap preflight on top of `tests/ci_guard_tests.js`'s own static check,
run again at the moment a real artifact is about to be produced. After building, it runs the existing release
inventory check (`site-inventory.js --worker`) and `checkNoBrowserKey` against the actual output -- not a
fixture, the real `.site` directory -- and removes `.site` and exits 1 on any finding from either. Tests:
`tests/build_production_tests.ps1` (local, no Cloudflare credential, no wrangler call -- this script never
makes one).

This script only builds and verifies a site folder on disk. **It does not deploy anything.**

- **Deploying** the Worker now has its own reviewed wrapper: `tools/deploy/deploy-production.ps1` (section
  9.3), mirroring `deploy-staging.ps1`'s own discipline exactly (pinned Wrangler only, every deployment
  input fingerprinted, an authenticated read-back) plus production's own additions (`checkNoBrowserKey`
  instead of a key fingerprint, a `WRITES_ENABLED` preflight, Access protection confirmed before any
  secret is entered, served-build confirmation deliberately deferred on the first deployment, and a
  rollback refusal unless a genuinely distinct previous version exists).
  `tools/deploy/verify-deploy.js` now builds `--env production` arguments under the exact same clean-tree/
  build-id/HEAD checks staging already has (confirmed by `tests/ci_guard_tests.js`'s own assertions).
  Running `wrangler deploy --env production` directly, outside this wrapper, remains possible and remains
  the owner's own documented bypass -- use the wrapper.
- **The post-deploy exposure check**: `tools/deploy/verify-production-access.js --host <production hostname> [--build <build id>]`.
  Plain signed out requests, no Cloudflare token, no Bungie credential. The site must open without a login, serve one stamped
  build, carry no Bungie key and answer game data; six admin addresses (`/admin`, `/api/admin` and variants) must each be
  answered by the Cloudflare Access login for this host. A refusal by the app itself is not accepted there: it would mean the
  request got past Access. **It cannot see whether a second factor is asked** (the login address looks the same, and an
  application can inherit a disabled organization setting), so the owner confirms that at every release. The operations monitor
  uses the same checks every 6 hours. Tests: `tests/verify_production_access_tests.js`.
- **The server-side key itself stays owner-attested, the same way M16's own served build id is**
  (`docs/staging-setup.md` section 7: "the served build id is owner attested (admin console)"). The build
  check above proves the *browser* carries no key; it cannot prove which key `wrangler secret put
  BUNGIE_API_KEY --env production` (step 5) actually stored, since that value is never read back by any
  script here and the Worker's own outbound calls carry no identifying header a credential-free check could
  observe. Confirm by hand, at entry time, that the value being piped in is this Worker's own production key
  (from the Bungie application created in step 4) and not staging's or the GitHub Pages production
  application's -- the existing `tools/deploy/key-fingerprints.json` mechanism checks the *browser-facing*
  key for staging and GitHub Pages builds; it has nothing to check here, by design, since this build carries
  none. A fingerprinted stdin-entry mechanism for the server-side secret itself is a possible future
  addition, not built here -- scope kept to what a key-free *build* can verify about itself.
- **Rollback, default fail-closed**: no production-specific rollback runbook exists yet
  (`docs/disaster-recovery.md` covers the application generally; a production equivalent of
  `docs/05i-checkpoint-5-review.md` section 7.4 is a prerequisite for the first real deploy). Until one
  exists, the default on any production incident is to **pause** (stop serving the production Worker, or
  revert to the last known-good deployed version through Cloudflare's own versioning) rather than to
  improvise a fix that reintroduces a key or weakens a check -- the same default direction the owner already
  chose for the automation-key rollback plan (PR #157): fail closed, never reintroduce exposure as a
  convenience.
- **One-time provisioning (analogous to 05M M17's staging API key store):** a production secret-store entry
  does not exist yet. This is its own, separate decision -- do not reuse the staging entry
  (`tools/deploy/secret-store-admin.ps1 -Name staging-api-key`) for production's key.
- **CodeQL/CI**: nothing in `.github/workflows/` dispatches anything to production; this stays entirely an
  owner-run, local-machine procedure, same as staging. `tests/ci_guard_tests.js` now also asserts that no
  tracked file constructs a real `wrangler deploy ... --env production` invocation, with a verified negative
  control, and (now that `build-production-site.ps1` exists) that it specifically requires `--gateway-reads`
  and runs `checkNoBrowserKey` -- so the day either invariant regresses, this test fails on its own.

**None of this is deployment authorization.** Building and verifying a key-free site folder, and having a
credential-free post-deploy check ready, are both prerequisites for a safe deploy -- not a decision to make
one. The actual `wrangler deploy --env production` step still needs its own wrapper, its own review, and the
owner's own separate, explicit GO, exactly as stated above.

## 8. Tests that already cover this configuration

`tests/ci_guard_tests.js` checks that `worker/app/wrangler.toml` names no real account, route, or zone, and
holds no secret value -- confirmed to still pass with `[env.production]` added. New isolation assertions in
the same file (with a verified negative control) prove `[env.production]`'s database id, database name,
Worker name, and `APP_ORIGIN` all differ from `[env.staging]`'s, and that `WRITES_ENABLED = "false"` and no
`SIGNIN_ALLOWLIST_FAIL_CLOSED` hold specifically inside the production section -- not just somewhere in the
file. `tests/mutation_audit_tests.js`
confirms every write path in `worker/app/src` is still classified (unaffected -- no source file changed, only
`wrangler.toml`). `tests/cloud/*.mjs` (via `e2e_cloud_unit.py`, `e2e_cloud_refresh.py`, `e2e_cloud_robust.py`,
`e2e_cloud_admin.py`, `e2e_cloud_app.py`) exercise the shared server-side code against a local D1/Miniflare, not
against any real Cloudflare account or environment name -- confirmed to still pass unchanged, demonstrating
this migration adds a deployment target without touching the code staging and local already share.
`tests/build_production_tests.ps1` exercises the real `build-production-site.ps1` against this
repository's own `worker/app` (a real build, a disposable output directory, no Cloudflare credential, no
wrangler call) -- a successful build, `-ApiKey` refused, a missing `-Build` refused, the `WRITES_ENABLED`
preflight refused on `"true"` and allowed on `"false"`, and a negative control proving that preflight reads
the production section specifically, not just anywhere in the file.
`tests/verify_production_access_tests.js` exercises `verify-production-access.js` against a fake `fetch` (each admin address
against every other kind of answer, each way the public site can be wrong, waiting for a new build, bad arguments).
`tests/deploy_production_tests.ps1` covers the wrapper with a fake Wrangler: exposure outcomes, writes read back from the
deployed version, rollback by version id, and the live check.

## 9. The owner-run deployment sequence, consolidated

### 9.0 A release, now that production is live

The owner runs every step. Each deployment needs its own approval. From a clean checkout of the approved commit on `main`, outside
OneDrive, after `npm ci` in `worker/app`; the build id is the first 8 characters of that commit:

```powershell
.\tools\deploy\deploy-production.ps1 -LiveCheck                                          # what is live, and is it safe
.\tools\deploy\build-production-site.ps1 -Build <build id>
.\tools\deploy\deploy-production.ps1 -Build <build id>                                   # verification only
.\tools\deploy\deploy-production.ps1 -Build <build id> -Deploy -AuthorizeDeploy <build id> -Authorization <id>
```

The one-time authorization is issued for exactly this build after your approval (9.9). Finish any `wrangler secret put` before you
approve: it changes the live version, and the approval names the version that must be live.

1. **Write down the version id** that `-LiveCheck` (and every later step) prints. It is the way back.
2. The deploy is refused without a valid authorization, if another version is live than approved, if the build is live already, if an
   earlier attempt is not settled (9.9), if in-game writes are not `"false"`, if the build carries a key, or if the live version cannot be read.
3. Afterwards the wrapper reads from Cloudflare that the deployed version itself has writes off, checks that the public site opens
   and serves exactly this build, and that Access stops `/admin` and `/api/admin`. Then it asks for the build shown in the
   admin console: open that in a private window and **confirm it asks for the second factor**.
4. **Do not enter the secrets again.** They stay. Each `wrangler secret put` makes a new live version *without* the build tag.
5. Migrations are separate and manual (section 2). Check whether the release has any before deploying.

| Exit code | Meaning | Do |
|---|---|---|
| 0 | as intended | finish the acceptance checks |
| 10 | nothing was deployed | fix and start again |
| 20 | live, but a check failed, or the site fails players | read the lines marked FAIL, then decide: fix forward or roll back (9.7). "Bungie is in maintenance": wait, a rollback does not help |
| 21 | live and read back; you did not confirm the build shown in the admin console | confirm it |
| 22 | admin protection or writes off not confirmed | act now: 9.4 |
| 30 | the outcome of the upload is unknown, or an attempt is still open | never repeat it; look with `-Build <build id> -ReadBackOnly`, settle with `-Reconcile` (9.9) |

**Verified production versions** (add a line after each accepted release):

| Build | Worker version id | Live since (UTC) | Notes |
|---|---|---|---|
| `905ef605` | `ec74e2c1-5b4d-4b58-aba9-0de8e9371fd6` | Dec 21 2026 05:12 | no build tag: made by the last of the ten secret entries. The nine versions before it are intermediate steps of that evening; do not go back to them |

### 9.0a Turning in-game changes on

A production release with `WRITES_ENABLED = "true"` needs all of these, or nothing is built or deployed:

| What | Rule |
|---|---|
| `wrangler.toml` | the literal `"false"` or `"true"`, once, in `[env.production.vars]`; anything else is refused |
| Build | `build-production-site.ps1 -Build <id> -AuthorizeWrites <the same id>` |
| Deploy | `deploy-production.ps1 -Build <id> -Deploy -AuthorizeDeploy <id> -Authorization <auth> -AuthorizeWrites <id>` |
| One-time authorization | its file must hold `"writes": "on"`. Without it, or with any other value, the deployment is refused; with it and writes `"false"`, refused too |
| Read back | the deployed version must show writes on, else exit 22 |
| Later checks | `-LiveCheck -ExpectBuild <id> -AuthorizeWrites <id>`; without the last part, writes on is reported as exit 22 |
| Rollback | only to a version with writes off. `-AuthorizeWrites` is refused with `-Rollback` |

**The tool that issues authorizations does not write `"writes": "on"` yet**, so a production release with writes on cannot be
done until it does. That is a separate change, outside this repository.

The release commit that sets `"true"` also has to change `tests/ci_guard_tests.js`, which requires production to be `"false"`.
That is on purpose: turning writes on is a reviewed change to both.

The order, each numbered step the owner's own decision:

1. **Migration `0004`** (`worker/app/migrations/0004_action_ops_pending.sql`, an index on unfinished changes): apply it to the
   production database. Builds from before it run unchanged with it, and the newer build also runs without it.
2. **Old settings:** count the accounts whose own setting is on from earlier, and turn them all off, so that nobody's old
   choice starts to count: `UPDATE game_changes SET allow = 0 WHERE owner <> '*';`
3. **Bungie:** confirm that the production Bungie application may move and equip items. Players may need to sign in again.
4. **Owner accounts:** confirm that `ADMIN_BNET_IDS` holds the account the owner plays with.
5. **Release with writes on** (`WRITES_ENABLED = "true"` in its own commit). The write switch is off, so nothing can be sent
   (`write-control.md`).
6. Set the switch to **Owner only**, do the owner's checks, look at Write control, the security events and Cloudflare's metrics.
7. Set it to **Everyone** only after that.

Never go back to a build from before the write switch while writes are on: it does not read the switch. Production's way back
always has writes off. **Staging** keeps writes on by decision: its build from before the switch (`c328a585`) makes changes
possible again for accounts that turned them on, whatever the switch says.

### 9.0b The first deployment (history)

Everything below is the owner's own, by-hand sequence -- the guarded scripts (9.2, 9.3, 9.4, 9.6, 9.7) do
real verification and, with explicit authorization, a real deploy, but they are only ever run by the
owner's own hands, and nothing in this session has executed any of them. It exists so the full path from
"nothing deployed" to "a real, verified production deployment" is written down in one place, **in the
order that is actually safe** (build and deploy and verify, through both Wrangler and Access, before any
secret is ever entered -- never the reverse), rather than scattered across sections 1-8.
**Reading this section is not performing any of it.**

### 9.1 Prerequisites (confirm before starting)

1. PR #158 (Phase A config), PR #159 (Phase B gateway) and PR #160 (the guarded build script and the
   post-deploy Access check) are all merged to `main` -- done.
2. The production deploy wrapper itself (`deploy-production.ps1`, section 9.3) is reviewed and merged --
   **the owner's own decision, not assumed by writing this section.**
3. Step 4's Confidential Bungie OAuth application exists, with its client id, client secret and API key
   copied somewhere the owner controls (a password manager, not this repository, not this chat).
4. The whole-site and admin Cloudflare Access applications exist (owner reports already done, section 3) and
   their team domain and Application Audience (AUD) tag are in hand for step 9.5 below.

**The order below is deliberate and load-bearing, not interchangeable**: build and deploy come BEFORE
secrets are ever entered. `wrangler secret put` triggers Cloudflare's own redeploy of whatever code is
*already live* -- entering secrets before any verified code has been deployed would mean the very first
thing ever served is unverified (there is nothing, or whatever happened to be live, for that first secret's
own implicit redeploy to reuse). Doing it in this order also removes a real deadlock: the admin console
(used in 9.6 to confirm the served build id) depends on `ACCESS_TEAM_DOMAIN`/`ACCESS_AUD`, which do not
exist until 9.5 -- so the wrapper explicitly defers that one confirmation on the first deployment, rather
than asking for something that cannot exist yet.

### 9.2 Build the site (automated by this PR, run by the owner)

```powershell
cd worker/app
..\..\tools\deploy\build-production-site.ps1 -Build <build id>
```

Produces `.site`, refuses to proceed if `WRITES_ENABLED` is not `"false"`, and refuses to report success if
`checkNoBrowserKey` finds anything. A clean run prints `production build ok: <build id>`. **This step alone
does not deploy anything.**

### 9.3 Deploy, verified through Wrangler (first deployment)

`tools/deploy/deploy-production.ps1` mirrors `deploy-staging.ps1`'s own discipline (pinned Wrangler only,
every deployment input fingerprinted, a byte-for-byte compile comparison, an authenticated
`deployments list` + `versions view` read-back that confirms the served build id -- all via `deploy-
guard.js`'s own, unchanged, environment-agnostic checks). Beyond what staging checks, it also: refuses
unless the build is genuinely key-free (`checkNoBrowserKey`, not the staging key-fingerprint check, which
does not apply to a gatewayReads build); preflights `WRITES_ENABLED == "false"` twice (before verification
and again immediately before the real upload); and confirms Access protection post-deploy (9.4) before it
will say anything succeeded.

```powershell
cd worker/app
..\..\tools\deploy\deploy-production.ps1 -Build <build id>                 # verification only (default)
..\..\tools\deploy\deploy-production.ps1 -Build <build id> -Deploy -AuthorizeDeploy <build id> -Authorization <id>   # 9.9
```

Verification-only is the default, same as staging -- nothing is deployed until `-Deploy` and
`-AuthorizeDeploy <the same build id>` are both given, naming the build id out loud, not a bare switch.

**On the FIRST deployment ever**, a successful run reports `DEPLOYED, WRANGLER-VERIFIED, ADMIN PROTECTED.
SERVED-BUILD CONFIRMATION DEFERRED` and exits 0 -- the Wrangler read-back and the Access check (9.4) both
ran and passed, but the admin-console served-build confirmation (9.6) is explicitly deferred, for the
reason in 9.1. **On any later deployment** (secrets already in place from before), the same run completes
the served-build confirmation inline and reports `DEPLOYED AND VERIFIED`.

**If acceptance (the served-build confirmation) fails while this is still the only deployment ever made**
(9.6 below, run after 9.5, reports `POST-DEPLOYMENT VERIFICATION FAILED` or `SERVED BUILD NOT CONFIRMED`),
the script's own message explicitly adds: *"This is still the only production deployment ever made -- there
is no other known-good state to fall back to. DISABLE EXPOSURE NOW."* This is deliberately stronger than
the same failure's message on a later deployment, where a genuinely verified earlier version may exist to
fall back to (9.7) -- on the first one, nothing does.

Running `wrangler deploy --env production` directly, outside this wrapper, is still possible (the same
documented bypass staging has always had) and still bypasses every one of the checks above -- use the
wrapper. Tests: `tests/deploy_production_tests.ps1` (fake Wrangler, fixture only, no real Cloudflare
account).

### 9.4 Admin protection and the public site

`deploy-production.ps1` checks this after every deployment and in `-LiveCheck`. It can also be run alone, any time:

```powershell
node tools/deploy/verify-production-access.js --host d2rc-app-production.d2commandcenter.workers.dev
```

**If an admin line fails** (exit 3, or exit 22 from the wrapper): act now. In the Cloudflare dashboard, restore the Access application
for `/admin` and `/api/admin`. If that takes time, take the Worker's address offline first. `WRITES_ENABLED` being `"false"` does
not make an unprotected admin console safe: it stops in-game writes only.

**If only a site line fails** (exit 4, or exit 20): players are affected, nothing is exposed. A login wall in front of the site means an
Access application covers more than the admin addresses.

**Second factor**: the check cannot see it. Confirm it by hand at every release, and check the MFA tab of the admin application if it
is not asked (it can inherit a disabled organization setting).

### 9.5 Cloudflare secrets, in this order, under your own explicit authorization (owner's own machine)

Only once 9.3 reports success (deployed, wrangler-verified, Access-protected) does this step happen:

```powershell
cd worker/app
npx wrangler secret put BUNGIE_CLIENT_ID --env production
npx wrangler secret put BUNGIE_CLIENT_SECRET --env production
npx wrangler secret put BUNGIE_API_KEY --env production
npx wrangler secret put TOKEN_KEY_CURRENT --env production
npx wrangler secret put TOKEN_KEY_V1 --env production
npx wrangler secret put HASH_KEY --env production
npx wrangler secret put ACCESS_TEAM_DOMAIN --env production
npx wrangler secret put ACCESS_AUD --env production
npx wrangler secret put ADMIN_BNET_IDS --env production
npx wrangler secret put ADMIN_ACCESS_EMAILS --env production
```

Each value's source is in step 5 above; `TOKEN_KEY_V1` and `HASH_KEY` are freshly generated, never copied
from staging or local development. **This is the one point where the production Bungie API key is entered,
and it is never read back or fingerprinted by anything in this repository afterward** (section 7's
key-crossing note) -- confirm by eye, at entry time, that the value being piped in is this Worker's own
production key (step 4), not staging's or the GitHub Pages production application's, before pressing enter.
`ADMIN_WA_ENROLL_CODE` (the admin passkey) is a later step, after this is done -- not entered here.

**Each `wrangler secret put` redeploys the SAME already-verified code from 9.3 with the new secret added --
it does not rebuild or accept different code.** Do not deploy anything else (no new build, no re-run of
`-Deploy`) until all ten secrets are entered. This is the owner's own deliberate, explicit action throughout
-- nothing in this repository runs any of these commands.

### 9.6 Complete served-build confirmation (now reachable)

Only after 9.5 is finished -- the admin console needs `ACCESS_TEAM_DOMAIN`/`ACCESS_AUD` to work at all:

```powershell
..\..\tools\deploy\deploy-production.ps1 -Build <the same build id> -ReadBackOnly -ServedBuild <the value the admin console now shows>
```

A clean run reports `READ BACK AND VERIFIED`. **The deployment is not considered fully confirmed until
this passes** -- 9.3's own deferred result on a first deployment is deliberately partial, not a substitute
for this step.

### 9.7 Rollback (by version id; the script never picks one and never runs it)

```powershell
.\tools\deploy\deploy-production.ps1 -Rollback                                   # lists what was live before; refuses
.\tools\deploy\deploy-production.ps1 -Rollback -RollbackVersion <version id>     # checks it, prints the exact command
```

It gives a command only when nothing here is open: no other run holds the lock, every earlier attempt is settled, no program on this PC is
changing production, and all of that could be read, the records folder included. Otherwise it says `ROLLBACK REFUSED` (exit 10). There is no switch around it, and waiting alone
settles nothing: `-Reconcile` first, and if that says `NOT CLEAR`, you decide (9.9). An unfinished upload could arrive after your rollback and replace it,
also when the rollback is done in the dashboard. If the site has to be stopped before that, take its address offline there (9.4).
For staging, `.\tools\deploy\deploy-staging.ps1 -Rollback -RollbackVersion <version id>` is the same kind of preview. In-game writes may be on there; a
difference is shown.

**When**: sign-in or reading gear fails for players, pages do not load, or error 1102 appears clearly more often than before, and it
cannot be explained within minutes. For an open admin console, close it first (9.4).

Take the id from the table in 9.0. `-RollbackTarget <build id>` also works when exactly one earlier version carries that tag; versions
made by a secret change carry none. Neither a tag nor a place in the list proves that a version was verified. **Naming it is your own
statement that it was.** The script refuses a version that was not live in production recently, is live already, does not have in-game
writes off, uses another database or address, still holds a one-time admin enrollment code, or lacks a secret or binding the live
version has (a version keeps the secrets it was made with). If the newer release added a secret that the older build never used, name
it: `-AcceptMissing <NAME>`. It compares names: it cannot know whether a secret's value was right.

Then run the printed command yourself. Wrangler asks for a reason and for a confirmation that must name the same version. If it also
says that secrets changed since then, stop unless you know which one and why. Then check, with both ids from the table:

```powershell
.\tools\deploy\deploy-production.ps1 -LiveCheck -ExpectVersion <version id> -ExpectBuild <build id>
```

**The database is not rolled back.** `905ef605` and `main` use the same three migrations, so going back needs no database step. A release
that adds one must say here how to go back.

If no target can be named with confidence, do not roll back: fix forward with a new verified deploy, or take the Worker's address offline.

Either way:

1. If the finding is itself a secret or Access misconfiguration, **pause rather than patch under pressure**:
   there is nothing time-critical enough here to justify reintroducing a key or weakening a check as a quick
   fix -- the same default direction the owner already chose for the automation-key rollback plan (PR #157).
2. After any rollback or fix run `-LiveCheck` before considering the incident closed.

No FORMAL, written incident runbook exists yet (section 7) -- the behavior above is enforced by the script
itself, not only described in prose, but a fuller runbook (escalation, communication, a production
equivalent of `docs/05i-checkpoint-5-review.md` section 7.4) remains its own, separate, not-yet-started
piece of work.

### 9.8 What this section does not change

9.2 restates step 7; 9.3, 9.4, 9.6 and 9.7 restate `deploy-production.ps1` and
`verify-production-access.js`, in the order those scripts actually enforce (build and deploy, verified
through Wrangler and Access, *before* secrets -- never the reverse); 9.5 restates step 5. `-Rollback`
never treats a deployment count or a bare version tag as proof of a verified target by itself -- it only
ever shows the owner the raw candidates, or checks an owner-named `-RollbackTarget` against them; the
verification claim itself is always the owner's own, never this script's. The one genuine remaining gap is
a FORMAL, written incident/rollback runbook (escalation, communication) beyond what `-Rollback` and the
Access-protection check already enforce in code -- its own, separate, not-yet-started piece of work.

### 9.9 The deployment lock

On Dec 24 2026 two sessions deployed the same build 52 seconds apart. Since then both deploy scripts, staging and production, refuse that.

**What a real deployment needs**, besides `-Deploy -AuthorizeDeploy <build id>`: `-Authorization <id>`. That is a small file in
`<your user folder>\.d2rc-deploy\authorizations`, written by your own release process after you approved, never by the deploy script. It names one
environment, one build and its full commit, the page test run that passed on that commit on `main`, the version that must be live before (`none` for a first deployment), who may use it (one session, or
your own terminal) and an end time, two hours at most. It works once. A run that stops before the upload (exit 10) does not use it up.

**What stops a run before anything is sent:**

| It says | Meaning | Do |
|---|---|---|
| `ANOTHER DEPLOYMENT RUN HOLDS THE LOCK` | a run for this environment is active on this PC | wait. Never delete the lock file |
| `AN EARLIER DEPLOYMENT IS NOT SETTLED` | nobody knows yet what became of an attempt | `-Reconcile` |
| `UNEXPECTED LIVE VERSION` | something else was deployed since the approval | find out who, then approve again |
| `NO DEPLOYMENT RECORDS` | the records folder is missing. Missing records do not mean that nothing was deployed | find it. Only if this PC never deployed (a new PC): `-Reconcile` starts an empty one. Until then nothing is deployed and no rollback command is given |
| `ALREADY LIVE` | this build is live | nothing to do |
| `the live version carries no build id` | a secret change made that version, so its build cannot be read | the authorization must also name the live build. In production the public page must show the same one. If the page is down, go back first to a version with a build tag (9.7), then fix forward |
| `is not on main`, `does not know origin/main` | the commit was not merged, or this checkout is behind | deploy only merged commits; `git fetch origin` |
| `only the saved login of wrangler`, `move the folder in which wrangler keeps its login` | a `CLOUDFLARE_*` or `CF_*` variable is set, or `XDG_CONFIG_HOME`, `APPDATA` or `USERPROFILE` points elsewhere | remove or correct it in that terminal |
| `worker/app/.env exists` | Wrangler would read that file by itself | move it away |
| expired, used already, another session, another build | the authorization does not fit | a new approval |

**After an interruption** (a closed window, a crash, a time limit, an error of wrangler): the attempt stays open and blocks every further deployment to
that environment, also after a restart of the PC. A few minutes later:

```powershell
.\tools\deploy\deploy-production.ps1 -Reconcile
```

It sends nothing. It checks that no process of the attempt is left, reads what is live, and settles the attempt as `deployed` or `not-deployed` if that is
clear. An unreadable record does not say how long to wait: then 35 minutes from its last change count. If it is not clear (another version is live, a rollback since, a first deployment, an unreadable record), it stays open and you decide: approve closing exactly
that attempt, then `-Reconcile -Authorization <id>`. That records `closed-by-owner`. It does not deploy and does not roll back.

**Never blocked:** `-LiveCheck` and `-ReadBackOnly`. `-Rollback` gives no command while an attempt is open or an upload runs (9.7). That check is true only
for the moment it is made: run the printed command at once.

**The records** in `attempts` hold build, commit, version ids, times and the outcome; no key, no login, no wrangler output. Keep them. They cannot be moved with an
environment variable, and without a writable folder nothing is deployed.

**What it cannot do:**

- Cloudflare has no "deploy only if version X is still live". Between the last look and the change a few seconds remain in which somebody can change production
  outside these scripts: wrangler by hand, `wrangler secret put`, the dashboard, another PC, a checkout from before this lock. That is noticed right
  afterwards (exit 20, the attempt stays open), not prevented.
- It protects against mistakes and double starts, not against somebody who changes the files on purpose. The session name is not a password.
- It covers one PC and one Windows user.
- It does not know who is signed in to Wrangler. The saved login works in every folder of this Windows account, also in a checkout from before the lock.
  Signing Wrangler out between releases closes that, but ends the login at Cloudflare. A login of another kind (a token stored elsewhere) is not affected.
- `-Rollback` finds uploads of other folders only while their program runs and shows its command line. It does not see a script that was typed into an open
  terminal and has not started Wrangler yet, another PC, or the dashboard.
- After a restart of the PC in the middle of an upload nobody can say from here whether it arrived. The attempt stays open until it is settled. Whether
  Cloudflare can still finish an upload after the waiting time was never seen and is not promised.

Taking the lock out again: revert the pull request that added it. The files in `.d2rc-deploy` then have no effect. Settle an open attempt first.

Tests: `tests/deploy_state_tests.js` (records), `tests/deploy_lock_tests.ps1` (both scripts, real processes, fake Wrangler). CI runs them on Linux; what only
Windows shows (stopping a process tree, a killed window) needs a run there: `powershell -NoProfile -File tests\deploy_lock_tests.ps1`.

### 9.10 The release folder

One folder only for releases, never one that is used for work. Prepare it after the pull request with the lock is merged and accepted; nothing here deploys.

1. A new, empty, non-synchronized folder (not OneDrive). An existing checkout is not reused and not deleted.
   `git -C <main checkout> fetch origin`, then `git -C <main checkout> worktree add --detach <new folder> <full commit>`.
2. In it: `git status` is clean, `git merge-base --is-ancestor HEAD origin/main` succeeds, and `tools\deploy\deploy-state.js` exists. Without that file it is
   a checkout from before the lock: stop.
3. In `worker\app`: `npm ci --ignore-scripts`. No copy or link of another folder's `node_modules`. No `.env` or `.dev.vars` file. No `CLOUDFLARE_*` or `CF_*`
   variable in the terminal.
4. Read only: `deploy-production.ps1 -LiveCheck` (exit 0) and `deploy-staging.ps1 -Build <live build> -ReadBackOnly` (exit 21 without the build you read in
   the console). Both must name the versions you expect.
5. Build for one environment, then the matching script with only `-Build <build id>`: it verifies and deploys nothing. Staging and production builds replace
   each other in `.site`, so build right before each use.
6. For the next release: `git fetch origin`, `git checkout --detach <full commit>`, then steps 2 to 5 again.

An older checkout with a built `worker\app\.site` and Wrangler installed can deploy without the lock. Removing or changing one needs the decision of
whoever uses it. Never delete through a link: some test copies share one `node_modules` folder.
