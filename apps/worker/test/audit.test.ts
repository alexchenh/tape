import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readdirSync, readFileSync } from 'node:fs';
import worker from '../src/index.ts';
import { AUDITED_TABLES, auditedDb, changed } from '../src/audit.ts';
import type { Env } from '../src/platform.ts';
import { createDb } from './support.ts';

const EVENT = "INSERT INTO events(id, canonical_url, title, venue, city, starts_at, time_zone, collection_cutoff_at, active, created_at, updated_at) VALUES ('e1', 'https://www.crowdvolt.com/event/e1', 'Show', 'Club', 'New York, NY', '2099-01-01T00:00:00Z', 'UTC', '2099-01-02T00:00:00Z', 1, 'x', 'x')";
/** The log a test made. A new database already holds what migrations wrote (such as 0025 deleting the bad seeded events), which is not under test. */
const log = (sqlite: ReturnType<typeof createDb>['sqlite'], where = '1 = 1') => sqlite.prepare(`SELECT actor, table_name AS t, row_id AS r, op, old_json AS o, new_json AS n FROM audit_log WHERE actor NOT LIKE 'migration:%' AND (${where}) ORDER BY id`).all() as Array<{ actor: string; t: string; r: string; op: string; o: string | null; n: string | null }>;

test('triggers record inserts, real changes and deletes of events, and skip a bare updated_at bump', () => {
  const { sqlite } = createDb();
  sqlite.exec(EVENT);
  sqlite.exec("UPDATE events SET updated_at = 'y' WHERE id = 'e1'");
  sqlite.exec("UPDATE events SET city = 'Boston, MA', updated_at = 'z' WHERE id = 'e1'");
  sqlite.exec("DELETE FROM events WHERE id = 'e1'");
  const rows = log(sqlite);
  assert.deepEqual(rows.map((row) => row.op), ['insert', 'update', 'delete']);
  assert.equal(JSON.parse(rows[1].o!).city, 'New York, NY');
  assert.equal(JSON.parse(rows[1].n!).city, 'Boston, MA');
  assert.ok(rows.every((row) => row.actor === 'unattributed' && row.t === 'events' && row.r === 'e1'));
});

test('auditedDb names the actor for audited writes and clears it afterwards', async () => {
  const { sqlite, db } = createDb();
  const acting = auditedDb(db, 'user:alice', 'req-1');
  const result = await acting.prepare("INSERT INTO user_events(user_id, event_id, created_at) VALUES (?, ?, ?)").bind('u1', 'e1', 'x').run();
  assert.ok(changed(result), 'reports a change');
  assert.equal((result.meta as { changes: number }).changes, 2, 'D1 counts the audit row too, which is why callers use changed() and never === 1');
  const [entry] = log(sqlite);
  assert.deepEqual([entry.actor, entry.t, entry.r, entry.op], ['user:alice', 'user_events', 'u1:e1', 'insert']);
  assert.equal((sqlite.prepare("SELECT request_id FROM audit_log WHERE actor = 'user:alice'").get() as { request_id: string }).request_id, 'req-1');
  sqlite.exec("DELETE FROM user_events");
  assert.equal(log(sqlite).at(-1)!.actor, 'unattributed', 'a write that skips the wrapper is not blamed on the last actor');
  await acting.batch([acting.prepare('INSERT INTO user_events(user_id, event_id, created_at) VALUES (?, ?, ?)').bind('u2', 'e1', 'x')]);
  assert.equal(log(sqlite).at(-1)!.actor, 'user:alice', 'batches are attributed too');
  await assert.rejects(() => acting.batch([acting.prepare('INSERT INTO user_events(user_id, event_id, created_at) VALUES (?, ?, ?)').bind('u3', 'e1', 'x'), acting.prepare('INSERT INTO user_events(user_id, event_id, created_at) VALUES (?, ?, ?)').bind('u3', 'e1', 'x')]));
  assert.equal(log(sqlite, "row_id = 'u3:e1'").length, 0, 'a failed batch leaves no entry');
  assert.equal((sqlite.prepare('SELECT actor FROM audit_context').get() as { actor: string }).actor, 'unattributed');
});

test('tables outside the audit list pass through the wrapper untouched', async () => {
  const { sqlite, db } = createDb();
  const acting = auditedDb(db, 'user:alice');
  const row = await acting.prepare('INSERT INTO rate_limits(key, window_start, count) VALUES (?, 1, 1) RETURNING count').bind('k').first<{ count: number }>();
  assert.equal(row?.count, 1);
  assert.equal(log(sqlite).length, 0);
});

test('secrets stay out of the log: token hashes, last-used times, user emails and the CrowdVolt session', async () => {
  const { sqlite } = createDb();
  sqlite.exec("INSERT INTO api_tokens(id, user_id, name, token_hash, created_at) VALUES ('t1', 'u1', 'laptop', 'SECRETHASH', 'x')");
  sqlite.exec("UPDATE api_tokens SET last_used_at = 'now' WHERE id = 't1'");
  sqlite.exec("INSERT INTO users(id, name, email) VALUES ('u1', 'Alice', 'alice@example.com')");
  sqlite.exec("UPDATE users SET collection_paused = 1 WHERE id = 'u1'");
  sqlite.exec("UPDATE account_connection SET session_id = 'SECRETSESSION', phase = 'login' WHERE id = 1");
  const rows = log(sqlite);
  assert.deepEqual(rows.map((row) => row.t + ':' + row.op), ['api_tokens:insert', 'users:insert', 'users:update', 'account_connection:update']);
  assert.equal(rows[1].actor, 'auth:sign-in');
  const text = JSON.stringify(rows);
  for (const secret of ['SECRETHASH', 'SECRETSESSION', 'alice@example.com', 'Alice']) assert.ok(!text.includes(secret), secret);
});

test('a new user is stamped with the sign-up time without adding audit rows', () => {
  const { sqlite } = createDb();
  sqlite.exec("INSERT INTO users(id, name, email) VALUES ('u1', 'Alice', 'alice@example.com')");
  const user = sqlite.prepare('SELECT created_at AS createdAt FROM users WHERE id = ?').get('u1') as { createdAt: string };
  assert.ok(Math.abs(Date.parse(user.createdAt) - Date.now()) < 60_000, user.createdAt);
  assert.deepEqual(log(sqlite).map((row) => row.t + ':' + row.op), ['users:insert']);
});

test('a batch of plain statements passes through the wrapper, with or without an audited write', async () => {
  const { sqlite, db } = createDb();
  const acting = auditedDb(db, 'user:alice');
  // Plain statements only: D1's own statements have a raw() method, which must not be mistaken for a wrapped statement.
  await acting.batch([acting.prepare('INSERT INTO rate_limits(key, window_start, count) VALUES (?, 1, 1)').bind('a'), acting.prepare('INSERT INTO rate_limits(key, window_start, count) VALUES (?, 1, 1)').bind('b')]);
  assert.equal((sqlite.prepare('SELECT count(*) AS n FROM rate_limits').get() as { n: number }).n, 2);
  assert.equal(log(sqlite).length, 0);
  // An audited write next to a plain one: the actor wraps both and is cleared afterwards.
  await acting.batch([acting.prepare('INSERT INTO rate_limits(key, window_start, count) VALUES (?, 1, 1)').bind('c'), acting.prepare(EVENT)]);
  assert.deepEqual(log(sqlite).map((row) => row.t + ':' + row.op + ':' + row.actor), ['events:insert:user:alice']);
  assert.equal((sqlite.prepare('SELECT actor FROM audit_context').get() as { actor: string }).actor, 'unattributed');
});

test('the audit log cannot be edited or emptied', () => {
  const { sqlite } = createDb();
  sqlite.exec(EVENT);
  assert.throws(() => sqlite.exec("UPDATE audit_log SET actor = 'x'"), /append-only/);
  assert.throws(() => sqlite.exec('DELETE FROM audit_log'), /append-only/);
});

test('a migration that changes audited data names itself as the actor and clears it', () => {
  const dir = new URL('../migrations/', import.meta.url);
  const dataChange = new RegExp(`(INSERT(\\s+OR\\s+\\w+)?\\s+INTO|UPDATE|DELETE\\s+FROM)\\s+"?(${AUDITED_TABLES.join('|')})\\b`, 'i');
  for (const file of readdirSync(dir).filter((name) => name >= '0016').sort()) {
    const sql = readFileSync(new URL(file, dir), 'utf8').replace(/--.*$/gm, '');
    if (!dataChange.test(sql)) continue;
    assert.ok(sql.includes(`SET actor = 'migration:${file.replace(/\.sql$/, '')}'`), `${file} must start with UPDATE audit_context SET actor = 'migration:...'`);
    assert.ok(/SET actor = 'unattributed'/.test(sql), `${file} must end by resetting the actor to 'unattributed'`);
  }
});

test('GET /api/audit is for admins and pages newest first', async () => {
  const { sqlite, db } = createDb();
  const env = { DB: db, ENVIRONMENT: 'development' } as Env;
  sqlite.exec(EVENT);
  sqlite.exec("UPDATE events SET active = 0 WHERE id = 'e1'");
  const get = (query: string, who = '1') => worker.fetch(new Request('http://localhost/api/audit' + query, { headers: { 'x-crowdvolt-dev-auth': who } }), env);
  assert.equal((await get('', 'member')).status, 403);
  const first = await (await get('?limit=1')).json() as { entries: Array<{ op: string; before: any; after: any }>; next: number | null };
  assert.equal(first.entries.length, 1);
  assert.equal(first.entries[0].op, 'update');
  assert.equal(first.entries[0].after.active, 0);
  assert.ok(first.next);
  const rest = await (await get('?before=' + first.next)).json() as { entries: Array<{ op: string }>; next: number | null };
  assert.deepEqual(rest.entries.map((entry) => entry.op), ['insert', 'delete', 'delete'], 'then the two deletes migration 0025 made on a new database');
  assert.equal(rest.next, null);
  assert.equal(((await (await get('?table=users')).json()) as { entries: unknown[] }).entries.length, 0);
});

test('writes through the API are attributed to the signed-in user, and token creation never logs the secret', async () => {
  const { sqlite, db } = createDb();
  const env = { DB: db, ENVIRONMENT: 'development' } as Env;
  const post = (path: string, body: unknown, who = '1') => worker.fetch(new Request('http://localhost' + path, { method: 'POST', headers: { 'x-crowdvolt-dev-auth': who, origin: 'http://localhost' }, body: JSON.stringify(body) }), env);
  const created = await post('/api/events', { url: 'https://www.crowdvolt.com/event/audit-me-2099', title: 'Audit Me', venue: 'Club', city: 'New York, NY', startsAtLocal: '2099-09-18T23:00', timeZone: 'America/New_York' });
  assert.equal(created.status, 201);
  assert.deepEqual(log(sqlite).map((row) => [row.actor, row.t, row.op]), [['user:dev-agent', 'events', 'insert'], ['user:dev-agent', 'user_events', 'insert']]);
  const token = await post('/api/tokens', { name: 'laptop' });
  assert.equal(token.status, 201);
  const secret = ((await token.json()) as { token: string }).token;
  const rows = log(sqlite, "t = 'api_tokens'");
  assert.equal(rows.length, 1);
  assert.ok(!JSON.stringify(rows).includes(secret));
  assert.equal(JSON.parse(rows[0].n!).name, 'laptop');
  const pause = await post('/api/events/audit-me-2099/schedule', { paused: true });
  assert.equal(pause.status, 200);
  assert.equal(log(sqlite, "t = 'events' AND op = 'update'").at(-1)!.actor, 'user:dev-agent');
});

test('AUDITED_TABLES matches the tables that have audit triggers, so the wrapper never skips an audited table', () => {
  const { sqlite } = createDb();
  const triggers = (sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'audit\\_%' ESCAPE '\\'").all() as Array<{ name: string }>).map((row) => row.name);
  const tables = new Set(triggers.flatMap((name) => name.match(/^audit_(?!log_)(.+)_(insert|update|delete)$/)?.[1] ?? []));
  assert.deepEqual([...tables].sort(), [...AUDITED_TABLES].sort());
});
