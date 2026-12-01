-- Run on the database immediately after ANY restore (D1 Time Travel or an import of a copy), before the Worker serves
-- traffic again. docs/disaster-recovery.md. Not a migration: it is never applied automatically.
--
-- A restore goes back in time, so without this:
--   - a stored refresh token that was already used would be sent to Bungie again,
--   - signed out and revoked sessions would work again,
--   - Allow In-Game Changes turned off since then would be on again,
--   - devices would take the old data for the current data.
-- It cannot know what was deleted after the restore point: see the recovery procedure for that.

UPDATE grants SET status = 'reauth_required', reason = 'restored', access_enc = NULL, refresh_enc = NULL,
  lease_id = NULL, lease_until = NULL, sent_at = NULL;
DELETE FROM sessions;
DELETE FROM oauth_states;
DELETE FROM limits;
UPDATE game_changes SET allow = 0;
-- a new epoch for every account: each device stops syncing, keeps its own data and sends nothing again on its own
UPDATE sync_owners SET epoch = lower(hex(randomblob(16))), ver = ver + 1;
