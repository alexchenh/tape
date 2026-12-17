CREATE TABLE beta_allowed_emails (email TEXT PRIMARY KEY NOT NULL, approved_at TEXT NOT NULL);
CREATE TABLE beta_access_requests (token_hash TEXT PRIMARY KEY NOT NULL, email TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, approved_at TEXT);
CREATE INDEX beta_access_requests_email_created ON beta_access_requests(email, created_at);
CREATE INDEX beta_access_requests_created ON beta_access_requests(created_at);
