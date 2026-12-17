-- A member pauses collection for the events they track. An event keeps collecting while anyone else who tracks it has not paused.
ALTER TABLE users ADD COLUMN collection_paused INTEGER NOT NULL DEFAULT 0;
