# 05I staging acceptance: handoff (Dec 1 2026)

Read this first. The full history is `docs/05i-checkpoint-5-review.md` (2,200+ lines, sections 1–35); this page is
the short version for picking the work back up.

## Where things stand

- **PR #79**, branch `feature/cloud-auth-sync-dim-migration`, still a **draft**. Not merged. Head commit:
  `c0e61502` at the time this was written — confirm with `git log -1` before doing anything.
- **Staging is deployed and live**, with the owner's real secrets, at
  `https://d2rc-app-staging.d2commandcenter.workers.dev`. Worker `d2rc-app-staging`, D1 `d2rc-staging`
  (`1fd19b51-8654-44a4-bfb1-6d6c55b14f03`), account `b7b5adde7dba378b5a2df06858b14006` (owner: `vmflee@gmail.com`).
- Two Cloudflare Access applications already exist and protect it: a whole-site app and a separate admin app
  (Independent MFA). The app's own passkey step-up (05I's WebAuthn work) sits behind both.
- `WRITES_ENABLED` is `false` and `game_changes` has zero rows: **no live Bungie write has ever happened on
  staging**, confirmed in D1 (`action_ops` is empty), not assumed.

## What passed acceptance (section 35.3 has the full table)

Admin dashboard + Access + passkey step-up, passkey revocation/reauthentication, cloud sync (same-device and
cross-device, after the owner turned it on), DIM backup migration (real `dim-data.json`, verified by record kind,
isolation, duplicate-freedom and zero Bungie writes in D1).

## What's still open — don't claim these are done

1. **Cloudflare-billed CPU: open, not passed.** Real data (section 34) shows 5 of 16 five-minute buckets over the
   8 ms p99 target in the last 24h, up to 97 ms. The cause is **not confirmed** — it coincides with this round's
   own deployments but there is no direct cold-start measurement proving that's why. Needs either a quiet window
   with no deployments, or a way to separate cold starts from warm requests, before this can be called passed or
   failed.
2. **YubiKey / physical security key: deferred, not passed.** The owner doesn't own one. Only one passkey (a
   synced iPhone passkey) is enrolled on staging right now.
3. **Production UX requirements recorded, not built** (section 33.3, plus the DIM presentation gap in 35.2): sync
   on by default with a privacy disclosure, automatic cross-device sync, an optional local-only mode, a migration
   preview only when reconciliation is actually needed, dynamic sync-status labels everywhere (today's
   `loadouts.html` header and the DIM import summary both show static or miscategorized text), readable stat
   names instead of raw hashes on saved builds, and a less manual passkey enrollment flow (section 15 of
   `docs/05i-webauthn-design.md`) — all explicitly **not implemented**, design questions for 05J or 05L.

## Hard boundaries that still apply

No production deployment. No merge of PR #79. No paid infrastructure. No new Cloudflare credential beyond what
already exists (never create the retired attested-audience policy-check token — section 12 of the webauthn
design doc). Any `wrangler secret put` is the owner's own action, typed at Wrangler's own prompt, never through
chat. Any real `wrangler deploy`/migration/secret change needs the owner's explicit go-ahead first.

## If you're picking this up fresh

1. Read sections 30–35 of the checkpoint review doc in order — that's the whole staging acceptance arc.
2. Confirm the PR head and this worktree's tree are clean before touching anything (`git status`, `git log -1`).
3. The owner has been doing real, live verification on real staging infrastructure throughout — treat any
   further "guide me through X" request the same way: read-only checks you can do yourself (D1 queries selecting
   counts/status only, never record content or secret values; `wrangler secret list` for names only), and
   anything that needs a secret value, a `wrangler deploy`, or a browser action stays the owner's own step, one
   at a time, with you verifying the result afterward.
4. Don't start 05J, 05K, 05L, or Prompt 06 without being asked.
