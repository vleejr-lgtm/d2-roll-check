# Staging setup: the owner's exact steps (05I checkpoint 5)

**Steps 1 and 2 are done. Step 3 (Access) is in progress, with one open item before it can be trusted.**
Step 4's Bungie application is reported done by the owner. `docs/05i-checkpoint-5-review.md` sections 16 to 18
have the full record. Nothing here was deployed: no Worker exists at the real hostname, and no secret has been
entered (step 5). Claude does not have the Bungie credentials step 4 describes.

Scope: one staging deployment, invitation-only. Live Bungie writes were left off (`WRITES_ENABLED = "false"`)
through checkpoint 5; as of 05M Phase 1 (owner approval, Dec 21 2026) staging's own `WRITES_ENABLED` is
`"true"`, limited server side to the four operations `worker/app/src/actions.js`'s `PHASE1_OPS` allowlists
(transfer, equip, lock/unlock, postmaster pull) -- see `docs/cloud-write-phase1.md`. Production's own value is
unaffected, a separate section entirely. `worker/app/wrangler.toml`'s `[env.staging]` section now carries the
real D1 database id and `APP_ORIGIN` (step 2); every secret name is still a name only, entered by the owner,
never written to any file here.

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

- Logged in as `<owner email>`, account "<owner email>'s Account", id `<account id>`.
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

Result: `database_id = "<database id>"`, region WNAM. `worker/app/wrangler.toml`'s
`[env.staging.d1_databases]` section now carries this exact id (no more placeholder), pushed to this pull request
for review before the next step ran.

Migrations (`0001_init.sql`, `0002_admin_reviews.sql`, the same files already tested locally,
`tests/cloud/schema_tests.mjs`):

```powershell
npx wrangler d1 migrations apply d2rc-staging --env staging --remote
```

Never run a destructive reset; this command only applies forward migrations. Status recorded in
`docs/05i-checkpoint-5-review.md` section 17.3.

**Pending, not applied:** `0003_admin_webauthn.sql` (admin passkeys, `docs/05i-webauthn-design.md`) is new in this pull
request and has been applied only to local test databases. It adds five `admin_wa_*` tables and four nullable columns
on `sessions`; nothing existing changes. It goes to the staging database with the same command, only as part of the
separately approved staging deployment.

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
5. Policy: **Allow**. Include: Emails &mdash; `<owner email>`, owner only, to start. Identity provider: Email
   OTP (Cloudflare's built-in one-time PIN) is enough for this application; multi-factor is not required here
   (the admin application below does require it). Invited players are added to this same policy later, once
   staging is otherwise verified; this is intentionally narrower than that for now.

### 3b. The admin dashboard application (separate, MFA required)

Exactly as `docs/admin-operations.md` already specifies, now with the real hostname, and using Cloudflare's own
**Independent MFA** instead of connecting an external identity provider (investigated `docs/05i-checkpoint-5-review.md`
section 18; no GitHub OAuth app, Okta, or Entra ID needed):

1. Zero Trust &rarr; Access controls &rarr; Access settings &rarr; **"Allow multi-factor authentication (MFA)"**:
   on, with the Authenticator application (TOTP) method; Google Authenticator is the owner's choice. Turn **off**
   "Use identity provider MFA". An MFA authentication duration of 1 hour or less is recommended for the admin
   application (edge hygiene: the Worker no longer reads these settings, it checks its own passkey instead).
2. Enroll the authenticator: sign in at `<team>.cloudflareaccess.com`, then Account &rarr; MFA devices
   &rarr; Add an MFA device (done Dec 1 2026, `docs/05i-checkpoint-5-review.md` section 20).
3. Add a second, separate self-hosted application: `D2 Roll Check Staging Admin`.
4. Public hostnames: the same domain, `d2rc-app-staging.d2commandcenter.workers.dev`, with **two** paths added to
   this one application: `/admin` and `/api/admin` (both needed; `worker/app/src/admin.js` guards both). Exactly
   these two, no wildcard, no trailing slash, no path override ("public" overrides bypass Access and are refused),
   no other destination type. **Session duration: 1 hour.** Leave WARP authentication, OPTIONS preflight bypass,
   cloudflared automatic authentication, the clientless isolation URL, the OAuth (beta) setting and the service
   token header off. (Recommended edge configuration; a mistake here changes who reaches the Worker, never who
   passes it: the Worker still requires its own passkey.)
5. Policy: **Allow**, Include: Emails &mdash; `<owner email>`, owner only, to start. One policy, no Bypass or
   Service Auth rule beside it.
6. This application's **MFA tab**: Independent MFA required ("Respect global enforcement" with MFA on for all
   applications, or "Custom"); never "Disable MFA", here or on the policy.
7. Note the team domain (`<team>.cloudflareaccess.com`) and this application's **Application Audience
   (AUD) tag** (shown on the application's Overview tab after saving): these become the `ACCESS_TEAM_DOMAIN` and
   `ACCESS_AUD` secrets in step 5.
8. **The Worker's own second factor: an admin passkey** (`docs/05i-webauthn-design.md`). A real Independent MFA
   login's Access token carries an empty `amr` (`docs/05i-checkpoint-5-review.md` section 21), so the Worker does
   not read MFA from the token at all. After the Access checks it requires a passkey step-up it verifies itself: a
   phone passkey (the browser shows a QR code to scan with the phone) or a FIDO2 security key such as a YubiKey
   (with its PIN). Windows Hello works too but is not needed. Enrollment needs a one-time code, section 5 "Admin
   passkeys". The attested audience path and its Cloudflare API token are retired: do not create that token.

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
npx wrangler secret put TOKEN_KEY_CURRENT --env staging
npx wrangler secret put TOKEN_KEY_V1 --env staging
npx wrangler secret put HASH_KEY --env staging
```

- `BUNGIE_CLIENT_ID` / `BUNGIE_CLIENT_SECRET`: from step 4.
- `BUNGIE_API_KEY`: the staging application's API key (same portal page as step 4).
- `TOKEN_KEY_CURRENT`: the literal value `1` (which key version is active; matches the `V1` suffix below). **Corrected
  Dec 1 2026**: an earlier version of this line said it was already a plain `[env.staging.vars]` entry; the committed
  `wrangler.toml` never actually set it there, so without this step `config.js`'s `requireConfig()` answers 503 for
  every route (fails closed, confirmed on the real staging deployment).
- `TOKEN_KEY_V1`, `HASH_KEY`: 32 random bytes, base64, generated fresh for staging, never copied from local
  development or production. Generate each with:

  ```powershell
  node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
  ```

  Paste the output only into the `wrangler secret put` prompt, never into a file, commit, or message.

If the admin dashboard is also being enabled on staging (`docs/admin-operations.md`), also set `ADMIN_BNET_IDS`,
`ADMIN_ACCESS_EMAILS`, and the `ACCESS_TEAM_DOMAIN` / `ACCESS_AUD` variables for that separate Access application;
that procedure is unchanged by this document.

**Admin passkeys (05I, `docs/05i-webauthn-design.md`), after the Worker is deployed with an approval of its own:**

Every new passkey needs a one-time enrollment code that only you can set. The code holds your Bungie id (the one in
`ADMIN_BNET_IDS`), this environment's host name and an expiry at most an hour away, so it works once, for you, here.

1. Make a code (PowerShell, your own machine; replace `<BUNGIE_ID>`). It appears only in your terminal: do not paste
   it into chat, a file or a ticket.

```powershell
$b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); $r = [Convert]::ToBase64String($b).TrimEnd('=').Replace('+','-').Replace('/','_'); $exp = [DateTimeOffset]::UtcNow.AddMinutes(59).ToUnixTimeSeconds(); "wa1.e.<BUNGIE_ID>.d2rc-app-staging.d2commandcenter.workers.dev.$exp.$r"
```

2. Set it (like every secret change, this deploys a new Worker version):

```powershell
npx wrangler secret put ADMIN_WA_ENROLL_CODE --env staging
```

3. Open a fresh browser window with no other tabs of the app, sign in, open `/admin/`, pass Cloudflare Access
   (Google Authenticator), type the code, name the passkey and choose **Create passkey**. Choose your phone (scan
   the QR code; the phone needs Bluetooth on for the cross-device check) or insert the YubiKey and enter its PIN.
4. **Verify with a passkey** once to open the dashboard. Then add a **second, different** authenticator (the
   YubiKey if you started with the phone, or the reverse): make a new code (step 1), set it (step 2), and use
   Passkeys &rarr; Add a passkey within 5 minutes of a passkey check.
5. Delete the code when done (another deployment):

```powershell
npx wrangler secret delete ADMIN_WA_ENROLL_CODE --env staging
```

6. Lost every passkey: make a code with `wa1.r.` instead of `wa1.e.`, set it, and use **Lost every passkey? Recover**
   on the dashboard, typing `REVOKE ALL PASSKEYS`. Recovery removes every old passkey and enrolls the new one; a
   failed attempt changes nothing. Then enroll a second authenticator again (step 4).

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
- **One-time provisioning (05M M17):** before the first build on a machine, store the staging API key once in the
  DPAPI-protected, audited store: `.\tools\deploy\secret-store-admin.ps1 -Name staging-api-key` (hidden prompt,
  typed once). This ties the stored value to this Windows account and machine; see
  `docs/m17-staging-secret-retrieval.md` for the full architecture and its limits. The owner's acceptance of this path passed on Dec 14 2026
  (staging API key only; no other secret is onboarded).
- Build the staging site files right before that deploy, and only with the wrapper that checks the key:
  `.\tools\deploy\build-staging-site.ps1 -Build <commit sha>`. It retrieves the key from that store (an audited,
  append-only log records each attempt), refuses to run at all from inside a synchronized directory (OneDrive or
  similar), and refuses the production key, an unknown key and a missing one, before and after the build
  (`tools/deploy/key-fingerprints.json`). Do not call `build-site.mjs` directly.
  The wrapper also runs the release inventory check (`tools/deploy/site-inventory.js --worker`) against its own
  output right after the key check, and refuses the build (removes `.site`, exits 1) on any finding -- a missing
  `_headers`, a missing or incomplete `cloud/`, a broken `icons/`/`assets/` reference, or a build-stamp mismatch.
- Deploy with the owner-run wrapper (05M M16), never by typing `wrangler deploy` yourself:
  `.\tools\deploy\deploy-staging.ps1 -Build <commit sha>` verifies and deploys nothing (the default). It uses only the
  Wrangler version pinned in `worker/app` (package.json, lockfile and the installed copy must agree; it never
  downloads one), refuses a dirty tree, a build id that is not this checkout's commit, a production target, a missing
  or failing `.site` (staging key fingerprint and release inventory), and stray `.env` / `.dev.vars` files in
  `worker/app`. It also checks every deployment input as bytes on disk, not git metadata: each file of `worker/app`
  against the committed blob (so an edit hidden with `assume-unchanged` or `skip-worktree` is refused), no ignored or
  untracked file in `worker/app`, no second `wrangler.json`/`jsonc` and no `.wrangler/deploy` redirect, no link or
  junction in `worker/app` or `.site`, the installed Wrangler package files against the committed
  `tools/deploy/wrangler-integrity.json` (a changed install with the right version number is refused), installed
  dependency versions against the lockfile, and no deployment-altering environment variable (`NODE_OPTIONS`,
  `CLOUDFLARE_ENV`, `CLOUDFLARE_API_BASE_URL`, `ESBUILD_BINARY_PATH`, any other `WRANGLER_*`; names only are ever shown,
  and every `CLOUDFLARE_*` or `CF_*` variable is refused: only Wrangler's own saved login is used). After a deliberate Wrangler bump, regenerate the manifest with
  `node tools/deploy/deploy-guard.js wrangler-manifest --root . > tools/deploy/wrangler-integrity.json` in a reviewed commit, and check that `tests/deploy_state_tests.js` part 7
  still passes against the new version: the deployment lock reads the version id from Wrangler's own output file.
  It compiles with a dry run (`--outdir`) and checks the compiled Worker for the build id (the same check as
  `verify-deploy.js --check-bundle`). Any failure there exits 10 and nothing was deployed.
- To deploy for real, add `-Deploy`, `-AuthorizeDeploy <the same build id>` (or type the id when asked) and `-Authorization <id>`,
  the one-time authorization issued after the owner's approval (`docs/production-setup.md` section 9.9; the same for staging). Right
  before the upload (and only for a commit that is on `origin/main`) it fingerprints every input again, compiles a second time (it must come out byte identical) and refuses
  if anything changed. The compiled Worker is then staged as one file and the real deploy uploads **that file**:
  `wrangler deploy <staged index.js> --config wrangler.toml --no-bundle --env staging --strict --tag <id>`, exactly the
  arguments of the dry run just before it, so nothing is rebuilt between verification and upload. This was checked in
  the pinned Wrangler 4.171.0 (`deploy --help`, and the package's `noBundleWorker`, which reads the given file as the
  Worker and also uploads any other module found beside it, so the staging folder holds `index.js` and nothing else; the
  no-bundle dry run kept the staging bindings, vars and assets and wrote output byte identical to the compiled file).
  The deploy is never retried, and afterwards the staged file and the uploaded bundle are compared again.
  What this cannot prove: Wrangler offers no way to report the bytes it sent, so the identity of the uploaded Worker
  rests on Wrangler reading the file it was given. The staged file is hashed before and after, which catches a local
  process changing it, but that remains a trust assumption on your own account's temporary folder.
- `.\tools\deploy\deploy-staging.ps1 -Rollback -RollbackVersion <version id>` shows the command that goes back to an earlier staging version and never runs
  it. It is refused while a deployment is running, open or unclear (`docs/production-setup.md` sections 9.7 and 9.9). The rollback needs its own approval.
- Exit codes: 0 done and confirmed, 10 failed before the upload (nothing deployed), 20 deployed but a check afterwards
  failed (decide on a redeploy or rollback by hand), 21 deployed and Wrangler's own read-back is right but the served
  build id was not confirmed by you, 30 unknown outcome (the deploy failed or timed out, it may have uploaded; it is not
  retried: look with `-ReadBackOnly -Build <id>`, then settle the attempt with `-Reconcile`; until then no other deployment is possible).
- After a deploy, the wrapper reads back through Wrangler's own login in two read only steps, because the build tag is on the
  Worker version and not on the deployment (confirmed on a real Wrangler 4.171.0 answer, Dec 15 2026). First
  `wrangler deployments list --env staging --json`: the newest deployment must send exactly one version 100 percent of
  traffic (a split rollout is refused), have a readable time, be unambiguous (no tie for newest) and, for a real deploy,
  be newer than this run. Then `wrangler versions view <that version id> --env staging --json`: the answer must be for
  that exact version, its `annotations["workers/tag"]` must equal the build id exactly, and its creation time must be
  readable, no later than the deployment that uses it, and for a real deploy newer than this run. A tag on the
  deployment is never accepted in place of the version's. Both reads are bounded, never retried, and any failure after a
  deploy is exit 20 ("the deployment happened"). All time comparisons allow 120 seconds of clock difference between your computer and
  Cloudflare: "newer than this run" means not more than 120 seconds before the run started, and a version "no later than its
  deployment" may be up to 120 seconds later. Anything outside that is refused. `-ReadBackOnly` applies the same checks without the freshness rules,
  so it works as a history read. The Worker's
  served build id appears only in the admin console (Command Operations overview), which sits behind your sign in,
  Cloudflare Access and your passkey, so no script can read it. Open it, read Build, and pass it as
  `-ServedBuild <value>` (or type it when asked). Without it the run ends with code 21, never a plain success.
- Limits that stay: this wrapper cannot stop an authorized operator from running `wrangler deploy` directly outside it
  (anyone with a Wrangler login can); it is a guard rail for the owner's own hands, not an access control. Wrangler stays
  out of GitHub CI, there is no production path, and Cloudflare credentials stay under Wrangler's own login. Cloudflare
  Access, `WRITES_ENABLED = "false"` and pending D1 migrations are still manual checks. A deploy killed by force
  (task kill, crash, power loss) cannot clean up its temporary bundle folder; look for `d2rc-deploy-*` in the temp folder.
  A `.dev.vars` or `.env` file in `worker/app` is refused for every command, also `-ReadBackOnly` and `-Rollback` (Wrangler reads it each time, and it could hold another login), so move it aside first. A cleanup failure is printed as a warning and does not change the exit code. The shape of both real read-back
  answers was confirmed by the owner's verification run on Dec 15 2026 and is covered by sanitized copies in the tests; what a real
  deploy writes with `--no-bundle` and `--outdir` is still unconfirmed until the first live staging deployment.
- The Cloudflare Access **admin** application (MFA, owner only) is `docs/admin-operations.md`, unchanged.
- The owner's live validation checklist after deployment is `docs/05i-checkpoint-5-review.md` section 7.5.
- Rollback and recovery steps are `docs/05i-checkpoint-5-review.md` section 7.4 and `docs/disaster-recovery.md`.

## 7a. Owner-run operational acceptance of the deploy wrapper (M16)

M16 is COMPLETE (Dec 17 2026): the wrapper was accepted (PR 130 and 132) and run against real Wrangler, including one live staging deployment and owner-attested served build verification (`docs/progress.md`). This checklist is kept as the procedure for any later deployment. Steps 1 to 6 deploy
nothing and need no Cloudflare change. Do not run any step as a live deployment without your own separate go.

1. **Update the existing staging checkout** (the non-synchronized one, never an OneDrive path): fetch, check out the revision
   you approve (a commit on `main`), confirm `git status` is clean and note `git rev-parse --short=8 HEAD`. That value is
   the build id used below.
2. **Install the repository-pinned dependencies** in `worker/app` with `npm ci --ignore-scripts`. Confirm the pinned Wrangler:
   `node node_modules/wrangler/bin/wrangler.js --version` prints `4.171.0`.
3. **Check the preconditions the wrapper refuses on:** no `.env*` or `.dev.vars*` file in `worker/app` (move one aside by hand;
   the wrapper never touches it), and none of `NODE_OPTIONS`, `CLOUDFLARE_ENV`, `CLOUDFLARE_API_BASE_URL`,
   `ESBUILD_BINARY_PATH` or other `WRANGLER_*` variables set. Wrangler must already be logged in through its own mechanism.
4. **Generate the site at that revision** with `.\tools\deploy\build-staging-site.ps1 -Build <id>`. It reuses the M17
   DPAPI-protected staging API key. Provision nothing new: if the key is not stored, stop and ask.
5. **Run verification only first:** `.\tools\deploy\deploy-staging.ps1 -Build <id>`. Expected: exit code 0 and
   `RESULT: VERIFIED ONLY. NOTHING WAS DEPLOYED.` Status: **done by the owner on Dec 15 2026** (see `docs/progress.md`, the
   verification only acceptance record). Real dry runs, the integrity manifest, the staged `--no-bundle` upload dry run and
   the remote D1 check all passed on a real Wrangler 4.171.0.
5a. **Rehearse the read-back against real Wrangler before any deploy (read only, nothing is sent):**
   `.\tools\deploy\deploy-staging.ps1 -Build <the approved id> -ReadBackOnly`. The approved id is not what staging serves yet,
   so the expected result is exit 20 with `the deployed version carries tag "<the current tag>", not "<id>"`. That one run
   proves both read commands work on the real account (the failure message is the only output, since a passing read-back prints no line of its own), the real version id passes the wrapper's UUID check, the answers are
   clean JSON and the real times parse. Any other message means the read-back still needs a fix, and you should not deploy.
6. **If any step refuses,** read the sentence it prints, fix the cause by hand, and run it again. Exit 10 always means nothing
   was deployed.
7. **Done on Dec 15 to 16 2026 under the owner's written authorization; kept for the next deployment.** Before any live staging deployment, a separate authorization is needed, with these manual prerequisites checked by you:**
   your explicit go for deploying (`docs/05i-checkpoint-5-review.md` section 8), pending D1 migrations reviewed and applied
   by hand, `WRITES_ENABLED = "false"` in `[env.staging.vars]`, the Cloudflare Access application and its second factor
   in place and verified (`docs/admin-operations.md`), the current rollback identifier known
   (`docs/05i-checkpoint-5-review.md` section 7.4), and the build id and revision written down.
8. **During that separately authorized deployment:** `.\tools\deploy\deploy-staging.ps1 -Build <id> -Deploy -AuthorizeDeploy <id> -Authorization <authorization id>`.
   The wrapper no longer prints a separate read-back status line: a read-back that passes prints nothing of its own, and you know it passed because the run goes on to the served build id step (and then `DEPLOYED AND VERIFIED` in the deploy run, or `READ BACK AND VERIFIED` in a later `-ReadBackOnly` run). A failed read-back prints `POST-DEPLOYMENT VERIFICATION FAILED` and exits 20.
   Then open the staging admin console, read Build, and either type it when asked or run
   `.\tools\deploy\deploy-staging.ps1 -Build <id> -ReadBackOnly -ServedBuild <value shown>`. A run is finished only with exit 0, which has two forms: `RESULT: DEPLOYED AND VERIFIED.` (the deploy run itself, when you gave the served build id) or `RESULT: READ BACK AND VERIFIED.` (a `-ReadBackOnly` run after a deploy that ended in exit 21, as happened on Dec 16 2026). Exit 21 means the served build id was not yet confirmed, and is not a finished deployment.
9. **Record for the roadmap:** whether the real deploy honored the staged `--no-bundle` file, the exit code, and the served
   build id you read. The real read-back shapes are already known (`deployments list` has `versions[]` and no tag; the tag
   is `annotations["workers/tag"]` on `versions view`), so a shape surprise now means report it, and do not redeploy to
   fix it.
10. **Never:** run `wrangler deploy` directly (the wrapper cannot stop you, it only guards your own use), retry after exit 30 (run
   `-ReadBackOnly` instead), redeploy to clear exit 20 or 21, or point this at production (it has no production path).

## 8. Tests that already cover this configuration

`tests/ci_guard_tests.js` checks that `worker/app/wrangler.toml` names no real account, route, or zone, and holds no
secret value; `tests/cloud/auth_tests.mjs` section 8 tests the `SIGNIN_ALLOW_BNET_IDS` check end to end against a
local D1 and a fake Bungie (not against Cloudflare or Bungie itself). Nothing here has been tested against a real
deployment.
