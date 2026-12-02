# Owner dashboard: Command operations (05I)

**Not deployed.** It exists only in the app worker (`worker/app`), tested locally with a mocked Cloudflare Access. No
Access application, identity provider, secret or Worker has been created. Each step below that touches Cloudflare or a
secret needs the owner's approval first.

## What it is

`/admin/` on the app worker's origin. No link to it anywhere in the app; bookmark it. The missing link is a convenience,
not a protection: the server checks every page, script, style and data request.

| Section | Shows | Source |
|---|---|---|
| Sync health and sources | warnings, every source with status, versions, errors, recent syncs | `intel-data` branch (public) |
| Needs a person | perk text changes and Destiny patch notes, with **Mark handled** / Reopen; excluded and quarantined articles with reasons | `intel-data` plus D1 `admin_reviews` |
| Roll engine intelligence | versions, counts, new weapons, changed picks, engine estimates (labelled, not community picks) | `intel-data` |
| Operations | monitor status, versions, components, maintenance queue, incidents, recovery, Destiny 2 changes, workflow runs | `ops-data` branch (public) |
| App server | totals of sign-ins, grants, synced records, in-game change attempts, retention | D1, counts only |
| Security events | last 7 days by type, newest 100, actor as a keyed hash | D1 `events` |
| This browser | request counts and latencies measured in the owner's browser | localStorage `opsTelemetry` |

Listed as **Unavailable** (not connected, never shown as zero): Worker request and CPU metrics, D1 usage and storage,
cost and quota, error logs. Application performance beyond this browser's own measurements is not collected.

The only action is marking a review item handled. It never changes scores. Starting a sync or the monitor stays a GitHub
action (a link, write access to the repository); the worker holds no GitHub credential. The dashboard cannot read any
player's tokens, builds, notes, inventory or account id, and cannot act as a player.

The `intel-data` and `ops-data` branches are public. Removing their lists from Settings is a layout decision and does
not make that data private; earlier copies stay in forks, caches and archives.

## What players see now

Settings keeps the roll data status tiles, the read only source table (with attribution and licence status), warnings,
**Reload data** and **Re-download wishlist and manifest**. Developer diagnostics (off by default) holds Tower
configuration, vendor diagnostics and this browser's own request report.

**Owner decision (Dec 1 2026): keep this separation; do not restore the old owner views.** The pull request stays a
draft until the private dashboard is deployed and validated in an approved rollout (`acceptance-checklists.md`), and
the GitHub Pages site does not change until then. So nothing is lost in production meanwhile.

## Who gets in

All of these, checked in this order on every request:

| Check | Refusal |
|---|---|
| A signed-in app session | 401 `signin_required` |
| The session's Bungie.net id is in `ADMIN_BNET_IDS` | 403 `not_admin` |
| That sign-in is under 15 minutes old | 403 `fresh_signin_required` |
| A Cloudflare Access application token (`Cf-Access-Jwt-Assertion`) that verifies: RS256 signature by the team's current keys, issuer, audience, expiry, not before, issued within the last hour, type `app`, e-mail in `ADMIN_ACCESS_EMAILS`, and an authentication method claim (`amr`) containing `mfa`, `hwk` or `swk` | 403 `mfa_required`, or `mfa_unavailable` when Access is not configured |

Data requests also need the CSRF header; the action needs the exact origin, and is rate limited and audited. Refusals are
recorded as security events.

### Open item to verify in staging

Cloudflare's documentation does not name the claim that carries the second factor in the application token. It says
some identity providers share the method and that Access can add it (RFC 8176 values). **If the real token has no `amr`
with one of those values, the dashboard stays closed.** Verify with the chosen identity provider in staging before
relying on it, and change the rule only after seeing a real token. Do not weaken it to e-mail alone. Access's own
"independent MFA" and the Free plan's seat limit were also not confirmed from documentation.

## Setup (staging first, each step approved)

1. In Cloudflare Zero Trust, create a self hosted Access application for `/admin*` and `/api/admin*` on the app
   worker's hostname. Policy: Allow, the owner's e-mail only, require an identity provider with multi factor
   authentication (for example GitHub with 2FA, Okta or Entra ID), short session.
2. Note the team domain (`<team>.cloudflareaccess.com`) and the application's audience tag.
3. Set `ADMIN_BNET_IDS`, `ADMIN_ACCESS_EMAILS`, `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` as Worker secrets. Never commit
   them. Apply migration `0002_admin_reviews.sql`.
4. Sign in on the app, open `/admin/` and complete the Access prompt.
5. Validate: signed out gets 401; another Bungie account gets 403; the owner without a second factor gets 403; an old
   sign-in is asked to sign in again; the token's claims match the rule above.

## Emergency disablement (checkpoint 5, section 22.6; corrected Dec 1 2026 after an independent review found the
original "no redeploy" claim for secrets was wrong)

**Never delete the Access application as a substitute for denying access.** Deleting it would remove the layer
that keeps `/admin*` and `/api/admin*` from being reached at all; it is the thing being protected *by*, not the
thing to remove. To deny access in an emergency, in order:

1. **Retain Cloudflare Access protection; explicitly deny instead.** In the admin application's policy, change
   the decision to **Block** (or remove the owner's e-mail from the Include rule). This is enforced at
   Cloudflare's edge, before any request reaches the Worker, for every path the application protects. This is
   purely a Cloudflare Zero Trust dashboard change: it involves no Worker version at all, so there is nothing to
   deploy. Immediate.
2. **Revoke existing administrative sessions.** On the admin application, **Revoke existing tokens** (or Zero
   Trust &rarr; Users for one person). Any browser already signed in must authenticate (and pass MFA) again. Also a
   dashboard-only action, no Worker version involved. Immediate. An in-flight request already past Access when
   revoked is unaffected, the same as any session system.
3. **Application-level denial, independent of Cloudflare:** clear `ADMIN_BNET_IDS` (empty value or remove the
   id) with `wrangler secret put ADMIN_BNET_IDS --env staging`. Even a request carrying a currently valid,
   MFA-evidenced Access token is then refused by `admin.js`'s own allow list (`not_admin`), regardless of
   anything Cloudflare does.
   **Corrected, verified against Cloudflare's own documentation (an earlier version of this document said the
   opposite, incorrectly): `wrangler secret put` and `wrangler secret delete` each create a new Worker version
   and deploy it immediately to 100% of traffic.** This is still fast (a single command, seconds), and it is
   still simpler and faster than editing a `[vars]` entry in `wrangler.toml` and running `wrangler deploy` by
   hand, but it genuinely is a deployment: a new version is created and published, it is not a hot, version-free
   configuration swap. This step, like every `wrangler secret put` in this project, is the owner's own action;
   Claude never runs it. It does not need a separate approval cycle in an emergency the way a planned feature
   deployment does, because the owner is the one deciding to run it, for their own account, as their own
   contained, secret-only emergency action &mdash; but it should be understood and described accurately as a
   deployment, not waved away as something lesser.
4. **If the cause was the attested audience path specifically (section 22), not an identity compromise:** clear
   `ADMIN_AUD_ATTESTED_MFA` the same way (`wrangler secret put ADMIN_AUD_ATTESTED_MFA` with an empty value, or any
   value other than the literal string `"true"`). The same correction applies: this creates and deploys a new
   Worker version, immediately, just like step 3. **This disables only the attested audience path (section 22);
   it never disables, and never claims to disable, the independent, signed `amr` path, which is unconditional
   and keeps working on its own.** In today's reality (checkpoint 5, section 21: a real Independent MFA login
   currently produces an empty `amr`) clearing this flag happens to leave the admin application unreachable by
   either path until it is reattested, but that is a fact about what Cloudflare currently returns, not something
   this flag itself turns off.

Recommended order in a real incident: steps 1 and 2 first (Cloudflare's own edge, no Worker version involved at
all, the fastest containment and effective even against a request already past the application's own checks),
then decide between step 3 (a compromised identity) and step 4 (a policy or drift-detection concern) depending on
the cause. Steps 3 and 4 are each their own small deployment; they remain available to the owner at any time as
their own account action, independent of this project's separate approval gate for planned feature deployments.

Note for step 1 (`docs/05i-checkpoint-5-review.md` section 25.4): any change to the admin application, its
policy or the organization moves its `updated_at`, and the attested audience path then refuses every token issued
before that moment, at the application layer, on the next check (within the 5 minute cache window). A Block
decision is also outside the one supported shape, so the check refuses outright. Neither replaces steps 1 and 2.

To restore ordinary access once resolved: reverse whichever of steps 1, 3, or 4 was used (each a deployment again,
for steps 3 and 4), and confirm the read-only drift check (section 22.4) passes again before re-enabling the
attested audience path specifically.

## Retention (approved Dec 1 2026)

Deletion records 180 days (a deleted id can never come back while the account exists); security events 90 days. The
daily cron removes older rows.

## Tests

`tests/cloud/admin_tests.mjs` (32: every token defect, gate order, redaction, the action), `tests/e2e_cloud_admin.py`
(browser), `tests/e2e_intel.py` and `tests/e2e_ops.py` (the dashboard shows what Settings used to; Settings does not).
