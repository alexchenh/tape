-- Suggested prompts are written daily now. Rows from the weekly rule were still waiting up to a week, so any due more than a
-- day out are due now. The prompts stay until new ones are written.
UPDATE chat_suggestions SET next_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE next_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+1 day');
