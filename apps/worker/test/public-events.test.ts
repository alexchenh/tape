import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { displayName } from '../src/tenancy.ts';
import { createShareRef } from '../src/share-ref.ts';
import { createAuthHarness, MIGRATIONS } from './support.ts';

type Person = { name: string; avatarUrl: string | null; you: boolean };
type Row = { id: string; active: boolean; ended: boolean; tracking: boolean; trackerCount: number; trackers: Person[]; addedBy: Person | null; idle: boolean };

function setup() {
  const harness = createAuthHarness({ ADMIN_EMAILS: 'boss@example.test' });
  const { sqlite } = harness;
  const event = (id: string, cutoff = '2099-06-02T03:00:00-04:00', active = 1, addedBy: string | null = null) => sqlite.prepare("INSERT INTO events(id, canonical_url, title, venue, starts_at, time_zone, collection_cutoff_at, active, added_by, created_at, updated_at) VALUES (?, ?, ?, 'Venue', '2099-06-01T20:00:00-04:00', 'America/New_York', ?, ?, ?, 'x', 'x')").run(id, 'https://www.crowdvolt.com/event/' + id, 'Event ' + id, cutoff, active, addedBy);
  const watch = (userId: string, eventId: string, at = 'x') => sqlite.prepare("INSERT INTO user_events(user_id, event_id, created_at) VALUES (?, ?, ?)").run(userId, eventId, at);
  const id = (email: string) => (sqlite.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: string }).id;
  const name = (email: string, first: string | null, last: string | null, shown: number | null = null) => sqlite.prepare('UPDATE users SET first_name = ?, last_name = ?, name = ?, public_profile = ? WHERE email = ?').run(first, last, [first, last].filter(Boolean).join(' ') || null, shown, email);
  const list = async (cookie: string) => ((await (await harness.api(cookie, '/api/events?scope=all')).json()) as { events: Row[] }).events;
  return { ...harness, event, watch, id, name, list };
}

test('the display name is a first name and a last initial, never derived from an email', () => {
  assert.equal(displayName({ firstName: 'Alex', lastName: 'Chen', name: 'Alex Chen' }), 'Alex C.');
  assert.equal(displayName({ firstName: 'Chels', lastName: null, name: 'Chels' }), 'Chels');
  assert.equal(displayName({ firstName: null, lastName: null, name: 'Samantha Rivera' }), 'Samantha R.');
  assert.equal(displayName({ firstName: null, lastName: null, name: null }), 'Tape member');
});

test('everyone signed in sees who added an event and who tracks it, with names only', async () => {
  const s = setup();
  const alice = await s.signIn('alice@example.test'), bob = await s.signIn('bob@example.test'), cy = await s.signIn('cy@example.test');
  s.name('alice@example.test', 'Alice', 'Anders'); s.name('bob@example.test', 'Bob', null); s.name('cy@example.test', 'Cy', 'Young', 0);
  s.event('one', undefined, 1, s.id('alice@example.test'));
  s.watch(s.id('alice@example.test'), 'one', '1'); s.watch(s.id('bob@example.test'), 'one', '2'); s.watch(s.id('cy@example.test'), 'one', '3');
  const forBob = (await s.list(bob)).find((e) => e.id === 'one')!;
  assert.equal(forBob.trackerCount, 3);
  assert.deepEqual(forBob.trackers.map((p) => [p.name, p.you]), [['Bob', true], ['Alice A.', false]], 'you first, then the others; Cy chose to hide');
  assert.deepEqual(forBob.addedBy && [forBob.addedBy.name, forBob.addedBy.you], ['Alice A.', false]);
  assert.equal(forBob.tracking, true);
  const forCy = (await s.list(cy)).find((e) => e.id === 'one')!;
  assert.deepEqual(forCy.trackers.map((p) => [p.name, p.you]), [['Cy Y.', true], ['Alice A.', false], ['Bob', false]], 'hiding does not hide you from yourself');
  const everything = JSON.stringify(await s.list(alice));
  assert.ok(!everything.includes('@example.test') && !everything.includes(s.id('bob@example.test')), 'no emails or ids in anything a member can fetch');
  s.sqlite.close();
});

test('a person who hid their profile still counts but is not listed, and archived people are left out', async () => {
  const s = setup();
  const alice = await s.signIn('alice@example.test'); await s.signIn('bob@example.test'); await s.signIn('cy@example.test');
  s.name('alice@example.test', 'Alice', null); s.name('bob@example.test', 'Bob', null, 0); s.name('cy@example.test', 'Cy', null);
  s.event('one', undefined, 1, s.id('bob@example.test'));
  for (const who of ['alice', 'bob', 'cy']) s.watch(s.id(who + '@example.test'), 'one');
  s.sqlite.prepare("UPDATE users SET archived_at = 'x' WHERE email = 'cy@example.test'").run();
  const row = (await s.list(alice)).find((e) => e.id === 'one')!;
  assert.equal(row.trackerCount, 2, 'the archived person is not counted');
  assert.deepEqual(row.trackers.map((p) => p.name), ['Alice']);
  assert.equal(row.addedBy, null, 'an adder who hid their profile is not named');
  s.sqlite.close();
});

test('people choose to hide or show their name and photo, and the default is shown', async () => {
  const s = setup();
  const alice = await s.signIn('alice@example.test');
  const me = async () => ((await (await s.api(alice, '/api/me')).json()) as { profileChoice: string }).profileChoice;
  assert.equal(await me(), 'shown');
  const post = (body: unknown) => s.api(alice, '/api/me/visibility', { method: 'POST', body: JSON.stringify(body) });
  assert.equal((await post({ shown: false })).status, 200);
  assert.equal(await me(), 'hidden');
  assert.equal((await post({ shown: 'no' })).status, 400);
  assert.equal((await post({})).status, 400);
  assert.equal((await post({ shown: true })).status, 200);
  assert.equal(await me(), 'shown');
  const audit = s.sqlite.prepare("SELECT new_json FROM audit_log WHERE table_name = 'users' AND op = 'update' ORDER BY id DESC LIMIT 1").get() as { new_json: string };
  assert.equal(JSON.parse(audit.new_json).public_profile, 1, 'the choice is in the audit log');
  s.sqlite.close();
});

test('joining an event is one click, needs no browser, and is refused for an unknown event or while viewing as someone', async () => {
  const s = setup();
  const alice = await s.signIn('alice@example.test');
  s.event('one');
  const join = (id: string) => s.api(alice, `/api/events/${id}/tracking`, { method: 'POST' });
  assert.deepEqual(await (await join('one')).json(), { joined: true, eventId: 'one' });
  assert.equal((await join('one')).status, 409);
  assert.equal((await join('missing')).status, 404);
  const boss = await s.signIn('boss@example.test');
  const viewing = await s.api(boss, '/api/admin/impersonation', { method: 'POST', body: JSON.stringify({ userId: s.id('alice@example.test') }) });
  const cookie = boss + '; ' + viewing.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
  s.event('two');
  assert.equal((await s.api(cookie, '/api/events/two/tracking', { method: 'POST' })).status, 403, 'joining would show the viewed person’s name');
  assert.equal((await s.api(cookie, '/api/me/visibility', { method: 'POST', body: JSON.stringify({ shown: false }) })).status, 403);
  s.sqlite.close();
});

test('an event nobody tracks stays on the list, and joining an upcoming one brings it back with the joiner as who added it', async () => {
  const s = setup();
  const alice = await s.signIn('alice@example.test');
  s.event('quiet', undefined, 0); s.event('over', '2000-01-02T03:00:00-04:00', 0);
  const rows = await s.list(alice);
  assert.deepEqual(rows.filter((e) => e.id === 'quiet' || e.id === 'over').map((e) => [e.id, e.active, e.ended, e.trackerCount]).sort(), [['over', false, true, 0], ['quiet', false, false, 0]]);
  assert.equal((await s.api(alice, '/api/events/over/tracking', { method: 'POST' })).status, 404, 'a past event cannot be joined');
  assert.equal((await s.api(alice, '/api/events/quiet/tracking', { method: 'POST' })).status, 200);
  const stored = s.sqlite.prepare("SELECT active, added_by AS addedBy FROM events WHERE id = 'quiet'").get() as { active: number; addedBy: string };
  assert.deepEqual({ ...stored }, { active: 1, addedBy: s.id('alice@example.test') });
  assert.equal((await s.api(alice, '/api/events/over/history')).status, 200, 'its history is still readable');
  s.sqlite.close();
});

test('one person tracks up to 100 upcoming events, and ended ones take no place', async () => {
  const s = setup();
  const alice = await s.signIn('alice@example.test'); const bob = await s.signIn('bob@example.test');
  const mine = (id: string) => { s.event(id); s.watch(s.id('alice@example.test'), id); };
  for (let i = 0; i < 100; i++) { s.event('past' + i, '2000-01-02T03:00:00-04:00'); s.watch(s.id('alice@example.test'), 'past' + i); }
  for (let i = 0; i < 99; i++) mine('live' + i);
  s.event('last'); s.event('over-limit'); s.event('quiet', undefined, 0);
  const join = (who: typeof alice, id: string) => s.api(who, `/api/events/${id}/tracking`, { method: 'POST' });
  assert.equal((await join(alice, 'last')).status, 200, 'the hundredth, with 100 ended ones on the list');
  for (const id of ['over-limit', 'quiet']) {
    const full = await join(alice, id);
    assert.equal(full.status, 409);
    assert.equal(((await full.json()) as { error: string }).error, 'too_many_events');
  }
  assert.equal(s.sqlite.prepare("SELECT active FROM events WHERE id = 'quiet'").get()?.active, 0, 'nothing is left on Tape that nobody tracks');
  assert.equal(((await (await join(alice, 'last')).json()) as { error: string }).error, 'already_tracked', 'an event already on a full list is still theirs');
  assert.equal((await join(bob, 'over-limit')).status, 200, 'the limit is each person’s own');
  // The list names trackers for every event at once, well past what one query can bind.
  assert.equal((await s.list(alice)).length, 202);
  s.sqlite.close();
});

test('an event is idle when nobody tracking it is collecting', async () => {
  const s = setup();
  const alice = await s.signIn('alice@example.test'); await s.signIn('bob@example.test');
  s.event('one'); s.event('two');
  s.watch(s.id('alice@example.test'), 'one'); s.watch(s.id('bob@example.test'), 'one'); s.watch(s.id('bob@example.test'), 'two');
  s.sqlite.prepare("UPDATE users SET collection_paused = 1 WHERE email = 'bob@example.test'").run();
  const rows = await s.list(alice);
  assert.deepEqual([rows.find((e) => e.id === 'one')!.idle, rows.find((e) => e.id === 'two')!.idle], [false, true]);
  s.sqlite.close();
});

test('the migration backfills who added an event from the audit log, never from the earliest tracker', () => {
  const sqlite = new DatabaseSync(':memory:');
  const upTo = MIGRATIONS.indexOf('0022_public_events.sql');
  assert.ok(upTo > 0);
  for (const migration of MIGRATIONS.slice(0, upTo)) sqlite.exec(readFileSync(new URL('../migrations/' + migration, import.meta.url), 'utf8'));
  sqlite.exec('PRAGMA foreign_keys = OFF');
  const uid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
  sqlite.exec(`INSERT INTO users(id, email) VALUES ('${uid(1)}', 'a@x.test'), ('${uid(2)}', 'b@x.test'), ('${uid(3)}', 'admin@x.test')`);
  const event = (id: string, actor: string) => {
    sqlite.exec("UPDATE audit_context SET actor = '" + actor + "' WHERE id = 1");
    sqlite.exec(`INSERT INTO events(id, canonical_url, title, venue, starts_at, time_zone, collection_cutoff_at, active, created_at, updated_at) VALUES ('${id}', 'https://x.test/${id}', 'T', 'V', '2099-01-01T00:00:00Z', 'UTC', '2099-01-02T00:00:00Z', 1, 'n', 'n')`);
  };
  event('by-user', `user:${uid(1)}`);
  event('by-agent', `agent:tok (user:${uid(2)})`);
  event('by-viewing', `user:${uid(3)} (impersonating user:${uid(1)})`);
  event('by-unknown', 'unattributed');
  event('by-gone', 'user:00000000-0000-4000-8000-000000000099');
  event('no-audit', 'unattributed');
  sqlite.exec("DELETE FROM user_events");
  sqlite.exec(`INSERT INTO user_events(user_id, event_id, created_at) VALUES ('${uid(2)}', 'no-audit', '2000-01-01')`);
  sqlite.exec("UPDATE audit_context SET actor = 'unattributed' WHERE id = 1");
  sqlite.exec(readFileSync(new URL('../migrations/0022_public_events.sql', import.meta.url), 'utf8'));
  const by = (id: string) => (sqlite.prepare('SELECT added_by AS s FROM events WHERE id = ?').get(id) as { s: string | null }).s;
  assert.equal(by('by-user'), uid(1));
  assert.equal(by('by-agent'), uid(2));
  assert.equal(by('by-viewing'), uid(1), 'the person who was viewed, not the admin');
  assert.equal(by('by-unknown'), null);
  assert.equal(by('by-gone'), null, 'an adder who no longer exists');
  assert.equal(by('no-audit'), null, 'the earliest tracker is not a guess we make');
  const logged = sqlite.prepare("SELECT COUNT(*) n FROM audit_log WHERE table_name = 'events' AND op = 'update' AND actor = 'migration:0022_public_events'").get() as { n: number };
  assert.equal(logged.n, 3, 'the backfill is in the audit log under the migration');
  assert.equal((sqlite.prepare('SELECT actor FROM audit_context WHERE id = 1').get() as { actor: string }).actor, 'unattributed');
});

import worker from '../src/index.ts';
import type { Env } from '../src/platform.ts';

async function sharing(extra: Record<string, unknown> = {}) {
  const shell = '<!doctype html><html><head><title>Tape</title><meta property="og:title" content="Tape"/><meta property="og:description" content="Generic"/><meta name="twitter:title" content="Tape"/><meta property="og:image" content="https://tape.example/og.png"/></head><body><div id="root"></div></body></html>';
  const s = setup();
  const cookie = await s.signIn('alice@example.test');
  Object.assign(s.env, { SIGNUPS: 'open', ASSETS: { fetch: async () => new Response(shell, { headers: { 'content-type': 'text/html' } }) }, ...extra });
  s.event('one');
  s.sqlite.exec("INSERT INTO users(id, email, first_name, name) VALUES ('p1', 'private@example.test', 'Priv', 'Priv')");
  s.watch('p1', 'one');
  s.sqlite.prepare("INSERT INTO snapshots(observation_id, run_id, event_id, observed_at, status, currency, price_basis, buy_price_cents, sell_price_cents, ask_state, bid_state, ask_rows_seen, bid_rows_seen, payload_hash, created_at, source) VALUES ('o1', 'r1', 'one', '2099-01-01T00:00:00Z', 'complete', 'USD', 'x', 1000, 2000, 'complete', 'complete', 2, 1, 'h', 'x', 'collector')").run();
  const add = s.sqlite.prepare("INSERT INTO quote_rows(observation_id, side, rank, ticket_type, price_cents, quantity_min, quantity_max, status) VALUES ('o1', ?, ?, 'GA', ?, 1, 2, 'available')");
  add.run('ask', 1, 8100); add.run('ask', 2, 9500); add.run('bid', 1, 7000);
  const anon = (path: string, init: RequestInit = {}) => worker.fetch(new Request('https://tape.example' + path, { ...init, headers: { 'cf-connecting-ip': '203.0.113.7', ...(init.headers || {}) } }), s.env as unknown as Env);
  return { ...s, anon, cookie };
}

test('anyone can open a small preview of an event with no account, and it holds only facts, a count, the best ask and bid and a relative shape', async () => {
  const s = await sharing();
  const response = await s.anon('/api/public/events/one');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control') ?? '', /public, max-age=300/);
  const body = await response.json() as Record<string, unknown>;
  assert.deepEqual(Object.keys(body).sort(), ['asOf', 'bestAskCents', 'bestBidCents', 'city', 'ended', 'id', 'shape', 'signupsOpen', 'startsAt', 'timeZone', 'title', 'trackerCount', 'venue']);
  assert.equal(body.bestAskCents, 8100);
  assert.equal(body.bestBidCents, 7000);
  assert.equal(body.trackerCount, 1);
  assert.equal(body.signupsOpen, true);
  const text = JSON.stringify(body);
  assert.ok(!text.includes('private@example.test') && !text.includes('Priv') && !text.includes('9500'), 'no names, emails or other prices');
  // Another ticket type with a higher bid must not be quoted against the headline type's ask.
  s.sqlite.prepare("INSERT INTO quote_rows(observation_id, side, rank, ticket_type, price_cents, quantity_min, quantity_max, status) VALUES ('o1', 'bid', 3, 'VIP', 20000, 1, 2, 'available'), ('o1', 'ask', 3, 'VIP', 25000, 1, 2, 'available')").run();
  const mixed = await (await s.anon('/api/public/events/one')).json() as Record<string, unknown>;
  assert.deepEqual([mixed.bestAskCents, mixed.bestBidCents], [8100, 7000], 'the ask and the bid come from the same, cheapest ticket type');
  assert.equal((await s.anon('/api/public/events/missing')).status, 404);
  assert.equal((await s.anon('/api/public/events/one', { method: 'POST' })).status, 405);
  assert.equal((await s.anon('/api/events?scope=all')).status, 403, 'the rest of the API still needs an account');
  s.sqlite.close();
});

test('the preview carries the relative shape of recent prices, never a price or a time', async () => {
  const s = await sharing();
  assert.equal(((await (await s.anon('/api/public/events/one')).json()) as { shape: unknown }).shape, null, 'one snapshot is too little');
  const addSnapshot = s.sqlite.prepare("INSERT INTO snapshots(observation_id, run_id, event_id, observed_at, status, currency, price_basis, buy_price_cents, sell_price_cents, ask_state, bid_state, ask_rows_seen, bid_rows_seen, payload_hash, created_at, source) VALUES (?, 'r1', 'one', ?, ?, 'USD', 'x', 1, 1, 'complete', 'complete', 1, 1, 'h', 'x', ?)");
  const addRow = s.sqlite.prepare("INSERT INTO quote_rows(observation_id, side, rank, ticket_type, price_cents, quantity_min, quantity_max, status) VALUES (?, ?, 1, ?, ?, 1, 2, 'available')");
  const addRow2 = s.sqlite.prepare("INSERT INTO quote_rows(observation_id, side, rank, ticket_type, price_cents, quantity_min, quantity_max, status) VALUES (?, ?, 2, ?, ?, 1, 2, 'available')");
  // Ask and bid prices (cents), oldest first. The final one is the existing snapshot o1 (8100 and 7000, at 2099-01-01).
  const history = [[12345, 9876], [11111, 8765], [10234, 8123], [9321, 7777], [8765, 7211], [8100, 7000]];
  history.slice(0, -1).forEach(([ask, bid], i) => {
    const id = 'h' + i, at = new Date(Date.parse('2099-01-01T00:00:00Z') - (history.length - 1 - i) * 3 * 86400000).toISOString();
    addSnapshot.run(id, at, 'complete', 'collector'); addRow.run(id, 'ask', 'GA', ask); addRow.run(id, 'bid', 'GA', bid);
    addRow2.run(id, 'ask', 'VIP', 99999);
  });
  // Snapshots that must not count: partial, a manual source, and one older than 30 days with an extreme price.
  addSnapshot.run('p1', '2098-12-30T00:00:00Z', 'partial', 'collector'); addRow.run('p1', 'ask', 'GA', 777777);
  addSnapshot.run('m1', '2098-12-30T00:00:00Z', 'complete', 'manual'); addRow.run('m1', 'ask', 'GA', 666666);
  addSnapshot.run('old', '2098-10-01T00:00:00Z', 'complete', 'collector'); addRow.run('old', 'ask', 'GA', 555555);
  const response = await s.anon('/api/public/events/one');
  const text = await response.text();
  const body = JSON.parse(text) as { shape: { ask: number[]; bid: number[] } };
  assert.equal(body.shape.ask.length, 24);
  assert.equal(body.shape.bid.length, 24);
  const all = [...body.shape.ask, ...body.shape.bid];
  assert.ok(all.every((v) => v >= 0 && v <= 1 && v === Math.round(v * 100) / 100));
  assert.equal(Math.max(...all), 1, 'one scale for both lines: the highest point is 1');
  assert.equal(Math.min(...all), 0, 'and the lowest is 0');
  assert.equal(body.shape.ask[0], 1, 'the oldest ask is the highest');
  assert.equal(body.shape.bid[23], 0, 'the latest bid is the lowest');
  assert.deepEqual(Object.keys(body.shape).sort(), ['ask', 'bid']);
  for (const secret of ['12345', '9876', '8765', '8123', '7777', '7211', '99999', '777777', '666666', '555555', '2098', '"h0"', 'o1', 'GA', 'VIP']) assert.ok(!text.replace(/"id":"one"/, '').includes(secret), 'the response does not hold ' + secret);
  assert.ok(!/\d{4}-\d{2}-\d{2}T/.test(text.replace(/"(startsAt|asOf)":"[^"]*"/g, '')), 'no time beyond the two the page already shows');
  s.sqlite.close();
});

test('flat history, and an event with no bids, give no shape or one line', async () => {
  const s = await sharing();
  const add = (id: string, at: string, ask: number, bid: number | null) => {
    s.sqlite.prepare("INSERT INTO snapshots(observation_id, run_id, event_id, observed_at, status, currency, price_basis, buy_price_cents, sell_price_cents, ask_state, bid_state, ask_rows_seen, bid_rows_seen, payload_hash, created_at, source) VALUES (?, 'r1', 'one', ?, 'complete', 'USD', 'x', 1, 1, 'complete', 'complete', 1, 1, 'h', 'x', 'collector')").run(id, at);
    s.sqlite.prepare("INSERT INTO quote_rows(observation_id, side, rank, ticket_type, price_cents, quantity_min, quantity_max, status) VALUES (?, 'ask', 1, 'GA', ?, 1, 2, 'available')").run(id, ask);
    if (bid !== null) s.sqlite.prepare("INSERT INTO quote_rows(observation_id, side, rank, ticket_type, price_cents, quantity_min, quantity_max, status) VALUES (?, 'bid', 1, 'GA', ?, 1, 2, 'available')").run(id, bid);
  };
  for (let i = 0; i < 4; i++) add('f' + i, `2098-12-${20 + i}T00:00:00Z`, 7000, 7000);
  s.sqlite.prepare("UPDATE quote_rows SET price_cents = 7000 WHERE observation_id = 'o1'").run();
  const shapeOf = async () => ((await (await s.anon('/api/public/events/one')).json()) as { shape: { ask: number[] | null; bid: number[] | null } | null }).shape;
  assert.equal(await shapeOf(), null, 'every price the same');
  s.sqlite.prepare("DELETE FROM quote_rows WHERE observation_id = 'o1' AND side = 'bid'").run();
  s.sqlite.prepare("DELETE FROM quote_rows WHERE side = 'bid'").run();
  s.sqlite.prepare("UPDATE quote_rows SET price_cents = 8100 + rowid * 100 WHERE side = 'ask'").run();
  const noBids = await shapeOf();
  assert.equal(noBids?.bid, null);
  assert.equal(noBids?.ask?.length, 24);
  assert.equal((await s.anon('/api/public/events/missing')).status, 404, 'an unknown id still gets the generic answer');
  s.sqlite.close();
});

test('a share reference is issued only to the signed-in viewer for an event they currently track', async () => {
  const s = await sharing();
  const untracked = await s.api(s.cookie, '/api/events/one/share-ref?user_id=p1');
  assert.equal(untracked.status, 200);
  assert.deepEqual(await untracked.json(), { ref: null }, 'a query cannot choose another user');
  s.name('alice@example.test', 'Alex', 'Chen');
  s.watch(s.id('alice@example.test'), 'one');
  const response = await s.api(s.cookie, '/api/events/one/share-ref');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  const body = await response.json() as { ref: string | null };
  assert.ok(body.ref);
  assert.match(body.ref, /^[0-9a-f]{32}$/, 'the reference carries 128 bits as URL-safe hex');
  assert.ok(!body.ref.includes('alice@example.test') && !body.ref.includes(s.id('alice@example.test')) && !body.ref.includes('Alex'));
  const publicResponse = await s.anon('/api/public/events/one?ref=' + body.ref);
  assert.equal(publicResponse.status, 200);
  assert.match(publicResponse.headers.get('cache-control') ?? '', /no-store/);
  const preview = await publicResponse.json() as Record<string, unknown>;
  assert.equal(preview.trackerCount, 2);
  assert.deepEqual(preview.sharedBy, { firstName: 'Alex' });
  assert.ok(!JSON.stringify(preview).includes('alice@example.test') && !JSON.stringify(preview).includes(s.id('alice@example.test')) && !JSON.stringify(preview).includes('Alex Chen'));
  s.sqlite.close();
});

test('the share reference is bound to its tracker and event, and the solo tracker is named without an others count', async () => {
  const s = await sharing();
  const aliceId = s.id('alice@example.test');
  s.name('alice@example.test', 'Alex', 'Chen');
  s.watch(aliceId, 'one');
  s.event('two'); s.watch(aliceId, 'two');
  const issued = await s.api(s.cookie, '/api/events/one/share-ref');
  const token = (await issued.json() as { ref: string }).ref;
  const secret = s.env.AUTH_SECRET!;
  const changedUser = await createShareRef(secret, 'fake-untracked-user', 'one');
  const changedEvent = await createShareRef(secret, aliceId, 'two');
  assert.notEqual(changedUser, token);
  assert.notEqual(changedEvent, token);

  const responseFor = async (path: string) => {
    const response = await s.anon(path);
    return { status: response.status, body: await response.text() };
  };
  const valid = await responseFor('/api/public/events/one?ref=' + token);
  const validBody = JSON.parse(valid.body) as Record<string, unknown>;
  assert.equal(valid.status, 200);
  assert.deepEqual(validBody.sharedBy, { firstName: 'Alex' });
  assert.equal(validBody.trackerCount, 2);

  const baseTwo = await responseFor('/api/public/events/two');
  for (const invalid of [token, 'bad', '0'.repeat(32), '']) {
    const result = await responseFor('/api/public/events/two?ref=' + invalid);
    assert.deepEqual(result, baseTwo, 'an invalid, malformed, or empty token has the no-token response');
  }
  const baseOne = await responseFor('/api/public/events/one');
  for (const invalid of [changedUser, changedEvent]) {
    const result = await responseFor('/api/public/events/one?ref=' + invalid);
    assert.deepEqual(result, baseOne, 'changing the user or event cannot forge a reference');
  }

  s.event('solo'); s.watch(aliceId, 'solo');
  const soloToken = (await (await s.api(s.cookie, '/api/events/solo/share-ref')).json() as { ref: string }).ref;
  const solo = await responseFor('/api/public/events/solo?ref=' + soloToken);
  const soloBody = JSON.parse(solo.body) as Record<string, unknown>;
  assert.deepEqual(soloBody.sharedBy, { firstName: 'Alex' });
  assert.equal(soloBody.trackerCount, 1);
  s.sqlite.close();
});

test('stopped, archived, hidden, and unnamed trackers resolve exactly like a preview without a reference', async () => {
  const s = await sharing();
  const aliceId = s.id('alice@example.test');
  s.name('alice@example.test', 'Alex', 'Chen');
  s.watch(aliceId, 'one');
  const token = (await (await s.api(s.cookie, '/api/events/one/share-ref')).json() as { ref: string }).ref;
  const responseFor = async (path: string) => {
    const response = await s.anon(path);
    return { status: response.status, body: await response.text() };
  };
  const assertSameAsNoRef = async () => {
    const base = await responseFor('/api/public/events/one');
    const withRef = await responseFor('/api/public/events/one?ref=' + token);
    assert.deepEqual(withRef, base);
  };

  s.sqlite.prepare('DELETE FROM user_events WHERE user_id = ? AND event_id = ?').run(aliceId, 'one');
  await assertSameAsNoRef();
  s.watch(aliceId, 'one');
  s.sqlite.prepare("UPDATE users SET archived_at = '2026-12-17T00:00:00Z' WHERE id = ?").run(aliceId);
  await assertSameAsNoRef();
  s.sqlite.prepare('UPDATE users SET archived_at = NULL WHERE id = ?').run(aliceId);
  s.sqlite.prepare('UPDATE users SET public_profile = 0 WHERE id = ?').run(aliceId);
  await assertSameAsNoRef();
  s.sqlite.prepare('UPDATE users SET public_profile = 1, first_name = NULL, last_name = NULL, name = NULL WHERE id = ?').run(aliceId);
  await assertSameAsNoRef();
  s.sqlite.close();
});

test('share names are first words, capped, never derived from email, and stay out of link-preview tags', async () => {
  const s = await sharing();
  const aliceId = s.id('alice@example.test');
  s.watch(aliceId, 'one');
  const longName = '<img>' + 'A'.repeat(60) + ' Second';
  s.sqlite.prepare('UPDATE users SET first_name = ?, name = ?, public_profile = 1 WHERE id = ?').run(longName, longName, aliceId);
  const token = (await (await s.api(s.cookie, '/api/events/one/share-ref')).json() as { ref: string }).ref;
  const response = await s.anon('/api/public/events/one?ref=' + token);
  const preview = await response.json() as { sharedBy?: { firstName: string } };
  assert.equal(preview.sharedBy?.firstName, longName.slice(0, 40));
  const page = await s.anon('/e/one?ref=' + token);
  const html = await page.text();
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
  assert.doesNotMatch(html, /<img>/);
  assert.doesNotMatch(html, /Second/);
  s.sqlite.close();
});

test('the preview is rate limited per address and can be turned off', async () => {
  const s = await sharing();
  for (let i = 0; i < 60; i++) assert.equal((await s.anon('/api/public/events/one')).status, 200);
  assert.equal((await s.anon('/api/public/events/one')).status, 429);
  const off = await sharing({ PUBLIC_PREVIEWS: 'off' });
  assert.equal((await off.anon('/api/public/events/one')).status, 404);
  assert.equal((await off.anon('/e/one')).status, 404);
  s.sqlite.close(); off.sqlite.close();
});

test('the share link shows the app with unfurl tags for a visitor, and sends a signed-in person to the event', async () => {
  const s = await sharing();
  const page = await s.anon('/e/one');
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
  const html = await page.text();
  assert.match(html, /<meta property="og:title" content="Event one on Tape">/);
  assert.match(html, /1 person tracking its ticket prices/);
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.equal(html.match(/og:title/g)?.length, 1, 'the generic title is replaced, not repeated');
  assert.ok(!html.includes('Generic'));
  assert.match(html, /og:image/, 'the card image stays');
  assert.ok(!html.includes('8100') && !html.includes('$81'), 'the unfurl holds no price');
  assert.ok(!html.includes('Priv'));
  const generic = await (await s.anon('/e/missing')).text();
  assert.match(generic, /og:title" content="Tape"/, 'an unknown id gets the generic page');
  const redirect = await s.api(s.cookie, '/e/one', { redirect: 'manual' });
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(new URL(redirect.headers.get('location')!).pathname, '/events/one');
  s.sqlite.close();
});

test('an event title cannot break out of the unfurl tags', async () => {
  const s = await sharing();
  s.sqlite.prepare("UPDATE events SET title = ? WHERE id = 'one'").run('Rave $` "><script>x</script> $&');
  const html = await (await s.anon('/e/one')).text();
  assert.ok(!html.includes('<script>x</script>'));
  assert.equal(html.match(/<\/head>/g)?.length, 1);
  assert.match(html, /og:title" content="Rave \$` &quot;&gt;&lt;script&gt;x&lt;\/script&gt; \$&amp; on Tape"/);
  s.sqlite.close();
});
