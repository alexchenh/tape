import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { MIGRATIONS } from './support.ts';

const NAME = '0025_delete_bad_past_events.sql';
const BAD = ['max-styler-marquee-skydeck-experts-only-pre-party', 'experts-only-festival-afters-new-york-pacha'];
const read = (name: string) => readFileSync(new URL('../migrations/' + name, import.meta.url), 'utf8');

/** A database with everything before this migration applied. 0001_initial seeds the two bad events, so they are already there to delete. */
function before() {
  const sqlite = new DatabaseSync(':memory:');
  for (const name of MIGRATIONS.filter((migration) => migration < NAME)) sqlite.exec(read(name));
  const event = sqlite.prepare("INSERT INTO events(id, canonical_url, title, venue, starts_at, time_zone, collection_cutoff_at, active, created_at, updated_at) VALUES (?, ?, ?, 'Venue', '2026-09-18T23:00:00-04:00', 'America/New_York', '2026-09-19T06:00:00-04:00', 0, 'x', 'x')");
  return { sqlite, event: (id: string) => event.run(id, 'https://www.crowdvolt.com/event/' + id, 'Event ' + id) };
}

test('the two bad events and their collection state are deleted, and the audit log says which migration did it', () => {
  const { sqlite, event } = before();
  event('keep-me');
  assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM events WHERE id IN (?, ?)').get(...BAD) as { n: number }).n, 2);
  sqlite.exec(read(NAME));
  assert.ok(!(sqlite.prepare('SELECT id FROM events').all() as Array<{ id: string }>).some((row) => BAD.includes(row.id)));
  assert.ok((sqlite.prepare("SELECT id FROM events WHERE id = 'keep-me'").get()), 'other events stay');
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM event_collection_state WHERE event_id IN (?, ?)").get(...BAD) as { n: number }).n, 0);
  const log = sqlite.prepare("SELECT actor, op, row_id AS id FROM audit_log WHERE table_name = 'events' AND op = 'delete' ORDER BY row_id").all() as Array<{ actor: string; op: string; id: string }>;
  assert.deepEqual(log.map((row) => [row.actor, row.id]), BAD.slice().sort().map((id) => ['migration:0025_delete_bad_past_events', id]));
  assert.equal((sqlite.prepare('SELECT actor FROM audit_context WHERE id = 1').get() as { actor: string }).actor, 'unattributed');
});

test('an event that has gained snapshots is not deleted', () => {
  const { sqlite } = before();
  // The snapshot's run is beside the point here; the migration runs with foreign keys on, as D1 does.
  sqlite.exec('PRAGMA foreign_keys = OFF');
  sqlite.prepare("INSERT INTO snapshots(observation_id, run_id, event_id, observed_at, status, currency, price_basis, ask_state, bid_state, ask_rows_seen, bid_rows_seen, payload_hash, created_at, source) VALUES ('o1', 'r1', ?, '2026-09-01T00:00:00Z', 'complete', 'USD', 'x', 'complete', 'complete', 0, 0, 'h', 'x', 'collector')").run(BAD[0]);
  sqlite.exec('PRAGMA foreign_keys = ON');
  sqlite.exec(read(NAME));
  assert.deepEqual((sqlite.prepare('SELECT id FROM events').all() as Array<{ id: string }>).map((row) => row.id), [BAD[0]]);
});

test('running it twice is harmless', () => {
  const { sqlite, event } = before();
  event('keep-me');
  sqlite.exec(read(NAME));
  const after = (sqlite.prepare('SELECT COUNT(*) AS n FROM events').get() as { n: number }).n;
  sqlite.exec(read(NAME));
  assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM events').get() as { n: number }).n, after);
});
