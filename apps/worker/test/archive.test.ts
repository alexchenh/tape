import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import worker from '../src/index.ts';
import { archiveUser } from '../src/admin-users.ts';
import { viewerForUserId } from '../src/auth.ts';
import type { Env } from '../src/platform.ts';
import { createDb } from './support.ts';

function setup() {
  const { sqlite, db } = createDb();
  let message = '';
  const env = { DB: db, ENVIRONMENT: 'production', PUBLIC_HOSTNAME: 'tape.example', SIGNUPS: 'open', AUTH_SECRET: 'a'.repeat(64), AUTH_EMAIL_FROM: 'login@tape.example', ADMIN_EMAILS: 'boss@example.test', AUTH_EMAIL: { async send(email: { text: string }) { message = email.text; } } } as unknown as Env;
  const call = (path: string, init: RequestInit = {}) => worker.fetch(new Request('https://tape.example' + path, init), env);
  async function signIn(email: string) {
    const page = await call('/api/auth/signin');
    const csrfToken = (await page.text()).match(/name="csrfToken" value="([^"]+)"/)![1];
    const cookie = page.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
    message = '';
    const sent = await call('/api/auth/signin/email', { method: 'POST', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ csrfToken, email, callbackUrl: 'https://tape.example/' }) });
    const link = message.match(/https:\/\/\S+/)?.[0];
    assert.ok(link, 'a magic link was sent to ' + email);
    const kept = [cookie, ...sent.headers.getSetCookie().map((value) => value.split(';')[0])].join('; ');
    const callback = await worker.fetch(new Request(link, { headers: { cookie: kept } }), env);
    return callback.headers.getSetCookie().map((value) => value.split(';')[0]).filter((value) => value.includes('session-token=')).join('; ');
  }
  const api = (cookie: string, path: string, init: RequestInit = {}) => call(path, { ...init, headers: { cookie, origin: 'https://tape.example', ...(init.headers || {}) } });
  const userId = (email: string) => (sqlite.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: string }).id;
  const archivedAt = (email: string) => (sqlite.prepare('SELECT archived_at AS at FROM users WHERE email = ?').get(email) as { at: string | null }).at;
  const seedEvent = (id: string) => sqlite.prepare("INSERT INTO events(id, canonical_url, title, venue, starts_at, time_zone, collection_cutoff_at, active, created_at, updated_at) VALUES (?, ?, ?, 'Venue', '2099-06-01T20:00:00-04:00', 'America/New_York', '2099-06-02T03:00:00-04:00', 1, 'x', 'x')").run(id, 'https://www.crowdvolt.com/event/' + id, 'Event ' + id);
  const active = (id: string) => (sqlite.prepare('SELECT active FROM events WHERE id = ?').get(id) as { active: number }).active;
  return { sqlite, env, signIn, api, userId, archivedAt, seedEvent, active };
}

test('archiving a user signs them out and drops their events, and signing in again brings them back', async () => {
  const { sqlite, signIn, api, userId, archivedAt, seedEvent, active } = setup();
  const boss = await signIn('boss@example.test');
  const alice = await signIn('alice@example.test');
  await signIn('bob@example.test');
  seedEvent('solo'); seedEvent('shared');
  const watch = (email: string, event: string) => sqlite.prepare("INSERT INTO user_events(user_id, event_id, created_at) VALUES (?, ?, 'x')").run(userId(email), event);
  watch('alice@example.test', 'solo'); watch('alice@example.test', 'shared'); watch('bob@example.test', 'shared');
  assert.equal((await api(alice, '/api/events')).status, 200);

  assert.equal((await api(alice, `/api/admin/users/${userId('bob@example.test')}/archive`, { method: 'POST' })).status, 403, 'a member cannot archive');
  const archived = await api(boss, `/api/admin/users/${userId('alice@example.test')}/archive`, { method: 'POST' });
  assert.equal(archived.status, 200);
  assert.ok(archivedAt('alice@example.test'));
  assert.equal(active('solo'), 0, 'nobody else tracks it, so collection stops');
  assert.equal(active('shared'), 1, 'bob still tracks it');
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM user_events WHERE user_id = ?").get(userId('alice@example.test')) as { n: number }).n, 0);
  const audit = sqlite.prepare("SELECT actor, new_json FROM audit_log WHERE table_name = 'users' AND op = 'update' ORDER BY id DESC LIMIT 1").get() as { actor: string; new_json: string };
  assert.match(audit.actor, /^user:/);
  assert.ok(JSON.parse(audit.new_json).archived_at, 'the archive is in the audit log');

  assert.equal((await api(alice, '/api/events')).status, 403, 'the old session stops working');
  const again = await api(boss, `/api/admin/users/${userId('alice@example.test')}/archive`, { method: 'POST' });
  assert.deepEqual(await again.json(), { archived: true, alreadyArchived: true });
  const listed = await (await api(boss, '/api/admin/users')).json() as { users: Array<{ email: string; archivedAt: string | null; canImpersonate: boolean }> };
  const row = listed.users.find((user) => user.email === 'alice@example.test')!;
  assert.ok(row.archivedAt); assert.equal(row.canImpersonate, false);

  assert.equal((await api(alice, `/api/admin/users/${userId('alice@example.test')}/restore`, { method: 'POST' })).status, 403, 'a member cannot restore');
  assert.equal((await api(boss, '/api/admin/users/missing/restore', { method: 'POST' })).status, 404);
  const restored = await api(boss, `/api/admin/users/${userId('alice@example.test')}/restore`, { method: 'POST' });
  assert.deepEqual(await restored.json(), { restored: true, alreadyActive: false });
  assert.equal(archivedAt('alice@example.test'), null, 'an admin can restore without a sign-in');
  assert.deepEqual(await (await api(boss, `/api/admin/users/${userId('alice@example.test')}/restore`, { method: 'POST' })).json(), { restored: true, alreadyActive: true });
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM user_events WHERE user_id = ?").get(userId('alice@example.test')) as { n: number }).n, 0, 'their events do not return');
  await api(boss, `/api/admin/users/${userId('alice@example.test')}/archive`, { method: 'POST' });
  const fresh = await signIn('alice@example.test');
  assert.equal(archivedAt('alice@example.test'), null, 'signing in reactivates the user');
  const events = await (await api(fresh, '/api/events')).json() as { events: unknown[] };
  assert.deepEqual(events.events, [], 'their events do not come back');
  assert.equal(active('solo'), 0);
  sqlite.close();
});

test('an admin, yourself and an unknown user cannot be archived, and an archived user loses API access until they sign in', async () => {
  const { sqlite, env, signIn, api, userId } = setup();
  const boss = await signIn('boss@example.test');
  await signIn('alice@example.test');
  assert.equal((await api(boss, `/api/admin/users/${userId('boss@example.test')}/archive`, { method: 'POST' })).status, 409);
  assert.equal((await api(boss, '/api/admin/users/missing/archive', { method: 'POST' })).status, 404);
  env.ADMIN_EMAILS = 'boss@example.test,alice@example.test';
  assert.equal(await archiveUser(env.DB, env, userId('alice@example.test')), 'admin');
  env.ADMIN_EMAILS = 'boss@example.test';
  const request = new Request('https://tape.example/');
  assert.ok(await viewerForUserId(userId('alice@example.test'), request, env), 'a token owner who is active resolves');
  assert.equal(await archiveUser(env.DB, env, userId('alice@example.test')), 'archived');
  assert.equal(await viewerForUserId(userId('alice@example.test'), request, env), null, 'an archived token owner does not');
  sqlite.close();
});
