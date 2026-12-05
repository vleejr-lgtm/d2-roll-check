# 05J: repository / URL cutover plan, dependency inventory and cleanup audit

**Status: plan only.** Nothing here was executed. No repository rename, Pages or DNS change, Bungie application edit, secret rotation, deployment or deletion happened in 05J. The owner approves the exact steps and timing after reviewing the 05J PR, backups and this plan, and only after the 05K implementation work (if approved) is reconciled. 05L stays blocked until both are integrated and owner validated.

## 1. Hardcoded repository / site references (display branding is already changed; these identifiers are deliberately unchanged)

| Where | Reference | Used for | On rename |
|---|---|---|---|
| `core.js:724` | `INTEL_REPO = 'vleejr-lgtm/d2-roll-check'` | reads published roll intelligence from raw.githubusercontent | GitHub redirects raw URLs for a renamed repo for a while, but do not rely on it: change in the cutover PR |
| `tools/ops/ops.js:20-21`, `tools/ops/run.js:19-20,218`, `tools/ops/smoke.py:13` | `REPO`, `SITE`, `ORIGIN`, Pages base URL | health checks, smoke test, Discord links | update with the new URL; smoke test must pass against the new site before cutover |
| `worker/app/src/adminpage.js:29` | `RAW` and `REPO` | dashboard reads published ops / intel data and links | update together with `INTEL_REPO` |
| `worker/wrangler.toml:9` (keepalive worker) | `GITHUB_REPO` | re-enables workflows | update; token scope names the repository |
| `.github/workflows/*` | `github.repository` is dynamic; `pages.yml` base paths, `ops-monitor.yml`, `discord-webhook-test.yml` text | deploy, monitor | verify under the new name before relying on schedules; scheduled workflows are paused after 60 days without activity |
| `README.md`, `CLAUDE.md`, `docs/*` | prose URLs | documentation | update in the cutover PR |
| Bungie application | Redirect URL `https://vleejr-lgtm.github.io/d2-roll-check/`, Origin `https://vleejr-lgtm.github.io` | legacy public OAuth on Pages | changing it is an owner action in Bungie's console; the app worker's callback is meant to be repository independent (05I), so do not change it only because the repo name changes |
| Web manifest | `start_url: index.html#home`, `scope: ./` (relative) | installed app | relative, so a base path change keeps working; the installed app's origin changes if the host does |
| Service worker, asset URLs, canonical links, DIM and share links | relative paths or fragment based | | share links carry the build in the URL fragment, so they open on any origin; verify |

Not blind search and replace: schema ids, IndexedDB names (`d2rollcheck`, `loadouts:<owner>`), cache keys, localStorage keys, portable format ids (`d2rc.*`), database names and bindings, secret names, workflow ids and endpoints stay as they are.

## 2. What changes with each kind of move

- **Repository rename only** (Pages stays on GitHub): GitHub Pages does not redirect the old `/d2-roll-check/` project path after a rename, so the old site address stops working. Redirects of git URLs and issues do not preserve Pages URLs. Do not recreate the old repository name without considering redirect collisions.
- **Origin change** (new host or custom domain): browser storage (localStorage, IndexedDB) is per origin. Tags, notes, private builds and drafts do not move by themselves. Plan: cloud sync enabled and verified for every user who has data, a private export / restore path, the old site kept as a migration landing page, and a test of pending drafts and unsynced edits. Never claim cross-origin storage moves automatically.
- **Passkeys (WebAuthn):** credentials are bound to the RP ID. A repository path change alone does not change the RP ID of the Worker's own origin. A real origin or RP ID change needs a separately reviewed secure re-enrollment and recovery plan with exact origin validation; passkeys do not transfer across RP IDs and the check is never weakened to preserve access.
- **Old site compatibility landing:** a durable notice and redirect that keeps path, query and share fragments for safe deep links, and never forwards OAuth `code`, `state` or tokens, and never redirects to an unvalidated destination.
- **Custom domain** (`d2commandcenter.com` is not assumed registered or authorized for purchase): compare options and obtain approval before any purchase or DNS edit; keep OAuth and WebAuthn origin and RP ID security.

## 3. Cutover checklist (for the owner to approve step by step)

1. Backups: export builds on every device that holds data; D1 export of staging and production; record the current Pages deploy SHA.
2. Merge the 05J PR (and the 05K PR if approved) and validate the integrated candidate on staging: responsive UI, optimizer determinism, private and public cache isolation, sign in and out, admin authorization and passkey step-up, sync, old share links.
3. Prepare the cutover PR: constants in section 1, docs, the migration notice on the old site.
4. Approve the exact rename or origin steps and a time window. Rename; confirm CI, branch protection (`protect-main` ruleset) and deploy permissions still apply under the new name.
5. After the cutover: old and new URLs, direct routes, login / refresh / logout, account isolation, sync, private builds and share links, admin authorization, asset loads, public read-only behavior, inventory and optimizer performance. No live Bungie writes without separate action-specific approval.
6. Expected user impact: re-authorization where the origin changed; downtime window; cost: none for a rename, domain cost only if a domain is approved.
7. **Rollback:** keep the old hosting and the old repository path available for the agreed window; revert the cutover PR; restore the previous Pages deploy; the Worker origin and its sessions are unaffected by a repository rename.

Retiring old Pages hosting, the legacy browser OAuth path and obsolete Pages deployment workflows happens only after the owner approves it following successful production validation and a rollback window. GitHub Actions and repository security controls are never removed.

## Migration backlog (deferred to the Cloudflare production migration milestone)

- **Account level Cloud Sync consent and automatic restore on a new device** (deferred from 05K.1 by the owner, Dec 4 2026). Today consent is kept per browser and nothing restores by itself; Pages production keeps data in the browser only. The design must: record consent per account, keep an opt out on every device, restore only after authorization, never let empty local data overwrite cloud builds, keep accounts apart, and never say synced before the server confirms. A schema or endpoint change needs its own approval then.

## 4. Cleanup and compatibility audit (05J scope)

| Item | Class | Notes |
|---|---|---|
| Display branding "D2 Roll Check" in titles, header, shell, manifest, README, Home, Discord footers | **Done** (safe) | Display only |
| `D2 Roll Check` inside portable export labels, tags and `Save as D2 Roll Check build` strings | Needs owner decision | They name the file format and appear in users' exported files and DIM notes; renaming changes visible export text, not ids |
| `#d2-roll-check` channel in operational text | **Done** (display) | Channel was renamed by the owner to `#d2-command-center`; `#d2-system-health` unchanged; webhook ids, secrets, secret names and workflow ids untouched |
| Webhook display names (D2CC Intelligence, D2CC Operations) | Already set on the webhooks by the owner | Messages leave out `username` and `avatar_url`, so Discord uses each webhook's own name; verified in source, no live test sent |
| Old browser OAuth and Pages deploy | Required for compatibility and rollback | Retire only after approval |
| `tests/out/home` junction and `R:` test drive | Local environment, not in the repository | `tests/out` is ignored; nothing to clean in git |
| Diagnostic code, test credentials, private screenshots | None found added by 05J | Screenshots in `docs/screenshots/05j` use synthetic data |
| Staging resources (Workers, D1, OAuth app, secrets), old hosting, Discord history, branches | Not touched; require explicit approval | |
