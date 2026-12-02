-- Admin passkeys (05I, docs/05i-webauthn-design.md): the WebAuthn step-up every admin data and action route needs.
-- Owners only (ADMIN_BNET_IDS); players never have rows here. Public keys only: nothing in these tables is a secret.

-- one random WebAuthn user handle per admin, never the Bungie id; gen counts "end every passkey session" events
-- (and recovery, account switches, restores): a step-up is written only under the generation its challenge saw
CREATE TABLE admin_wa_users (
  bnet_id     TEXT PRIMARY KEY,
  user_handle TEXT NOT NULL UNIQUE,
  gen         INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE admin_wa_credentials (
  cred_id      TEXT PRIMARY KEY,               -- base64url credential id
  bnet_id      TEXT NOT NULL,
  rp_id        TEXT NOT NULL,                  -- the RP ID it was made for; only the current one is ever used
  public_key   TEXT NOT NULL,                  -- COSE public key, base64url
  alg          INTEGER NOT NULL,
  counter      INTEGER NOT NULL,
  transports   TEXT NOT NULL,                  -- JSON list as the browser reported it
  backup_eligible INTEGER NOT NULL,            -- BE flag: may be synced (a multi-device passkey)
  backed_up    INTEGER NOT NULL,               -- BS flag, as last seen
  nickname     TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at   INTEGER                         -- soft removal: kept for the record, never usable again
);
CREATE INDEX admin_wa_cred_owner ON admin_wa_credentials (bnet_id, rp_id);

-- one-time challenges, each bound to one session, owner, Access identity, purpose and RP ID
CREATE TABLE admin_wa_challenges (
  challenge_hash TEXT PRIMARY KEY,
  session_hash   TEXT NOT NULL,
  bnet_id        TEXT NOT NULL,
  access_sub     TEXT NOT NULL,
  purpose        TEXT NOT NULL CHECK (purpose IN ('authenticate', 'register', 'recover', 'remove')),
  rp_id          TEXT NOT NULL,
  bound          TEXT,                         -- remove: the credential it authorizes; register/recover: the code's hash
  gen            INTEGER NOT NULL,             -- admin_wa_users.gen when the challenge was made
  expires_at     INTEGER NOT NULL
);

-- enrollment codes already used, by hash: a code works once
CREATE TABLE admin_wa_codes_used (
  code_hash TEXT PRIMARY KEY,
  used_at   INTEGER NOT NULL
);

-- when the database was last restored (worker/app/ops/post-restore.sql): a code that could have been issued before
-- then is refused, because its use may have been rolled back with the restore
CREATE TABLE admin_wa_restores (
  at INTEGER NOT NULL
);

-- the step-up lives on the session row, so every way a session ends also ends it
ALTER TABLE sessions ADD COLUMN wa_at INTEGER;
ALTER TABLE sessions ADD COLUMN wa_cred TEXT;
ALTER TABLE sessions ADD COLUMN wa_sub TEXT;
ALTER TABLE sessions ADD COLUMN wa_rp TEXT;
