# 05J proposal: private credential lifecycle metadata and Discord expiration reminders

**Status: proposal only. Nothing in this document is built, provisioned or enabled.** It needs the owner's approval, item by item (section 9), before any storage, permission, secret, scheduler or notification exists. The read-only Command Operations dashboard shows every credential as **Not tracked** until then; `worker/app/src/credstatus.js` (pure, tested) is the only part already in the repository, and nothing feeds it.

## 1. What is tracked (metadata only)

One record per credential and environment (staging and production are separate records):

| Field | Notes |
|---|---|
| `id` | short slug, e.g. `bungie-api-key:production` |
| `label`, `provider`, `purpose` | provider is one of bungie, cloudflare, github, discord, domain, internal |
| `environment` | `staging` or `production`, never blank |
| `owner_role` | who is responsible (the owner, for now) |
| `kind` | `fixed_expiry`, `no_expiry_verified`, `auto_renew`, `manual_renew`, `review_only`, `unknown` (default) |
| `expires_at` | UTC instant, only for a **verified** fixed expiry. A rotation review date goes in `review_at`, never here |
| `review_at` | owner-defined rotation review, clearly a review, not an expiry |
| `verified_at`, `verified_by` | when and by which step the date was confirmed (provider page, receipt) |
| `last_rotated_at` | |
| `provider_url` | official management page, https only, allowlisted host, no query or fragment |
| `runbook` | repository path of the rotation runbook |
| `status` | derived at read time by `credStatus()`, never stored |

Credentials to inventory (from the 05J spec): Bungie API key and OAuth client credentials, Cloudflare deploy / API tokens, GitHub tokens, Discord webhook integrations, token-encryption key versions, hash-key rotation review, domain renewal only if a domain is actually registered, plus anything else found during the inventory. Not every credential expires; `no_expiry_verified` is allowed only with a `verified_at`, and `unknown` is the default and is shown as **Unknown: needs verification**, never healthy.

**Never stored, logged, returned or displayed:** secret values, private keys, bearer tokens, webhook URLs, enrollment or recovery codes, raw user OAuth grants. Server-side validation rejects a record whose text fields look like a secret or URL (`https://discord.com/api/webhooks/...`, long base64 / hex runs, `Bearer `, `sk_`, `ghp_`, `cfut_`) and caps lengths.

Status bands (implemented and unit tested in `credstatus.js`): more than 30 days normal; 15 to 30 approaching; 7 to 14 action required; 1 to 6 critical; under one day due soon; expired at or after the expiry instant. A review date uses "Review in N days" / "Review overdue", never "expires". All text, not color alone.

## 2. Storage options

| Option | Fit | Cost / risk |
|---|---|---|
| **A. A table in the existing app worker D1 database** (recommended) | Same private boundary as the owner dashboard; staging and production already have separate databases; audit and retention rules already exist; no new infrastructure | Needs a schema migration (`0003`), new owner-only routes behind the existing Access + session + passkey step-up gate; the table must be added to `ops/post-restore.sql` review if it holds authority (it does not) |
| B. A private repository file | Easy to edit | The repository is public: unacceptable for operational metadata. A private repo would be new infrastructure and a new token |
| C. Cloudflare KV or a secret store | Not needed for metadata | New binding and permission, nothing gained over A |
| D. Manual status only (no storage) | Zero risk; what ships now | Nothing to count down; the dashboard stays "Not tracked" |

**Recommendation: A**, as two tables: `ops_credentials` (current record) and `ops_credential_events` (append-only history: created, verified, rotated, date changed, deleted; actor is the keyed hash used elsewhere, never a raw id). Retention follows the approved audit retention (`AUDIT_DAYS` 90 for events; the credential record itself is kept until the owner deletes it).

## 3. Routes and authorization (all new, all gated)

`GET /api/admin/credentials` (list), `POST /api/admin/credentials` (create or update one record, never a secret), `POST /api/admin/credentials/:id/rotated` (records a rotation date and optionally a new expiry), `DELETE` (soft delete into the history). Every route passes `admin.js` first, requires the passkey step-up and CSRF header and exact origin like the other writes, returns `Cache-Control: no-store`, and writes an audit event. Unauthorized, non-stepped, revoked-session and wrong-account requests are refused before any query (tested like `tests/cloud/admin_tests.mjs`). Staging and production data never mix: the environment field is validated against the Worker's own environment for writes, and the dashboard shows the Worker's own database only.

No new privileged token, no Cloudflare API call, no provider API call. Nothing is rotated or revoked by viewing, copying or recording a rotation: the dashboard records what the owner did elsewhere.

## 4. Dashboard (already designed, read only today)

The Credentials section lists each category, its status word, the exact UTC expiry with a live days-remaining countdown and the "last verified" date once data exists, and the official provider page (Cloudflare API tokens, Bungie application management, GitHub token settings, Discord developer portal; no query strings). Copyable commands name the secret and the environment only, for example `wrangler secret put NAME --env production` run from `worker/app`, followed by the validation steps and a key-loss warning from the runbook. The dashboard never runs anything.

## 5. Discord reminders

- **When:** 30, 14, 7 and 1 day before a **verified** `expires_at` (or `review_at`, worded as a review). Never for `unknown` or `no_expiry_verified`.
- **Where:** the private operations channel `#d2-system-health` through the existing operations webhook only. Never the community channel.
- **Content:** label, environment, provider, exact UTC deadline, days remaining, a link to the dashboard and the provider page. No secret content, no webhook URL, no token. Footer "D2 Command Center · #d2-system-health"; staging messages are labelled STAGING.
- **Deduplication:** one row per (credential id, environment, deadline, threshold) in `ops_credential_notices`, inserted with a unique constraint before sending so a retry or a second run cannot post twice.
- **Changed dates:** the dedupe key includes the deadline, so a renewed credential (new `expires_at`) starts a fresh schedule; thresholds already passed for the new date are not replayed.
- **Missed runs:** a run sends only the most urgent unsent threshold that has been crossed (for example, a run after a 5 day outage at 6 days left sends the 7 day reminder once, not 30, 14 and 7), then records the skipped ones as `skipped_catchup`.
- **Delivery failure:** recorded, retried on the next run, never silently dropped; three consecutive failures raise one dashboard warning.

### Scheduling options

| Option | Notes |
|---|---|
| **1. A Worker `scheduled` handler in the app worker** (recommended) | Reads D1 directly, no cross-boundary token. Needs a cron trigger in `wrangler.toml` (free tier) and a Worker secret for the operations webhook (a new secret on the app worker: the webhook URL exists as a GitHub secret today, not as a Worker secret) |
| 2. The existing GitHub Actions ops monitor | Would need a read token for the private endpoint or a published snapshot of credential dates, which would put operational metadata on a branch of a public repository. Not recommended |
| 3. The keepalive worker | Separate Worker with no D1; would need its own binding. Not recommended |

First implementation step under any option: a pure `dueReminders(records, sentKeys, now)` function with mock tests (30/14/7/1 boundaries, dedupe, changed date, missed runs, staging vs production, no public channel, no secret in the payload) and sanitized payload previews. No live message, workflow dispatch, secret or configuration change without separate approval.

## 6. Hard dependencies and truthful limits

- Worker CPU, request counts, D1 rows and storage, quota and error logs show **Unavailable** in staging because no monitoring credential exists. The dashboard says so and links the Cloudflare dashboard. A least-privilege monitoring integration would be its own proposal (standing Cloudflare API token, read analytics scope only) and is not part of this one. The 05I live CPU release gate is not satisfied by any dashboard UI.
- Observed operational findings, recorded as findings (not concealed by presentation): a missed or stale roll-data sync schedule in staging, and Marathon news appearing among Destiny 2 changes. Source filtering belongs to the source and operations owner (05K if in scope). Clarity data stays permission-required and disabled until written permission exists.

## 7. Tests planned (after approval)

Unauthorized and non-stepped access refused; session revocation; staging and production separation; no-store; absent, unknown, expired and renewed dates; countdown boundaries and time zone; accessible tables on desktop and phone; official links only; no secret-shaped string accepted or rendered; mocked reminder deduplication, changed dates and missed runs; no public notification path.

## 8. Rollback

Drop the Worker cron trigger (reminders stop), leave tables in place (metadata only); the dashboard returns to "Not tracked" by feature flag. No effect on sign-in, sync or the gate.

## 9. Approvals needed (nothing is done until each is given)

1. Storage: option A and migration `0003` (two or three tables) on staging first.
2. New owner-only routes behind the existing gate.
3. A cron trigger on the app worker and a new Worker secret for the operations webhook (secret value set by the owner, never by an assistant).
4. A first live reminder test to `#d2-system-health` (staging, clearly labelled).
5. Optional, separate: least-privilege Cloudflare monitoring integration.
