-- Agent access: per-user API tokens, and a source on every snapshot so agent-written data stays apart from collector data.
-- Only a SHA-256 hash of a token is stored. Revoking a token deletes its row, so it stops working at once.
CREATE TABLE api_tokens (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);
CREATE INDEX api_tokens_user ON api_tokens(user_id);

-- Existing rows are all collector data. An agent snapshot is visible only to source_user_id, and never counts as the event's latest price.
ALTER TABLE collection_runs ADD COLUMN source TEXT NOT NULL DEFAULT 'collector';
ALTER TABLE snapshots ADD COLUMN source TEXT NOT NULL DEFAULT 'collector';
ALTER TABLE snapshots ADD COLUMN source_user_id TEXT;
ALTER TABLE snapshots ADD COLUMN source_token_id TEXT;
CREATE INDEX snapshots_agent_owner ON snapshots(source_user_id, event_id) WHERE source = 'agent';
