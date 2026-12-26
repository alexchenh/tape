-- What an admin did about a rating: when it was handled, and a note of what was done.
ALTER TABLE chat_runs ADD COLUMN feedback_done_at TEXT;
ALTER TABLE chat_runs ADD COLUMN feedback_admin_note TEXT;
