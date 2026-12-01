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

**Before merging:** Settings no longer shows the new weapon list, changed picks, engine estimates, the review queue,
sync history, workflow links or the operations status. Until the app worker is deployed, the owner reads those on GitHub
(the `intel-data` and `ops-data` branches, the workflow runs, Discord alerts and `intel-sync` issues). If that is not
acceptable, hold the merge or ask for the move to be limited to the app worker build.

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

To remove access: take the id out of `ADMIN_BNET_IDS` or the e-mail out of `ADMIN_ACCESS_EMAILS`. It applies to the
next request. Revoke the Access session in Cloudflare as well.

## Retention (approved Dec 1 2026)

Deletion records 180 days (a deleted id can never come back while the account exists); security events 90 days. The
daily cron removes older rows.

## Tests

`tests/cloud/admin_tests.mjs` (32: every token defect, gate order, redaction, the action), `tests/e2e_cloud_admin.py`
(browser), `tests/e2e_intel.py` and `tests/e2e_ops.py` (the dashboard shows what Settings used to; Settings does not).
