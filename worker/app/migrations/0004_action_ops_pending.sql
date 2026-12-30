-- The unfinished changes alone (writemode.js): without it the check before every change reads all of an account's records.
-- Nothing depends on it for correctness.
CREATE INDEX action_ops_pending ON action_ops (owner, at) WHERE outcome = 'pending';
