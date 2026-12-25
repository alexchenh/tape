import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from '../src/index.ts';
import { zonedLocalToIso } from '../src/events.ts';
import { parseEventPage } from '../src/collector/event-page.ts';
import type { D1Database, Env } from '../src/platform.ts';
import { MIGRATIONS } from './support.ts';
import { MAX_ACTIVE_EVENTS } from '../src/events.ts';

function createDb() {
  const sqlite = new DatabaseSync(':memory:');
  for (const migration of MIGRATIONS) sqlite.exec(readFileSync(new URL('../migrations/' + migration, import.meta.url), 'utf8'));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const db = { prepare(query: string) {
    const statement = sqlite.prepare(query); let values: unknown[] = [];
    return {
      bind(...args: unknown[]) { values = args; return this; },
      async first() { return statement.get(...values as never[]) ?? null; },
      async all() { return { results: statement.all(...values as never[]) }; },
      async run() { const total = () => Number((sqlite.prepare('SELECT total_changes() AS n').get() as { n: number }).n); const before = total(); statement.run(...values as never[]); return { success: true, meta: { changes: total() - before } }; }
    };
  },
  async batch(statements: Array<{ run(): Promise<unknown> }>) {
    sqlite.exec('BEGIN');
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      sqlite.exec('COMMIT');
      return results;
    } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
  } } as unknown as D1Database;
  return { sqlite, db };
}

test('order-book endpoint returns a specific snapshot, including partial ones', async () => {
  const { sqlite, db } = createDb();
  sqlite.exec("INSERT INTO events(id, canonical_url, title, venue, starts_at, time_zone, collection_cutoff_at, active, created_at, updated_at) VALUES ('evt', 'https://www.crowdvolt.com/event/evt', 'Evt', 'Venue', '2099-01-01T00:00:00Z', 'UTC', '2099-01-02T00:00:00Z', 1, 'x', 'x')");
  const snapshot = sqlite.prepare("INSERT INTO snapshots (observation_id, run_id, event_id, observed_at, status, currency, price_basis, buy_price_cents, sell_price_cents, ask_state, bid_state, ask_rows_seen, bid_rows_seen, payload_hash, created_at) VALUES (?, 'run', 'evt', ?, ?, 'USD', 'all_in', 1000, 2000, 'complete', 'complete', 1, 1, 'hash', ?)");
  snapshot.run('old-partial', '2099-01-01T00:00:00Z', 'partial', '2099-01-01T00:00:00Z');
  snapshot.run('new-complete', '2099-01-02T00:00:00Z', 'complete', '2099-01-02T00:00:00Z');
  const row = sqlite.prepare("INSERT INTO quote_rows (observation_id, side, rank, ticket_type, price_cents, quantity_min, quantity_max, status) VALUES (?, ?, 1, 'GA', ?, 1, 2, 'available')");
  row.run('old-partial', 'ask', 3000);
  row.run('new-complete', 'ask', 2500);
  row.run('new-complete', 'bid', 1500);
  const env = { DB: db, ENVIRONMENT: 'development' } as Env;
  const get = async (path: string) => (await worker.fetch(new Request('http://localhost' + path, { headers: { 'x-crowdvolt-dev-auth': '1' } }), env)).json() as Promise<any>;

  const latest = await get('/api/events/evt/order-book/latest');
  assert.equal(latest.snapshot.observationId, 'new-complete');
  const partial = await get('/api/events/evt/order-book/old-partial');
  assert.equal(partial.snapshot.observationId, 'old-partial');
  assert.equal(partial.snapshot.status, 'partial');
  assert.equal(partial.bestAskCents, 3000);
  assert.equal(partial.rows.length, 1);
  const wrongEvent = await get('/api/events/other/order-book/old-partial');
  assert.equal(wrongEvent.error, 'not_found');
  sqlite.close();
});

test('state-changing API requests need a same-origin Origin header', async () => {
  const { sqlite, db } = createDb();
  const env = { DB: db, ENVIRONMENT: 'development' } as Env;
  const post = (origin?: string) => worker.fetch(new Request('http://localhost/api/collector-state', {
    method: 'POST',
    headers: { 'x-crowdvolt-dev-auth': '1', ...(origin ? { origin } : {}) },
    body: JSON.stringify({ paused: true, reason: 'manual_review' })
  }), env);
  assert.equal((await post()).status, 403);
  assert.equal((await post('https://evil.example')).status, 403);
  assert.equal((await post('http://localhost')).status, 200);
  sqlite.close();
});

test('zoned local times convert with the right UTC offset, including daylight saving', () => {
  assert.equal(zonedLocalToIso('2026-09-18T23:00', 'America/New_York'), '2026-09-18T23:00:00-04:00');
  assert.equal(zonedLocalToIso('2026-12-18T23:00', 'America/New_York'), '2026-12-18T23:00:00-05:00');
  assert.equal(zonedLocalToIso('2026-07-04T20:30', 'America/Los_Angeles'), '2026-07-04T20:30:00-07:00');
  assert.equal(zonedLocalToIso('2026-07-04T20:30', 'Asia/Kolkata'), '2026-07-04T20:30:00+05:30');
  assert.equal(zonedLocalToIso('2026-02-30T20:00', 'UTC'), null);
});

test('POST /api/events starts tracking a CrowdVolt event and rejects bad input', async () => {
  const { sqlite, db } = createDb();
  const env = { DB: db, ENVIRONMENT: 'development' } as Env;
  const valid = { url: 'https://www.crowdvolt.com/event/some-show-2099?utm=x#top', title: ' Some Show ', venue: 'Pacha', startsAtLocal: '2099-09-18T23:00', timeZone: 'America/New_York' };
  const post = (body: unknown) => worker.fetch(new Request('http://localhost/api/events', {
    method: 'POST', headers: { 'x-crowdvolt-dev-auth': '1', origin: 'http://localhost' }, body: JSON.stringify(body)
  }), env);
  const fails = async (body: unknown, status: number, error: string) => {
    const response = await post(body);
    assert.equal(response.status, status);
    assert.equal(((await response.json()) as any).error, error);
  };

  const created = await post(valid);
  assert.equal(created.status, 201);
  assert.equal(((await created.json()) as any).collection, 'queued_for_cron', 'without a queue binding, the first collection stays with cron');
  const row = sqlite.prepare('SELECT * FROM events WHERE id = ?').get('some-show-2099') as any;
  assert.equal(row.canonical_url, 'https://www.crowdvolt.com/event/some-show-2099');
  assert.equal(row.title, 'Some Show');
  assert.equal(row.starts_at, '2099-09-18T23:00:00-04:00');
  assert.equal(row.collection_cutoff_at, '2099-09-19T06:00:00-04:00');
  assert.equal(row.active, 1);
  assert.equal(row.city, null, 'a hand-entered event without a city stores none');
  assert.equal(row.metadata_source, 'dashboard:manual');
  assert.ok(sqlite.prepare('SELECT 1 FROM event_collection_state WHERE event_id = ?').get('some-show-2099'));
  const listed = await (await worker.fetch(new Request('http://localhost/api/events', { headers: { 'x-crowdvolt-dev-auth': '1' } }), env)).json() as any;
  assert.deepEqual(listed.events.map((event: any) => event.id), ['some-show-2099']);

  assert.equal((await post({ ...valid, url: 'https://www.crowdvolt.com/event/with-city-2099', city: ' New York, NY ' })).status, 201);
  assert.equal((sqlite.prepare('SELECT city FROM events WHERE id = ?').get('with-city-2099') as any).city, 'New York, NY');
  await fails({ ...valid, url: 'https://www.crowdvolt.com/event/bad-city-2099', city: '' }, 400, 'invalid_event');
  sqlite.exec("DELETE FROM events WHERE id = 'with-city-2099'");

  const again = await post({ ...valid, title: 'Retyped title' });
  assert.equal(again.status, 200, 'tracking an active event again succeeds');
  const repeated = await again.json() as any;
  assert.equal(repeated.alreadyTracked, true);
  assert.equal('collection' in repeated, false, 'an existing event does not start a new collection');
  assert.equal(repeated.event.id, 'some-show-2099');
  assert.equal(repeated.event.title, 'Some Show', 'a retry returns the stored details and changes nothing');
  assert.equal(sqlite.prepare("SELECT COUNT(*) c FROM events WHERE id = 'some-show-2099'").get()?.c, 1);
  sqlite.exec("INSERT INTO events(id, canonical_url, title, venue, starts_at, time_zone, collection_cutoff_at, active, metadata_source, created_at, updated_at) VALUES ('legacy-id', 'https://www.crowdvolt.com/event/legacy-slug', 'Old', 'V', '2099-01-01T20:00:00-05:00', 'America/New_York', '2099-01-02T03:00:00-05:00', 1, 'seed', 'x', 'x')");
  await fails({ ...valid, url: 'https://www.crowdvolt.com/event/legacy-slug' }, 409, 'already_tracked');
  await fails({ ...valid, url: 'https://evil.example/event/some-show-2099' }, 400, 'invalid_url');
  await fails({ ...valid, url: 'https://www.crowdvolt.com/api/event/x' }, 400, 'invalid_url');
  await fails({ ...valid, url: 'https://www.crowdvolt.com/event/a/b' }, 400, 'invalid_url');
  await fails({ ...valid, timeZone: 'Mars/Base' }, 400, 'invalid_time_zone');
  await fails({ ...valid, startsAtLocal: 'tomorrow' }, 400, 'invalid_start');
  await fails({ ...valid, url: 'https://www.crowdvolt.com/event/old', startsAtLocal: '2020-01-01T20:00' }, 400, 'event_in_past');
  await fails({ ...valid, title: '' }, 400, 'invalid_event');
  await fails({ ...valid, active: false }, 400, 'invalid_event');

  const insert = sqlite.prepare("INSERT INTO events(id, canonical_url, title, venue, starts_at, time_zone, collection_cutoff_at, active, created_at, updated_at) VALUES (?, ?, 't', 'v', '2099-01-01T00:00:00Z', 'UTC', '2099-01-01T07:00:00Z', 1, 'n', 'n')");
  for (let i = 0; i < MAX_ACTIVE_EVENTS; i += 1) insert.run('fill-' + i, 'https://www.crowdvolt.com/event/fill-' + i);
  await fails({ ...valid, url: 'https://www.crowdvolt.com/event/one-too-many' }, 409, 'tape_full');
  sqlite.close();
});

test('a busy new event reports its existing collection without queueing a second one', async () => {
  const { sqlite, db } = createDb();
  sqlite.exec("CREATE TRIGGER test_hold_new_collection AFTER INSERT ON event_collection_state WHEN NEW.event_id = 'busy-add-2099' BEGIN UPDATE event_collection_state SET lease_token = 'held-elsewhere', lease_expires_at = '2999-01-01T00:00:00.000Z', status = 'collecting' WHERE event_id = NEW.event_id; END");
  const queued: unknown[] = [];
  const COLLECTION_QUEUE = { send: async (job: unknown) => { queued.push(job); } } as unknown as Env['COLLECTION_QUEUE'];
  const env = { DB: db, ENVIRONMENT: 'development', KERNEL_API_KEY: 'test-key', COLLECTION_QUEUE } as Env;
  const response = await worker.fetch(new Request('http://localhost/api/events', {
    method: 'POST', headers: { 'x-crowdvolt-dev-auth': '1', origin: 'http://localhost', 'content-type': 'application/json' },
    body: JSON.stringify({ url: 'https://www.crowdvolt.com/event/busy-add-2099', title: 'Busy Add', venue: 'Pacha', startsAtLocal: '2099-09-18T23:00', timeZone: 'America/New_York' })
  }), env);
  assert.equal(response.status, 201);
  assert.equal(((await response.json()) as any).collection, 'started', 'an existing lease means the event is already collecting');
  assert.equal(queued.length, 0);
  assert.equal((sqlite.prepare("SELECT lease_token FROM event_collection_state WHERE event_id = 'busy-add-2099'").get() as any).lease_token, 'held-elsewhere');
  sqlite.close();
});

test('a full browser pool leaves a new event queued for cron', async () => {
  const { sqlite, db } = createDb();
  sqlite.prepare("INSERT INTO event_collection_state(event_id, status, updated_at, lease_token, lease_expires_at) VALUES (?, 'collecting', 'x', ?, '2999-01-01T00:00:00.000Z')").run('occupied-one', 'one');
  sqlite.prepare("INSERT INTO event_collection_state(event_id, status, updated_at, lease_token, lease_expires_at) VALUES (?, 'collecting', 'x', ?, '2999-01-01T00:00:00.000Z')").run('occupied-two', 'two');
  const queued: unknown[] = [];
  const COLLECTION_QUEUE = { send: async (job: unknown) => { queued.push(job); } } as unknown as Env['COLLECTION_QUEUE'];
  const env = { DB: db, ENVIRONMENT: 'development', KERNEL_API_KEY: 'test-key', COLLECTION_QUEUE } as Env;
  const response = await worker.fetch(new Request('http://localhost/api/events', {
    method: 'POST', headers: { 'x-crowdvolt-dev-auth': '1', origin: 'http://localhost', 'content-type': 'application/json' },
    body: JSON.stringify({ url: 'https://www.crowdvolt.com/event/full-pool-2099', title: 'Full Pool', venue: 'Pacha', startsAtLocal: '2099-09-18T23:00', timeZone: 'America/New_York' })
  }), env);
  assert.equal(response.status, 201);
  assert.equal(((await response.json()) as any).collection, 'queued_for_cron');
  assert.equal(queued.length, 0);
  assert.equal((sqlite.prepare("SELECT lease_token FROM event_collection_state WHERE event_id = 'full-pool-2099'").get() as any).lease_token, null);
  sqlite.close();
});

test('a failed queue send releases the new event lease and leaves creation successful', async () => {
  const { sqlite, db } = createDb();
  const COLLECTION_QUEUE = { send: async () => { throw new Error('queue down'); } } as unknown as Env['COLLECTION_QUEUE'];
  const env = { DB: db, ENVIRONMENT: 'development', KERNEL_API_KEY: 'test-key', COLLECTION_QUEUE } as Env;
  const response = await worker.fetch(new Request('http://localhost/api/events', {
    method: 'POST', headers: { 'x-crowdvolt-dev-auth': '1', origin: 'http://localhost', 'content-type': 'application/json' },
    body: JSON.stringify({ url: 'https://www.crowdvolt.com/event/queue-down-2099', title: 'Queue Down', venue: 'Pacha', startsAtLocal: '2099-09-18T23:00', timeZone: 'America/New_York' })
  }), env);
  assert.equal(response.status, 201);
  assert.equal(((await response.json()) as any).collection, 'queued_for_cron');
  const state = sqlite.prepare("SELECT lease_token, status, last_error AS lastError FROM event_collection_state WHERE event_id = 'queue-down-2099'").get() as any;
  assert.equal(state.lease_token, null);
  assert.equal(state.status, 'retry_wait');
  assert.equal(state.lastError, 'collection_unqueued');
  sqlite.close();
});

test('joining an event with an active collection lease does not queue a duplicate', async () => {
  const { sqlite, db } = createDb();
  sqlite.prepare("INSERT INTO events(id, canonical_url, title, venue, starts_at, time_zone, collection_cutoff_at, active, created_at, updated_at) VALUES ('already-collecting', 'https://www.crowdvolt.com/event/already-collecting', 'Already Collecting', 'Venue', '2099-06-01T20:00:00-04:00', 'America/New_York', '2099-06-02T03:00:00-04:00', 1, 'x', 'x')").run();
  sqlite.prepare("INSERT INTO events(id, canonical_url, title, venue, starts_at, time_zone, collection_cutoff_at, active, created_at, updated_at) VALUES ('quiet-existing', 'https://www.crowdvolt.com/event/quiet-existing', 'Quiet Existing', 'Venue', '2099-06-01T20:00:00-04:00', 'America/New_York', '2099-06-02T03:00:00-04:00', 1, 'x', 'x')").run();
  sqlite.prepare("INSERT INTO user_events(user_id, event_id, created_at) VALUES ('dev-bob', 'already-collecting', 'x')").run();
  sqlite.prepare("INSERT INTO user_events(user_id, event_id, created_at) VALUES ('dev-bob', 'quiet-existing', 'x')").run();
  sqlite.prepare("UPDATE event_collection_state SET lease_token = 'held', lease_expires_at = '2999-01-01T00:00:00.000Z', status = 'collecting' WHERE event_id = 'already-collecting'").run();
  const queued: unknown[] = [];
  const COLLECTION_QUEUE = { send: async (job: unknown) => { queued.push(job); } } as unknown as Env['COLLECTION_QUEUE'];
  const env = { DB: db, ENVIRONMENT: 'development', KERNEL_API_KEY: 'test-key', COLLECTION_QUEUE } as Env;
  const response = await worker.fetch(new Request('http://localhost/api/events/already-collecting/tracking', {
    method: 'POST', headers: { 'x-crowdvolt-dev-auth': 'member:alice', origin: 'http://localhost' }
  }), env);
  assert.deepEqual(await response.json(), { joined: true, eventId: 'already-collecting' });
  assert.equal(queued.length, 0);
  assert.equal((sqlite.prepare("SELECT lease_token FROM event_collection_state WHERE event_id = 'already-collecting'").get() as any).lease_token, 'held');
  const quiet = await worker.fetch(new Request('http://localhost/api/events/quiet-existing/tracking', {
    method: 'POST', headers: { 'x-crowdvolt-dev-auth': 'member:alice', origin: 'http://localhost' }
  }), env);
  assert.deepEqual(await quiet.json(), { joined: true, eventId: 'quiet-existing' });
  assert.equal(queued.length, 0, 'joining an event without a snapshot does not request an immediate collection');
  sqlite.close();
});

test('tracking an inactive event revives it with the new details and a fresh schedule state', async () => {
  const { sqlite, db } = createDb();
  const env = { DB: db, ENVIRONMENT: 'development' } as Env;
  const call = (body: unknown) => worker.fetch(new Request('http://localhost/api/events', {
    method: 'POST', headers: { 'x-crowdvolt-dev-auth': '1', origin: 'http://localhost' }, body: JSON.stringify(body)
  }), env);
  const valid = { url: 'https://www.crowdvolt.com/event/revive-me-2099', title: 'First title', venue: 'Pacha', startsAtLocal: '2099-09-18T23:00', timeZone: 'America/New_York' };

  assert.equal((await call(valid)).status, 201);
  sqlite.prepare("UPDATE events SET active = 0 WHERE id = 'revive-me-2099'").run();
  sqlite.prepare("UPDATE event_collection_state SET attempts = 4, status = 'blocked', last_error = 'x' WHERE event_id = 'revive-me-2099'").run();
  sqlite.prepare("INSERT INTO snapshots (observation_id, run_id, event_id, observed_at, status, currency, price_basis, ask_state, bid_state, ask_rows_seen, bid_rows_seen, payload_hash, created_at) VALUES ('o1', 'r1', 'revive-me-2099', '2099-01-01T00:00:00Z', 'complete', 'USD', 'all_in', 'complete', 'complete', 1, 1, 'h', 'n')").run();

  assert.equal((await call({ ...valid, title: 'Second title' })).status, 201);
  const row = sqlite.prepare("SELECT title, active FROM events WHERE id = 'revive-me-2099'").get() as any;
  assert.deepEqual({ ...row }, { title: 'Second title', active: 1 });
  const state = sqlite.prepare("SELECT attempts, status, last_error FROM event_collection_state WHERE event_id = 'revive-me-2099'").get() as any;
  assert.deepEqual({ ...state }, { attempts: 0, status: 'new', last_error: null });
  assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM snapshots').get() as any).n, 1, 'history is kept');
  assert.equal((await call(valid)).status, 200);
  sqlite.close();
});

test('parseEventPage reads the details a CrowdVolt event page publishes', () => {
  const lyny = { name: 'LYNY', startDate: '2026-12-18T22:00:00-05:00', venue: 'Brooklyn Steel', locality: 'Brooklyn', region: 'NY', country: 'US' };
  assert.deepEqual(parseEventPage(lyny), { title: 'LYNY', venue: 'Brooklyn Steel', city: 'New York, NY', startsAtLocal: '2026-12-18T22:00', timeZone: 'America/New_York' });
  assert.equal(parseEventPage({ ...lyny, locality: 'Buffalo' })?.city, 'Buffalo, NY');
  assert.equal(parseEventPage({ ...lyny, locality: undefined })?.city, null);
  assert.equal(parseEventPage({ ...lyny, startDate: '2026-07-04T22:00:00-04:00' })?.timeZone, 'America/New_York');
  assert.equal(parseEventPage({ ...lyny, region: 'TX', startDate: '2026-07-04T22:00:00-05:00' })?.timeZone, 'America/Chicago');
  assert.equal(parseEventPage({ ...lyny, region: 'CA', startDate: '2026-12-18T22:00:00-08:00' })?.timeZone, 'America/Los_Angeles');
  assert.equal(parseEventPage({ ...lyny, region: 'AZ', startDate: '2026-07-04T22:00:00-07:00' })?.timeZone, 'America/Phoenix');
  assert.equal(parseEventPage({ ...lyny, startDate: '2026-12-18T22:00:00' })?.timeZone, 'America/New_York');
});

test('parseEventPage leaves the time zone empty when the state and the start time disagree', () => {
  const eastTennessee = { name: 'Show', startDate: '2026-12-18T22:00:00-05:00', venue: 'Club', region: 'TN', country: 'US' };
  assert.equal(parseEventPage(eastTennessee)?.timeZone, null);
  assert.equal(parseEventPage({ ...eastTennessee, region: 'ZZ' })?.timeZone, null);
  assert.equal(parseEventPage({ ...eastTennessee, region: 'NY', country: 'GB' })?.timeZone, null);
  assert.equal(parseEventPage({ ...eastTennessee, region: undefined })?.timeZone, null);
});

test('parseEventPage rejects pages without a usable name, venue, or start time', () => {
  const ok = { name: 'Show', startDate: '2026-12-18T22:00:00-05:00', venue: 'Club', region: 'NY', country: 'US' };
  assert.ok(parseEventPage(ok));
  for (const bad of [{ ...ok, name: '' }, { ...ok, venue: undefined }, { ...ok, startDate: 'Fri, December 18' }, { ...ok, name: 'x'.repeat(201) }, null, 'text']) assert.equal(parseEventPage(bad), null);
});

test('the cron tick queues one message per due event, and the queue retries a job that finds no free browser', async () => {
  const { sqlite, db } = createDb();
  const batches: Array<Array<{ body: any }>> = [];
  const COLLECTION_QUEUE = { sendBatch: async (messages: Array<{ body: unknown }>) => { batches.push(messages as never); } } as unknown as Env['COLLECTION_QUEUE'];
  const env = { DB: db, ENVIRONMENT: 'development', KERNEL_API_KEY: 'test-key', COLLECTOR_ENABLED: 'true', COLLECTION_QUEUE } as Env;
  const create = (id: string) => worker.fetch(new Request('http://localhost/api/events', {
    method: 'POST', headers: { 'x-crowdvolt-dev-auth': '1', origin: 'http://localhost' },
    body: JSON.stringify({ url: 'https://www.crowdvolt.com/event/' + id, title: id, venue: 'Pacha', startsAtLocal: '2099-09-18T23:00', timeZone: 'America/New_York' })
  }), env);
  assert.equal((await create('tick-a-2099')).status, 201);
  assert.equal((await create('tick-b-2099')).status, 201);
  sqlite.prepare("UPDATE collector_state SET paused = 0 WHERE state_id = 'global'").run();

  const original = globalThis.fetch;
  const calls: string[] = [];
  try {
    globalThis.fetch = async (request, options) => { calls.push(`${options?.method} ${String(request)}`); throw new Error('no browser in the tick'); };
    await worker.scheduled({ cron: '*/15 * * * *', scheduledTime: Date.now() } as ScheduledController, env);
    assert.equal(calls.length, 0, 'the tick starts no browser');
    assert.equal(batches.length, 1);
    assert.deepEqual(batches[0].map((message) => message.body.eventId).sort(), ['tick-a-2099', 'tick-b-2099']);
    assert.ok(batches[0].every((message) => message.body.kind === 'due' && typeof message.body.scheduledAt === 'string'));
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM event_collection_state WHERE lease_token IS NOT NULL').get()?.n, 0, 'nothing is claimed until a consumer runs it');

    const outcomes: string[] = [];
    const message = (body: unknown) => ({ body, ack() { outcomes.push('ack'); }, retry(options?: { delaySeconds?: number }) { outcomes.push('retry ' + options?.delaySeconds); } });
    // Both browser slots are taken by other collections, so the job goes back on the queue with a delay.
    sqlite.prepare("UPDATE event_collection_state SET lease_token = 'x', lease_expires_at = '2999-01-01T00:00:00.000Z', claimed_slot = '2099-01-01T00:00:00.000Z' WHERE event_id = 'tick-a-2099'").run();
    sqlite.prepare("INSERT INTO event_collection_state(event_id, status, updated_at, lease_token, lease_expires_at, claimed_slot) VALUES ('other', 'collecting', datetime('now'), 'y', '2999-01-01T00:00:00.000Z', '2099-01-01T00:00:00.000Z')").run();
    await worker.queue({ messages: [message(batches[0].find((m) => m.body.eventId === 'tick-b-2099')!.body)] } as never, env);
    assert.deepEqual(outcomes, ['retry 60']);
    assert.equal(calls.length, 0, 'no browser starts when there is no slot');

    // A job for an event that is already collecting elsewhere is dropped, not retried.
    outcomes.length = 0;
    await worker.queue({ messages: [message(batches[0].find((m) => m.body.eventId === 'tick-a-2099')!.body)] } as never, env);
    assert.deepEqual(outcomes, ['ack']);
  } finally { globalThis.fetch = original; sqlite.close(); }
});

test('event schedules follow the shared tiers and can only be paused or resumed per event', async () => {
  const { sqlite, db } = createDb();
  const env = { DB: db, ENVIRONMENT: 'development' } as Env;
  const headers = { 'x-crowdvolt-dev-auth': '1', origin: 'http://localhost' };
  const post = (path: string, body: unknown) => worker.fetch(new Request('http://localhost' + path, { method: 'POST', headers, body: JSON.stringify(body) }), env);
  const get = async (path: string) => (await worker.fetch(new Request('http://localhost' + path, { headers }), env)).json() as Promise<any>;
  const id = 'schedule-me-2099';
  assert.equal((await post('/api/events', { url: 'https://www.crowdvolt.com/event/' + id, title: 'Schedule Me', venue: 'Pacha', startsAtLocal: '2099-09-18T23:00', timeZone: 'America/New_York' })).status, 201);

  const initial = (await get(`/api/events/${id}/schedule`)).schedule;
  assert.deepEqual({ minutes: initial.minutes, paused: initial.paused }, { minutes: 10080, paused: false });
  assert.deepEqual(initial.tiers.map((tier: any) => [tier.minutes, tier.state]), [[10080, 'current'], [1440, 'upcoming'], [480, 'upcoming'], [240, 'upcoming'], [120, 'upcoming'], [60, 'upcoming']]);
  assert.equal(initial.timeZone, 'America/New_York');
  assert.ok(initial.nextRunAt, 'a new event runs at the next tick');
  assert.equal(Date.parse(initial.nextRunAt) % (15 * 60_000), 0, 'runs land on the 15-minute cron ticks');

  const lastObserved = new Date(Date.now() - 10 * 60_000).toISOString();
  sqlite.prepare("INSERT INTO snapshots(observation_id, run_id, event_id, observed_at, status, currency, price_basis, ask_state, bid_state, ask_rows_seen, bid_rows_seen, payload_hash, created_at) VALUES ('o1', 'r1', ?, ?, 'complete', 'USD', 'x', 'complete', 'complete', 1, 1, 'h', ?)").run(id, lastObserved, lastObserved);

  const paused = (await (await post(`/api/events/${id}/schedule`, { paused: true })).json() as any).schedule;
  assert.deepEqual({ paused: paused.paused, nextRunAt: paused.nextRunAt, minutes: paused.minutes }, { paused: true, nextRunAt: null, minutes: 10080 });
  const listed = (await get('/api/events')).events.find((event: any) => event.id === id);
  assert.deepEqual({ paused: listed.paused, cadenceMinutes: listed.cadenceMinutes }, { paused: true, cadenceMinutes: 10080 });

  sqlite.prepare("UPDATE event_collection_state SET next_due_at = '2099-12-31T00:00:00.000Z' WHERE event_id = ?").run(id);
  const resumed = (await (await post(`/api/events/${id}/schedule`, { paused: false })).json() as any).schedule;
  assert.deepEqual({ paused: resumed.paused, minutes: resumed.minutes }, { paused: false, minutes: 10080 });
  const rebased = Date.parse((sqlite.prepare('SELECT next_due_at FROM event_collection_state WHERE event_id = ?').get(id) as any).next_due_at);
  const week = 7 * 86_400_000;
  assert.ok(rebased > Date.parse(lastObserved) + week - 86_400_000 && rebased <= Date.parse(lastObserved) + week, 'resuming rebases the weekly run on the last snapshot');
  assert.equal(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).format(rebased), '09:00', 'the weekly run is at 9 AM venue time');

  for (const bad of [{}, { cadenceMinutes: 60 }, { cadenceMinutes: 60, paused: true }, { paused: 'yes' }, { color: 'red' }, [], null]) {
    const response = await post(`/api/events/${id}/schedule`, bad);
    assert.equal(response.status, 400, JSON.stringify(bad));
    assert.equal(((await response.json()) as any).error, 'invalid_schedule');
  }
  assert.equal((await post('/api/events/nope/schedule', { paused: true })).status, 404);
  assert.equal((await worker.fetch(new Request('http://localhost/api/events/nope/schedule', { headers }), env)).status, 404);
  assert.equal((await post(`/api/events/${id}/stop`, undefined)).status, 404, 'there is no stop route');
  sqlite.close();
});

test('prices and spread use the same exact ticket type in the list, book, and history', async () => {
  const { sqlite, db } = createDb();
  sqlite.exec("INSERT INTO events(id,canonical_url,title,venue,starts_at,time_zone,collection_cutoff_at,active,created_at,updated_at) VALUES ('mix','https://example.test/mix','Mix','V','2099-01-01T00:00:00Z','UTC','2099-01-02T00:00:00Z',1,'n','n')");
  sqlite.exec("INSERT INTO snapshots(observation_id,run_id,event_id,observed_at,status,currency,price_basis,buy_price_cents,sell_price_cents,ask_state,bid_state,ask_rows_seen,bid_rows_seen,payload_hash,created_at) VALUES ('mix-snapshot','run','mix','2098-01-01','complete','USD','all_in',10000,9300,'complete','complete',2,2,'hash','n')");
  const add = sqlite.prepare("INSERT INTO quote_rows(observation_id,side,rank,ticket_type,price_cents,quantity_min,quantity_max,status) VALUES ('mix-snapshot',?,?,?, ?,1,1,?)");
  add.run('ask', 1, 'General Admission', 9300, 'available');
  add.run('ask', 2, 'VIP', 13000, 'available');
  add.run('bid', 1, 'VIP', 10000, 'available');
  add.run('bid', 2, 'General Admission', 8000, 'available');
  add.run('bid', 3, 'General Admission', 12000, 'in_cart');
  const env = { DB: db, ENVIRONMENT: 'development' } as Env;
  const get = async (path: string) => (await worker.fetch(new Request('http://localhost' + path, { headers: { 'x-crowdvolt-dev-auth': '1' } }), env)).json() as Promise<any>;
  const book = await get('/api/events/mix/order-book/latest');
  assert.equal(book.defaultTicketType, 'General Admission');
  assert.equal(book.bestAskCents, 9300); assert.equal(book.bestBidCents, 8000); assert.equal(book.spreadCents, 1300);
  assert.deepEqual(book.prices.find((price: any) => price.ticketType === 'VIP'), { ticketType: 'VIP', bestAskCents: 13000, bestBidCents: 10000 });
  const history = await get('/api/events/mix/history');
  assert.deepEqual(history.history[0].prices.find((price: any) => price.ticketType === 'General Admission'), { ticketType: 'General Admission', bestAskCents: 9300, bestBidCents: 8000 });
  const list = await get('/api/events?scope=all'); const event = list.events.find((item: any) => item.id === 'mix');
  assert.equal(event.ticketType, 'General Admission'); assert.equal(event.sellPriceCents, 9300); assert.equal(event.buyPriceCents, 8000);
  sqlite.close();
});

test('overview returns one same-type price series per active event and honors the ticket type filter', async () => {
  const { sqlite, db } = createDb();
  sqlite.exec("INSERT INTO events(id,canonical_url,title,venue,starts_at,time_zone,collection_cutoff_at,active,created_at,updated_at) VALUES ('ov','https://example.test/ov','Ov','V','2099-01-01T00:00:00Z','UTC','2099-01-02T00:00:00Z',1,'n','n'),('empty','https://example.test/e','Empty','V','2099-02-01T00:00:00Z','UTC','2099-02-02T00:00:00Z',1,'n','n')");
  sqlite.exec("INSERT INTO snapshots(observation_id,run_id,event_id,observed_at,status,currency,price_basis,buy_price_cents,sell_price_cents,ask_state,bid_state,ask_rows_seen,bid_rows_seen,payload_hash,created_at) VALUES ('ov-1','run','ov','2098-01-01','complete','USD','all_in',0,0,'complete','complete',2,2,'hash','n')");
  const add = sqlite.prepare("INSERT INTO quote_rows(observation_id,side,rank,ticket_type,price_cents,quantity_min,quantity_max,status) VALUES ('ov-1',?,?,?,?,1,1,?)");
  add.run('ask', 1, 'General Admission', 9300, 'available'); add.run('ask', 2, 'VIP', 13000, 'available');
  add.run('bid', 1, 'VIP', 10000, 'available'); add.run('bid', 2, 'General Admission', 8000, 'available');
  const env = { DB: db, ENVIRONMENT: 'development' } as Env;
  const get = async (path: string) => (await worker.fetch(new Request('http://localhost' + path, { headers: { 'x-crowdvolt-dev-auth': '1' } }), env)).json() as Promise<any>;
  sqlite.exec("INSERT INTO user_events(user_id,event_id,created_at) VALUES ('dev-agent','ov','n'),('dev-agent','empty','n')");
  const all = await get('/api/overview');
  assert.deepEqual(all.ticketTypes, ['General Admission', 'VIP']);
  const ov = all.events.find((item: any) => item.id === 'ov');
  assert.deepEqual(ov.points.map((p: any) => [p.ticketType, p.askCents, p.bidCents]), [['General Admission', 9300, 8000]]);
  assert.deepEqual(all.events.find((item: any) => item.id === 'empty').points, []);
  const vip = await get('/api/overview?ticketType=VIP');
  assert.deepEqual(vip.events.find((item: any) => item.id === 'ov').points.map((p: any) => [p.askCents, p.bidCents]), [[13000, 10000]]);
  sqlite.close();
});

test('the event list reports a collection in progress only while its lease is live', async () => {
  const { sqlite, db } = createDb();
  sqlite.exec("INSERT INTO events(id,canonical_url,title,venue,starts_at,time_zone,collection_cutoff_at,active,created_at,updated_at) VALUES ('busy','https://example.test/b','Busy','V','2099-01-01T00:00:00Z','UTC','2099-01-02T00:00:00Z',1,'n','n'),('idle','https://example.test/i','Idle','V','2099-01-01T00:00:00Z','UTC','2099-01-02T00:00:00Z',1,'n','n'),('stale','https://example.test/s','Stale','V','2099-01-01T00:00:00Z','UTC','2099-01-02T00:00:00Z',1,'n','n')");
  sqlite.exec("INSERT OR IGNORE INTO event_collection_state(event_id, updated_at) SELECT id, 'n' FROM events");
  sqlite.exec("UPDATE event_collection_state SET lease_token='t', lease_expires_at='2999-01-01T00:00:00.000Z', status='collecting' WHERE event_id='busy'");
  sqlite.exec("UPDATE event_collection_state SET lease_token='t', lease_expires_at='2000-01-01T00:00:00.000Z', status='collecting' WHERE event_id='stale'");
  const env = { DB: db, ENVIRONMENT: 'development' } as Env;
  const list = await (await worker.fetch(new Request('http://localhost/api/events?scope=all', { headers: { 'x-crowdvolt-dev-auth': '1' } }), env)).json() as any;
  const by = (id: string) => list.events.find((item: any) => item.id === id).collecting;
  assert.deepEqual([by('busy'), by('idle'), by('stale')], [true, false, false]);
  sqlite.close();
});

test('admins speed up events they track, collection uses the fastest pick per tier, picks outside a tier are rejected, and members cannot change a schedule', async () => {
  const { sqlite, db } = createDb();
  const env = { DB: db, ENVIRONMENT: 'development' } as Env;
  const admin = { 'x-crowdvolt-dev-auth': '1', origin: 'http://localhost' };
  const member = { 'x-crowdvolt-dev-auth': 'member:sam', origin: 'http://localhost' };
  const post = (headers: Record<string, string>, path: string, body: unknown) => worker.fetch(new Request('http://localhost' + path, { method: 'POST', headers, body: JSON.stringify(body) }), env);
  const get = async (headers: Record<string, string>, path: string) => (await worker.fetch(new Request('http://localhost' + path, { headers }), env)).json() as Promise<any>;
  const id = 'faster-2099';
  const details = { url: 'https://www.crowdvolt.com/event/' + id, title: 'Faster', venue: 'Pacha', startsAtLocal: '2099-09-18T23:00', timeZone: 'America/New_York' };
  assert.equal((await post(admin, '/api/events', details)).status, 201);
  const path = `/api/events/${id}/schedule`;

  const before = (await get(admin, path)).schedule;
  assert.deepEqual(before.tiers.map((tier: any) => [tier.defaultMinutes, tier.minutes]), [[10080, 10080], [1440, 1440], [480, 480], [240, 240], [120, 120], [60, 60]]);
  assert.deepEqual(before.tiers.map((tier: any) => tier.options), [[10080, 2880, 1440], [1440, 720, 480], [480, 360, 240], [240, 180, 120], [120, 60], [60, 30, 15]]);
  assert.equal(before.mine, null);

  const save = async (headers: Record<string, string>, cadence: unknown) => post(headers, path, { cadence });
  assert.equal((await save(admin, [1440, null, null, null, null, 15])).status, 200);
  const merged = (await get(admin, path)).schedule;
  assert.deepEqual(merged.tiers.map((tier: any) => tier.minutes), [1440, 1440, 480, 240, 120, 15]);
  assert.deepEqual(merged.mine, [1440, null, null, null, null, 15]);
  assert.equal(merged.minutes, 1440, 'the current tier runs at the new cadence');
  assert.equal(((await get(admin, '/api/events')).events.find((event: any) => event.id === id)).cadenceMinutes, 1440);

  // Changing a schedule is for admins. A member who tracks the event is refused. Picks stored before this rule (here written directly) still count: the fastest per tier wins.
  assert.equal((await post(member, '/api/events/lookup', { url: details.url })).status, 200, 'a member joins an event that is already tracked');
  assert.equal((await save(member, [2880, 480, null, null, null, 30])).status, 403);
  sqlite.prepare("UPDATE user_events SET cadence = ? WHERE user_id = 'dev-sam' AND event_id = ?").run(JSON.stringify([2880, 480, null, null, null, 30]), id);
  const both = (await get(admin, path)).schedule;
  assert.deepEqual(both.tiers.map((tier: any) => tier.minutes), [1440, 480, 480, 240, 120, 15]);
  assert.deepEqual((await get(member, path)).schedule.mine, [2880, 480, null, null, null, 30], 'a person only sees their own pick');

  // A person who pauses their collection stops counting toward the speed.
  sqlite.exec("INSERT INTO users(id, email) VALUES ('dev-sam', 'sam@example.test')");
  sqlite.prepare("UPDATE users SET collection_paused = 1 WHERE id = 'dev-sam'").run();
  assert.deepEqual((await get(admin, path)).schedule.tiers.map((tier: any) => tier.minutes), [1440, 1440, 480, 240, 120, 15]);
  sqlite.prepare("UPDATE users SET collection_paused = 0 WHERE id = 'dev-sam'").run();

  // Resetting every tier to the default clears the stored pick.
  assert.equal((await save(admin, [null, null, null, null, null, null])).status, 200);
  assert.equal((sqlite.prepare("SELECT cadence FROM user_events WHERE user_id = 'dev-agent' AND event_id = ?").get(id) as any).cadence, null);

  for (const bad of [[1440], [60, null, null, null, null, null], [null, null, null, null, null, 5], [null, null, null, null, null, 120], ['60', null, null, null, null, null], [10080, 1440, 480, 240, 120, 60, 15], 'fast', null]) {
    const response = await save(admin, bad);
    assert.equal(response.status, 400, JSON.stringify(bad));
    assert.equal(((await response.json()) as any).error, 'invalid_schedule');
  }
  assert.equal((await post(member, path, { paused: true })).status, 403, 'pausing an event stays an admin switch');

  // An admin who does not track the event cannot set a pick for it.
  sqlite.prepare("DELETE FROM user_events WHERE user_id = 'dev-agent' AND event_id = ?").run(id);
  assert.equal((await save(admin, [1440, null, null, null, null, null])).status, 409);

  const audit = sqlite.prepare("SELECT actor, op, old_json, new_json FROM audit_log WHERE table_name = 'user_events' AND op = 'update' ORDER BY id").all() as any[];
  assert.ok(audit.length >= 2, 'every pick is audited');
  assert.match(audit[0].new_json, /1440,null,null,null,null,15/);
  sqlite.close();
});

test('app share links resolve to the event page and nothing else is fetched', async () => {
  const { resolveShortLink, isShortLink } = await import('../src/events.ts');
  const seen: string[] = [];
  const redirect = (location: string | null, status = 302) => (async (url: string | URL | Request) => { seen.push(String(url)); return new Response(null, { status, headers: location ? { location } : {} }); }) as typeof fetch;
  const target = 'https://www.crowdvolt.com/event/some-show-2099?utm_source=x&afn=user-1#top';
  assert.deepEqual(await resolveShortLink('https://link.crowdvolt.com/v/Fj7m', redirect(target)), { id: 'some-show-2099', canonicalUrl: 'https://www.crowdvolt.com/event/some-show-2099' });
  assert.equal(await resolveShortLink('https://link.crowdvolt.com/v/Fj7m', redirect('https://evil.example/event/x')), null);
  assert.equal(await resolveShortLink('https://link.crowdvolt.com/v/Fj7m', redirect(null)), null);
  assert.equal(await resolveShortLink('https://link.crowdvolt.com/v/Fj7m', redirect(target, 200)), null);
  const before = seen.length;
  for (const bad of ['http://link.crowdvolt.com/v/x', 'https://link.crowdvolt.com.evil.example/v/x', 'https://link.crowdvolt.com/other/x', 'https://link.crowdvolt.com/v/x/y']) {
    assert.equal(isShortLink(bad), false);
    assert.equal(await resolveShortLink(bad, redirect(target)), null);
  }
  assert.equal(seen.length, before);
});
