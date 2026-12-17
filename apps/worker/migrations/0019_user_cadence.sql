-- Each person can speed up collection for an event they track. `cadence` is a JSON list with one entry per schedule tier, each null (the
-- default) or the minutes they chose. Collection uses the fastest choice among the people tracking the event. Existing rows stay NULL, so
-- no schedule changes and no audited row changes. The update trigger is new: user_events was only audited on insert and delete.
ALTER TABLE user_events ADD COLUMN cadence TEXT;
CREATE TRIGGER audit_user_events_update AFTER UPDATE ON user_events WHEN OLD.cadence IS NOT NEW.cadence BEGIN
  INSERT INTO audit_log(actor, request_id, table_name, row_id, op, old_json, new_json)
  SELECT actor, request_id, 'user_events', NEW.user_id || ':' || NEW.event_id, 'update', json_object('cadence', OLD.cadence), json_object('cadence', NEW.cadence) FROM audit_context WHERE id = 1;
END;
