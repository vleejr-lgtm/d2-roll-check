# Staging setup: the owner's exact steps (05I checkpoint 5)

**Step 1 is done; nothing past it has been run.** The owner-initiated `wrangler login` in step 1 was completed
(Dec 1 2026, `docs/05i-checkpoint-5-review.md` section 16): Claude ran the command in the owner's own Terminal
panel, the owner's own browser completed the Cloudflare sign-in, and Claude never saw a password, a code, or the
stored OAuth token. That login was then used only for the read-only checks recorded in section 16 (account, plan,
existing resources). Every step from 2 onward is still only instructions for the owner to run, after the owner's
separate approval to actually provision (`docs/05i-checkpoint-5-review.md` section 8.1 and 16.7). Claude has not
created, changed, or deployed anything, and does not have the Bungie credentials this document describes.

Scope: one staging deployment, invitation-only, with live Bungie writes left off (`WRITES_ENABLED = "false"`).
`worker/app/wrangler.toml` already has a prepared `[env.staging]` section with placeholder identifiers; this
runbook fills in the real ones as they are created, in the owner's own `.dev.vars`-style notes or directly in a
private copy, never committed.

## 0. Before starting

- Decide H1's remediation: Cloudflare Access across the whole staging host (recommended, step 2 below) and, as a
  second independent layer, the `SIGNIN_ALLOW_BNET_IDS` secret (step 6). Both are covered here; use at least one.
- Decide M1: this runbook assumes the owner deploys from their own machine with `wrangler login` (no CI token). If a
  CI-deployed staging is wanted instead, that is a separate, later decision; do not reuse
  `D2-Roll-Check-CI-CD` (`docs/05i-checkpoint-5-review.md` M1).
- Have ready: a Cloudflare account (Workers Free), the GitHub-reported MFA already on it, and a Bungie.net developer
  account that can register applications at <https://www.bungie.net/en/Application>.

## 1. Wrangler authentication (owner's machine, no CI token) — done Dec 1 2026

```powershell
cd worker/app
npm ci
npx wrangler login
```

This opens a browser OAuth flow against the owner's own Cloudflare account (the same MFA-protected sign-in already
in place) and stores a local OAuth token for `wrangler`. No API token is created or copied into this repository or
into GitHub. Confirmed with `npx wrangler whoami`:

- Logged in as `vmflee@gmail.com`, account "Vmflee@gmail.com's Account", id `b7b5adde7dba378b5a2df06858b14006`.
- `GET /accounts/{id}/subscriptions` (read-only): zero active subscriptions — **the account is confirmed Free**,
  no Workers Paid, no other paid add-on.
- No D1 database of any name exists yet; `d2rc-staging` is available.
- No Worker named `d2rc-app-staging` exists yet; the name is available.
- **Done Dec 1 2026: the owner opened the Workers & Pages dashboard and set the account's subdomain to
  `d2commandcenter`.** Verified read-only. The exact values this gives the whole rest of this document:
  - `APP_ORIGIN`: `https://d2rc-app-staging.d2commandcenter.workers.dev`
  - Bungie OAuth Redirect URL (step 4): `https://d2rc-app-staging.d2commandcenter.workers.dev/auth/callback`
  - Bungie OAuth Origin header (step 4): `https://d2rc-app-staging.d2commandcenter.workers.dev`
- The `wrangler login` session's scopes do not reach the Zero Trust/Access API (`GET
  /accounts/{id}/access/organizations` answered 403), so whether Access already has a team domain set up still
  needs a look at <https://one.dash.cloudflare.com/> by the owner; it could not be checked from here.

Full record: `docs/05i-checkpoint-5-review.md` sections 16 and 17.

## 2. D1 database — created Dec 1 2026

```powershell
cd worker/app
npx wrangler d1 create d2rc-staging
```

Result: `database_id = "1fd19b51-8654-44a4-bfb1-6d6c55b14f03"`, region WNAM. `worker/app/wrangler.toml`'s
`[env.staging.d1_databases]` section now carries this exact id (no more placeholder), pushed to this pull request
for review before the next step ran.

Migrations (`0001_init.sql`, `0002_admin_reviews.sql`, the same files already tested locally,
`tests/cloud/schema_tests.mjs`):

```powershell
npx wrangler d1 migrations apply d2rc-staging --env staging --remote
```

Never run a destructive reset; this command only applies forward migrations. Status recorded in
`docs/05i-checkpoint-5-review.md` section 17.3.

## 3. Cloudflare Access: two separate applications, owner only to start (checkpoint 5, H1)

Neither application exists yet. **Configuring these does not need the Worker to be deployed first**: a
self-hosted Access application's domain is just a hostname string Cloudflare checks at its edge before any
request reaches an origin, and current Cloudflare documentation describes exactly this pattern (protecting a
`workers.dev` hostname by entering it directly as the application domain) without requiring that hostname to
already answer. If the dashboard behaves otherwise when this is actually attempted, stop and say so rather than
deploying anything to work around it.

If Zero Trust has no team domain yet, creating one (Zero Trust dashboard, first visit) is part of this step.

### 3a. The whole-site staging application

This is separate from the admin one below: it fronts every path on the staging host, including `/auth/callback`,
so an uninvited browser never reaches the Worker at all.

1. Zero Trust &rarr; Access &rarr; Applications &rarr; Add an application &rarr; **Self-hosted**.
2. Application name: `D2 Roll Check Staging`.
3. Application domain: `d2rc-app-staging.d2commandcenter.workers.dev`, no path (covers everything).
4. Session duration: short (for example 24 hours) &mdash; separate from, and in addition to, the app's own
   session cookie limits (`docs/authentication.md`).
5. Policy: **Allow**. Include: Emails &mdash; **to start, the owner's own email only** (confirm which address: the
   Cloudflare account's own `vmflee@gmail.com`, or another address the owner prefers to authenticate with here).
   Identity provider: Email OTP (Cloudflare's built-in one-time PIN) is enough for this application; multi-factor
   is not required here (the admin application below does require it). Invited players are added to this same
   policy later, once staging is otherwise verified; this is intentionally narrower than that for now.

### 3b. The admin dashboard application (separate, MFA required)

Exactly as `docs/admin-operations.md` already specifies, now with the real hostname:

1. Add a second, separate self-hosted application: `D2 Roll Check Staging Admin`.
2. Public hostnames: the same domain, `d2rc-app-staging.d2commandcenter.workers.dev`, with **two** paths added to
   this one application: `/admin` and `/api/admin` (both needed; `worker/app/src/admin.js` guards both).
3. Policy: **Allow**, Include: Emails &mdash; the owner's email only (same question as 3a: confirm the address).
4. **Require an identity provider with multi-factor authentication** (`docs/admin-operations.md`: GitHub with 2FA,
   Okta, or Entra ID; Email OTP alone does not produce the `amr` claim `worker/app/src/access.js` requires, so it
   is not enough for this application). If no MFA-capable identity provider is connected to this Zero Trust
   organization yet, connecting one (for example GitHub OAuth) is its own setup step with its own credential
   (a GitHub OAuth app's client id and secret) and needs its own go-ahead before being done.
5. Note the team domain (`<team>.cloudflareaccess.com`) and this application's **Application Audience (AUD) tag**
   (shown on the application's Overview tab after saving): these become the `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD`
   secrets in step 5.

## 4. Confidential Bungie OAuth application

At <https://www.bungie.net/en/Application>:

1. Create a new application, for example "D2 Roll Check Staging".
2. **OAuth Client Type: Confidential** (not Public &mdash; this is what lets the server, not the browser, hold the
   refresh token; `docs/authentication.md`).
3. **Redirect URL, exactly:** `https://d2rc-app-staging.d2commandcenter.workers.dev/auth/callback`. One value, no
   trailing variation.
4. **Origin header, exactly:** `https://d2rc-app-staging.d2commandcenter.workers.dev`, no wildcard
   (`docs/05i-preflight.md` section 3).
5. Scopes: the same ones the production Public application already uses (read inventory, move/equip) and no more.
6. Save, then copy the **OAuth client_id** and **OAuth client_secret**. The client secret is shown once; if missed,
   it must be regenerated.
7. The existing production Public application (GitHub Pages) is not touched by any of this.

## 5. Worker secrets (owner only, never committed, never in chat)

Run each of these from `worker/app`, once staging exists:

```powershell
npx wrangler secret put BUNGIE_CLIENT_ID --env staging
npx wrangler secret put BUNGIE_CLIENT_SECRET --env staging
npx wrangler secret put BUNGIE_API_KEY --env staging
npx wrangler secret put TOKEN_KEY_V1 --env staging
npx wrangler secret put HASH_KEY --env staging
```

- `BUNGIE_CLIENT_ID` / `BUNGIE_CLIENT_SECRET`: from step 4.
- `BUNGIE_API_KEY`: the staging application's API key (same portal page as step 4).
- `TOKEN_KEY_V1`, `HASH_KEY`: 32 random bytes, base64, generated fresh for staging, never copied from local
  development or production. Generate each with:

  ```powershell
  node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
  ```

  Paste the output only into the `wrangler secret put` prompt, never into a file, commit, or message. `TOKEN_KEY_CURRENT`
  is a plain variable already set to `"1"` in `[env.staging.vars]`.

If the admin dashboard is also being enabled on staging (`docs/admin-operations.md`), also set `ADMIN_BNET_IDS`,
`ADMIN_ACCESS_EMAILS`, and the `ACCESS_TEAM_DOMAIN` / `ACCESS_AUD` variables for that separate Access application;
that procedure is unchanged by this document.

## 6. Sign-in allowlist, defense in depth (checkpoint 5, H1)

```powershell
npx wrangler secret put SIGNIN_ALLOW_BNET_IDS --env staging
```

Enter the invited players' **bungienet membership ids** (the numeric id from their Bungie.net profile, not their
display name), comma separated, no spaces, for example `4611686018400000001,4611686018400000002`. This is a second,
independent check inside `worker/app/src/auth.js` behind the Access application in step 2: if Access is ever
misconfigured, this still refuses an uninvited Bungie account.

The prepared `[env.staging.vars]` section already sets `SIGNIN_ALLOWLIST_FAIL_CLOSED = "true"`, so unlike local
development and today's production, **leaving this secret unset or empty on staging refuses every sign-in**
instead of allowing any Bungie account (verified in `tests/cloud/auth_tests.mjs` section 8). This secret must still
be set for the invited players to actually sign in; the fail-closed default only changes what forgetting it does.

## 7. What is still not covered here

- **Deploying** the Worker (`wrangler deploy --env staging`) is its own step, after the wrangler.toml change from
  step 3 is reviewed and merged into this draft pull request, and after the owner's separate GO on provisioning
  (precondition checklist, `docs/05i-checkpoint-5-review.md` section 8).
- Building the staging site files (`node worker/app/build-site.mjs --api-key <the staging app's public API key>
  --build <commit sha>`) happens right before that deploy, not before.
- The Cloudflare Access **admin** application (MFA, owner only) is `docs/admin-operations.md`, unchanged.
- The owner's live validation checklist after deployment is `docs/05i-checkpoint-5-review.md` section 7.5.
- Rollback and recovery steps are `docs/05i-checkpoint-5-review.md` section 7.4 and `docs/disaster-recovery.md`.

## 8. Tests that already cover this configuration

`tests/ci_guard_tests.js` checks that `worker/app/wrangler.toml` names no real account, route, or zone, and holds no
secret value; `tests/cloud/auth_tests.mjs` section 8 tests the `SIGNIN_ALLOW_BNET_IDS` check end to end against a
local D1 and a fake Bungie (not against Cloudflare or Bungie itself). Nothing here has been tested against a real
deployment.
