-- Admin dashboard (05I checkpoint 3): which patch note and review items the owner has marked as handled.
-- Public item ids only; the actor is the same keyed hash the security events use.
CREATE TABLE admin_reviews (
  item_id    TEXT PRIMARY KEY,
  state      TEXT NOT NULL CHECK (state IN ('acknowledged', 'open')),
  updated_at INTEGER NOT NULL,
  actor      TEXT NOT NULL
);
