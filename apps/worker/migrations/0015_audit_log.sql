-- Audit log: every change to the tables below is recorded by a trigger, in the same transaction as the change, so it also catches
-- migrations and manual fixes. Collected market data (snapshots, quote_rows, collection_runs) and churn tables are left out on purpose.
-- Who made a change comes from audit_context, which the Worker sets around each write (see src/audit.ts). A migration that changes
-- audited data starts with: UPDATE audit_context SET actor = 'migration:<file name without .sql>', request_id = NULL WHERE id = 1;
-- and ends with: UPDATE audit_context SET actor = 'unattributed', request_id = NULL WHERE id = 1;
-- Secrets are never logged: tokens by id and name only, the CrowdVolt account by phase and health only, users by id only.
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  actor TEXT NOT NULL,
  request_id TEXT,
  table_name TEXT NOT NULL,
  row_id TEXT NOT NULL,
  op TEXT NOT NULL CHECK (op IN ('insert', 'update', 'delete')),
  old_json TEXT,
  new_json TEXT
);
CREATE INDEX audit_log_table_row ON audit_log(table_name, row_id, id);
CREATE INDEX audit_log_actor ON audit_log(actor, id);

CREATE TABLE audit_context (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  actor TEXT NOT NULL,
  request_id TEXT
);
INSERT INTO audit_context(id, actor, request_id) VALUES (1, 'unattributed', NULL);

CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;
CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END;

CREATE TRIGGER audit_events_insert AFTER INSERT ON events BEGIN
  INSERT INTO audit_log(actor, request_id, table_name, row_id, op, new_json)
  SELECT actor, request_id, 'events', NEW.id, 'insert', json_object('id', NEW.id, 'canonical_url', NEW.canonical_url, 'title', NEW.title, 'venue', NEW.venue, 'city', NEW.city, 'starts_at', NEW.starts_at, 'time_zone', NEW.time_zone, 'collection_cutoff_at', NEW.collection_cutoff_at, 'active', NEW.active, 'collection_paused', NEW.collection_paused, 'metadata_source', NEW.metadata_source) FROM audit_context WHERE id = 1;
END;
CREATE TRIGGER audit_events_update AFTER UPDATE ON events WHEN OLD.id IS NOT NEW.id OR OLD.canonical_url IS NOT NEW.canonical_url OR OLD.title IS NOT NEW.title OR OLD.venue IS NOT NEW.venue OR OLD.city IS NOT NEW.city OR OLD.starts_at IS NOT NEW.starts_at OR OLD.time_zone IS NOT NEW.time_zone OR OLD.collection_cutoff_at IS NOT NEW.collection_cutoff_at OR OLD.active IS NOT NEW.active OR OLD.collection_paused IS NOT NEW.collection_paused OR OLD.metadata_source IS NOT NEW.metadata_source BEGIN
  INSERT INTO audit_log(actor, request_id, table_name, row_id, op, old_json, new_json)
  SELECT actor, request_id, 'events', NEW.id, 'update', json_object('id', OLD.id, 'canonical_url', OLD.canonical_url, 'title', OLD.title, 'venue', OLD.venue, 'city', OLD.city, 'starts_at', OLD.starts_at, 'time_zone', OLD.time_zone, 'collection_cutoff_at', OLD.collection_cutoff_at, 'active', OLD.active, 'collection_paused', OLD.collection_paused, 'metadata_source', OLD.metadata_source), json_object('id', NEW.id, 'canonical_url', NEW.canonical_url, 'title', NEW.title, 'venue', NEW.venue, 'city', NEW.city, 'starts_at', NEW.starts_at, 'time_zone', NEW.time_zone, 'collection_cutoff_at', NEW.collection_cutoff_at, 'active', NEW.active, 'collection_paused', NEW.collection_paused, 'metadata_source', NEW.metadata_source) FROM audit_context WHERE id = 1;
END;
CREATE TRIGGER audit_events_delete AFTER DELETE ON events BEGIN
  INSERT INTO audit_log(actor, request_id, table_name, row_id, op, old_json)
  SELECT actor, request_id, 'events', OLD.id, 'delete', json_object('id', OLD.id, 'canonical_url', OLD.canonical_url, 'title', OLD.title, 'venue', OLD.venue, 'city', OLD.city, 'starts_at', OLD.starts_at, 'time_zone', OLD.time_zone, 'collection_cutoff_at', OLD.collection_cutoff_at, 'active', OLD.active, 'collection_paused', OLD.collection_paused, 'metadata_source', OLD.metadata_source) FROM audit_context WHERE id = 1;
END;

CREATE TRIGGER audit_user_events_insert AFTER INSERT ON user_events BEGIN
  INSERT INTO audit_log(actor, request_id, table_name, row_id, op, new_json)
  SELECT actor, request_id, 'user_events', NEW.user_id || ':' || NEW.event_id, 'insert', json_object('user_id', NEW.user_id, 'event_id', NEW.event_id) FROM audit_context WHERE id = 1;
END;
CREATE TRIGGER audit_user_events_delete AFTER DELETE ON user_events BEGIN
  INSERT INTO audit_log(actor, request_id, table_name, row_id, op, old_json)
  SELECT actor, request_id, 'user_events', OLD.user_id || ':' || OLD.event_id, 'delete', json_object('user_id', OLD.user_id, 'event_id', OLD.event_id) FROM audit_context WHERE id = 1;
END;

CREATE TRIGGER audit_users_insert AFTER INSERT ON users BEGIN
  INSERT INTO audit_log(actor, request_id, table_name, row_id, op, new_json)
  SELECT CASE WHEN actor = 'unattributed' THEN 'auth:sign-in' ELSE actor END, request_id, 'users', NEW.id, 'insert', json_object('id', NEW.id) FROM audit_context WHERE id = 1;
END;
CREATE TRIGGER audit_users_update AFTER UPDATE ON users WHEN OLD.collection_paused IS NOT NEW.collection_paused BEGIN
  INSERT INTO audit_log(actor, request_id, table_name, row_id, op, old_json, new_json)
  SELECT actor, request_id, 'users', NEW.id, 'update', json_object('collection_paused', OLD.collection_paused), json_object('collection_paused', NEW.collection_paused) FROM audit_context WHERE id = 1;
END;
CREATE TRIGGER audit_users_delete AFTER DELETE ON users BEGIN
  INSERT INTO audit_log(actor, request_id, table_name, row_id, op, old_json)
  SELECT actor, request_id, 'users', OLD.id, 'delete', json_object('id', OLD.id) FROM audit_context WHERE id = 1;
END;

CREATE TRIGGER audit_api_tokens_insert AFTER INSERT ON api_tokens BEGIN
  INSERT INTO audit_log(actor, request_id, table_name, row_id, op, new_json)
  SELECT actor, request_id, 'api_tokens', NEW.id, 'insert', json_object('id', NEW.id, 'user_id', NEW.user_id, 'name', NEW.name) FROM audit_context WHERE id = 1;
END;
CREATE TRIGGER audit_api_tokens_update AFTER UPDATE ON api_tokens WHEN OLD.name IS NOT NEW.name OR OLD.user_id IS NOT NEW.user_id BEGIN
  INSERT INTO audit_log(actor, request_id, table_name, row_id, op, old_json, new_json)
  SELECT actor, request_id, 'api_tokens', NEW.id, 'update', json_object('id', OLD.id, 'user_id', OLD.user_id, 'name', OLD.name), json_object('id', NEW.id, 'user_id', NEW.user_id, 'name', NEW.name) FROM audit_context WHERE id = 1;
END;
CREATE TRIGGER audit_api_tokens_delete AFTER DELETE ON api_tokens BEGIN
  INSERT INTO audit_log(actor, request_id, table_name, row_id, op, old_json)
  SELECT actor, request_id, 'api_tokens', OLD.id, 'delete', json_object('id', OLD.id, 'user_id', OLD.user_id, 'name', OLD.name) FROM audit_context WHERE id = 1;
END;

CREATE TRIGGER audit_account_connection_insert AFTER INSERT ON account_connection BEGIN
  INSERT INTO audit_log(actor, request_id, table_name, row_id, op, new_json)
  SELECT actor, request_id, 'account_connection', '1', 'insert', json_object('phase', NEW.phase, 'session_health', NEW.session_health, 'session_check_enabled', NEW.session_check_enabled) FROM audit_context WHERE id = 1;
END;
CREATE TRIGGER audit_account_connection_update AFTER UPDATE ON account_connection WHEN OLD.phase IS NOT NEW.phase OR OLD.session_health IS NOT NEW.session_health OR OLD.session_check_enabled IS NOT NEW.session_check_enabled BEGIN
  INSERT INTO audit_log(actor, request_id, table_name, row_id, op, old_json, new_json)
  SELECT actor, request_id, 'account_connection', '1', 'update', json_object('phase', OLD.phase, 'session_health', OLD.session_health, 'session_check_enabled', OLD.session_check_enabled), json_object('phase', NEW.phase, 'session_health', NEW.session_health, 'session_check_enabled', NEW.session_check_enabled) FROM audit_context WHERE id = 1;
END;
CREATE TRIGGER audit_account_connection_delete AFTER DELETE ON account_connection BEGIN
  INSERT INTO audit_log(actor, request_id, table_name, row_id, op, old_json)
  SELECT actor, request_id, 'account_connection', '1', 'delete', json_object('phase', OLD.phase, 'session_health', OLD.session_health, 'session_check_enabled', OLD.session_check_enabled) FROM audit_context WHERE id = 1;
END;
