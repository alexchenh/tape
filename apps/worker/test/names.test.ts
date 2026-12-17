import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { parseProfile } from '../src/profile.ts';
import { createAuthHarness, MIGRATIONS } from './support.ts';

const setup = () => createAuthHarness();

test('names are a required first name and an optional last name, trimmed and bounded', () => {
  assert.deepEqual(parseProfile({ firstName: '  Ada ', lastName: ' Lovelace  ' }), { ok: true, profile: { firstName: 'Ada', lastName: 'Lovelace' } });
  assert.deepEqual(parseProfile({ firstName: 'Ada' }), { ok: true, profile: { firstName: 'Ada', lastName: null } });
  assert.deepEqual(parseProfile({ firstName: 'Ada', lastName: '   ' }), { ok: true, profile: { firstName: 'Ada', lastName: null } });
  assert.deepEqual(parseProfile({ firstName: 'Mary   Jane' }), { ok: true, profile: { firstName: 'Mary Jane', lastName: null } });
  for (const bad of [{}, { firstName: '' }, { firstName: '   ' }, { lastName: 'Lovelace' }, { firstName: 5 }, { firstName: 'A'.repeat(61) }, { firstName: 'Ada', lastName: 'L'.repeat(61) }, { firstName: 'Ada\u0000' }, { firstName: 'Ada', extra: 1 }, [], null, 'Ada']) {
    assert.equal(parseProfile(bad).ok, false, JSON.stringify(bad));
  }
});

test('a new sign-up must give a first name before anything else, and saving it ends the prompt', async () => {
  const { sqlite, signIn, api } = setup();
  const cookie = await signIn('newbie@example.test');
  const me = async () => (await (await api(cookie, '/api/me')).json()) as { needsName: boolean; firstName: string | null; lastName: string | null };
  assert.deepEqual(await me(), { email: 'newbie@example.test', role: 'member', needsName: true, firstName: null, lastName: null, avatarUrl: null, profileChoice: 'shown' });

  const post = (body: unknown) => api(cookie, '/api/me/profile', { method: 'POST', body: JSON.stringify(body) });
  assert.equal((await post({ firstName: '' })).status, 400);
  assert.equal((await post({ lastName: 'Only' })).status, 400);
  assert.equal((await me()).needsName, true, 'a rejected name does not clear the prompt');

  assert.equal((await post({ firstName: ' Sam ', lastName: '' })).status, 200);
  assert.deepEqual(await me(), { email: 'newbie@example.test', role: 'member', needsName: false, firstName: 'Sam', lastName: null, avatarUrl: null, profileChoice: 'shown' });
  assert.equal((sqlite.prepare("SELECT name FROM users WHERE email = 'newbie@example.test'").get() as { name: string }).name, 'Sam', 'the display name follows');

  assert.equal((await post({ firstName: 'Sam', lastName: 'Rivera' })).status, 200, 'it can be changed later');
  assert.equal((sqlite.prepare("SELECT name FROM users WHERE email = 'newbie@example.test'").get() as { name: string }).name, 'Sam Rivera');

  // Signing in again does not ask again.
  const again = await signIn('newbie@example.test');
  assert.equal(((await (await api(again, '/api/me')).json()) as { needsName: boolean }).needsName, false);
});

test('people who existed before the names change are not prompted, and an admin viewing as a new user is not either', async () => {
  const { sqlite, signIn, api } = setup();
  const old = await signIn('old@example.test');
  sqlite.prepare("UPDATE users SET name_required = 0 WHERE email = 'old@example.test'").run();
  assert.equal(((await (await api(old, '/api/me')).json()) as { needsName: boolean }).needsName, false);

  const boss = await signIn('boss@example.test');
  await signIn('fresh@example.test');
  const freshId = (sqlite.prepare("SELECT id FROM users WHERE email = 'fresh@example.test'").get() as { id: string }).id;
  const started = await api(boss, '/api/admin/impersonation', { method: 'POST', body: JSON.stringify({ userId: freshId }) });
  assert.equal(started.status, 200);
  const viewing = started.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
  const asFresh = await api(boss + '; ' + viewing, '/api/me');
  const body = await asFresh.json() as { needsName: boolean; impersonatedBy?: unknown };
  assert.ok(body.impersonatedBy, 'the admin is viewing as the new user');
  assert.equal(body.needsName, false);
  assert.equal((await api(boss + '; ' + viewing, '/api/me/profile', { method: 'POST', body: JSON.stringify({ firstName: 'Nope' }) })).status, 403, 'the admin cannot set the viewed user\'s name');
});

test('the migration estimates a sign-up time from the first event a user was put on, including from the audit log after they were archived', () => {
  const sqlite = new DatabaseSync(':memory:');
  const upTo = MIGRATIONS.indexOf('0020_user_names.sql');
  assert.ok(upTo > 0);
  for (const migration of MIGRATIONS.slice(0, upTo)) sqlite.exec(readFileSync(new URL('../migrations/' + migration, import.meta.url), 'utf8'));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  sqlite.exec(`INSERT INTO users(id, email, created_at) VALUES ('tracked', 'tracked@x.test', NULL), ('archived', 'archived@x.test', NULL), ('never', 'never@x.test', NULL), ('recorded', 'recorded@x.test', '2026-12-14T21:30:00.000Z')`);
  sqlite.exec(`UPDATE users SET created_at = NULL WHERE id IN ('tracked', 'archived', 'never')`);
  sqlite.exec(`INSERT INTO user_events(user_id, event_id, created_at) VALUES ('tracked', 'e1', '2026-12-05 10:00:00'), ('tracked', 'e2', '2026-12-03T08:00:00.000Z'), ('recorded', 'e1', '2026-11-01T00:00:00.000Z')`);
  sqlite.exec(`INSERT INTO audit_log(at, actor, table_name, row_id, op, new_json) VALUES ('2026-12-01T12:00:00.000Z', 'x', 'user_events', 'archived:e9', 'insert', '{"user_id":"archived","event_id":"e9"}')`);

  sqlite.exec(readFileSync(new URL('../migrations/0020_user_names.sql', import.meta.url), 'utf8'));
  const row = (id: string) => ({ ...(sqlite.prepare('SELECT created_at AS at, created_at_estimated AS est, name_required AS required FROM users WHERE id = ?').get(id) as { at: string | null; est: number; required: number }) });
  assert.deepEqual(row('tracked'), { at: '2026-12-03T08:00:00.000Z', est: 1, required: 0 }, 'the earliest of two rows, both formats read');
  assert.deepEqual(row('archived'), { at: '2026-12-01T12:00:00.000Z', est: 1, required: 0 }, 'an archived user has no user_events but the audit log remembers');
  assert.deepEqual(row('never'), { at: null, est: 0, required: 0 }, 'nothing to go on, so still unknown');
  assert.deepEqual(row('recorded'), { at: '2026-12-14T21:30:00.000Z', est: 0, required: 0 }, 'a recorded sign-up is never overwritten');
  sqlite.exec("INSERT INTO users(id, email) VALUES ('newer', 'newer@x.test')");
  assert.equal(row('newer').required, 1, 'a user created after the migration is asked for a name');
});

test('an admin can set another user’s name, a member cannot, and the list shows the parts', async () => {
  const { sqlite, env, signIn, api } = createAuthHarness({ ADMIN_EMAILS: 'boss@example.test' });
  void env;
  const boss = await signIn('boss@example.test');
  const alice = await signIn('alice@example.test');
  const bob = await signIn('bob@example.test');
  const id = (email: string) => (sqlite.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: string }).id;
  const post = (cookie: string, userId: string, body: unknown) => api(cookie, `/api/admin/users/${userId}/name`, { method: 'POST', body: JSON.stringify(body) });

  assert.equal((await post(alice, id('bob@example.test'), { firstName: 'Bobby' })).status, 403, 'a member cannot');
  assert.equal((await post(boss, id('bob@example.test'), { firstName: '' })).status, 400);
  assert.equal((await post(boss, 'missing', { firstName: 'Nobody' })).status, 404);
  assert.equal((await post(boss, id('bob@example.test'), { firstName: ' Bob ', lastName: 'Ross' })).status, 200);

  const listed = await (await api(boss, '/api/admin/users')).json() as { users: Array<{ email: string; name: string | null; firstName: string | null; lastName: string | null }> };
  assert.deepEqual(listed.users.find((user) => user.email === 'bob@example.test'), { ...listed.users.find((user) => user.email === 'bob@example.test')!, name: 'Bob Ross', firstName: 'Bob', lastName: 'Ross' });
  const me = await (await api(bob, '/api/me')).json() as { needsName: boolean; firstName: string };
  assert.equal(me.needsName, false, 'the prompt is gone');
  assert.equal(me.firstName, 'Bob');
});
