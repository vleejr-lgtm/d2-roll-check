# Token & Credential Watch: implementation plan for independent review

Status: **plan only (revision 2, Dec 2 2026).** Nothing here is built, provisioned or stored. It replaces the "proposal only" state of `05j-credential-lifecycle-proposal.md` with a concrete design the owner asked for. Schema, permissions, scheduler and webhook design need independent review before any code, migration, secret or cron trigger. Console view today: Credential Lifecycle, every item "Not tracked".

## 1. Goals (owner)
Real lifecycle tracking for the credentials this project already uses: verified expiration date and a separate rotation review date per credential, per environment (staging and production kept apart); countdown and renewal guidance; private Discord reminders at 30, 14, 7 and 1 days and on expiry; incident and recovery notifications; delivery status, retry limits and deduplication; owner-only access through the existing Access, session and passkey gate; **no secret value is ever stored, shown or sent**; no paid infrastructure; no privileged monitoring token.

## 2. What is tracked (metadata only)
Credential entries known today: Bungie API key, Bungie OAuth client id / client secret, Cloudflare account and API token (GitHub secret), Access service policy and session settings, D1 / Worker token keys (`TOKEN_KEY_*`, `HASH_KEY`), Discord webhooks (health, community), GitHub Actions token use, Cloudflare Access application policy review. Provider links come from the existing list. Values are never an input: the form has no field that accepts a secret (labels only; a pattern check rejects values that look like keys, URLs with tokens or webhook addresses, and says so).

## 3. Schema (D1, existing database, one migration, number confirmed against `main` at implementation time: `0004` today, never reuse an existing number; after approval)
Revision 2 (Dec 2 2026, owner review): restores the earlier proposal's verified categories, atomic claim and lease, unknown delivery handling, bounded retry and restore safeguards (`05j-credential-lifecycle-proposal.md` stays the source for the full failure table; nothing there is dropped).
```
CREATE TABLE credential_meta (
  id TEXT PRIMARY KEY, env TEXT NOT NULL CHECK (env IN ('staging','production')),
  slug TEXT NOT NULL,                      -- fixed server allowlist vocabulary
  label TEXT NOT NULL, provider TEXT NOT NULL, purpose TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'unknown' CHECK (kind IN ('fixed_expiry','no_expiry_verified','auto_renew','manual_renew','review_only','unknown')),
  expires_at TEXT,                         -- UTC instant, only with a verified fixed or manual renew date and verified_at set
  review_at TEXT,                          -- rotation review, never an expiry
  verified_at TEXT, verified_by TEXT,      -- no_expiry_verified and any date need verified_at
  last_rotated_at TEXT, provider_url TEXT, runbook TEXT,
  updated_at TEXT NOT NULL, rev INTEGER NOT NULL, UNIQUE (env, slug)
);
CREATE TABLE credential_notice (
  cred_id TEXT NOT NULL, env TEXT NOT NULL, due_for TEXT NOT NULL,   -- the expiry or review instant this notice is for
  threshold TEXT NOT NULL,                  -- 'd30','d14','d7','d1','expired','review'
  state TEXT NOT NULL CHECK (state IN ('claimed','sent','retry','unknown','superseded','abandoned','failed_final','skipped_restore')),
  lease_until TEXT,                         -- set by the claim; an expired lease on a claimed row is treated as unknown
  attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at TEXT, last_error_class TEXT,  -- a class (rate_limited, timeout, config_error), never a body or URL
  sent_at TEXT, repeat_sent INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (cred_id, env, due_for, threshold)
);
CREATE TABLE credential_event (id TEXT PRIMARY KEY, cred_id TEXT, at TEXT NOT NULL, kind TEXT NOT NULL, actor TEXT NOT NULL);  -- append only, keyed hash actor, AUDIT_DAYS retention
```
Verified expiration categories: `unknown` is the default and shows "Unknown: needs verification", never healthy; a date is accepted only with `verified_at`; `no_expiry_verified` needs `verified_at`; a review date is never called an expiry. Only metadata; no value column exists. Staging and production keep separate rows in their own database.

**Atomic claim and lease:** a reminder is owned only by the writer whose conditional write succeeds: `INSERT ... ON CONFLICT DO NOTHING`, or `UPDATE ... SET state='claimed', lease_until=now+120s, attempts=attempts+1 WHERE <key> AND state='retry' AND next_attempt_at<=now` (a `claimed` row whose lease expired is first moved to `unknown`). `meta.changes == 1` means this run owns it; anything else sends nothing. No in memory lock. The record is re-read immediately before sending; a changed deadline or a deletion makes the row `abandoned`.

**Unknown delivery:** Discord has no idempotency key and the Worker cannot read the channel, so a timeout, a 5xx after the request left, or a Worker killed between send and record leaves the row `unknown`. One repeat is allowed, prefixed "Repeat reminder" (`repeat_sent`), then `sent` or `failed_final`. A duplicate is possible only in that case, is accepted and documented; a silent loss is not. A connection that never opened is a clean failure and retries without duplicate risk.

**Restore safeguards:** after a D1 restore, rows for thresholds already crossed at the restore instant become `skipped_restore` (a runbook step and an addition to `ops/post-restore.sql` limited to this table; it holds no authority or tokens, so no security reset is needed). `claimed` rows from before the restore become `unknown`.

## 4. Status bands (existing `credstatus.js`)
More than 30 days normal; 15 to 30 approaching; 7 to 14 action required; 1 to 6 critical; under one day due soon; expired. Review dates use the same bands, labelled "review due". Missing expiry = "Not tracked" (never healthy by default). Countdown text: "Expires in 12 days (Dec 14)". Renewal guidance is a fixed table per slug (where to rotate, what to update, what to verify afterwards), links only; no automation of rotation.

## 5. API and permissions
Routes under the existing admin gate only (`admin.js` `requireAdmin`: Access JWT, owner allow list, fresh Bungie sign-in, passkey step-up): `GET /api/admin/credentials`, `POST /api/admin/credentials` (create or update, `baseRev` checked), `POST /api/admin/credentials/delete`. Writes need the CSRF token, exact origin and the step-up. Every change is written to the existing audit events (id, field names, never values). Responses `no-store`. No new scope, no new credential. Input validated against fixed vocabularies and length limits; the server rejects anything that looks like a secret.

## 6. Scheduler (daily cron vs retry intervals reconciled)
The earlier draft paired a once a day cron with retries at 15 minutes, 1 hour and 6 hours. That cannot work: a retry can only run when something runs. Resolution (recommended): **one Cron Trigger on the app Worker every 15 minutes (`*/15 * * * *`)**, free on the Workers plan (96 short invocations a day). Each tick does one indexed D1 read (`next_attempt_at <= now`, or a deadline that crossed a threshold) and returns, so the cost is negligible. A reminder is first attempted at the first tick on or after 14:00 UTC of the day its threshold is crossed (a fixed delivery window). Retries are spaced 15 minutes, 1 hour and 6 hours, rounded up to the next tick (at most 15 minutes late), at most 3 retries per notice, then `failed_final` (dashboard warning); a `config_error` is attempted at most once a day. A 429 honours `Retry-After` (not retried inside the run when it asks for more than 10 minutes; a later tick picks it up).
Alternatives: (a) a once daily cron with retries only at the next daily run (24 h spacing, fewer invocations; a failed 1 day notice could be a day late); (b) an hourly cron with 1 h and 6 h retries (middle option). The owner picks; the claim and lease design is identical for all three.
Needs one new Worker secret that is the same existing #d2-system-health webhook value pasted again (the Worker cannot read GitHub secrets; owner action, approval required, never shown). The GitHub Actions only option stays rejected (it needs a D1 read token or puts dates in a public file). The keepalive worker is not extended. A late or skipped tick is harmless: due notices are computed from dates, only the most urgent crossed threshold is sent and older ones become `superseded`.

## 7. Discord design
Private reminders and incident or recovery notices go to the **health** webhook (#d2-system-health) only; community posts stay on the updates webhook and never carry credential or security text. Embeds: "D2 Command Center · #d2-system-health", credential label, environment, days left, date, one line of renewal guidance and a link to the console view. No mentions, no secret, no provider token, no webhook address. Retry policy: see section 6 (up to 3 retries at 15 min, 1 h and 6 h, rounded to the 15 minute tick); then `failed_final` and the console shows "Reminder not delivered" in Needs attention; 429 honours `Retry-After`; 4xx other than 429 is not retried (a bad webhook is a configuration incident, one notice per day at most, mirrored on the console). Delivery status is `last_status` (HTTP class) only. A credential incident (expired, or a failed delivery chain) raises one incident and a recovery notice once the date is updated, using the same rules as the operations monitor (dedupe, cooldown, recovery notice only if an alert was sent).

## 8. Console
The Credential Lifecycle view becomes "Token & Credential Watch": table (label, environment, status band, expires, review due, last rotated, notices sent), add / edit form (labels and dates only, never a value), per-row renewal guidance, and a read only delivery history per credential. Home keeps the compact "Upcoming credential expirations" list (next 3 by date) and the primary card shows the nearest expiry. No invented dates: an entry without a verified date stays "Not tracked".

## 9. Security review checklist
Secret-looking input rejected and never logged; no value column exists; owner-only through the whole gate; audit trail on every write; deduplication by primary key; retries bounded; Discord failure never blocks the console; cron secret is the one new binding (owner approval, same webhook, no rotation of the webhook); staging and production separated; restore does not resurrect authority; tests: unit (bands, dedupe, supersede, retry limits, secret rejection), Worker tests with a fake Discord, e2e console, plus `ci_guard_tests.js` extended so no workflow or code can read or print the webhook.

## 10. Steps after approval (not started)
1. Independent review of this plan. 2. Migration `0004` on staging. 3. Routes, cron handler, console view and tests. 4. Owner adds the one Worker secret (staging) and enters verified dates. 5. Staging soak with a test credential 31 days out compressed by an injected clock in tests (never a live test message without approval). 6. Production later, separately approved.
