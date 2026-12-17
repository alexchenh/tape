-- One row per finished collection attempt, written in the same batch that moves the event's state, so an attempt is recorded exactly when
-- its outcome is. event_collection_state.last_error is cleared by the next claim; this keeps why a run failed, how long it held a
-- browser, and whether it was the cron or a manual refresh. Browser seconds here are what the Kernel budget counts.
CREATE TABLE collection_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL,
  due_slot TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('cron', 'refresh')),
  started_at TEXT NOT NULL,
  ended_at TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('complete', 'partial', 'quarantined', 'blocked', 'failed', 'error')),
  reason TEXT
);
CREATE INDEX collection_attempts_started ON collection_attempts(started_at);
CREATE INDEX collection_attempts_event ON collection_attempts(event_id, started_at);
