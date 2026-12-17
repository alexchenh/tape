-- People now give a first name (required) and a last name (optional) when they sign up. `name` stays as the display name, kept in step
-- with the two parts by the Worker. `name_required` is set by a trigger on every new user, so a new sign-up is asked for a name before
-- using the app, while everyone who already exists (flag 0) is not prompted: their names are filled in separately.
-- Also backfills `created_at` for users who signed up before 0016, from the earliest time they were put on an event, either a
-- user_events row or its insert in the audit log (which survives archiving). That is a lower bound on the real sign-up time, so those rows
-- are flagged `created_at_estimated` and shown as approximate. Users with no such record stay NULL.
-- Neither column set is logged by audit_users_update, which fires on collection_paused and archived_at only.
UPDATE audit_context SET actor = 'migration:0020_user_names', request_id = NULL WHERE id = 1;
ALTER TABLE users ADD COLUMN first_name TEXT;
ALTER TABLE users ADD COLUMN last_name TEXT;
ALTER TABLE users ADD COLUMN name_required INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN created_at_estimated INTEGER NOT NULL DEFAULT 0;
CREATE TRIGGER users_name_required AFTER INSERT ON users BEGIN
  UPDATE users SET name_required = 1 WHERE id = NEW.id;
END;
UPDATE users SET
  created_at = (SELECT MIN(strftime('%Y-%m-%dT%H:%M:%fZ', t)) FROM (
    SELECT created_at AS t FROM user_events WHERE user_id = users.id
    UNION ALL
    SELECT at AS t FROM audit_log WHERE table_name = 'user_events' AND op = 'insert' AND json_extract(new_json, '$.user_id') = users.id
  )),
  created_at_estimated = 1
WHERE created_at IS NULL AND (
  EXISTS (SELECT 1 FROM user_events WHERE user_id = users.id)
  OR EXISTS (SELECT 1 FROM audit_log WHERE table_name = 'user_events' AND op = 'insert' AND json_extract(new_json, '$.user_id') = users.id)
);
UPDATE audit_context SET actor = 'unattributed', request_id = NULL WHERE id = 1;
