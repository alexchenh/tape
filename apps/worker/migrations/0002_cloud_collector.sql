ALTER TABLE events ADD COLUMN metadata_source TEXT NOT NULL DEFAULT 'cloudflare:d1';
ALTER TABLE collection_runs ADD COLUMN due_slot TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS collection_runs_event_slot
  ON collection_runs(event_id, due_slot)
  WHERE due_slot IS NOT NULL;

CREATE TABLE IF NOT EXISTS event_collection_state (
  event_id TEXT PRIMARY KEY REFERENCES events(id),
  next_due_at TEXT,
  claimed_slot TEXT,
  lease_token TEXT,
  lease_expires_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'new',
  last_error TEXT,
  updated_at TEXT NOT NULL,
  CHECK ((lease_token IS NULL) = (lease_expires_at IS NULL))
);

INSERT OR IGNORE INTO event_collection_state(event_id, updated_at)
SELECT id, datetime('now') FROM events;

UPDATE events
SET active = 0, updated_at = datetime('now')
WHERE julianday(collection_cutoff_at) <= julianday('now');

CREATE TRIGGER IF NOT EXISTS event_collection_state_after_event_insert
AFTER INSERT ON events
BEGIN
  INSERT OR IGNORE INTO event_collection_state(event_id, updated_at)
  VALUES (NEW.id, datetime('now'));
END;
