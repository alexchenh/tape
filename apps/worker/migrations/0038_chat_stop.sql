-- When the person last pressed Stop in a conversation. An answer started before then ends early.
-- Stop arrives as its own request, maybe on another machine, so the answer being written finds it here.
ALTER TABLE chat_conversations ADD COLUMN stopped_at TEXT;
