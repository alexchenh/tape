CREATE TABLE account_connection (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  phase TEXT NOT NULL DEFAULT 'idle',
  session_id TEXT,
  operation_id TEXT,
  updated_at TEXT NOT NULL
);

INSERT INTO account_connection (id, phase, updated_at) VALUES (1, 'idle', datetime('now'));
