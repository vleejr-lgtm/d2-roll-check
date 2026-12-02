# Staging setup: the owner's exact steps (05I checkpoint 5)

**Steps 1 and 2 are done. Step 3 (Access) is in progress, with one open item before it can be trusted.**
Step 4's Bungie application is reported done by the owner. `docs/05i-checkpoint-5-review.md` sections 16 to 18
have the full record. Nothing here was deployed: no Worker exists at the real hostname, and no secret has been
entered (step 5). Claude does not have the Bungie credentials step 4 describes.

Scope: one staging deployment, invitation-only, with live Bungie writes left off (`WRITES_ENABLED = "false"`).
`worker/app/wrangler.toml`'s `[env.staging]` section now carries the real D1 database id and `APP_ORIGIN`
(step 2); every secret name is still a name only, entered by the owner, never written to any file here.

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
5. Policy: **Allow**. Include: Emails &mdash; `vmflee@gmail.com`, owner only, to start. Identity provider: Email
   OTP (Cloudflare's built-in one-time PIN) is enough for this application; multi-factor is not required here
   (the admin application below does require it). Invited players are added to this same policy later, once
   staging is otherwise verified; this is intentionally narrower than that for now.

### 3b. The admin dashboard application (separate, MFA required)

Exactly as `docs/admin-operations.md` already specifies, now with the real hostname, and using Cloudflare's own
**Independent MFA** instead of connecting an external identity provider (investigated `docs/05i-checkpoint-5-review.md`
section 18; no GitHub OAuth app, Okta, or Entra ID needed):

1. Zero Trust &rarr; Access controls &rarr; Access settings &rarr; **"Allow multi-factor authentication (MFA)"**:
   turn it on, allow the methods in use (TOTP, Security key, Biometrics), set the **authentication duration to
   1 hour or less**, and select **"Apply global MFA settings by default"** (API `mfa_required_for_all_apps:
   true`; the attested audience check refuses without it, `docs/05i-checkpoint-5-review.md` section 25). Turn
   **off** "Use identity provider MFA" (AMR matching: the check refuses while `amr_matching_session_duration` is
   present at all, since `0m` still matches, on every login). The whole-site application (3a) then needs its own
   MFA tab set to **Disable MFA** if it should stay Email OTP only.
2. Enroll one authenticator: sign in at `d2commandcenter.cloudflareaccess.com`, then Account &rarr; MFA devices
   &rarr; Add an MFA device. Windows Hello (already on this machine) works as a WebAuthn platform authenticator;
   no new hardware is needed.
3. Add a second, separate self-hosted application: `D2 Roll Check Staging Admin`.
4. Public hostnames: the same domain, `d2rc-app-staging.d2commandcenter.workers.dev`, with **two** paths added to
   this one application: `/admin` and `/api/admin` (both needed; `worker/app/src/admin.js` guards both). Exactly
   these two, no wildcard, no trailing slash, no path override ("public" overrides bypass Access and are refused),
   no other destination type. **Session duration: 1 hour** (the default 24 hours is refused). Leave WARP
   authentication, OPTIONS preflight bypass, cloudflared automatic authentication, the clientless isolation URL,
   the OAuth (beta) setting and the service token header off.
5. Policy: **Allow**, Include: Emails &mdash; `vmflee@gmail.com`, owner only, to start. This must be the
   application's **only** policy of any kind (no Block, Bypass or Service Auth rule beside it), with no session
   duration longer than 1 hour.
6. This application's **MFA tab**: "Respect global enforcement" (the default) or "Custom" with an MFA session of
   1 hour or less; never "Disable MFA", here or on the policy.
7. Note the team domain (`d2commandcenter.cloudflareaccess.com`) and this application's **Application Audience
   (AUD) tag** (shown on the application's Overview tab after saving): these become the `ACCESS_TEAM_DOMAIN` and
   `ACCESS_AUD` secrets in step 5.
8. **Confirmed Dec 1 2026** (`docs/05i-checkpoint-5-review.md` section 21): a real Independent MFA (TOTP) login's
   Access token carries an empty `amr` array. This is an open, undocumented gap in Cloudflare's own product, not
   a defect here. `worker/app/src/access.js` therefore also accepts the **attested audience path** (section 22
   of the same document, implemented): this application's token is accepted without a recognized `amr` value
   only when `ADMIN_AUD_ATTESTED_MFA` is explicitly set to `"true"` (step 5) **and** a mandatory, read only
   policy check against Cloudflare's own API passes on every request (step 9). Without both, this application's
   token is refused exactly as before; there is no fallback that trusts the audience alone.
9. **The policy drift check's own, separate, narrow credential** (not yet created; owner action):
   - A Cloudflare API token with **exactly two read permissions, "Access: Apps and Policies Read" and "Access:
     Organizations Read"**, this account only, nothing else &mdash; never the broad `D2-Roll-Check-CI-CD` token,
     never "Zero Trust Read" (broader than needed), never any write/edit/revoke scope. **Corrected Dec 1 2026
     (`docs/05i-checkpoint-5-review.md` section 25.2):** an earlier version of this step said the first permission
     alone also covered the organization; Cloudflare's published API schema lists only the Organizations groups
     (or the broad Zero Trust ones) for `GET .../access/organizations`, so with the first permission alone the
     check would always refuse.
   - Its account id (`ACCESS_ACCOUNT_ID`, from the Cloudflare dashboard) and this admin application's own id
     (`ACCESS_APP_ID`, shown on the application's Overview tab; confirm in the dashboard whether this is the
     same string as the Application Audience tag or a separate "Application ID" field before entering it &mdash;
     this project's own research could not confirm that from documentation alone). **The check now verifies this
     for itself at run time**: it fetches the application by `ACCESS_APP_ID` and refuses unless that record's own
     `id` and `aud` fields match `ACCESS_APP_ID` and `ACCESS_AUD` exactly, so entering the wrong value for either
     is caught (refused) rather than silently trusted.
   - Neither of those two ids is sensitive; both can be entered as plain `[vars]` in `wrangler.toml` once known,
     reviewed in this pull request like every other configuration value. The token itself is always a secret.
   - Until this token exists and both ids are entered, the drift check cannot run, so the attested audience path
     stays refused no matter what `ADMIN_AUD_ATTESTED_MFA` is set to &mdash; by design, never a silent bypass.
   - **The check's own narrow, supported shape** (section 25.3 lists every rule): this admin application must
     have exactly one policy, with
     decision Allow, requiring Independent MFA, and no other policy of any kind (including a Block/Bypass rule)
     attached to it. If the dashboard configuration ever has more than that &mdash; a second Allow policy, a
     Bypass rule, a policy built from a reusable policy reference, or an incomplete policy list for any reason
     &mdash; the check refuses rather than attempting to interpret it. This is deliberate (an independent review's
     instruction): a narrow, exactly-verified configuration, not a general purpose Access policy evaluator.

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

**The attested audience MFA path (checkpoint 5, section 22), left disabled until the owner does this:**

```powershell
npx wrangler secret put ACCESS_POLICY_CHECK_TOKEN --env staging
npx wrangler secret put ADMIN_AUD_ATTESTED_MFA --env staging
```

- `ACCESS_POLICY_CHECK_TOKEN`: the narrow, read only token from step 3's item 9. Create it at
  <https://dash.cloudflare.com/profile/api-tokens>, permissions **exactly "Access: Apps and Policies Read" and
  "Access: Organizations Read"**, this account only.
- **After** `ADMIN_AUD_ATTESTED_MFA` is set: on the admin application, **Revoke existing tokens**, then sign in
  again. The worker already refuses any token issued before the application, its policy or the organization last
  changed (section 25.4); revoking also clears them at Cloudflare's edge.
- `ADMIN_AUD_ATTESTED_MFA`: enter the literal value `true` only after confirming, in the dashboard, that the
  admin application's policy currently requires Independent MFA. It is stored as a secret, not a variable, even
  though its value is not sensitive, so clearing it later is one direct `wrangler secret put` command. **That
  command, like every secret change, creates and deploys a new Worker version immediately** &mdash; it is not a
  hot, version-free swap; see `docs/admin-operations.md`, Emergency disablement, for the corrected explanation.
- `ACCESS_ACCOUNT_ID` and `ACCESS_APP_ID` (step 3, item 9) are plain variables, not secrets: add them to
  `[env.staging.vars]` in a reviewed change to this pull request, the same way `APP_ORIGIN` was added once its
  value was known (section 17), rather than entering them as secrets.
- **Leave both secrets unset until all four values above are known and reviewed.** Nothing in this path works
  by halves: `ADMIN_AUD_ATTESTED_MFA` alone does nothing without a working policy check, and the policy check
  alone does nothing without the attestation.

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
