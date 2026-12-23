-- The prompts an empty chat offers, written for each person at most once a week. `next_at` is when to write them again.
CREATE TABLE chat_suggestions (
  user_id TEXT PRIMARY KEY,
  prompts_json TEXT,
  next_at TEXT NOT NULL
);
