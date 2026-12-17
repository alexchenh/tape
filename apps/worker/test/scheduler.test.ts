import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { collectEventNow, findDueEvents, runDueJob, runScheduledCollection } from '../src/collector/scheduler.ts';
import { auditedDb } from '../src/audit.ts';
import { MIGRATIONS } from './support.ts';
import type { D1Database, Env } from '../src/platform.ts';

function database() {
  const sqlite = new DatabaseSync(':memory:');
  for (const name of MIGRATIONS) sqlite.exec(readFileSync(new URL('../migrations/' + name, import.meta.url), 'utf8'));
  // The collector only runs events somebody tracks; these tests insert events directly, so track each one.
  sqlite.exec("CREATE TRIGGER test_track_every_event AFTER INSERT ON events BEGIN INSERT INTO user_events(user_id, event_id, created_at) VALUES ('test-user', NEW.id, datetime('now')); END");
  sqlite.exec("UPDATE events SET active = 0; UPDATE collector_state SET paused = 0, reason = NULL WHERE state_id = 'global'");
  const db = {
    prepare(query: string) {
      const statement = sqlite.prepare(query);
      let values: unknown[] = [];
      return {
        bind(...args: unknown[]) { values = args; return this; },
        async first() { return statement.get(...values as never[]) ?? null; },
        async all() { return { results: statement.all(...values as never[]) }; },
        // Cloudflare's D1PreparedStatement has raw() too, so the audit wrapper cannot tell its own statements apart by that name.
        async raw() { return statement.all(...values as never[]).map((row) => Object.values(row as object)); },
        async run() { const total = () => Number((sqlite.prepare('SELECT total_changes() AS n').get() as { n: number }).n); const before = total(); statement.run(...values as never[]); return { success: true, meta: { changes: total() - before } }; }
      };
    },
    async batch(statements: Array<{ run(): Promise<unknown> }>) {
      sqlite.exec('BEGIN');
      try {
        const result = [];
        for (const statement of statements) result.push(await statement.run());
        sqlite.exec('COMMIT');
        return result;
      } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
    async exec(query: string) { sqlite.exec(query); }
  } as unknown as D1Database;
  return { sqlite, db };
}

test('blocked events retry later while other due events continue', async () => {
  const { sqlite, db } = database();
  const insert = sqlite.prepare('INSERT INTO events (id, canonical_url, title, venue, starts_at, time_zone, collection_cutoff_at, active, created_at, updated_at, metadata_source) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)');
  for (const id of ['first', 'second']) {
    insert.run(id, `https://www.crowdvolt.com/event/${id}`, id, 'Venue', '2099-01-02T00:00:00Z', 'UTC', '2099-01-03T00:00:00Z', '2098-01-01T00:00:00Z', '2098-01-01T00:00:00Z', 'test');
  }
  const env = { DB: db, COLLECTOR_ENABLED: 'true' } as Env;
  const visited: string[] = [];
  const collect: Parameters<typeof runScheduledCollection>[2] = async ({ event }) => {
    visited.push(event.id);
    return event.id === 'first' ? { kind: 'blocked', reason: 'challenge' } : { kind: 'failed', reason: 'layout_unrecognized' };
  };

  await runScheduledCollection(env, new Date('2099-01-01T00:00:00Z'), collect);
  assert.deepEqual(visited, ['first', 'second']);
  assert.equal(sqlite.prepare("SELECT paused FROM collector_state WHERE state_id = 'global'").get()?.paused, 0);
  const first = sqlite.prepare("SELECT status, last_error, next_due_at, attempts FROM event_collection_state WHERE event_id = 'first'").get();
  assert.equal(first?.status, 'blocked');
  assert.equal(first?.last_error, 'challenge');
  assert.equal(first?.next_due_at, '2099-01-01T00:01:00.000Z');
  assert.equal(first?.attempts, 1);
  assert.equal(sqlite.prepare("SELECT reason FROM coverage_gaps WHERE event_id = 'first'").get()?.reason, 'challenge');

  await runScheduledCollection(env, new Date('2099-01-01T00:15:00Z'), collect);
  assert.deepEqual(visited, ['first', 'second', 'first', 'second']);
  assert.equal(sqlite.prepare("SELECT attempts FROM event_collection_state WHERE event_id = 'first'").get()?.attempts, 2);
  sqlite.close();
});

test('successful collections stay aligned to each adaptive interval', async () => {
  const { sqlite, db } = database();
  const scheduled = new Date('2099-01-01T00:00:00Z');
  const insert = sqlite.prepare('INSERT INTO events (id, canonical_url, title, venue, starts_at, time_zone, collection_cutoff_at, active, created_at, updated_at, metadata_source) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)');
  // Sub-daily runs sit on a grid anchored at 9 AM (UTC here): 8h = 01:00/09:00/17:00, 4h = 01:00/05:00/..., hourly on the hour.
  const cases = [{ id: 'soon', days: 0.5, due: '2099-01-01T01:00:00.000Z' }, { id: 'days', days: 2, due: '2099-01-01T01:00:00.000Z' }, { id: 'five', days: 5, due: '2099-01-01T01:00:00.000Z' }, { id: 'fortnight', days: 8, due: '2099-01-01T01:00:00.000Z' }, { id: 'month', days: 20, due: '2099-01-01T09:00:00.000Z' }, { id: 'later', days: 40, due: '2099-01-07T09:00:00.000Z' }];
  for (const item of cases) {
    const start = new Date(scheduled.getTime() + item.days * 86400000);
    insert.run(item.id, `https://www.crowdvolt.com/event/${item.id}`, item.id, 'Venue', start.toISOString(), 'UTC', new Date(start.getTime() + 86400000).toISOString(), scheduled.toISOString(), scheduled.toISOString(), 'test');
  }
  const env = { DB: db, COLLECTOR_ENABLED: 'true' } as Env;
  const visited: string[] = [];
  const collect: Parameters<typeof runScheduledCollection>[2] = async ({ event, dueSlot, collectorVersion }) => {
    visited.push(event.id);
    const observedAt = new Date(Date.parse(dueSlot) + 30000).toISOString();
    return { kind: 'observation', observation: {
      observationId: `${event.id}:${dueSlot}`, schemaVersion: 1, runId: crypto.randomUUID(), observedAt,
      collectedStartedAt: dueSlot, collectedEndedAt: observedAt, collectorVersion, manifestVersion: 'test',
      event: { id: event.id, canonicalUrl: event.canonicalUrl, title: event.title, venue: event.venue, startsAt: event.startsAt, timeZone: event.timeZone },
      currency: 'USD', priceBasis: 'as_displayed_per_ticket', headline: { buyPriceCents: null, sellPriceCents: null, metadataFloorCents: null },
      rows: [], traversal: { ask: { state: 'empty', rowsSeen: 0, scrollPasses: 1, termination: 'explicit_empty' }, bid: { state: 'empty', rowsSeen: 0, scrollPasses: 1, termination: 'explicit_empty' } }
    } };
  };
  await runScheduledCollection(env, scheduled, collect);
  for (const item of cases) {
    const state = sqlite.prepare('SELECT next_due_at, status FROM event_collection_state WHERE event_id = ?').get(item.id);
    assert.equal(state?.status, 'complete');
    assert.equal(state?.next_due_at, item.due);
  }
  await runScheduledCollection(env, new Date(scheduled.getTime() + 15 * 60000), collect);
  assert.equal(visited.filter(id => id === 'soon').length, 1, 'an hourly event is not due after 15 minutes');
  await runScheduledCollection(env, new Date(scheduled.getTime() + 30 * 60000), collect);
  assert.equal(visited.filter(id => id === 'soon').length, 1, 'nor after 30');
  await runScheduledCollection(env, new Date(scheduled.getTime() + 60 * 60000), collect);
  assert.equal(visited.filter(id => id === 'soon').length, 2);
  sqlite.close();
});

function oneEvent(sqlite: DatabaseSync, id: string, startsAt: string, cutoff: string) {
  sqlite.prepare('INSERT INTO events (id, canonical_url, title, venue, starts_at, time_zone, collection_cutoff_at, active, created_at, updated_at, metadata_source) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)')
    .run(id, `https://www.crowdvolt.com/event/${id}`, id, 'Venue', startsAt, 'UTC', cutoff, '2098-01-01T00:00:00Z', '2098-01-01T00:00:00Z', 'test');
}

const observe: Parameters<typeof runScheduledCollection>[2] = async ({ event, dueSlot, collectorVersion }) => {
  const observedAt = new Date(Date.parse(dueSlot) + 30000).toISOString();
  return { kind: 'observation', observation: {
    observationId: `${event.id}:${dueSlot}`, schemaVersion: 1, runId: crypto.randomUUID(), observedAt,
    collectedStartedAt: dueSlot, collectedEndedAt: observedAt, collectorVersion, manifestVersion: 'test',
    event: { id: event.id, canonicalUrl: event.canonicalUrl, title: event.title, venue: event.venue, startsAt: event.startsAt, timeZone: event.timeZone },
    currency: 'USD', priceBasis: 'as_displayed_per_ticket', headline: { buyPriceCents: null, sellPriceCents: null, metadataFloorCents: null },
    rows: [], traversal: { ask: { state: 'empty', rowsSeen: 0, scrollPasses: 1, termination: 'explicit_empty' }, bid: { state: 'empty', rowsSeen: 0, scrollPasses: 1, termination: 'explicit_empty' } }
  } };
};

test('a manual refresh collects one event now, even when the collector is off and paused', async () => {
  const { sqlite, db } = database();
  sqlite.exec("UPDATE collector_state SET paused = 1, reason = 'feasibility_gate' WHERE state_id = 'global'");
  oneEvent(sqlite, 'now', '2099-01-02T00:00:00Z', '2099-01-03T00:00:00Z');
  const env = { DB: db, COLLECTOR_ENABLED: 'false' } as Env;
  const now = new Date('2099-01-01T00:00:00Z');

  await runScheduledCollection(env, now, observe);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM snapshots').get()?.n, 0, 'the scheduler stays off');

  assert.equal(await collectEventNow(env, 'now', observe, now), 'complete');
  const snapshot = sqlite.prepare('SELECT observation_id, status FROM snapshots').get();
  assert.equal(snapshot?.observation_id, 'now:2099-01-01T00:00:00.000Z');
  const state = sqlite.prepare('SELECT status, next_due_at, claimed_slot, lease_token FROM event_collection_state WHERE event_id = ?').get('now');
  assert.deepEqual({ ...state }, { status: 'complete', next_due_at: '2099-01-01T01:00:00.000Z', claimed_slot: null, lease_token: null });
  assert.equal(sqlite.prepare("SELECT paused FROM collector_state WHERE state_id = 'global'").get()?.paused, 1, 'the global pause is untouched');

  assert.equal(await collectEventNow(env, 'now', observe, new Date('2099-01-01T00:01:00Z')), 'complete', 'a second refresh before the next slot is allowed');
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM snapshots').get()?.n, 2);
  sqlite.close();
});

test('a manual refresh refuses events that are running, ended, or not tracked', async () => {
  const { sqlite, db } = database();
  oneEvent(sqlite, 'busy', '2099-01-02T00:00:00Z', '2099-01-03T00:00:00Z');
  oneEvent(sqlite, 'over', '2098-01-02T00:00:00Z', '2098-01-03T00:00:00Z');
  const env = { DB: db } as Env;
  const now = new Date('2099-01-01T00:00:00Z');
  let inner: string | undefined;
  const reentrant: typeof observe = async (input) => { inner = await collectEventNow(env, 'busy', observe, now); return observe(input); };

  assert.equal(await collectEventNow(env, 'busy', reentrant, now), 'complete');
  assert.equal(inner, 'busy', 'a run that holds the lease blocks a second one');
  assert.equal(await collectEventNow(env, 'over', observe, now), 'ended');
  assert.equal(await collectEventNow(env, 'missing', observe, now), 'not_tracked');
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM snapshots').get()?.n, 1);
  sqlite.close();
});

test('a manual refresh that is blocked records the gap and keeps no snapshot', async () => {
  const { sqlite, db } = database();
  oneEvent(sqlite, 'walled', '2099-01-02T00:00:00Z', '2099-01-03T00:00:00Z');
  const env = { DB: db } as Env;
  assert.equal(await collectEventNow(env, 'walled', async () => ({ kind: 'blocked', reason: 'challenge' }), new Date('2099-01-01T00:00:00Z')), 'blocked');
  assert.equal(sqlite.prepare('SELECT status, last_error FROM event_collection_state WHERE event_id = ?').get('walled')?.status, 'blocked');
  assert.equal(sqlite.prepare('SELECT reason FROM coverage_gaps WHERE event_id = ?').get('walled')?.reason, 'challenge');
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM snapshots').get()?.n, 0);
  sqlite.close();
});

test('a paused event is skipped by scheduled runs, still refreshes on demand, and collects again once resumed', async () => {
  const { sqlite, db } = database();
  oneEvent(sqlite, 'pausable', '2099-01-02T00:00:00Z', '2099-01-03T00:00:00Z');
  sqlite.exec("UPDATE events SET collection_paused = 1 WHERE id = 'pausable'");
  const env = { DB: db, COLLECTOR_ENABLED: 'true' } as Env;
  const now = new Date('2099-01-01T00:00:00Z');
  const snapshots = () => sqlite.prepare('SELECT COUNT(*) AS n FROM snapshots').get()?.n;

  await runScheduledCollection(env, now, observe);
  assert.equal(snapshots(), 0, 'a paused event is not collected');

  assert.equal(await collectEventNow(env, 'pausable', observe, now), 'complete', 'the owner can still refresh it by hand');
  assert.equal(snapshots(), 1);

  sqlite.exec("UPDATE events SET collection_paused = 0 WHERE id = 'pausable'");
  await runScheduledCollection(env, new Date('2099-01-01T01:01:00Z'), observe);
  assert.equal(snapshots(), 2, 'resuming brings it back on the next due run');
  sqlite.close();
});

test('at most two collections run at once, so the free KERNEL plan keeps room for lookups and the account login', async () => {
  const { sqlite, db } = database();
  for (const id of ['a', 'b', 'c']) oneEvent(sqlite, id, '2099-01-02T00:00:00Z', '2099-01-03T00:00:00Z');
  const hold = (id: string, until: string) => sqlite.prepare("UPDATE event_collection_state SET lease_token = 'held', lease_expires_at = ?, claimed_slot = '2099-01-01T00:00:00.000Z' WHERE event_id = ?").run(until, id);
  hold('a', '2099-01-01T01:00:00.000Z');
  hold('b', '2099-01-01T01:00:00.000Z');
  const env = { DB: db, COLLECTOR_ENABLED: 'true' } as Env;
  const now = new Date('2099-01-01T00:00:00Z');
  const snapshots = () => sqlite.prepare('SELECT COUNT(*) AS n FROM snapshots').get()?.n;

  await runScheduledCollection(env, now, observe);
  assert.equal(snapshots(), 0, 'two collections are already running, so a third waits');
  assert.equal(await collectEventNow(env, 'c', observe, now), 'capacity');
  assert.equal(await collectEventNow(env, 'a', observe, now), 'busy', 'an event that is itself running reports busy');

  hold('b', '2099-01-01T00:00:00.000Z');
  assert.equal(await collectEventNow(env, 'c', observe, now), 'complete', 'a freed or expired lease makes room');
  assert.equal(snapshots(), 1);
  sqlite.close();
});

test('the cron tick only finds what is due, and each queued job claims its own lease when it runs', async () => {
  const { sqlite, db } = database();
  for (const id of ['a', 'b', 'c']) oneEvent(sqlite, id, '2099-01-02T00:00:00Z', '2099-01-03T00:00:00Z');
  const env = { DB: db, COLLECTOR_ENABLED: 'true' } as Env;
  const now = new Date('2099-01-01T00:00:00Z');
  const job = (eventId: string) => ({ kind: 'due' as const, eventId, scheduledAt: now.toISOString() });
  const leases = () => sqlite.prepare('SELECT COUNT(*) AS n FROM event_collection_state WHERE lease_token IS NOT NULL').get()?.n;
  const snapshots = () => sqlite.prepare('SELECT COUNT(*) AS n FROM snapshots').get()?.n;

  assert.deepEqual((await findDueEvents(env, now)).sort(), ['a', 'b', 'c']);
  assert.equal(leases(), 0, 'finding what is due claims nothing');
  assert.deepEqual(await findDueEvents({ ...env, COLLECTOR_ENABLED: 'false' } as Env, now), [], 'a disabled collector queues nothing');

  assert.equal(await runDueJob(env, job('a'), observe), 'complete');
  assert.equal(await runDueJob(env, job('a'), observe), 'skipped', 'a tick that was queued twice, or collected since, runs once');
  assert.equal(snapshots(), 1);

  // Two other collections hold both browser slots, so the job asks to be retried and leaves the event due.
  const hold = (id: string, until: string) => sqlite.prepare("UPDATE event_collection_state SET lease_token = 'held', lease_expires_at = ?, claimed_slot = '2099-01-01T00:00:00.000Z' WHERE event_id = ?").run(until, id);
  hold('b', '2099-01-01T01:00:00.000Z');
  oneEvent(sqlite, 'd', '2099-01-02T00:00:00Z', '2099-01-03T00:00:00Z');
  hold('d', '2099-01-01T01:00:00.000Z');
  assert.equal(await runDueJob(env, job('c'), observe), 'capacity');
  assert.equal(snapshots(), 1);
  assert.deepEqual(await findDueEvents(env, now), ['c'], 'it is still due for the retry or the next tick');

  hold('d', '2099-01-01T00:00:00.000Z');
  assert.equal(await runDueJob(env, job('c'), observe), 'complete', 'a freed slot lets the retry run');
  assert.equal(await runDueJob(env, job('gone'), observe), 'skipped', 'an event that is no longer tracked is dropped');
  sqlite.close();
});

function track(sqlite: ReturnType<typeof database>['sqlite'], ids: string[]) {
  const insert = sqlite.prepare('INSERT INTO events (id, canonical_url, title, venue, starts_at, time_zone, collection_cutoff_at, active, created_at, updated_at, metadata_source) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)');
  for (const id of ids) insert.run(id, `https://www.crowdvolt.com/event/${id}`, id, 'Venue', '2099-01-02T00:00:00Z', 'UTC', '2099-01-03T00:00:00Z', '2098-01-01T00:00:00Z', '2098-01-01T00:00:00Z', 'test');
}

const observationFor: (input: Parameters<Parameters<typeof runScheduledCollection>[2]>[0]) => Awaited<ReturnType<Parameters<typeof runScheduledCollection>[2]>> = ({ event, dueSlot, collectorVersion }) => {
  const observedAt = new Date(Date.parse(dueSlot) + 30000).toISOString();
  return { kind: 'observation', observation: {
    observationId: `${event.id}:${dueSlot}`, schemaVersion: 1, runId: crypto.randomUUID(), observedAt,
    collectedStartedAt: dueSlot, collectedEndedAt: observedAt, collectorVersion, manifestVersion: 'test',
    event: { id: event.id, canonicalUrl: event.canonicalUrl, title: event.title, venue: event.venue, startsAt: event.startsAt, timeZone: event.timeZone },
    currency: 'USD', priceBasis: 'as_displayed_per_ticket', headline: { buyPriceCents: null, sellPriceCents: null, metadataFloorCents: null },
    rows: [], traversal: { ask: { state: 'empty', rowsSeen: 0, scrollPasses: 1, termination: 'explicit_empty' }, bid: { state: 'empty', rowsSeen: 0, scrollPasses: 1, termination: 'explicit_empty' } }
  } };
};

test('the cron saves a snapshot and records a failure through the audit wrapper it runs under', async () => {
  const { sqlite, db } = database();
  track(sqlite, ['saved', 'blocked']);
  const env = { DB: auditedDb(db, 'system:collector'), COLLECTOR_ENABLED: 'true' } as Env;
  await runScheduledCollection(env, new Date('2099-01-01T00:00:00Z'), async (input) => input.event.id === 'saved' ? observationFor(input) : { kind: 'failed', reason: 'layout_unrecognized' });
  assert.equal(sqlite.prepare("SELECT status FROM event_collection_state WHERE event_id = 'saved'").get()?.status, 'complete');
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM snapshots WHERE event_id = 'saved'").get()?.n, 1);
  const failed = sqlite.prepare("SELECT status, last_error FROM event_collection_state WHERE event_id = 'blocked'").get();
  assert.deepEqual({ ...failed }, { status: 'retry_wait', last_error: 'layout_unrecognized' });
  const attempts = sqlite.prepare('SELECT event_id, source, outcome, reason FROM collection_attempts ORDER BY event_id').all().map((row) => ({ ...row }));
  assert.deepEqual(attempts, [{ event_id: 'blocked', source: 'cron', outcome: 'failed', reason: 'layout_unrecognized' }, { event_id: 'saved', source: 'cron', outcome: 'complete', reason: null }]);
  sqlite.close();
});

test('an event whose failure cannot even be recorded does not stop the events after it', async () => {
  const { sqlite, db } = database();
  track(sqlite, ['a-broken', 'b-fine']);
  let breakWrites = false;
  const flaky = { ...db, batch: async (statements: never[]) => { if (breakWrites) throw new Error('D1 is unavailable'); return db.batch(statements); } } as unknown as D1Database;
  const env = { DB: flaky, COLLECTOR_ENABLED: 'true' } as Env;
  const visited: string[] = [];
  await runScheduledCollection(env, new Date('2099-01-01T00:00:00Z'), async (input) => {
    visited.push(input.event.id);
    if (input.event.id === 'a-broken') { breakWrites = true; throw new Error('Kernel exploded'); }
    breakWrites = false;
    return observationFor(input);
  });
  assert.deepEqual(visited, ['a-broken', 'b-fine']);
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM snapshots WHERE event_id = 'b-fine'").get()?.n, 1);
  sqlite.close();
});

test('every outcome leaves an attempt row that outlives the next claim, and a manual refresh is marked as one', async () => {
  const { sqlite, db } = database();
  track(sqlite, ['flaky']);
  const env = { DB: db, COLLECTOR_ENABLED: 'true' } as Env;
  assert.equal(await collectEventNow(env, 'flaky', async () => ({ kind: 'blocked', reason: 'challenge' }), new Date('2099-01-01T00:00:00Z')), 'blocked');
  assert.equal(await collectEventNow(env, 'flaky', async () => { throw new Error('Kernel exploded'); }, new Date('2099-01-01T00:05:00Z')), 'failed');
  assert.equal(await collectEventNow(env, 'flaky', async (input) => observationFor(input), new Date('2099-01-01T00:10:00Z')), 'complete');
  assert.equal(sqlite.prepare("SELECT last_error FROM event_collection_state WHERE event_id = 'flaky'").get()?.last_error, null, 'the state keeps no error once a run succeeds');
  const attempts = sqlite.prepare('SELECT source, outcome, reason FROM collection_attempts ORDER BY id').all().map((row) => ({ ...row }));
  assert.deepEqual(attempts, [
    { source: 'refresh', outcome: 'blocked', reason: 'challenge' },
    { source: 'refresh', outcome: 'error', reason: 'collection_internal_error' },
    { source: 'refresh', outcome: 'complete', reason: null }
  ]);
  sqlite.close();
});
