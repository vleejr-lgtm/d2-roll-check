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
| **A. A table in the existing app worker D1 database** (recommended) | Same private boundary as the owner dashboard; staging and production already have separate databases; audit and retention rules already exist; no new infrastructure | Needs a schema migration (the next unused number when it is written: `worker/app/migrations` holds `0001_init`, `0002_admin_reviews` and `0003_admin_webauthn`, so today that is `0004`; confirm against `main` at implementation time, and never reuse or renumber an existing one), new owner-only routes behind the existing Access + session + passkey step-up gate; the table must be added to `ops/post-restore.sql` review if it holds authority (it does not) |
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
- **Deduplication:** one row per (credential id, environment, deadline instant, threshold) in `ops_credential_notices`, the primary key. The row is created and claimed with a conditional D1 write before anything is sent (the repository's rule: coordination is conditional writes, never in-memory locks), so two runs cannot both own a reminder.
- **Changed dates:** the dedupe key includes the deadline, so a renewed credential (new `expires_at`) starts a fresh schedule; thresholds already passed for the new date are not replayed. Claims for the old deadline are marked `abandoned`.
- **Missed runs:** a run sends only the most urgent unsent threshold that has been crossed (for example, a run after a 5 day outage at 6 days left sends the 7 day reminder once, not 30, 14 and 7), then records the others as `superseded`.

### Delivery, retry and deduplication: failure scenarios

Discord webhooks have no idempotency key and the Worker has no permission to read the channel back, so a delivery whose outcome is unknown cannot be verified. The design says so and bounds the damage: at most one repeat, always labelled, never silent loss.

State per notice row: `claimed` (lease until a time), `sent`, `retry` (next attempt time), `unknown` (outcome not known), `superseded`, `abandoned`, `failed_final`, plus `attempts`, `last_error_class` (a class such as `rate_limited` or `timeout`, never a payload or URL) and `sent_at`.

| Scenario | What happens |
|---|---|
| Discord returns 429 | Row goes to `retry`; the next attempt honors `Retry-After` and the run's own backoff; attempts are capped (5) within the threshold's window |
| Discord 5xx or connection refused / DNS failure | `retry` with exponential backoff (next run, then +1 h, +6 h), same cap. A connection that never opened is a clean failure, so a retry cannot duplicate |
| Timeout, or a 5xx after the request was sent (outcome unknown) | Row goes to `unknown`. One repeat is allowed, prefixed "Repeat reminder", then `sent` or `failed_final`. A duplicate is possible in this one case and is accepted and documented; a lost reminder is not |
| The Worker is killed between sending and recording | The lease expires and the row is treated exactly like `unknown`: one labelled repeat |
| Two runs at once (two cron fires, or a future manual run) | Only the writer whose conditional update changes the row owns the claim; the other does nothing and sends nothing |
| Date changes or the credential is deleted after the claim | The record is re-read immediately before sending; a changed deadline or a deleted record turns the row `abandoned` and nothing is sent for the old date |
| A newer threshold arrives while an older one is still undelivered | Only the most urgent is sent; the older rows become `superseded` |
| Webhook rejected (401/403/404: secret removed, rotated or revoked) | `failed_final` for that run with `last_error_class = config_error`, at most one attempt a day, and a dashboard warning ("Discord rejected the webhook: check the secret"). No URL or secret is ever shown |
| One credential fails, others fine | Each row is independent; a run reports per-row outcomes and never aborts the rest |
| Message rejected as too large or malformed | `failed_final`, dashboard warning; the payload builder is unit tested against the size limit with sanitized data |
| Repeated failures | After 3 consecutive failed attempts for a row the dashboard shows one warning with the count only; retries stop at the cap, never loop |
| D1 restore from backup | The notices table may be older than the channel: after a restore, rows for thresholds already crossed at restore time are marked `skipped_restore` rather than re-sent. This table holds no authority or tokens, so it is not added to `post-restore.sql` for security, but its restore step is part of the runbook |
| Staging versus production | Separate webhook secret and separate database per environment; every message names its environment; staging messages are labelled STAGING |
| Clock skew or time zone | All deadlines are UTC instants; thresholds are compared in milliseconds; a run has a small grace window so a run a few minutes before a boundary does not skip it |
| Unknown or unverified dates | Never reminded, never counted down |

Tests planned (mock Discord, no live message): every row above as a deterministic case with an injected clock, a fake transport that returns 429, 5xx, timeout, refused and 401, a fake clock that kills the run between send and mark, two interleaved runs, a deadline edit and a deletion mid-flight, restore handling, and a check that no payload ever contains a secret-shaped string or a webhook address.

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

1. Storage: option A and one new migration (the next free number, today `0004`; `0003` is taken by WebAuthn) with two or three tables (`ops_credentials`, `ops_credential_events`, `ops_credential_notices`), on staging first.
2. New owner-only routes behind the existing gate.
3. A cron trigger on the app worker and a new Worker secret for the operations webhook (secret value set by the owner, never by an assistant).
4. A first live reminder test to `#d2-system-health` (staging, clearly labelled).
5. Optional, separate: least-privilege Cloudflare monitoring integration.
