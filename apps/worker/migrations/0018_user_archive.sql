-- Archived users: an admin archives a user, which stamps archived_at, removes them from every event they track and stops their session,
-- API tokens and connected apps until they sign in again. Signing in clears archived_at. The audit trigger now also logs the stamp.
-- Existing rows get NULL, so nobody is archived by this migration and no audited row changes.
ALTER TABLE users ADD COLUMN archived_at TEXT;
DROP TRIGGER audit_users_update;
CREATE TRIGGER audit_users_update AFTER UPDATE ON users WHEN OLD.collection_paused IS NOT NEW.collection_paused OR OLD.archived_at IS NOT NEW.archived_at BEGIN
  INSERT INTO audit_log(actor, request_id, table_name, row_id, op, old_json, new_json)
  SELECT actor, request_id, 'users', NEW.id, 'update', json_object('collection_paused', OLD.collection_paused, 'archived_at', OLD.archived_at), json_object('collection_paused', NEW.collection_paused, 'archived_at', NEW.archived_at) FROM audit_context WHERE id = 1;
END;
