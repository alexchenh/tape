-- Events found on the marketplace, kept so a search can be answered at once and without a browser. Refreshed weekly.
CREATE TABLE event_catalog (
  slug TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  venue TEXT NOT NULL,
  city TEXT,
  starts_at TEXT NOT NULL,
  time_zone TEXT,
  -- The words of the title, the performers, the venue and the city, each with a space before it.
  search_text TEXT NOT NULL,
  seen_at TEXT NOT NULL
);

-- One row: when the whole list was last read, and when that was last tried.
CREATE TABLE event_catalog_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  refreshed_at TEXT,
  attempted_at TEXT
);
