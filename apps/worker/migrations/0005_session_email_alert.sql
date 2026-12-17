ALTER TABLE account_connection ADD COLUMN session_expiry_generation INTEGER NOT NULL DEFAULT 0;
ALTER TABLE account_connection ADD COLUMN session_alert_sent_generation INTEGER NOT NULL DEFAULT 0;
ALTER TABLE account_connection ADD COLUMN session_alert_owner TEXT;
ALTER TABLE account_connection ADD COLUMN session_alert_expires_at TEXT;
ALTER TABLE account_connection ADD COLUMN session_alert_status TEXT NOT NULL DEFAULT 'idle';

UPDATE account_connection SET session_expiry_generation = 1 WHERE session_health = 'signed_out';
