import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import worker from '../src/index.ts';
import { collectionHealth } from '../src/collection-health.ts';
import type { Env } from '../src/platform.ts';
import { createDb } from './support.ts';

const NOW = new Date('2027-01-05T15:00:00.000Z');
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
type Mail = { to: string; subject: string; text: string };

/** One tracked event starting in three days, with the given tries and the time its next one is due. */
function setup({ tries = [], nextDue = ago(-60) }: { tries?: Array<{ minutesAgo: number; outcome: string; reason?: string }>; nextDue?: string } = {}) {
  const { sqlite, db } = createDb();
  sqlite.prepare("INSERT INTO events(id, canonical_url, title, venue, starts_at, time_zone, collection_cutoff_at, metadata_source, active, created_at, updated_at) VALUES ('alpha', 'https://www.crowdvolt.com/event/alpha', 'Alpha night', 'Hall', '2027-01-08T20:00:00.000Z', 'America/New_York', '2027-01-09T05:00:00.000Z', 'test', 1, ?, ?)").run(ago(9000), ago(9000));
  sqlite.prepare("INSERT INTO users(id, email, created_at) VALUES ('owner', 'owner@example.test', ?)").run(ago(9000));
  sqlite.prepare("INSERT INTO user_events(user_id, event_id, created_at) VALUES ('owner', 'alpha', ?)").run(ago(9000));
  sqlite.prepare("INSERT INTO event_collection_state(event_id, next_due_at, attempts, status, updated_at) VALUES ('alpha', ?, 0, 'new', ?) ON CONFLICT(event_id) DO UPDATE SET next_due_at = excluded.next_due_at").run(nextDue, ago(60));
  for (const [index, entry] of tries.entries()) {
    sqlite.prepare("INSERT INTO collection_attempts(event_id, due_slot, source, started_at, ended_at, outcome, reason) VALUES ('alpha', ?, 'cron', ?, ?, ?, ?)").run(ago(entry.minutesAgo) + index, ago(entry.minutesAgo), ago(entry.minutesAgo), entry.outcome, entry.reason ?? null);
  }
  sqlite.prepare("UPDATE collector_state SET paused = 0 WHERE state_id = 'global'").run();
  const mails: Mail[] = [];
  const env = {
    DB: db, COLLECTOR_ENABLED: 'true', PUBLIC_HOSTNAME: 'tape.example.test', ALERT_EMAIL_FROM: 'alerts@example.test', ALERT_EMAIL_TO: 'owner@example.test',
    ALERT_EMAIL: { send: async (mail: Mail) => { mails.push(mail); } }, COLLECTION_QUEUE: { send: async () => {}, sendBatch: async () => {} }
  } as unknown as Env;
  const tick = (at = NOW) => worker.scheduled({ cron: '*/15 * * * *', scheduledTime: at.getTime() } as ScheduledController, env);
  return { sqlite, db, mails, tick };
}

const blocked = (minutesAgo: number) => ({ minutesAgo, outcome: 'blocked', reason: 'origin_blocked' });

test('mostly failing tries are one email to the owner, with a link to the Health page', async () => {
  const { db, mails, tick } = setup({ tries: [blocked(80), blocked(60), blocked(40), { minutesAgo: 20, outcome: 'complete' }] });
  assert.equal((await collectionHealth(db, NOW)).state, 'failing');
  await tick();
  await tick(new Date(NOW.getTime() + 15 * 60_000));
  assert.equal(mails.length, 1);
  assert.equal(mails[0].subject, 'Tape: Most price collections are failing');
  assert.match(mails[0].text, /1 of 4 tries stored a snapshot/);
  assert.match(mails[0].text, /Blocked by CrowdVolt: Alpha night/);
  assert.match(mails[0].text, /https:\/\/tape\.example\.test\/settings\/health/);
});

test('a few failures among successes send nothing', async () => {
  const done = (minutesAgo: number) => ({ minutesAgo, outcome: 'complete' });
  const { db, mails, tick } = setup({ tries: [done(80), done(60), blocked(40), blocked(20)] });
  assert.equal((await collectionHealth(db, NOW)).state, 'ok');
  await tick();
  assert.equal(mails.length, 0);
});

test('a collection long overdue with nothing tried means collection has stopped', async () => {
  const { db, mails, tick } = setup({ nextDue: ago(600) });
  const health = await collectionHealth(db, NOW);
  assert.equal(health.state, 'stopped');
  assert.deepEqual(health.behind.map((event) => event.eventId), ['alpha']);
  await tick();
  assert.equal(mails[0]?.subject, 'Tape: Price collection has stopped');
});

test('paused collection is not a failure', async () => {
  const { sqlite, db, mails, tick } = setup({ nextDue: ago(600) });
  sqlite.prepare("UPDATE collector_state SET paused = 1 WHERE state_id = 'global'").run();
  assert.equal((await collectionHealth(db, NOW)).state, 'paused');
  await tick();
  assert.equal(mails.length, 0);
});

test('an event that has been tried and never collected is behind, however far off its next try is', async () => {
  const { db } = setup({ tries: [blocked(600)], nextDue: ago(-6000) });
  const health = await collectionHealth(db, NOW);
  assert.deepEqual(health.behind.map((event) => [event.eventId, event.lastCollectedAt]), [['alpha', null]]);
  assert.equal(health.state, 'behind');
});

test('a first try that has only just failed does not make an event behind', async () => {
  const { db } = setup({ tries: [blocked(30)] });
  assert.deepEqual((await collectionHealth(db, NOW)).behind, []);
});
