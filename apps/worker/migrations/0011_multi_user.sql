-- Self-serve sign-up: per-user watchlists, rate limits and an email block list.
-- Price data stays shared; a user only sees events on their own watchlist (admins see every event).
CREATE TABLE user_events (
  user_id TEXT NOT NULL,
  event_id TEXT NOT NULL REFERENCES events(id),
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, event_id)
);
CREATE INDEX user_events_event ON user_events(event_id);

-- Every user that exists before this migration belongs to the original allowlist, so they keep every active event.
INSERT INTO user_events(user_id, event_id, created_at)
SELECT u.id, e.id, datetime('now') FROM users u CROSS JOIN events e WHERE e.active = 1;

-- Fixed-window counters. Keys hold hashes, never raw emails.
CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);

-- An admin blocks an abusive address with: INSERT INTO blocked_emails(email, reason, created_at) VALUES (...).
CREATE TABLE blocked_emails (
  email TEXT PRIMARY KEY NOT NULL,
  reason TEXT,
  created_at TEXT NOT NULL
);

-- The beta request and approval flow is replaced by open sign-up. Both tables were empty in production.
DROP TABLE beta_access_requests;
DROP TABLE beta_allowed_emails;
