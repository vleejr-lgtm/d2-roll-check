-- Run on the database immediately after ANY restore (D1 Time Travel or an import of a copy), before the Worker serves
-- traffic again. docs/disaster-recovery.md. Not a migration: it is never applied automatically.
--
-- A restore goes back in time, so without this:
--   - a stored refresh token that was already used would be sent to Bungie again,
--   - signed out and revoked sessions would work again,
--   - Allow In-Game Changes turned off since then would be on again,
--   - devices would take the old data for the current data,
--   - revoked admin passkeys and spent enrollment codes would work again.
-- It cannot know what was deleted after the restore point: see the recovery procedure for that.

UPDATE grants SET status = 'reauth_required', reason = 'restored', access_enc = NULL, refresh_enc = NULL,
  lease_id = NULL, lease_until = NULL, sent_at = NULL;
DELETE FROM sessions;
DELETE FROM oauth_states;
DELETE FROM limits;
UPDATE game_changes SET allow = 0;
-- admin passkeys (docs/05i-webauthn-design.md): revocations made after the restore point are unknown, so every
-- credential is revoked and the owner enrolls again with a new code; open challenges go; step-ups lived on the
-- sessions deleted above. The restore time makes the Worker refuse any enrollment code issued before it (a use of
-- that code may have been rolled back).
UPDATE admin_wa_credentials SET revoked_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000 WHERE revoked_at IS NULL;
DELETE FROM admin_wa_challenges;
UPDATE admin_wa_users SET gen = gen + 1;
INSERT INTO admin_wa_restores (at) VALUES (CAST(strftime('%s', 'now') AS INTEGER) * 1000);
-- a new epoch for every account: each device stops syncing, keeps its own data and sends nothing again on its own
UPDATE sync_owners SET epoch = lower(hex(randomblob(16))), ver = ver + 1;
