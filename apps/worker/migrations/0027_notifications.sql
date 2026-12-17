-- In-app notifications. A price alert that fires writes one, and the email it sends links through its id: following the link marks it read.
-- The id is a random UUID, so it is also what makes that unauthenticated route safe to open without an account. Title and body are written when the alert
-- fires and never change, so the feed keeps saying what the price was then. There is no foreign key to events or users: a notification is history.
-- Not audited: it is private to one person and changes every time they read one.
CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  read_at TEXT
);
CREATE INDEX notifications_user ON notifications(user_id, created_at DESC);
