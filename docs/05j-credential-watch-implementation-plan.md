# Token & Credential Watch: implementation plan for independent review

Status: **plan only.** Nothing here is built, provisioned or stored. It replaces the "proposal only" state of `05j-credential-lifecycle-proposal.md` with a concrete design the owner asked for. Schema, permissions, scheduler and webhook design need independent review before any code, migration, secret or cron trigger. Console view today: Credential Lifecycle, every item "Not tracked".

## 1. Goals (owner)
Real lifecycle tracking for the credentials this project already uses: verified expiration date and a separate rotation review date per credential, per environment (staging and production kept apart); countdown and renewal guidance; private Discord reminders at 30, 14, 7 and 1 days and on expiry; incident and recovery notifications; delivery status, retry limits and deduplication; owner-only access through the existing Access, session and passkey gate; **no secret value is ever stored, shown or sent**; no paid infrastructure; no privileged monitoring token.

## 2. What is tracked (metadata only)
Credential entries known today: Bungie API key, Bungie OAuth client id / client secret, Cloudflare account and API token (GitHub secret), Access service policy and session settings, D1 / Worker token keys (`TOKEN_KEY_*`, `HASH_KEY`), Discord webhooks (health, community), GitHub Actions token use, Cloudflare Access application policy review. Provider links come from the existing list. Values are never an input: the form has no field that accepts a secret (labels only; a pattern check rejects values that look like keys, URLs with tokens or webhook addresses, and says so).

## 3. Schema (D1, existing database, one migration `0004`, after approval)
```
CREATE TABLE credential_meta (
  id            TEXT PRIMARY KEY,            -- random id
  env           TEXT NOT NULL CHECK (env IN ('staging','production')),
  slug          TEXT NOT NULL,               -- fixed vocabulary, e.g. bungie_api_key (server allowlist)
  label         TEXT NOT NULL,               -- owner wording, <= 80 chars, no secret-like text
  provider      TEXT NOT NULL,               -- bungie | cloudflare | github | discord | other
  purpose       TEXT NOT NULL,               -- <= 200 chars
  expires_at    TEXT,                        -- ISO date, ONLY when the owner verified it at the provider; NULL = not tracked
  expiry_source TEXT,                        -- 'provider page checked by owner' | 'issued with known lifetime'
  review_due_at TEXT,                        -- rotation review date, separate from expiry
  last_rotated_at TEXT,
  verified_by   TEXT NOT NULL, verified_at TEXT NOT NULL,   -- admin bnet id and time
  updated_at    TEXT NOT NULL, rev INTEGER NOT NULL,
  UNIQUE (env, slug)
);
CREATE TABLE credential_notice (
  cred_id TEXT NOT NULL, kind TEXT NOT NULL,   -- 'd30','d14','d7','d1','expired','review','incident','recovery'
  due_for TEXT NOT NULL,                        -- the expiry or review date this notice was for (a changed date re-arms it)
  state TEXT NOT NULL CHECK (state IN ('pending','sent','failed','gave_up')),
  attempts INTEGER NOT NULL DEFAULT 0, last_attempt_at TEXT, sent_at TEXT, last_status TEXT,  -- HTTP status class only, never a body
  PRIMARY KEY (cred_id, kind, due_for)
);
```
Only metadata. The `credential_notice` primary key is the deduplication: one reminder per credential, kind and due date, ever. Editing the date creates new keys, so the sequence restarts correctly. Add both tables to `worker/app/ops/post-restore.sql` review (they hold no authority or tokens, so restore needs no reset; document that).
Staging and production keep **separate rows** in their own environment's database (staging Worker uses `d2rc-staging`; production gets its own with the same migration). Nothing is copied between them.

## 4. Status bands (existing `credstatus.js`)
More than 30 days normal; 15 to 30 approaching; 7 to 14 action required; 1 to 6 critical; under one day due soon; expired. Review dates use the same bands, labelled "review due". Missing expiry = "Not tracked" (never healthy by default). Countdown text: "Expires in 12 days (Dec 14)". Renewal guidance is a fixed table per slug (where to rotate, what to update, what to verify afterwards), links only; no automation of rotation.

## 5. API and permissions
Routes under the existing admin gate only (`admin.js` `requireAdmin`: Access JWT, owner allow list, fresh Bungie sign-in, passkey step-up): `GET /api/admin/credentials`, `POST /api/admin/credentials` (create or update, `baseRev` checked), `POST /api/admin/credentials/delete`. Writes need the CSRF token, exact origin and the step-up. Every change is written to the existing audit events (id, field names, never values). Responses `no-store`. No new scope, no new credential. Input validated against fixed vocabularies and length limits; the server rejects anything that looks like a secret.

## 6. Scheduler (two options; recommendation first)
**A. Cron Trigger on the existing app Worker (recommended).** Cron Triggers are free on the Workers plan. One daily trigger (e.g. 14:05 UTC) runs `scheduled()`: reads `credential_meta`, computes which notices are due, sends, records. Needs one new Worker secret that is the **same existing** #d2-system-health webhook value pasted again (a Worker cannot read GitHub secrets). Owner action, approval required; the value is never shown in the console or logs.
**B. GitHub Actions only.** The existing Operations monitor already holds `DISCORD_HEALTH_WEBHOOK_URL` and runs every 6 h, but it cannot read D1 without a new API token (a privileged credential: rejected). A variant storing only dates in a public file would expose metadata publicly: rejected.
The keepalive worker's cron is unrelated and is not extended. If cron is late (as GitHub's often is), reminders are computed from dates, so a late run sends the right notice for today and never repeats an older one it already marked sent (`d14` after `d7` is skipped as superseded).

## 7. Discord design
Private reminders and incident or recovery notices go to the **health** webhook (#d2-system-health) only; community posts stay on the updates webhook and never carry credential or security text. Embeds: "D2 Command Center · #d2-system-health", credential label, environment, days left, date, one line of renewal guidance and a link to the console view. No mentions, no secret, no provider token, no webhook address. Retry policy: up to 3 attempts per notice, at 15 min, 1 h and 6 h (next cron); then `gave_up` and the console shows "Reminder not delivered" in Needs attention; 429 honours `Retry-After`; 4xx other than 429 is not retried (a bad webhook is a configuration incident, one notice per day at most, mirrored on the console). Delivery status is `last_status` (HTTP class) only. A credential incident (expired, or a failed delivery chain) raises one incident and a recovery notice once the date is updated, using the same rules as the operations monitor (dedupe, cooldown, recovery notice only if an alert was sent).

## 8. Console
The Credential Lifecycle view becomes "Token & Credential Watch": table (label, environment, status band, expires, review due, last rotated, notices sent), add / edit form (labels and dates only, never a value), per-row renewal guidance, and a read only delivery history per credential. Home keeps the compact "Upcoming credential expirations" list (next 3 by date) and the primary card shows the nearest expiry. No invented dates: an entry without a verified date stays "Not tracked".

## 9. Security review checklist
Secret-looking input rejected and never logged; no value column exists; owner-only through the whole gate; audit trail on every write; deduplication by primary key; retries bounded; Discord failure never blocks the console; cron secret is the one new binding (owner approval, same webhook, no rotation of the webhook); staging and production separated; restore does not resurrect authority; tests: unit (bands, dedupe, supersede, retry limits, secret rejection), Worker tests with a fake Discord, e2e console, plus `ci_guard_tests.js` extended so no workflow or code can read or print the webhook.

## 10. Steps after approval (not started)
1. Independent review of this plan. 2. Migration `0004` on staging. 3. Routes, cron handler, console view and tests. 4. Owner adds the one Worker secret (staging) and enters verified dates. 5. Staging soak with a test credential 31 days out compressed by an injected clock in tests (never a live test message without approval). 6. Production later, separately approved.
