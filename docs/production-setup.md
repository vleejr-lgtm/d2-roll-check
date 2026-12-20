# Production setup: the owner's exact steps (pre-Milestone-06 migration, Phase A)

**Nothing here is deployed.** No Worker named `d2rc-app-production` exists yet, and no secret has been
entered. `worker/app/wrangler.toml`'s `[env.production]` section now carries the owner's confirmed D1
database id and planned hostname (Dec 20 2026); the Access application's team domain and audience are still
to be wired in as secrets (step 3/5). This document is the exact sequence to provision the Worker's secrets
-- it does not deploy anything, and no step here should be read as authorization to deploy.

**Two-phase migration, owner-approved Dec 20 2026:**
- **Phase A (this document and its own PR):** configuration only -- reusing the same server-side architecture
  `worker/app` already implements and staging already exercises (Confidential Bungie OAuth, server-held
  tokens, D1-backed sessions, the admin console behind Cloudflare Access with a Worker-verified passkey).
  Live Bungie writes stay off (`WRITES_ENABLED = "false"`) until their own, separate, later approval. Sign-in
  stays open to any Bungie account (no invite allowlist) -- see step 6 for why this differs from staging on
  purpose.
- **Phase B (mandatory before any production deployment, tracked in a private record, not in this
  document):** closes the browser-key-exposure gap that reusing staging's architecture as-is does not close
  on its own. **Deploying the Phase A configuration without Phase B would ship a production Worker that
  still sends its own Bungie API key to every browser** -- the same exposure shape the existing GitHub Pages
  site and staging both already have. Phase A is safe to merge and review now because nothing in it is
  deployed; it is not safe to deploy on its own.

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

## 7. What is still not covered here

- **Phase B, mandatory before any production deployment, is implemented on its own branch, held for owner
  review -- not merged, and still not in this document.** It closes the exposure this Phase A configuration
  alone would leave (a signed-out and signed-in read gateway, upstream/operation restrictions, abuse
  controls, and `build-site.mjs --gateway-reads` + `site-inventory.js`'s `checkNoBrowserKey` for the build
  itself). Full detail is tracked in a private architecture record, not this public document, per the
  owner's own standing decision to keep security architecture and exposure detail out of the public
  repository. Do not deploy this Phase A configuration before Phase B is reviewed, merged, and **wired into
  whatever eventually builds and deploys the production site** -- Phase B existing on a branch does not by
  itself stop a production build from being made without `--gateway-reads`; nothing currently calls that flag
  for any real environment. Any production build/deploy wrapper built after Phase B merges must require
  `--gateway-reads` and a passing `checkNoBrowserKey` run against its own output as a hard precondition,
  exactly as it must require a valid key fingerprint today for the key-shipping builds that precede it --
  this is a requirement on that future wrapper, not something achievable without it.
- **Deploying** the Worker (`wrangler deploy --env production`) is its own step, after Phase B exists and is
  reviewed, after every secret in step 5 is entered, and after the owner's own separate, explicit GO on
  provisioning -- the same discipline as staging's own deployment gate (`docs/staging-setup.md` section 7),
  not assumed here.
- **No deploy wrapper exists for production yet.** `tools/deploy/deploy-staging.ps1` (M16) is staging-only by
  design (`docs/staging-setup.md`'s own text: "there is no production path"), and this migration does not
  change that. Building a production-equivalent wrapper (its own integrity checks, its own key-fingerprint
  rules, its own read-back verification) is explicitly out of this migration's own scope -- it is a
  prerequisite for any real deploy, not something this document or PR provides. Until it exists, do not run
  `wrangler deploy --env production` directly either; that step needs its own separate approval regardless of
  what tooling fronts it.
- **One-time provisioning (analogous to 05M M17's staging API key store):** a production API key store
  entry does not exist yet. This is its own, separate decision -- do not reuse the staging entry
  (`tools/deploy/secret-store-admin.ps1 -Name staging-api-key`) for production's key.
- **Key fingerprint row -- not added by this PR, a real prerequisite before any build tooling exists.**
  `tools/deploy/key-fingerprints.json` already has a `"production"` entry -- that is the existing GitHub Pages
  production application's own key, unrelated to this Worker's new, separate Confidential application's key.
  This Worker's own key needs its own distinctly-named entry (never reusing the `"production"` name, which
  would collide with the existing one) once a production build/deploy path exists to check it against --
  not added here because nothing in this repository's tooling yet reads it, and no real key value exists to
  fingerprint. Whoever builds that tooling must also update CLAUDE.md's own key-fingerprint table with the new
  entry and confirm it rejects the GitHub Pages production key, the staging key, and the automation key.
- **CodeQL/CI**: nothing in `.github/workflows/` dispatches anything to production; this stays entirely an
  owner-run, local-machine procedure, same as staging.
- Rollback and recovery steps for production specifically do not exist yet -- `docs/disaster-recovery.md`
  covers the application generally, but a production-specific rollback runbook (equivalent to staging's own,
  `docs/05i-checkpoint-5-review.md` section 7.4) is a prerequisite for the first real deploy, not provided
  here.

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
this migration adds a deployment target without touching the code staging and local already share. Nothing
here has been tested against a real production deployment.
