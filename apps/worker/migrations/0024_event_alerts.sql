-- Price alerts. One row emails its owner when the best ask or best bid of an event (for one ticket type, or the best across all of them)
-- is at or below, or at or above, a price. `matched` is whether the latest complete snapshot met it: the email goes out when that turns on,
-- and the alert re-arms when it turns off, so a price that stays put sends one email, not one per snapshot.
-- Not audited: `matched` changes on every collection, and the audit log is for changes people and agents make.
CREATE TABLE event_alerts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  event_id TEXT NOT NULL REFERENCES events(id),
  side TEXT NOT NULL CHECK (side IN ('ask', 'bid')),
  ticket_type TEXT,
  direction TEXT NOT NULL CHECK (direction IN ('below', 'above')),
  price_cents INTEGER NOT NULL CHECK (price_cents > 0),
  matched INTEGER NOT NULL DEFAULT 0 CHECK (matched IN (0, 1)),
  last_sent_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX event_alerts_event ON event_alerts(event_id);
CREATE INDEX event_alerts_user_event ON event_alerts(user_id, event_id);
-- The same alert twice would send the same email twice. A null ticket type means any, so it compares as an empty string.
CREATE UNIQUE INDEX event_alerts_unique ON event_alerts(user_id, event_id, side, COALESCE(ticket_type, ''), direction, price_cents);
