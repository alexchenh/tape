import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import worker from '../src/index.ts';
import { archiveUser } from '../src/admin-users.ts';
import { evaluateAlerts, MAX_ALERTS_LISTED, MAX_ALERTS_PER_EVENT, parseAlertRule } from '../src/alerts.ts';
import { LIMITS } from '../src/limits.ts';
import { createAuthHarness } from './support.ts';
import type { Env } from '../src/platform.ts';

type Mail = { from: string; to: string; subject: string; text: string; html: string };

const EVENT = { id: 'one', title: 'Event one', timeZone: 'America/New_York' };

/** An app with one tracked event, a person who tracks it, and an outbox in place of the email binding. */
async function setup() {
  const harness = createAuthHarness();
  const { sqlite } = harness;
  const outbox: Mail[] = [];
  const mail = { fail: false };
  const cookie = await harness.signIn('alice@example.test');
  const userId = (email: string) => (sqlite.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: string }).id;
  sqlite.prepare("INSERT INTO events(id, canonical_url, title, venue, starts_at, time_zone, collection_cutoff_at, active, created_at, updated_at) VALUES ('one', 'https://www.crowdvolt.com/event/one', 'Event one', 'Venue', '2099-06-01T20:00:00-04:00', 'America/New_York', '2099-06-02T03:00:00-04:00', 1, 'x', 'x')").run();
  sqlite.prepare("INSERT INTO user_events(user_id, event_id, created_at) VALUES (?, 'one', 'x')").run(userId('alice@example.test'));
  let count = 0;
  /** Saves a snapshot the way the collector does: a status, and the quote rows ([side, ticket type, cents]). */
  function snapshot(rows: Array<[string, string, number]>, status = 'complete', observedAt = `2099-01-01T00:${String(count).padStart(2, '0')}:00Z`) {
    const id = 'o' + ++count;
    sqlite.prepare("INSERT INTO snapshots(observation_id, run_id, event_id, observed_at, status, currency, price_basis, ask_state, bid_state, ask_rows_seen, bid_rows_seen, payload_hash, created_at, source) VALUES (?, ?, 'one', ?, ?, 'USD', 'x', 'complete', 'complete', 1, 1, 'h', 'x', 'collector')").run(id, 'r' + count, observedAt, status);
    let rank = 0;
    for (const [side, type, cents] of rows) sqlite.prepare("INSERT INTO quote_rows(observation_id, side, rank, ticket_type, price_cents, quantity_min, quantity_max, status) VALUES (?, ?, ?, ?, ?, 1, 2, 'available')").run(id, side, ++rank, type, cents);
    return { id, observedAt };
  }
  const env = { ...harness.env, AUTH_EMAIL: { async send(email: Mail) { if (mail.fail) throw new Error('mail is down'); outbox.push(email); } } } as unknown as Env;
  /** Saves a snapshot, then runs the alerts against it. */
  async function collect(rows: Array<[string, string, number]>, status = 'complete', overrides: Partial<Env> = {}) {
    const saved = snapshot(rows, status);
    if (status === 'complete') await evaluateAlerts({ ...env, ...overrides } as Env, EVENT, saved.id, saved.observedAt);
  }
  const post = (body: unknown, as = cookie, eventId = 'one') => harness.api(as, `/api/events/${eventId}/alerts`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const rule = (extra: Record<string, unknown> = {}) => ({ side: 'ask', ticketType: null, direction: 'below', priceCents: 5000, ...extra });
  const state = () => sqlite.prepare('SELECT matched, last_sent_at AS lastSentAt FROM event_alerts ORDER BY created_at, id').all() as Array<{ matched: number; lastSentAt: string | null }>;
  return { ...harness, cookie, outbox, mail, userId, snapshot, collect, post, rule, state, env };
}

test('an alert needs a side, a direction, a whole price and a ticket type that is a name or nothing', () => {
  const base = { side: 'ask', direction: 'below', priceCents: 5000 };
  assert.deepEqual(parseAlertRule(base), { ...base, ticketType: null });
  assert.deepEqual(parseAlertRule({ ...base, ticketType: '  VIP ' }), { ...base, ticketType: 'VIP' });
  assert.deepEqual(parseAlertRule({ ...base, ticketType: null, side: 'bid', direction: 'above' }), { side: 'bid', direction: 'above', priceCents: 5000, ticketType: null });
  for (const bad of [null, 'x', {}, { ...base, side: 'mid' }, { ...base, direction: 'under' }, { ...base, priceCents: 0 }, { ...base, priceCents: -5 }, { ...base, priceCents: 50.5 }, { ...base, priceCents: '5000' }, { ...base, priceCents: 10_000_001 }, { ...base, ticketType: '' }, { ...base, ticketType: '   ' }, { ...base, ticketType: 7 }, { ...base, ticketType: 'x'.repeat(81) }]) {
    assert.equal(parseAlertRule(bad), null, JSON.stringify(bad));
  }
});

test('an email goes out once when the best ask drops to the target, not on every snapshot after', async () => {
  const s = await setup();
  assert.equal((await s.post(s.rule())).status, 201);
  await s.collect([['ask', 'GA', 6000]]);
  assert.equal(s.outbox.length, 0);
  await s.collect([['ask', 'GA', 5000], ['ask', 'GA', 5200]]);
  assert.equal(s.outbox.length, 1);
  assert.equal(s.outbox[0].to, 'alice@example.test');
  assert.match(s.outbox[0].subject, /Event one/);
  assert.match(s.outbox[0].subject, /\$50\.00/);
  assert.match(s.outbox[0].text, /https:\/\/tape\.example\/api\/notifications\/[0-9a-f-]{36}\/open/);
  await s.collect([['ask', 'GA', 4500]]);
  await s.collect([['ask', 'GA', 5000]]);
  assert.equal(s.outbox.length, 1);
  assert.deepEqual(s.state().map((row) => row.matched), [1]);
  assert.ok(s.state()[0].lastSentAt);
});

test('an alert arms again once the price leaves the target, and the next crossing sends again', async () => {
  const s = await setup();
  await s.post(s.rule());
  await s.collect([['ask', 'GA', 4000]]);
  await s.collect([['ask', 'GA', 7000]]);
  assert.deepEqual(s.state().map((row) => row.matched), [0]);
  await s.collect([['ask', 'GA', 4800]]);
  assert.equal(s.outbox.length, 2);
});

test('creating an alert on a price that is already met sends nothing until the price leaves and returns', async () => {
  const s = await setup();
  s.snapshot([['ask', 'GA', 4000]]);
  const response = await s.post(s.rule());
  const { alert } = await response.json() as { alert: { matched: boolean } };
  assert.equal(alert.matched, true);
  await s.collect([['ask', 'GA', 3900]]);
  assert.equal(s.outbox.length, 0);
  await s.collect([['ask', 'GA', 9000]]);
  await s.collect([['ask', 'GA', 4000]]);
  assert.equal(s.outbox.length, 1);
});

test('above targets the best bid, and the best bid is the highest one', async () => {
  const s = await setup();
  await s.post(s.rule({ side: 'bid', direction: 'above', priceCents: 8000 }));
  await s.collect([['bid', 'GA', 7000], ['bid', 'GA', 7900], ['ask', 'GA', 9000]]);
  assert.equal(s.outbox.length, 0);
  await s.collect([['bid', 'GA', 7000], ['bid', 'GA', 8000]]);
  assert.equal(s.outbox.length, 1);
  assert.match(s.outbox[0].subject, /best bid/);
});

test('a ticket type alert watches only that type, and an any alert watches the best of them', async () => {
  const s = await setup();
  await s.post(s.rule({ ticketType: 'VIP', priceCents: 9000 }));
  await s.post(s.rule({ ticketType: null, priceCents: 3000 }));
  await s.collect([['ask', 'GA', 2500], ['ask', 'VIP', 9500]]);
  assert.equal(s.outbox.length, 1, 'only the any alert, since VIP is above its target');
  assert.match(s.outbox[0].subject, /\$25\.00/);
  await s.collect([['ask', 'GA', 2500], ['ask', 'VIP', 8800]]);
  assert.equal(s.outbox.length, 2);
  assert.match(s.outbox[1].text, /VIP/);
});

test('a snapshot with nothing to compare leaves an alert as it was', async () => {
  const s = await setup();
  await s.post(s.rule({ ticketType: 'VIP' }));
  await s.collect([['ask', 'VIP', 4000]]);
  assert.equal(s.outbox.length, 1);
  await s.collect([['ask', 'GA', 9000]]);
  await s.collect([['ask', 'VIP', 4000]]);
  assert.equal(s.outbox.length, 1, 'VIP not listed for one snapshot is not a drop and a return');
  assert.deepEqual(s.state().map((row) => row.matched), [1]);
});

test('a snapshot that is not complete does not send, and the next complete one does', async () => {
  const s = await setup();
  await s.post(s.rule());
  await s.collect([['ask', 'GA', 1000]], 'partial');
  assert.equal(s.outbox.length, 0);
  await s.collect([['ask', 'GA', 1000]]);
  assert.equal(s.outbox.length, 1);
});

/** The notifications a person has, newest first. */
const feed = (s: Awaited<ReturnType<typeof setup>>, email = 'alice@example.test') => s.sqlite.prepare('SELECT id, event_id AS eventId, title, body, read_at AS readAt FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC').all(s.userId(email)) as Array<{ id: string; eventId: string; title: string; body: string; readAt: string | null }>;

test('a failed send still leaves the notification, and the next snapshot does not fire again', async () => {
  const s = await setup();
  await s.post(s.rule());
  s.mail.fail = true;
  await s.collect([['ask', 'GA', 4000]]);
  assert.equal(s.outbox.length, 0);
  assert.equal(feed(s).length, 1);
  assert.deepEqual(s.state().map((row) => row.matched), [1]);
  s.mail.fail = false;
  await s.collect([['ask', 'GA', 4000]]);
  assert.equal(s.outbox.length, 0);
  assert.equal(feed(s).length, 1);
});

test('without an email binding the alert still lands in the feed', async () => {
  const s = await setup();
  await s.post(s.rule());
  await s.collect([['ask', 'GA', 4000]], 'complete', { AUTH_EMAIL: undefined });
  assert.equal(s.outbox.length, 0);
  assert.equal(feed(s).length, 1);
  assert.deepEqual(s.state().map((row) => row.matched), [1]);
});

test('a person over the daily email limit still gets the notification', async () => {
  const s = await setup();
  await s.post(s.rule());
  s.sqlite.prepare("INSERT INTO rate_limits(key, window_start, count) VALUES (?, ?, ?)").run('alert-email:user:' + s.userId('alice@example.test'), Math.floor(Date.now() / 1000), LIMITS.alertEmailPerUser.limit);
  await s.collect([['ask', 'GA', 4000]]);
  assert.equal(s.outbox.length, 0);
  assert.equal(feed(s).length, 1);
});

test('a firing alert writes one notification that says what happened and is unread', async () => {
  const s = await setup();
  await s.post(s.rule({ ticketType: 'GA' }));
  await s.collect([['ask', 'GA', 6000]]);
  assert.equal(feed(s).length, 0);
  await s.collect([['ask', 'GA', 4800]]);
  const [first, ...rest] = feed(s);
  assert.equal(rest.length, 0);
  assert.equal(first.eventId, 'one');
  assert.equal(first.title, 'Event one: best ask is $48.00');
  assert.equal(first.body, 'Your alert: best ask for GA at or below $50.00.');
  assert.equal(first.readAt, null);
  await s.collect([['ask', 'GA', 4700]]);
  assert.equal(feed(s).length, 1, 'still met, so no second one');
  await s.collect([['ask', 'GA', 6000]]);
  await s.collect([['ask', 'GA', 4500]]);
  assert.equal(feed(s).length, 2, 'moved away and came back');
});

test('the feed lists the viewer’s own notifications with how many are unread, and marks them read', async () => {
  const s = await setup();
  const bob = await s.signIn('bob@example.test');
  s.sqlite.prepare("INSERT INTO user_events(user_id, event_id, created_at) VALUES (?, 'one', 'x')").run(s.userId('bob@example.test'));
  await s.post(s.rule());
  await s.post(s.rule({ priceCents: 4500 }));
  await s.post(s.rule(), bob);
  await s.collect([['ask', 'GA', 4000]]);
  const read = (as: string) => s.api(as, '/api/notifications').then(async (response) => ({ response, body: await response.json() as { unread: number; notifications: Array<{ id: string; readAt: string | null }> } }));
  const mine = await read(s.cookie);
  assert.equal(mine.response.headers.get('cache-control'), 'no-store');
  assert.equal(mine.body.unread, 2);
  assert.equal(mine.body.notifications.length, 2);
  assert.equal((await read(bob)).body.unread, 1);
  const mark = (as: string, body: unknown) => s.api(as, '/api/notifications/read', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.deepEqual(await (await mark(s.cookie, { id: mine.body.notifications[0].id })).json(), { read: true });
  assert.deepEqual(await (await mark(s.cookie, { id: mine.body.notifications[0].id })).json(), { read: false }, 'already read');
  assert.equal((await read(s.cookie)).body.unread, 1);
  assert.deepEqual(await (await mark(bob, { id: mine.body.notifications[1].id })).json(), { read: false }, 'not theirs');
  assert.equal((await read(s.cookie)).body.unread, 1);
  assert.deepEqual(await (await mark(s.cookie, {})).json(), { read: true });
  assert.equal((await read(s.cookie)).body.unread, 0);
  assert.equal((await mark(s.cookie, { id: 7 })).status, 400);
  assert.equal((await read(bob)).body.unread, 1, 'marking all touches only the viewer');
});

test('the email links through the notification id, and following the link marks it read with no account', async () => {
  const s = await setup();
  await s.post(s.rule());
  await s.collect([['ask', 'GA', 4000]]);
  const [notification] = feed(s);
  const [mail] = s.outbox;
  const link = `/api/notifications/${notification.id}/open`;
  assert.ok(mail.html.includes(link + '"'), 'the button goes through the read route');
  assert.ok(mail.text.includes(link));
  assert.ok(!/<img[^>]*notifications/.test(mail.html), 'opening the email on its own marks nothing');
  assert.equal(feed(s)[0].readAt, null);
  const redirect = await worker.fetch(new Request('https://tape.example' + link), s.env);
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.get('location'), '/events/one');
  assert.equal(redirect.headers.get('cache-control'), 'no-store');
  assert.notEqual(feed(s)[0].readAt, null);
});

test('an unknown notification id goes home, and only a read opens it', async () => {
  const s = await setup();
  const redirect = await worker.fetch(new Request('https://tape.example/api/notifications/nope/open'), s.env);
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.get('location'), '/');
  assert.equal((await worker.fetch(new Request('https://tape.example/api/notifications/nope/open', { method: 'POST' }), s.env)).status, 403);
});

test('only people who still track the event and are not archived are emailed', async () => {
  const s = await setup();
  const bob = await s.signIn('bob@example.test');
  const carol = await s.signIn('carol@example.test');
  for (const email of ['bob@example.test', 'carol@example.test']) s.sqlite.prepare("INSERT INTO user_events(user_id, event_id, created_at) VALUES (?, 'one', 'x')").run(s.userId(email));
  await s.post(s.rule(), bob);
  await s.post(s.rule(), carol);
  s.sqlite.prepare('DELETE FROM user_events WHERE user_id = ?').run(s.userId('bob@example.test'));
  s.sqlite.prepare("UPDATE users SET archived_at = 'x' WHERE email = 'carol@example.test'").run();
  await s.collect([['ask', 'GA', 4000]]);
  assert.equal(s.outbox.length, 0);
});

test('each person gets their own email, and sees only their own alerts', async () => {
  const s = await setup();
  const bob = await s.signIn('bob@example.test');
  s.sqlite.prepare("INSERT INTO user_events(user_id, event_id, created_at) VALUES (?, 'one', 'x')").run(s.userId('bob@example.test'));
  await s.post(s.rule());
  await s.post(s.rule({ priceCents: 4500 }), bob);
  const mine = await (await s.api(s.cookie, '/api/events/one/alerts')).json() as { alerts: Array<{ priceCents: number }> };
  assert.deepEqual(mine.alerts.map((alert) => alert.priceCents), [5000]);
  await s.collect([['ask', 'GA', 4800]]);
  assert.deepEqual(s.outbox.map((mail) => mail.to), ['alice@example.test']);
  await s.collect([['ask', 'GA', 4500]]);
  assert.deepEqual(s.outbox.map((mail) => mail.to).sort(), ['alice@example.test', 'bob@example.test']);
});

test('the list shows each alert and whether its price is reached', async () => {
  const s = await setup();
  await s.post(s.rule({ ticketType: 'VIP' }));
  await s.post(s.rule({ side: 'bid', direction: 'above', priceCents: 1000 }));
  await s.collect([['ask', 'VIP', 9000]]);
  const response = await s.api(s.cookie, '/api/events/one/alerts');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const { alerts } = await response.json() as { alerts: Array<Record<string, unknown>> };
  assert.deepEqual(alerts.map((alert) => [alert.side, alert.ticketType, alert.direction, alert.priceCents, alert.matched]), [['ask', 'VIP', 'below', 5000, false], ['bid', null, 'above', 1000, false]]);
});

test('the last alert under the limit is allowed and the next is refused, and the same alert twice is refused', async () => {
  const s = await setup();
  const price = (n: number) => n * 1000;
  for (let n = 1; n <= MAX_ALERTS_PER_EVENT; n++) assert.equal((await s.post(s.rule({ priceCents: price(n) }))).status, 201);
  const over = await s.post(s.rule({ priceCents: price(MAX_ALERTS_PER_EVENT + 1) }));
  assert.equal(over.status, 409);
  assert.equal(((await over.json()) as { error: string }).error, 'too_many_alerts');
  const duplicate = await s.post(s.rule({ priceCents: price(MAX_ALERTS_PER_EVENT) }));
  assert.equal(duplicate.status, 409);
  assert.equal(((await duplicate.json()) as { error: string }).error, 'too_many_alerts', 'the limit is checked first');
  s.sqlite.prepare('DELETE FROM event_alerts WHERE price_cents = ?').run(price(1));
  const again = await s.post(s.rule({ priceCents: price(MAX_ALERTS_PER_EVENT) }));
  assert.equal(((await again.json()) as { error: string }).error, 'duplicate_alert');
});

test('a bad alert is a 400, and an alert needs the event to be tracked', async () => {
  const s = await setup();
  const bad = await s.post(s.rule({ priceCents: 0 }));
  assert.equal(bad.status, 400);
  assert.equal(((await bad.json()) as { error: string }).error, 'invalid_alert');
  s.sqlite.prepare('DELETE FROM user_events').run();
  const untracked = await s.post(s.rule());
  assert.equal(untracked.status, 409);
  assert.equal(((await untracked.json()) as { error: string }).error, 'not_tracking');
});

test('an alert can be removed by its owner and nobody else', async () => {
  const s = await setup();
  const bob = await s.signIn('bob@example.test');
  s.sqlite.prepare("INSERT INTO user_events(user_id, event_id, created_at) VALUES (?, 'one', 'x')").run(s.userId('bob@example.test'));
  const { alert } = await (await s.post(s.rule())).json() as { alert: { id: string } };
  assert.equal((await s.api(bob, `/api/events/one/alerts/${alert.id}`, { method: 'DELETE' })).status, 404);
  assert.equal((await s.api(s.cookie, `/api/events/one/alerts/${alert.id}`, { method: 'DELETE' })).status, 204);
  assert.equal((await s.api(s.cookie, `/api/events/one/alerts/${alert.id}`, { method: 'DELETE' })).status, 404);
  assert.equal(s.state().length, 0);
});

const patch = (s: Awaited<ReturnType<typeof setup>>, id: string, body: unknown, as = s.cookie) => s.api(as, `/api/events/one/alerts/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('an alert can be edited, and the edit is what the next snapshot is checked against', async () => {
  const s = await setup();
  const { alert } = await (await s.post(s.rule())).json() as { alert: { id: string } };
  assert.equal((await patch(s, alert.id, s.rule({ side: 'bid', direction: 'above', ticketType: 'VIP', priceCents: 8000 }))).status, 200);
  const { alerts } = await (await s.api(s.cookie, '/api/events/one/alerts')).json() as { alerts: Array<Record<string, unknown>> };
  assert.deepEqual(alerts.map((row) => [row.id, row.side, row.ticketType, row.direction, row.priceCents]), [[alert.id, 'bid', 'VIP', 'above', 8000]]);
  await s.collect([['ask', 'VIP', 1000], ['bid', 'VIP', 9000]]);
  assert.equal(s.outbox.length, 1);
  assert.match(s.outbox[0].subject, /best bid/);
});

test('editing an alert to a price already met sends nothing until it leaves and returns', async () => {
  const s = await setup();
  const { alert } = await (await s.post(s.rule({ priceCents: 1000 }))).json() as { alert: { id: string } };
  s.snapshot([['ask', 'GA', 4000]]);
  await patch(s, alert.id, s.rule({ priceCents: 5000 }));
  assert.deepEqual(s.state().map((row) => row.matched), [1]);
  await s.collect([['ask', 'GA', 3900]]);
  assert.equal(s.outbox.length, 0);
  await s.collect([['ask', 'GA', 9000]]);
  await patch(s, alert.id, s.rule({ priceCents: 5000 }));
  assert.deepEqual(s.state().map((row) => row.matched), [0]);
  await s.collect([['ask', 'GA', 4000]]);
  assert.equal(s.outbox.length, 1);
});

test('an edit that would match another of your alerts is refused, an invalid one is a 400, and only the owner can edit', async () => {
  const s = await setup();
  const bob = await s.signIn('bob@example.test');
  s.sqlite.prepare("INSERT INTO user_events(user_id, event_id, created_at) VALUES (?, 'one', 'x')").run(s.userId('bob@example.test'));
  await s.post(s.rule({ priceCents: 4000 }));
  const { alert } = await (await s.post(s.rule({ priceCents: 5000 }))).json() as { alert: { id: string } };
  const duplicate = await patch(s, alert.id, s.rule({ priceCents: 4000 }));
  assert.equal(duplicate.status, 409);
  assert.equal(((await duplicate.json()) as { error: string }).error, 'duplicate_alert');
  assert.equal((await patch(s, alert.id, s.rule({ priceCents: 0 }))).status, 400);
  assert.equal((await patch(s, alert.id, s.rule({ priceCents: 6000 }), bob)).status, 404);
  assert.equal((await patch(s, 'nope', s.rule())).status, 404);
  const same = await patch(s, alert.id, s.rule({ priceCents: 5000 }));
  assert.equal(same.status, 200, 'saving without a change is fine');
});

test('an unknown method on alerts is a 405', async () => {
  const s = await setup();
  assert.equal((await s.api(s.cookie, '/api/events/one/alerts', { method: 'PUT' })).status, 405);
  assert.equal((await s.api(s.cookie, '/api/events/one/alerts', { method: 'PATCH' })).status, 405);
});

test('stopping tracking removes that person\'s alerts and leaves everyone else\'s', async () => {
  const s = await setup();
  const bob = await s.signIn('bob@example.test');
  s.sqlite.prepare("INSERT INTO user_events(user_id, event_id, created_at) VALUES (?, 'one', 'x')").run(s.userId('bob@example.test'));
  await s.post(s.rule());
  await s.post(s.rule(), bob);
  const stopped = await s.api(s.cookie, '/api/events/one/tracking', { method: 'DELETE' });
  assert.ok(stopped.ok, 'stop tracking: ' + stopped.status);
  const left = s.sqlite.prepare('SELECT user_id AS userId FROM event_alerts').all() as Array<{ userId: string }>;
  assert.deepEqual(left.map((row) => row.userId), [s.userId('bob@example.test')]);
});

test('archiving a person deletes their alerts and notifications and leaves everyone else’s', async () => {
  const s = await setup();
  const bob = await s.signIn('bob@example.test');
  s.sqlite.prepare("INSERT INTO user_events(user_id, event_id, created_at) VALUES (?, 'one', 'x')").run(s.userId('bob@example.test'));
  await s.post(s.rule());
  await s.post(s.rule(), bob);
  await s.collect([['ask', 'GA', 4000]]);
  assert.equal(feed(s).length + feed(s, 'bob@example.test').length, 2);
  assert.equal(await archiveUser(s.env.DB, s.env, s.userId('alice@example.test')), 'archived');
  assert.equal(feed(s).length, 0);
  assert.equal(feed(s, 'bob@example.test').length, 1);
  assert.equal((s.sqlite.prepare('SELECT COUNT(*) AS n FROM event_alerts').get() as { n: number }).n, 1);
});

test('the all-events list is the viewer\'s own alerts with their events, newest first, and empty when there are none', async () => {
  const s = await setup();
  const bob = await s.signIn('bob@example.test');
  const list = async (as: string) => (await (await s.api(as, '/api/alerts')).json()) as { alerts: Array<{ id: string; priceCents: number; matched: boolean; event: { id: string; title: string; venue: string; startsAt: string; ended: boolean } }>; truncated: boolean };
  assert.deepEqual(await list(s.cookie), { alerts: [], truncated: false });
  s.sqlite.prepare("INSERT INTO events(id, canonical_url, title, venue, starts_at, time_zone, collection_cutoff_at, active, created_at, updated_at) VALUES ('old', 'https://www.crowdvolt.com/event/old', 'Old night', 'Hall', '2020-06-01T20:00:00-04:00', 'America/New_York', '2020-06-02T03:00:00-04:00', 1, 'x', 'x')").run();
  s.sqlite.prepare("INSERT INTO user_events(user_id, event_id, created_at) VALUES (?, 'old', 'x')").run(s.userId('alice@example.test'));
  s.sqlite.prepare("INSERT INTO user_events(user_id, event_id, created_at) VALUES (?, 'one', 'x')").run(s.userId('bob@example.test'));
  await s.post(s.rule({ priceCents: 5000 }));
  await s.post(s.rule({ priceCents: 6000 }));
  s.sqlite.prepare("INSERT INTO event_alerts(id, user_id, event_id, side, ticket_type, direction, price_cents, matched, created_at) VALUES ('older', ?, 'old', 'bid', 'GA', 'above', 7000, 1, '2000-01-01T00:00:00Z')").run(s.userId('alice@example.test'));
  await s.post(s.rule({ priceCents: 9100 }), bob);
  const mine = await list(s.cookie);
  assert.deepEqual(mine.alerts.map((alert) => alert.priceCents), [6000, 5000, 7000]);
  assert.equal(mine.truncated, false);
  assert.deepEqual(mine.alerts[0].event, { id: 'one', title: 'Event one', venue: 'Venue', startsAt: '2099-06-01T20:00:00-04:00', ended: false });
  assert.deepEqual(mine.alerts[2].event, { id: 'old', title: 'Old night', venue: 'Hall', startsAt: '2020-06-01T20:00:00-04:00', ended: true });
  assert.equal(mine.alerts[2].matched, true);
  // A name or a venue narrows the list, in any case, to the events that have it.
  const matching = async (event: string) => ((await (await s.api(s.cookie, '/api/alerts?event=' + encodeURIComponent(event))).json()) as { alerts: Array<{ priceCents: number }> }).alerts.map((alert) => alert.priceCents);
  assert.deepEqual(await matching('OLD NI'), [7000]);
  assert.deepEqual(await matching('venue'), [6000, 5000]);
  assert.deepEqual(await matching('nobody'), []);
  assert.deepEqual(await matching('  '), [6000, 5000, 7000]);
  // Bob sees only his own, and never Alice's.
  assert.deepEqual((await list(bob)).alerts.map((alert) => alert.priceCents), [9100]);
  assert.equal((await s.api(s.cookie, '/api/alerts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 404);
});

test('the all-events list stops at its cap and says so', async () => {
  const s = await setup();
  const me = s.userId('alice@example.test');
  const insert = s.sqlite.prepare("INSERT INTO event_alerts(id, user_id, event_id, side, ticket_type, direction, price_cents, matched, created_at) VALUES (?, ?, 'one', 'ask', NULL, 'below', ?, 0, ?)");
  for (let i = 1; i <= MAX_ALERTS_LISTED + 1; i++) insert.run('a' + i, me, i, new Date(Date.UTC(2030, 0, 1, 0, 0, i)).toISOString());
  const body = (await (await s.api(s.cookie, '/api/alerts')).json()) as { alerts: Array<{ priceCents: number }>; truncated: boolean };
  assert.equal(body.alerts.length, MAX_ALERTS_LISTED);
  assert.equal(body.truncated, true);
  assert.equal(body.alerts[0].priceCents, MAX_ALERTS_LISTED + 1);
});
