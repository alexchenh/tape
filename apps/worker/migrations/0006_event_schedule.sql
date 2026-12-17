ALTER TABLE events ADD COLUMN cadence_override_minutes INTEGER;
ALTER TABLE events ADD COLUMN collection_paused INTEGER NOT NULL DEFAULT 0;
