CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  canonical_url TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  venue TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  time_zone TEXT NOT NULL,
  collection_cutoff_at TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS collection_runs (
  run_id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id),
  observation_id TEXT NOT NULL UNIQUE,
  observed_at TEXT NOT NULL,
  collected_started_at TEXT NOT NULL,
  collected_ended_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('complete', 'partial')),
  collector_version TEXT NOT NULL,
  manifest_version TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS snapshots (
  observation_id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES collection_runs(run_id),
  event_id TEXT NOT NULL REFERENCES events(id),
  observed_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('complete', 'partial')),
  currency TEXT NOT NULL,
  price_basis TEXT NOT NULL,
  buy_price_cents INTEGER,
  sell_price_cents INTEGER,
  metadata_floor_cents INTEGER,
  ask_state TEXT NOT NULL,
  bid_state TEXT NOT NULL,
  ask_rows_seen INTEGER NOT NULL,
  bid_rows_seen INTEGER NOT NULL,
  payload_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS snapshots_event_time ON snapshots(event_id, observed_at DESC);
CREATE INDEX IF NOT EXISTS snapshots_complete_event_time ON snapshots(event_id, status, observed_at DESC);

CREATE TABLE IF NOT EXISTS quote_rows (
  observation_id TEXT NOT NULL REFERENCES snapshots(observation_id),
  side TEXT NOT NULL CHECK (side IN ('ask', 'bid')),
  rank INTEGER NOT NULL,
  ticket_type TEXT NOT NULL,
  price_cents INTEGER,
  quantity_min INTEGER NOT NULL,
  quantity_max INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('available', 'in_cart', 'unknown')),
  PRIMARY KEY (observation_id, side, rank)
);

CREATE TABLE IF NOT EXISTS coverage_gaps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  reason TEXT NOT NULL,
  details_json TEXT
);

CREATE TABLE IF NOT EXISTS collector_state (
  state_id TEXT PRIMARY KEY CHECK (state_id = 'global'),
  paused INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS manifest_versions (
  version TEXT PRIMARY KEY,
  validated_events INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'candidate',
  created_at TEXT NOT NULL,
  promoted_at TEXT
);

CREATE TABLE IF NOT EXISTS quarantined_runs (
  run_id TEXT PRIMARY KEY,
  event_id TEXT,
  reason_code TEXT NOT NULL,
  created_at TEXT NOT NULL
);

INSERT OR IGNORE INTO events(id, canonical_url, title, venue, starts_at, time_zone, collection_cutoff_at, active, created_at, updated_at)
VALUES
  ('max-styler-marquee-skydeck-experts-only-pre-party',
   'https://www.crowdvolt.com/event/max-styler-marquee-skydeck-experts-only-pre-party',
   'Max Styler', 'Marquee Skydeck', '2026-09-18T23:00:00-04:00',
   'America/New_York', '2026-09-19T06:00:00-04:00', 1, datetime('now'), datetime('now')),
  ('experts-only-festival-afters-new-york-pacha',
   'https://www.crowdvolt.com/event/experts-only-festival-afters-new-york-pacha',
   'Experts Only (Saturday Afters)', 'Pacha', '2026-09-19T22:00:00-04:00',
   'America/New_York', '2026-09-20T06:00:00-04:00', 1, datetime('now'), datetime('now'));

INSERT OR IGNORE INTO collector_state(state_id, paused, reason, updated_at)
VALUES ('global', 1, 'feasibility_gate', datetime('now'));
