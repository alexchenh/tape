-- Feedback people send from the app, kept here as well as emailed, so it is all in one place. The email is the address at the time, so a later change
-- of address or an archived account does not rewrite what was said. Not audited: it is an append-only record and nothing edits it.
CREATE TABLE feedback (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  email TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX feedback_created ON feedback(created_at);
