# Backup, recovery and rollback (05I)

The live app is one Cloudflare Worker that serves the pages and the API. **A change on `main` alone changes nothing live**, neither
does a revert: only a deployment does. The database restore below has been tried on a local copy only, never on Cloudflare.
Set `$env:WRANGLER_SEND_METRICS = 'false'` first.

## What can be lost, and where copies are

| Data | Copies | Loss means |
|---|---|---|
| Code and configuration | GitHub, local clones | redeploy |
| Worker secrets | **only where the owner stores them** (keep them in a password manager) | new keys: every player signs in again |
| D1 database | Time Travel, 7 days on the free plan; optional exports | cloud copies gone; **devices keep their own data** (local first) |
| Public roll data | `intel-data` branch, site copy, browsers | the sync rebuilds it |
| Players' local data | their device; private backup file | only the player can restore it |

## Objectives (proposed, not approved, not measured)

| | Proposed |
|---|---|
| Database data loss window (RPO) | minutes within 7 days (Time Travel); up to 7 days of older loss unless weekly exports are kept |
| Time to restore service (RTO) | 24 hours (one maintainer) |
| Website | served by the same Worker. A failed release or an outage there affects the pages and the sign-in together |

Weekly encrypted export, kept privately for 30 days, is **proposed**; it contains player data and sealed tokens.

## Restore the database

Order matters. A restore without step 5 sends used refresh tokens to Bungie again and revives signed-out sessions
(shown by `tests/cloud/restore_tests.mjs`).

1. Stop the API: set `TOKEN_KEY_CURRENT` to `0`, deploy. Note the time.
2. Export the database as it is now (needed in step 6):

```powershell
npx wrangler d1 export <database> --remote --output=before-restore.sql
```

3. Choose the restore point and restore:

```powershell
npx wrangler d1 time-travel restore <database> --timestamp=<RFC3339 time>
```

4. Apply any migration newer than the restore point.
5. **Run the post-restore script:**

```powershell
npx wrangler d1 execute <database> --remote --file=worker/app/ops/post-restore.sql
```

6. **Re-apply what was deleted after the restore point, by hand** (no script exists yet). From the export of step 2:
   accounts with a `delete_account` event after the restore point must be deleted again (the statements in
   `account.js deleteAccount`; the event holds a keyed code, so matching it to an account needs the `HASH_KEY` of that time); records that were deleted must be deleted again (a deleted `records` row, or a hash in
   `retired`). Until then they are live again.
7. Check: no sessions, no active grants, Allow In-Game Changes off, a new epoch per account, no active admin passkey
   (`SELECT COUNT(*) FROM admin_wa_credentials WHERE revoked_at IS NULL` is 0) and one new row in `admin_wa_restores`.
   Delete `ADMIN_WA_ENROLL_CODE` if it is set: a code issued before the restore is refused anyway (its use may have
   been rolled back), and the owner re-enrolls with a new one (`docs/staging-setup.md` section 5).
8. Start the API (restore `TOKEN_KEY_CURRENT`), sign in, and verify.
9. Tell players: sign in again; sync is off on each device until turned on again; their devices kept their data; review
   the sync preview before uploading.
10. Delete the export when done.

## Roll back a release

| What | How | Note |
|---|---|---|
| Before a merge | close or leave the draft pull request | nothing is live |
| Website, live | the same as Worker code, next row: pages and server go back together. Then revert the commit on `main`, so that the next release does not bring it back | GitHub Pages is retired: reverting `main` alone does nothing for players. Browser data is unaffected. The earlier code ignores the new IndexedDB records (`d2rcImport`, `d2rcArchive`); imported builds remain ordinary builds |
| Worker code | `tools\deploy\deploy-<environment>.ps1 -Rollback -RollbackVersion <version id>` checks and prints the command (`production-setup.md` 9.7, 9.9). Never raw Wrangler, never while a deployment is open | secrets and data stay |
| A migration | forward only: write a new migration | `0002` only adds a table; earlier code ignores it |
| A secret | set the previous value | if it was exposed, never |
| Roll data | the sync workflow's rollback input | `operations-runbook.md` |

## Test record

| Date | What | Result |
|---|---|---|
| Dec 1 2026 | Local D1: copy, change, restore, with and without the script | 12 of 12 checks |
| — | Restore on a real D1 database | **not done** |
| — | Key loss, export and import | **not done** |
