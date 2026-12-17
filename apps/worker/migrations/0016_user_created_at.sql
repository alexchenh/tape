-- When a user signed up. Auth.js inserts users with raw SQL and rewrites emailVerified on every email sign-in, so a trigger stamps new rows.
-- Users who signed up before this migration have NULL: nothing recorded when they signed up, and emailVerified is their last sign-in.
-- The stamp writes created_at only, which the audit triggers do not log (audit_users_update fires on collection_paused alone).
UPDATE audit_context SET actor = 'migration:0016_user_created_at', request_id = NULL WHERE id = 1;
ALTER TABLE users ADD COLUMN created_at TEXT;
CREATE TRIGGER users_created_at AFTER INSERT ON users WHEN NEW.created_at IS NULL BEGIN
  UPDATE users SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
END;
UPDATE audit_context SET actor = 'unattributed', request_id = NULL WHERE id = 1;
