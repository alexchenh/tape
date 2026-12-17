ALTER TABLE account_connection ADD COLUMN session_health TEXT NOT NULL DEFAULT 'unchecked';
ALTER TABLE account_connection ADD COLUMN session_checked_at TEXT;
ALTER TABLE account_connection ADD COLUMN session_check_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE account_connection ADD COLUMN session_check_owner TEXT;
ALTER TABLE account_connection ADD COLUMN session_check_expires_at TEXT;
