-- Public events. Everyone signed in can now see every event, past or not tracked now, and who tracks it, so two things are stored.
-- `events.added_by` is the user who added the event, or brought it back (set when the event is inserted or brought back). NULL means unknown.
-- It is backfilled from the audit log, never guessed from the earliest tracker: that row is lost when the person untracks, and 0011 gave
-- every user every event. `users.public_profile` is the person's own choice: NULL (never asked) or 1 show my name and photo to other
-- people on events, 0 hide them. Shown is the default. Both columns are nullable, so the old Worker keeps running between this migration and the deploy.
-- The audit triggers now log both columns, and are recreated before the backfill so the backfill is logged too.
UPDATE audit_context SET actor = 'migration:0022_public_events', request_id = NULL WHERE id = 1;
ALTER TABLE events ADD COLUMN added_by TEXT;
ALTER TABLE users ADD COLUMN public_profile INTEGER;
DROP TRIGGER audit_events_insert;
DROP TRIGGER audit_events_update;
DROP TRIGGER audit_events_delete;
DROP TRIGGER audit_users_update;
CREATE TRIGGER audit_events_insert AFTER INSERT ON events BEGIN
  INSERT INTO audit_log(actor, request_id, table_name, row_id, op, new_json)
  SELECT actor, request_id, 'events', NEW.id, 'insert', json_object('id', NEW.id, 'canonical_url', NEW.canonical_url, 'title', NEW.title, 'venue', NEW.venue, 'city', NEW.city, 'starts_at', NEW.starts_at, 'time_zone', NEW.time_zone, 'collection_cutoff_at', NEW.collection_cutoff_at, 'active', NEW.active, 'collection_paused', NEW.collection_paused, 'metadata_source', NEW.metadata_source, 'added_by', NEW.added_by) FROM audit_context WHERE id = 1;
END;
CREATE TRIGGER audit_events_update AFTER UPDATE ON events WHEN OLD.id IS NOT NEW.id OR OLD.canonical_url IS NOT NEW.canonical_url OR OLD.title IS NOT NEW.title OR OLD.venue IS NOT NEW.venue OR OLD.city IS NOT NEW.city OR OLD.starts_at IS NOT NEW.starts_at OR OLD.time_zone IS NOT NEW.time_zone OR OLD.collection_cutoff_at IS NOT NEW.collection_cutoff_at OR OLD.active IS NOT NEW.active OR OLD.collection_paused IS NOT NEW.collection_paused OR OLD.metadata_source IS NOT NEW.metadata_source OR OLD.added_by IS NOT NEW.added_by BEGIN
  INSERT INTO audit_log(actor, request_id, table_name, row_id, op, old_json, new_json)
  SELECT actor, request_id, 'events', NEW.id, 'update', json_object('id', OLD.id, 'canonical_url', OLD.canonical_url, 'title', OLD.title, 'venue', OLD.venue, 'city', OLD.city, 'starts_at', OLD.starts_at, 'time_zone', OLD.time_zone, 'collection_cutoff_at', OLD.collection_cutoff_at, 'active', OLD.active, 'collection_paused', OLD.collection_paused, 'metadata_source', OLD.metadata_source, 'added_by', OLD.added_by), json_object('id', NEW.id, 'canonical_url', NEW.canonical_url, 'title', NEW.title, 'venue', NEW.venue, 'city', NEW.city, 'starts_at', NEW.starts_at, 'time_zone', NEW.time_zone, 'collection_cutoff_at', NEW.collection_cutoff_at, 'active', NEW.active, 'collection_paused', NEW.collection_paused, 'metadata_source', NEW.metadata_source, 'added_by', NEW.added_by) FROM audit_context WHERE id = 1;
END;
CREATE TRIGGER audit_events_delete AFTER DELETE ON events BEGIN
  INSERT INTO audit_log(actor, request_id, table_name, row_id, op, old_json)
  SELECT actor, request_id, 'events', OLD.id, 'delete', json_object('id', OLD.id, 'canonical_url', OLD.canonical_url, 'title', OLD.title, 'venue', OLD.venue, 'city', OLD.city, 'starts_at', OLD.starts_at, 'time_zone', OLD.time_zone, 'collection_cutoff_at', OLD.collection_cutoff_at, 'active', OLD.active, 'collection_paused', OLD.collection_paused, 'metadata_source', OLD.metadata_source, 'added_by', OLD.added_by) FROM audit_context WHERE id = 1;
END;
CREATE TRIGGER audit_users_update AFTER UPDATE ON users WHEN OLD.collection_paused IS NOT NEW.collection_paused OR OLD.archived_at IS NOT NEW.archived_at OR OLD.public_profile IS NOT NEW.public_profile BEGIN
  INSERT INTO audit_log(actor, request_id, table_name, row_id, op, old_json, new_json)
  SELECT actor, request_id, 'users', NEW.id, 'update', json_object('collection_paused', OLD.collection_paused, 'archived_at', OLD.archived_at, 'public_profile', OLD.public_profile), json_object('collection_paused', NEW.collection_paused, 'archived_at', NEW.archived_at, 'public_profile', NEW.public_profile) FROM audit_context WHERE id = 1;
END;
-- The actor of the audit row that last inserted or brought back the event is `user:<id>`, `agent:<token> (user:<id>)` or
-- `user:<admin> (impersonating user:<id>)`. The id is the last space-separated word after `user:` (minus a leading bracket). Anything else (unattributed, system,
-- migration) leaves NULL, and so does an adder who no longer exists.
UPDATE events SET added_by = (
  SELECT u.id FROM users u WHERE u.id = (
    SELECT CASE WHEN word LIKE 'user:%' THEN substr(word, 6) END FROM (
      SELECT ltrim(substr(t, length(rtrim(t, replace(t, ' ', ''))) + 1), '(') AS word FROM (
        SELECT rtrim(a.actor, ')') AS t FROM audit_log a
        WHERE a.table_name = 'events' AND a.row_id = events.id AND (a.op = 'insert' OR (a.op = 'update' AND json_extract(a.old_json, '$.active') = 0 AND json_extract(a.new_json, '$.active') = 1))
        ORDER BY a.id DESC LIMIT 1
      )
    )
  )
);
UPDATE audit_context SET actor = 'unattributed', request_id = NULL WHERE id = 1;
