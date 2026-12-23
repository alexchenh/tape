-- The in-app chat. Everything here belongs to one person and is read and written only as that person.
-- None of it is audited: what a chat changes is changed through the API, which audits it as the chat acting for them.
CREATE TABLE chat_conversations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  -- Set once a web page or an outside server has spoken in this conversation. From then on every change waits for a click.
  tainted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX chat_conversations_user ON chat_conversations(user_id, updated_at DESC);

CREATE TABLE chat_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  parts_json TEXT NOT NULL,
  run_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (conversation_id, seq)
);

-- A change the model asked for and a person has to allow. The tool and arguments are fixed when it is asked for, and
-- confirming runs exactly these, once: the state leaves 'pending' in one statement and never goes back.
CREATE TABLE chat_actions (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  args_json TEXT NOT NULL,
  preview_json TEXT,
  state TEXT NOT NULL CHECK (state IN ('pending', 'running', 'done', 'failed', 'rejected')),
  result_json TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  decided_at TEXT
);
CREATE INDEX chat_actions_conversation ON chat_actions(conversation_id, created_at);

-- One row per answer: what the model did, what it cost and how the person rated it.
CREATE TABLE chat_runs (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  model TEXT NOT NULL,
  effort TEXT NOT NULL,
  mode TEXT NOT NULL,
  started_at TEXT NOT NULL,
  duration_ms INTEGER,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  cached_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL,
  finish_reason TEXT,
  error TEXT,
  steps_json TEXT NOT NULL DEFAULT '[]',
  feedback INTEGER CHECK (feedback IN (-1, 1))
);
CREATE INDEX chat_runs_conversation ON chat_runs(conversation_id, started_at);

CREATE TABLE chat_settings (
  user_id TEXT PRIMARY KEY,
  instructions TEXT NOT NULL DEFAULT '',
  model TEXT,
  effort TEXT,
  mode TEXT
);

CREATE TABLE chat_memories (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX chat_memories_user ON chat_memories(user_id, created_at);

CREATE TABLE chat_skills (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  body TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, name)
);

-- Tool servers the person added. The token is encrypted with a key derived from AUTH_SECRET.
CREATE TABLE chat_mcp_servers (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  token_encrypted TEXT,
  -- Tool names the person marked as only reading. Every other tool from the server waits for a click.
  read_tools_json TEXT NOT NULL DEFAULT '[]',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, name)
);
