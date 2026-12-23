-- What a person wrote after rating an answer. The question and answer are copied beside it, because asking again removes the
-- messages and a bad answer is the one most often asked again. All of it goes when the conversation is deleted.
ALTER TABLE chat_runs ADD COLUMN feedback_note TEXT;
ALTER TABLE chat_runs ADD COLUMN feedback_at TEXT;
ALTER TABLE chat_runs ADD COLUMN feedback_question TEXT;
ALTER TABLE chat_runs ADD COLUMN feedback_answer TEXT;
CREATE INDEX chat_runs_feedback ON chat_runs(feedback_at) WHERE feedback IS NOT NULL;
