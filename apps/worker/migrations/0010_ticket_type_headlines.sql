-- Preserve the original derived headlines so the repair can be audited or reversed.
CREATE TABLE IF NOT EXISTS snapshot_headline_before_ticket_type (
  observation_id TEXT PRIMARY KEY,
  buy_price_cents INTEGER,
  sell_price_cents INTEGER
);

INSERT OR IGNORE INTO snapshot_headline_before_ticket_type (observation_id, buy_price_cents, sell_price_cents)
SELECT observation_id, buy_price_cents, sell_price_cents FROM snapshots;

-- The least expensive ask selects the type; without an ask use the first bid type.
-- Each side is then computed only from available quotes of that exact type.
WITH selected AS (
  SELECT s.observation_id,
    COALESCE(
      (SELECT ticket_type FROM quote_rows q WHERE q.observation_id = s.observation_id AND q.side = 'ask' AND q.status = 'available' AND q.price_cents IS NOT NULL ORDER BY q.price_cents, q.ticket_type COLLATE BINARY LIMIT 1),
      (SELECT ticket_type FROM quote_rows q WHERE q.observation_id = s.observation_id AND q.side = 'bid' AND q.status = 'available' AND q.price_cents IS NOT NULL ORDER BY q.ticket_type COLLATE BINARY LIMIT 1)
    ) AS ticket_type
  FROM snapshots s
)
UPDATE snapshots AS s SET
  sell_price_cents = (SELECT MIN(q.price_cents) FROM quote_rows q JOIN selected t ON t.observation_id = q.observation_id AND t.ticket_type = q.ticket_type WHERE q.observation_id = s.observation_id AND q.side = 'ask' AND q.status = 'available'),
  buy_price_cents = (SELECT MAX(q.price_cents) FROM quote_rows q JOIN selected t ON t.observation_id = q.observation_id AND t.ticket_type = q.ticket_type WHERE q.observation_id = s.observation_id AND q.side = 'bid' AND q.status = 'available')
WHERE EXISTS (SELECT 1 FROM quote_rows q WHERE q.observation_id = s.observation_id);
