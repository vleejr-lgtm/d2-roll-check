# Production setup: the owner's exact steps (pre-Milestone-06 migration, Phase A + Phase B merged)

**Nothing here is deployed.** No Worker named `d2rc-app-production` exists yet, and no secret has been
entered. `worker/app/wrangler.toml`'s `[env.production]` section now carries the owner's confirmed D1
database id and planned hostname (Dec 20 2026); the Access application's team domain and audience are still
to be wired in as secrets (step 3/5). This document is the exact sequence to provision the Worker's secrets,
the guarded build (section 7), and the now-existing guarded deploy wrapper and rollback procedure (section
9) -- it does not deploy anything itself, and no step here should be read as authorization to deploy.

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

**Resolved, confirmed by the owner Dec 20 2026:** the whole-site Access application's own policy is
intentionally owner-only for now, for initial production validation -- not a misconfiguration, and not yet
open to players. It is expected to widen at launch. Until then, step 6's "sign-in stays open to any Bungie
account" describes the application-level check only (`worker/app/src/auth.js`), not what is actually
reachable today -- the whole-site Access policy is the stricter of the two gates right now.

1. Confirm the whole-site application's domain matches `[env.production.vars]`'s own `APP_ORIGIN`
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

**This is the application-level check only -- see section 3.** The whole-site Access application's own policy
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
- **The post-deploy, credential-free Access check now exists too**: `tools/deploy/verify-production-access.js
  --host <production hostname>`. Three plain, unauthenticated HTTP requests (`/`, `/api/public/manifest`,
  `/admin`), read for status code and redirect target only -- no Cloudflare API token, no Bungie credential.
  Confirms the whole-site Access policy actually blocks an unauthenticated request to **every** path on the
  host, the signed-out public read routes included (the owner's own policy is confirmed owner-only for now,
  so this is expected to hold until that policy widens at launch), and that `/admin` shows an MFA challenge,
  never a bare sign-in with no second factor -- the standing admin-MFA-inherit-trap finding is exactly the
  kind of drift this exists to catch, on every release, not only the first one. Run this once a deploy
  exists and before trusting it with anything real. Tests: `tests/verify_production_access_tests.js` (fake
  fetch, no real network).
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
`tests/verify_production_access_tests.js` exercises `verify-production-access.js` against a fake `fetch`
(every Access-blocked shape, an unblocked 200 with real content, an unblocked 200 with this app's own API
shape, a redirect to a non-Access host, and a failed request) -- no real network, nothing deployed. Nothing
here has been tested against a real production deployment.

## 9. The owner-run deployment sequence, consolidated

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

### 9.3 Deploy, verified through Wrangler (automated by this PR, run by the owner)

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
..\..\tools\deploy\deploy-production.ps1 -Build <build id> -Deploy -AuthorizeDeploy <build id>
```

Verification-only is the default, same as staging -- nothing is deployed until `-Deploy` and
`-AuthorizeDeploy <the same build id>` are both given, naming the build id out loud, not a bare switch.

**On the FIRST deployment ever**, a successful run reports `DEPLOYED, WRANGLER-VERIFIED, ACCESS-PROTECTED.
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

### 9.4 Access protection, confirmed before secrets are ever entered

`deploy-production.ps1` runs this check itself as part of 9.3, and it can also be run alone, any time:

```powershell
node tools/deploy/verify-production-access.js --host d2rc-app-production.d2commandcenter.workers.dev
```

All three checks (`/`, `/api/public/manifest`, `/admin`) must report `ok`. A `FAIL` on `/` or
`/api/public/manifest` means an unauthenticated request reached real application content -- whole-site
Access is not actually enforcing. A `FAIL` on `/admin` means the admin application's MFA challenge did not
appear -- check the Access policy's MFA tab directly (the standing admin-MFA-inherit-trap finding: a
disabled organization-wide MFA setting can silently override a correct-looking per-application policy).

**If this fails, inside `deploy-production.ps1` or run alone: disable the Worker's exposure now** (remove
its route, or pause it, from the Cloudflare dashboard) before doing anything else. `WRITES_ENABLED` being
`"false"` does **not** make an unprotected Worker safe -- it stops in-game writes only, never read exposure
or the admin surface. Do not proceed to 9.5 while this is failing.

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

### 9.7 Rollback (fail-closed; never auto-qualifies a target from count or tag alone)

```powershell
cd worker/app
..\..\tools\deploy\deploy-production.ps1 -Rollback
```

A deployment count, or a bare version tag, is **never by itself evidence that a candidate was a verified
deployment** -- Cloudflare records a `workers/tag` annotation for any tagged `wrangler deploy`, this
wrapper's own or a raw manual one alike, and nothing server-side distinguishes the two. So this script never
recommends a rollback target on its own judgment. Run with no target, it reads the current deployment state
(read-only, the same pinned Wrangler) and always refuses, one of two ways:

- **Fewer than two deployments exist** (the first deployment ever, or any state with only one on record):
  refuses outright -- one deployment is the *current* state, never a fallback to restore.
- **Two or more exist, but no `-RollbackTarget` was named**: refuses and lists every candidate's own
  version id and build tag (read-only; no new tracking -- the same version/deployment reads this wrapper
  already makes elsewhere) so the owner can recognize, from their *own* record of what they deployed and
  verified (console output kept from a prior 9.3 run, or this runbook's own log), which one -- if any -- is
  safe. **This script never guesses.**

Either refusal is explicitly NOT a rollback: leave the Worker as-is and fix forward with a new, fully
re-verified deploy through 9.2-9.3 again, or disable the route/Worker entirely from the Cloudflare dashboard
(9.4's own guidance) if even that is too much exposure. **Never invent a "previous version" to roll back to,
and never treat `WRITES_ENABLED = "false"` as a reason this is any less urgent -- it says nothing about read
exposure.**

Only once the owner has identified, from their own record, a build they have independently confirmed was
verified, re-run naming it explicitly:

```powershell
..\..\tools\deploy\deploy-production.ps1 -Rollback -RollbackTarget <that build id>
```

The script confirms a deployment carrying that exact tag exists somewhere in the production history (and
is not the current deployment), then prints the exact `wrangler rollback --env production` command for the
owner to run themselves -- this script never runs it. Wrangler itself will ask which version it is rolling
back to; confirm it names the version identified above, specifically, before accepting. **Naming the tag is
the owner's own claim that they verified it, exactly as load-bearing as `-AuthorizeDeploy` already is for a
real deploy** -- the script's own tag match is a sanity check against a typo or a target that was never
deployed here at all, not proof of verification, which nothing server-side can supply.

Either way:

1. If the finding is itself a secret or Access misconfiguration, **pause rather than patch under pressure**:
   there is nothing time-critical enough here to justify reintroducing a key or weakening a check as a quick
   fix -- the same default direction the owner already chose for the automation-key rollback plan (PR #157).
2. Re-run 9.4 (Access) and, if a rollback happened, 9.6 (`-ReadBackOnly`) after any rollback or fix, before
   considering the incident closed.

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
