-- D2 Roll Check app worker, schema 1 (05I). Local development only until a staging approval.
-- Times are server epoch milliseconds. Destiny and Bungie 64 bit ids are TEXT.

-- one provider grant per Bungie.net account (a new sign-in on any device replaces it)
CREATE TABLE grants (
  bnet_id      TEXT PRIMARY KEY,
  grant_id     TEXT NOT NULL,                 -- new on every sign-in
  version      INTEGER NOT NULL,              -- +1 on every stored refresh of that grant
  status       TEXT NOT NULL CHECK (status IN ('active', 'reauth_required')),
  access_enc   TEXT,                          -- "<keyVersion>.<base64url(iv|ciphertext)>", never plaintext
  refresh_enc  TEXT,
  access_exp   INTEGER,
  refresh_exp  INTEGER,
  lease_id     TEXT,                          -- who is refreshing
  lease_until  INTEGER,
  sent_at      INTEGER,                       -- set before the refresh token leaves: from then on it is never sent again
  reason       TEXT,
  updated_at   INTEGER NOT NULL
);

CREATE TABLE sessions (
  id_hash         TEXT PRIMARY KEY,           -- SHA-256 of the cookie value; the value itself is never stored
  sid             TEXT NOT NULL UNIQUE,       -- public handle for the device list
  bnet_id         TEXT NOT NULL,
  membership_id   TEXT,                       -- NULL until a Destiny account is picked
  membership_type INTEGER,
  memberships     TEXT NOT NULL,              -- JSON [{id, type}] as Bungie answered at sign-in
  trusted         INTEGER NOT NULL,
  created_at      INTEGER NOT NULL,
  auth_at         INTEGER NOT NULL,           -- last full sign-in (fresh authentication checks)
  last_seen       INTEGER NOT NULL,
  idle_ms         INTEGER NOT NULL,
  expires_at      INTEGER NOT NULL
);
CREATE INDEX sessions_bnet ON sessions (bnet_id);

CREATE TABLE oauth_states (
  state_hash   TEXT PRIMARY KEY,
  binding_hash TEXT NOT NULL,                 -- hash of the pre sign-in cookie of the browser that started it
  trusted      INTEGER NOT NULL,
  return_to    TEXT NOT NULL,
  expires_at   INTEGER NOT NULL
);

-- server side Allow In-Game Changes: no row = off
CREATE TABLE game_changes (
  owner      TEXT PRIMARY KEY,                -- "<bnetId>:<membershipId>"
  bnet_id    TEXT NOT NULL,
  allow      INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- one row per accepted live change: a repeated request is never dispatched twice
CREATE TABLE action_ops (
  owner   TEXT NOT NULL,
  op_id   TEXT NOT NULL,
  op      TEXT NOT NULL,
  outcome TEXT NOT NULL,                      -- pending | ok | refused | ambiguous | not_sent
  at      INTEGER NOT NULL,
  PRIMARY KEY (owner, op_id)
);

CREATE TABLE sync_owners (
  owner      TEXT PRIMARY KEY,
  bnet_id    TEXT NOT NULL,
  epoch      TEXT NOT NULL,                   -- random; a new one after the data is deleted
  seq        INTEGER NOT NULL,                -- last change number handed out
  floor      INTEGER NOT NULL,                -- highest change number whose deletion record has been purged
  ver        INTEGER NOT NULL,                -- bumped by every write (push, purge): optimistic concurrency guard
  created_at INTEGER NOT NULL
);

CREATE TABLE records (
  owner      TEXT NOT NULL,
  kind       TEXT NOT NULL,
  id         TEXT NOT NULL,
  rev        INTEGER NOT NULL,
  seq        INTEGER NOT NULL,
  deleted    INTEGER NOT NULL,
  body       TEXT,                            -- NULL once deleted
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  PRIMARY KEY (owner, kind, id)
);
CREATE INDEX records_seq ON records (owner, seq);
CREATE INDEX records_deleted ON records (deleted, deleted_at);

-- ids of purged deletions, hashed: such an id can never be created again for that account
CREATE TABLE retired (
  owner   TEXT NOT NULL,
  id_hash TEXT NOT NULL,
  PRIMARY KEY (owner, id_hash)
);

CREATE TABLE sync_ops (
  owner   TEXT NOT NULL,
  op_id   TEXT NOT NULL,
  op_hash TEXT NOT NULL,
  rev     INTEGER NOT NULL,
  seq     INTEGER NOT NULL,
  at      INTEGER NOT NULL,
  PRIMARY KEY (owner, op_id)
);

-- the compare-and-swap guard inside a batch: inserting NULL aborts the whole transaction
CREATE TABLE sync_guard (ok INTEGER NOT NULL);

CREATE TABLE limits (
  key        TEXT PRIMARY KEY,
  window     INTEGER NOT NULL,
  count      INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

-- security events: type, outcome and a keyed hash of the account. No ids, tokens, codes or payloads.
CREATE TABLE events (
  n       INTEGER PRIMARY KEY AUTOINCREMENT,
  at      INTEGER NOT NULL,
  type    TEXT NOT NULL,
  actor   TEXT NOT NULL,
  outcome TEXT NOT NULL
);
