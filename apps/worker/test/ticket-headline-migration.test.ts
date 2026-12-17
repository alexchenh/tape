import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

test('migration matches ticket types, handles missing sides, and preserves original values and quotes', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE snapshots (observation_id TEXT PRIMARY KEY, buy_price_cents INTEGER, sell_price_cents INTEGER);
    CREATE TABLE quote_rows (observation_id TEXT, side TEXT, ticket_type TEXT, price_cents INTEGER, status TEXT);
    INSERT INTO snapshots VALUES ('mixed', 10000, 9300), ('missing', 10000, 9300), ('bid-only', 2000, NULL), ('no-rows', 10, 20);
    INSERT INTO quote_rows VALUES
      ('mixed', 'ask', 'GA', 9300, 'available'), ('mixed', 'bid', 'GA', 6300, 'available'),
      ('mixed', 'ask', 'VIP', 28500, 'available'), ('mixed', 'bid', 'VIP', 10000, 'available'),
      ('missing', 'ask', 'GA', 9300, 'available'), ('missing', 'bid', 'VIP', 10000, 'available'),
      ('bid-only', 'bid', 'Z', 2000, 'available'), ('bid-only', 'bid', 'A', 1000, 'available');`);
  const migration = readFileSync(new URL('../migrations/0010_ticket_type_headlines.sql', import.meta.url), 'utf8');
  db.exec(migration);
  db.exec(migration);
  const rows = db.prepare('SELECT * FROM snapshots ORDER BY observation_id').all().map(row => ({...row}));
  assert.deepEqual(rows, [
    {observation_id:'bid-only', buy_price_cents:1000, sell_price_cents:null},
    {observation_id:'missing', buy_price_cents:null, sell_price_cents:9300},
    {observation_id:'mixed', buy_price_cents:6300, sell_price_cents:9300},
    {observation_id:'no-rows', buy_price_cents:10, sell_price_cents:20}
  ]);
  const saved = db.prepare("SELECT buy_price_cents, sell_price_cents FROM snapshot_headline_before_ticket_type WHERE observation_id='mixed'").get();
  assert.deepEqual({...saved}, {buy_price_cents:10000,sell_price_cents:9300});
  assert.equal(db.prepare('SELECT count(*) count FROM quote_rows').get()?.count, 8);
  db.close();
});
