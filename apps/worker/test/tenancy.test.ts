import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from '../src/index.ts';
import { signupAllowed } from '../src/auth.ts';
import { consume, LIMITS, sha256Hex } from '../src/limits.ts';
import { issueLookupToken, verifyLookupToken } from '../src/lookup-token.ts';
import { loadEvents } from '../src/collector/scheduler.ts';
import type { D1Database, Env } from '../src/platform.ts';
import { MIGRATIONS } from './support.ts';

const SECRET = 's'.repeat(64);

function createDb() {
  const sqlite = new DatabaseSync(':memory:');
  for (const migration of MIGRATIONS) sqlite.exec(readFileSync(new URL('../migrations/' + migration, import.meta.url), 'utf8'));
  sqlite.exec('PRAGMA foreign_keys = OFF');
  const db = { prepare(query: string) {
    const statement = sqlite.prepare(query); let values: unknown[] = [];
    return {
      bind(...args: unknown[]) { values = args; return this; },
      async first() { return statement.get(...values as never[]) ?? null; },
      async all() { return { results: statement.all(...values as never[]) }; },
      async run() { const total = () => Number((sqlite.prepare('SELECT total_changes() AS n').get() as { n: number }).n); const before = total(); statement.run(...values as never[]); return { success: true, meta: { changes: total() - before } }; }
    };
  }, async batch(statements: Array<{ run(): Promise<unknown> }>) {
    sqlite.exec('BEGIN');
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      sqlite.exec('COMMIT');
      return results;
    } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
  }, async exec(sql: string) { sqlite.exec(sql); } } as unknown as D1Database;
  return { sqlite, db };
}

function seedEvent(sqlite: DatabaseSync, id: string) {
  sqlite.prepare("INSERT INTO events(id, canonical_url, title, venue, starts_at, time_zone, collection_cutoff_at, active, created_at, updated_at) VALUES (?, ?, ?, 'Venue', '2099-06-01T20:00:00-04:00', 'America/New_York', '2099-06-02T03:00:00-04:00', 1, 'x', 'x')").run(id, 'https://www.crowdvolt.com/event/' + id, 'Event ' + id);
  sqlite.prepare("INSERT INTO snapshots(observation_id, run_id, event_id, observed_at, status, currency, price_basis, buy_price_cents, sell_price_cents, ask_state, bid_state, ask_rows_seen, bid_rows_seen, payload_hash, created_at) VALUES (?, ?, ?, '2099-01-01T00:00:00Z', 'complete', 'USD', 'x', 1000, 2000, 'complete', 'complete', 1, 1, 'h', 'x')").run('obs-' + id, 'run-' + id, id);
  sqlite.prepare("INSERT INTO quote_rows(observation_id, side, rank, ticket_type, price_cents, quantity_min, quantity_max, status) VALUES (?, 'ask', 1, 'GA', 2000, 1, 2, 'available')").run('obs-' + id);
}
const watch = (sqlite: DatabaseSync, user: string, event: string) => sqlite.prepare("INSERT INTO user_events(user_id, event_id, created_at) VALUES (?, ?, 'x')").run('dev-' + user, event);

function setup() {
  const { sqlite, db } = createDb();
  seedEvent(sqlite, 'alpha'); seedEvent(sqlite, 'beta');
  watch(sqlite, 'alice', 'alpha'); watch(sqlite, 'bob', 'beta');
  const env = { DB: db, ENVIRONMENT: 'development', AUTH_SECRET: SECRET, KERNEL_API_KEY: 'k' } as unknown as Env;
  const as = (who: string) => async (path: string, init: RequestInit = {}) => worker.fetch(new Request('http://localhost' + path, { ...init, headers: { 'x-crowdvolt-dev-auth': who, origin: 'http://localhost', ...(init.headers || {}) } }), env);
  return { sqlite, db, env, alice: as('member:alice'), bob: as('member:bob'), admin: as('1') };
}

test('the events list is your own by default and everyone’s with scope=all; the overview is always your own, admins included', async () => {
  const { sqlite, alice, bob, admin } = setup();
  const ids = async (who: typeof alice, query = '') => ((await (await who('/api/events' + query)).json()) as { events: Array<{ id: string }> }).events.map((e) => e.id);
  assert.deepEqual(await ids(alice), ['alpha']);
  assert.deepEqual(await ids(bob), ['beta']);
  assert.deepEqual(await ids(admin), [], 'an admin tracks nothing, so their own list is empty');
  for (const who of [alice, bob, admin]) assert.deepEqual((await ids(who, '?scope=all')).filter((id) => id === 'alpha' || id === 'beta').sort(), ['alpha', 'beta'], 'seeded events nobody tracks are listed too');
  const overview = async (who: typeof alice) => ((await (await who('/api/overview')).json()) as { events: Array<{ id: string }> }).events.map((e) => e.id);
  assert.deepEqual(await overview(alice), ['alpha']);
  assert.deepEqual(await overview(bob), ['beta']);
  assert.deepEqual(await overview(admin), []);
  const all = ((await (await alice('/api/events?scope=all')).json()) as { events: Array<{ id: string; tracking: boolean }> }).events.filter((e) => e.id === 'alpha' || e.id === 'beta');
  assert.deepEqual(all.map((e) => [e.id, e.tracking]), [['alpha', true], ['beta', false]]);
  sqlite.close();
});

test('only an admin is told the emails of who tracks an event', async () => {
  const { sqlite, alice, admin } = setup();
  sqlite.exec("INSERT INTO users(id, email) VALUES ('dev-alice', 'alice@example.test'), ('dev-bob', 'bob@example.test')");
  sqlite.prepare("INSERT INTO user_events(user_id, event_id, created_at) VALUES ('dev-bob', 'alpha', 'y')").run();
  type Row = { id: string; trackedBy?: string[] };
  const byId = new Map((((await (await admin('/api/events?scope=all')).json()) as { events: Row[] }).events).map((event) => [event.id, event]));
  assert.deepEqual(byId.get('alpha')?.trackedBy, ['alice@example.test', 'bob@example.test'], 'trackers, first one first');
  assert.deepEqual(byId.get('beta')?.trackedBy, ['bob@example.test']);
  const text = await (await alice('/api/events?scope=all')).text();
  assert.ok(!text.includes('trackedBy') && !text.includes('@example.test'), 'a member never gets another person’s email');
  sqlite.close();
});

test('anyone signed in can read any event, but changing one needs tracking it', async () => {
  const { sqlite, alice, admin } = setup();
  for (const path of ['/api/events/beta/history', '/api/events/beta/order-book/latest', '/api/events/beta/order-book/obs-beta', '/api/events/beta/schedule']) assert.equal((await alice(path)).status, 200, path);
  const post = (body: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await alice('/api/events/beta/refresh', { method: 'POST' })).status, 409);
  assert.deepEqual(await (await alice('/api/events/beta/schedule', post({ cadence: [null, null, null, null, null, null] }))).json(), { error: 'admin_required' }, 'members never change a schedule');
  assert.deepEqual(await (await alice('/api/events/alpha/schedule', post({ cadence: [null, null, null, null, null, null] }))).json(), { error: 'admin_required' }, 'not even on their own event');
  assert.deepEqual(await (await admin('/api/events/beta/schedule', post({ cadence: [null, null, null, null, null, null] }))).json(), { error: 'not_tracking' }, 'an admin needs to track the event to set their own pick');
  assert.equal((await alice('/api/events/beta/tracking', { method: 'DELETE' })).status, 404, 'you cannot stop tracking what you do not track');
  assert.equal((await admin('/api/events/beta/schedule', post({ paused: true }))).status, 200, 'an admin may pause any event');
  assert.equal((await alice('/api/events/missing/history')).status, 404);
  sqlite.close();
});

test('only admins can change collection, schedules or the CrowdVolt connection', async () => {
  const { sqlite, alice, admin } = setup();
  const post = (body: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await alice('/api/collector-state', post({ paused: true, reason: 'x' }))).status, 403);
  assert.equal((await alice('/api/events/alpha/schedule', post({ paused: true }))).status, 403);
  assert.equal((await alice('/api/account/connection')).status, 403);
  assert.equal((await alice('/api/account/connection/start', { method: 'POST' })).status, 403);
  assert.equal((await alice('/api/account/connection/check', { method: 'POST' })).status, 403);
  assert.equal((await alice('/api/coverage')).status, 403);
  assert.equal((await admin('/api/collector-state', post({ paused: true, reason: 'x' }))).status, 200);
  assert.equal((await admin('/api/events/alpha/schedule', post({ paused: true }))).status, 200);
  const status = await (await alice('/api/collector-status')).json() as Record<string, unknown>;
  assert.deepEqual(Object.keys(status).sort(), ['collector', 'enabled', 'mine']);
  assert.ok('quarantinedRuns' in (await (await admin('/api/collector-status')).json() as object));
  sqlite.close();
});

test('stopping tracking only removes the event from that member', async () => {
  const { sqlite, alice, bob } = setup();
  sqlite.prepare("INSERT INTO user_events(user_id, event_id, created_at) VALUES ('dev-bob', 'alpha', 'x')").run();
  assert.equal((await alice('/api/events/alpha/tracking', { method: 'DELETE' })).status, 200);
  assert.equal(((await (await alice('/api/events?scope=all')).json()) as { events: Array<{ id: string; tracking: boolean }> }).events.find((e) => e.id === 'alpha')!.tracking, false);
  assert.equal((await bob('/api/events/alpha/history')).status, 200);
  assert.equal((await alice('/api/events/alpha/tracking', { method: 'DELETE' })).status, 404);
  assert.equal((sqlite.prepare("SELECT active FROM events WHERE id = 'alpha'").get() as { active: number }).active, 1, 'still tracked by bob');
  assert.equal((await bob('/api/events/alpha/tracking', { method: 'DELETE' })).status, 200);
  assert.equal((sqlite.prepare("SELECT active FROM events WHERE id = 'alpha'").get() as { active: number }).active, 0, 'the last watcher leaving frees the event slot');
  assert.equal((await alice('/api/events/alpha/history')).status, 200, 'its history stays readable');
  assert.ok(((await (await alice('/api/events?scope=all')).json()) as { events: Array<{ id: string; active: boolean }> }).events.some((e) => e.id === 'alpha' && !e.active), 'and it stays on the list, not tracked now');
  sqlite.close();
});

test('adding an event someone already tracks joins it without a browser, and a member can track any number of events', async () => {
  const { sqlite, alice } = setup();
  const lookup = (url: string) => alice('/api/events/lookup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url }) });
  const joined = await lookup('https://www.crowdvolt.com/event/beta');
  assert.equal(joined.status, 200);
  assert.deepEqual(await joined.json(), { joined: true, eventId: 'beta' });
  assert.equal((await alice('/api/events/beta/history')).status, 200);
  assert.equal((await lookup('https://www.crowdvolt.com/event/beta')).status, 409);
  const many = 12;
  for (let i = 0; i < many; i++) seedEvent(sqlite, 'extra' + i);
  for (let i = 0; i < many; i++) assert.equal((await lookup('https://www.crowdvolt.com/event/extra' + i)).status, 200, 'no per-member cap');
  assert.equal((sqlite.prepare("SELECT COUNT(*) n FROM user_events WHERE user_id = 'dev-alice'").get() as { n: number }).n, many + 2, 'alpha, beta and the extras');
  sqlite.close();
});

test('a member can only create an event from details the server read for them', async () => {
  const { sqlite, alice, bob, admin } = setup();
  const details = { url: 'https://www.crowdvolt.com/event/fresh', title: 'Fresh', venue: 'Hall', startsAtLocal: '2099-09-18T20:00', timeZone: 'America/New_York' };
  const create = (who: typeof alice, body: unknown) => who('/api/events', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await create(alice, details)).status, 400);
  const token = await issueLookupToken(SECRET, details, 'dev-alice');
  assert.equal((await create(alice, { ...details, title: 'Invented', lookupToken: token })).status, 400);
  assert.equal((await create(bob, { ...details, lookupToken: token })).status, 400);
  assert.equal((await create(alice, { ...details, lookupToken: await issueLookupToken(SECRET, details, 'dev-alice', Date.now() - 3600e3) })).status, 400);
  const ok = await create(alice, { ...details, lookupToken: token });
  assert.equal(ok.status, 201);
  assert.equal((await alice('/api/events/fresh/history')).status, 200);
  assert.equal((await bob('/api/events/fresh/history')).status, 200, 'anyone can read it');
  assert.equal((sqlite.prepare("SELECT added_by FROM events WHERE id = 'fresh'").get() as { added_by: string }).added_by, 'dev-alice', 'and it records who added it');
  assert.equal((await create(admin, { ...details, url: 'https://www.crowdvolt.com/event/manual' })).status, 201);
  assert.equal(await verifyLookupToken(SECRET, token, details, 'dev-alice'), true);
  assert.equal(await verifyLookupToken('other'.repeat(13), token, details, 'dev-alice'), false);
  sqlite.close();
});

test('the collector only runs events somebody tracks', async () => {
  const { sqlite, db } = setup();
  seedEvent(sqlite, 'orphan');
  assert.deepEqual((await loadEvents(db, { trackedOnly: true })).map((e) => e.id).sort(), ['alpha', 'beta']);
  assert.equal((await loadEvents(db)).length, 3);
  sqlite.close();
});

test('rate limits count per key and reset after the window', async () => {
  const { sqlite, db } = createDb();
  const limit = { limit: 2, windowSeconds: 60 };
  assert.equal(await consume(db, 'k', limit, 0), true);
  assert.equal(await consume(db, 'k', limit, 1000), true);
  assert.equal(await consume(db, 'k', limit, 2000), false);
  assert.equal(await consume(db, 'other', limit, 2000), true);
  assert.equal(await consume(db, 'k', limit, 61_000), true);
  assert.ok(LIMITS.signinGlobal.limit * 24 <= 1000);
  sqlite.close();
});

test('who may hold a session: admins always, others only while sign-up is open and not blocked', async () => {
  const { sqlite, db } = createDb();
  sqlite.prepare("INSERT INTO blocked_emails(email, reason, created_at) VALUES ('bad@example.com', 'abuse', 'x')").run();
  const env = (extra: Partial<Env>) => ({ DB: db, ADMIN_EMAILS: 'Boss@Example.com', ...extra }) as Env;
  assert.equal(await signupAllowed('boss@example.com', env({})), true);
  assert.equal(await signupAllowed('new@example.com', env({ SIGNUPS: 'open' })), true);
  assert.equal(await signupAllowed('new@example.com', env({})), false);
  assert.equal(await signupAllowed('new@example.com', env({ SIGNUPS: 'closed' })), false);
  assert.equal(await signupAllowed('BAD@example.com', env({ SIGNUPS: 'open' })), false);
  assert.equal(await signupAllowed('not-an-email', env({ SIGNUPS: 'open' })), false);
  assert.equal(await signupAllowed('a@b.co' + 'm'.repeat(260), env({ SIGNUPS: 'open' })), false);
  sqlite.close();
});

test('open sign-up: a new address gets a link and becomes a member, and sign-in is throttled', async () => {
  const { sqlite, db } = createDb();
  seedEvent(sqlite, 'alpha');
  let message = '';
  const env = { DB: db, ENVIRONMENT: 'production', PUBLIC_HOSTNAME: 'tape.example', AUTH_SECRET: SECRET, AUTH_EMAIL_FROM: 'login@tape.example', ADMIN_EMAILS: 'boss@example.com', SIGNUPS: 'open', AUTH_EMAIL: { async send(email: { text: string }) { message = email.text; } } } as unknown as Env;
  const call = (path: string, init?: RequestInit) => worker.fetch(new Request('https://tape.example' + path, init), env);
  const page = await call('/api/auth/signin');
  const markup = await page.text();
  const csrf = markup.match(/name="csrfToken" value="([^"]+)"/)?.[1] ?? (await (await call('/api/auth/csrf', { headers: { cookie: page.headers.getSetCookie().map((v) => v.split(';')[0]).join('; ') } })).json() as { csrfToken: string }).csrfToken;
  const cookie = page.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
  const submit = (email: string) => call('/api/auth/signin/email', { method: 'POST', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': '203.0.113.9' }, body: new URLSearchParams({ csrfToken: csrf, email, callbackUrl: 'https://tape.example/' }) });
  await submit('Newcomer@Example.com');
  const link = message.match(/https:\/\/\S+/)?.[0];
  assert.ok(link, 'an address that was never on a list still receives a sign-in link');
  const callback = await worker.fetch(new Request(link, { headers: { cookie } }), env);
  const session = callback.headers.getSetCookie().map((value) => value.split(';')[0]).filter((value) => value.includes('session-token=')).join('; ');
  assert.ok(session);
  const me = await (await call('/api/me', { headers: { cookie: session } })).json() as { email: string; role: string };
  assert.deepEqual(me, { email: 'newcomer@example.com', role: 'member', firstName: null, lastName: null, avatarUrl: null, needsName: true, profileChoice: 'shown' });
  assert.deepEqual(((await (await call('/api/events', { headers: { cookie: session } })).json()) as { events: unknown[] }).events, [], 'a new member starts with no events');
  assert.equal((await call('/api/events/alpha/history', { headers: { cookie: session } })).status, 200, 'anyone signed in can read an event');
  assert.equal((await call('/api/collector-state', { method: 'POST', headers: { cookie: session, origin: 'https://tape.example' }, body: '{"paused":true,"reason":"x"}' })).status, 403);

  // Blocking an address ends its session immediately.
  sqlite.prepare("INSERT INTO blocked_emails(email, created_at) VALUES ('newcomer@example.com', 'x')").run();
  assert.equal((await call('/api/me', { headers: { cookie: session } })).status, 403);
  // Closing sign-up stops new addresses too.
  message = '';
  await submit('late@example.com'); const sent = message;
  env.SIGNUPS = 'closed'; message = '';
  await submit('later@example.com');
  assert.ok(sent && message === '', 'no link is sent once sign-up is closed');

  // The same address is limited to a handful of emails an hour, and the response never says whether the address exists.
  env.SIGNUPS = 'open';
  let sentCount = 0;
  (env as unknown as { AUTH_EMAIL: { send(email: { html?: string }): Promise<void> } }).AUTH_EMAIL.send = async (email) => { sentCount++; assert.ok(email.html?.includes('Sign in'), 'sends an HTML version too'); };
  for (let i = 0; i < LIMITS.signinPerEmail.limit + 3; i++) await submit('spam@example.com');
  assert.equal(sentCount, LIMITS.signinPerEmail.limit);
  assert.ok(sqlite.prepare("SELECT 1 FROM rate_limits WHERE key = 'signin:global'").get(), 'sent mail is counted overall');

  // Forged posts (bad CSRF) never spend the per-address or overall budgets, so they cannot lock real people out.
  const before = (sqlite.prepare("SELECT count FROM rate_limits WHERE key = 'signin:global'").get() as { count: number }).count;
  for (let i = 0; i < 30; i++) await call('/api/auth/signin/email', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': '198.51.100.' + i }, body: new URLSearchParams({ csrfToken: 'forged', email: 'victim@example.com' }) });
  assert.equal((sqlite.prepare("SELECT count FROM rate_limits WHERE key = 'signin:global'").get() as { count: number }).count, before);
  assert.equal(sqlite.prepare('SELECT 1 FROM rate_limits WHERE key = ?').get('signin:email:' + await sha256Hex('victim@example.com')), undefined);

  // Admins are exempt from the per-address and overall budgets.
  sentCount = 0;
  for (let i = 0; i < LIMITS.signinPerEmail.limit + 2; i++) await submit('boss@example.com');
  assert.equal(sentCount, LIMITS.signinPerEmail.limit + 2);
  sqlite.close();
});

test('a member pauses only their own events: shared events keep collecting, others stop', async () => {
  const { sqlite, db, alice } = setup();
  const user = sqlite.prepare("INSERT INTO users(id, email) VALUES (?, ?)");
  user.run('dev-alice', 'alice@example.com'); user.run('dev-bob', 'bob@example.com');
  watch(sqlite, 'bob', 'alpha');
  const ids = async () => (await loadEvents(db, { trackedOnly: true })).map((e) => e.id).sort();
  assert.deepEqual(await ids(), ['alpha', 'beta']);
  const post = (paused: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(paused) });
  assert.equal((await alice('/api/me/collection', post({ paused: true }))).status, 200);
  assert.deepEqual(await ids(), ['alpha', 'beta'], 'bob still tracks alpha, so it keeps collecting');
  sqlite.prepare("UPDATE users SET collection_paused = 1 WHERE id = 'dev-bob'").run();
  assert.deepEqual(await ids(), [], 'every watcher paused');
  assert.equal((await alice('/api/me/collection', post({ paused: false }))).status, 200);
  assert.deepEqual(await ids(), ['alpha'], 'alice resumed; beta belongs to the paused bob only');
  const status = await (await alice('/api/collector-status')).json() as { mine: { paused: boolean } };
  assert.equal(status.mine.paused, false);
  for (const bad of [{ paused: 'yes' }, {}, { paused: true, extra: 1 }]) assert.equal((await alice('/api/me/collection', post(bad))).status, 400);
  sqlite.close();
});

test('an admin deleting an event leaves only their own list, like a member', async () => {
  const { sqlite, db, alice, admin } = setup();
  sqlite.prepare("INSERT INTO user_events(user_id, event_id, created_at) VALUES ('dev-agent', 'alpha', 'x')").run();
  const active = () => (sqlite.prepare("SELECT active FROM events WHERE id = 'alpha'").get() as { active: number }).active;
  const watchers = () => (sqlite.prepare("SELECT user_id FROM user_events WHERE event_id = 'alpha' ORDER BY user_id").all() as { user_id: string }[]).map((row) => row.user_id);
  assert.deepEqual(watchers(), ['dev-agent', 'dev-alice']);
  assert.equal((await admin('/api/events/alpha/tracking', { method: 'DELETE' })).status, 200);
  assert.deepEqual(watchers(), ['dev-alice'], 'only the admin was removed');
  assert.equal(active(), 1, 'alice still tracks it, so it stays active and keeps collecting');
  assert.ok((await loadEvents(db, { trackedOnly: true })).some((e) => e.id === 'alpha'));
  assert.equal((await alice('/api/events/alpha/history')).status, 200);
  assert.equal((await admin('/api/events/alpha/tracking', { method: 'DELETE' })).status, 404, 'nothing left on the admin list to remove');
  assert.equal((await admin('/api/events/beta/tracking', { method: 'DELETE' })).status, 404, 'an event the admin only sees, not tracks, is not theirs to delete');
  assert.equal((sqlite.prepare("SELECT active FROM events WHERE id = 'beta'").get() as { active: number }).active, 1);
  sqlite.close();
});

