import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuthHarness } from './support.ts';

async function setup() {
  const harness = createAuthHarness();
  const admin = await harness.signIn('boss@example.test');
  const member = await harness.signIn('fan@example.test');
  const read = async (path: string, cookie = admin) => {
    const response = await harness.api(cookie, '/api/admin/data' + path);
    return { status: response.status, cache: response.headers.get('cache-control'), body: await response.json() as any };
  };
  return { ...harness, admin, member, read };
}

test('only an admin can list or read the tables', async () => {
  const { member, read } = await setup();
  assert.equal((await read('', member)).status, 403);
  assert.equal((await read('/users', member)).status, 403);
});

test('lists the tables with their row counts and leaves out SQLite\'s own', async () => {
  const { read } = await setup();
  const { status, cache, body } = await read('');
  assert.equal(status, 200);
  assert.equal(cache, 'no-store');
  assert.equal(body.tables.find((table: any) => table.name === 'users').rows, 2);
  assert.equal(body.tables.some((table: any) => table.name.startsWith('sqlite_')), false);
});

test('reads a page, newest first, and sorts and searches it', async () => {
  const { read } = await setup();
  const newest = (await read('/users?limit=1')).body;
  assert.deepEqual([newest.total, newest.limit, newest.rows.length, newest.rows[0].email], [2, 1, 1, 'fan@example.test']);
  assert.equal((await read('/users?limit=1&offset=1')).body.rows[0].email, 'boss@example.test');
  assert.equal((await read('/users?sort=email&direction=asc')).body.rows[0].email, 'boss@example.test');
  const found = (await read('/users?q=BOSS')).body;
  assert.deepEqual([found.total, found.rows[0].email], [1, 'boss@example.test']);
});

test('masks credential columns, and neither search nor sort reaches them', async () => {
  const { sqlite, read } = await setup();
  sqlite.prepare("INSERT INTO api_tokens(id, user_id, name, token_hash, created_at) VALUES ('t1', 'u1', 'laptop', 'hashhashhash', '2026-01-01T00:00:00.000Z')").run();
  sqlite.prepare("INSERT INTO sessions(id, sessionToken, userId, expires) VALUES ('s1', 'raw-session-token', 'u1', '2030-01-01T00:00:00.000Z')").run();
  const sessions = (await read('/sessions')).body;
  assert.ok(sessions.rows.length > 0);
  assert.ok(sessions.rows.every((row: any) => row.sessionToken === '[hidden]'));
  const tokens = (await read('/api_tokens')).body;
  assert.deepEqual([tokens.rows[0].name, tokens.rows[0].token_hash], ['laptop', '[hidden]']);
  assert.equal(tokens.columns.find((column: any) => column.name === 'token_hash').hidden, true);
  assert.equal((await read('/api_tokens?q=hashhash')).body.total, 0);
  assert.equal((await read('/api_tokens?sort=token_hash')).body.sort, null);
});

test('masks keys inside URLs and JSON, and search cannot guess them', async () => {
  const { sqlite, read } = await setup();
  const insert = sqlite.prepare("INSERT INTO chat_mcp_servers(id, user_id, name, url, read_tools_json, enabled, created_at) VALUES (?, 'u1', ?, ?, ?, 1, '2026-01-01T00:00:00.000Z')");
  insert.run('m1', 'search', 'https://mcp.example/sse/pathkey777?apiKey=abc123', '{"accessToken":"zzz999","tokens":12,"url":"wss://browser.example/live/qqq","x-api-key":"hyphen555","link":"https://me:pass444@host.example/a?sig=sig333&region=us"}');
  insert.run('m2', '[beta] notes', 'connect wss://browser.example/cdp/qqq failed', '[]');
  const { rows } = (await read('/chat_mcp_servers?sort=name&direction=desc')).body;
  assert.equal(rows[0].url, 'https://mcp.example/[hidden]');
  assert.deepEqual(JSON.parse(rows[0].read_tools_json), { accessToken: '[hidden]', tokens: 12, url: '[hidden]', 'x-api-key': '[hidden]', link: 'https://[hidden]@host.example/a?sig=[hidden]&region=us' });
  assert.equal(rows[1].url, '[hidden]', 'what is not an address is not shown at all in that column');
  // A tab or a new line before JSON, an address in capitals and a key in a fragment are masked, so search must not read them either.
  insert.run('m3', 'gamma', 'https://other.example/', '[]');
  sqlite.prepare("UPDATE chat_mcp_servers SET name = ? WHERE id = 'm3'").run('\n\t{"api_key":"tabbed222"}');
  insert.run('m4', 'see HTTPS://x.example/cb#access_token=frag111 and WSS://y.example/caps000', 'https://other.example/', '[]');
  for (const guess of ['abc123', 'pathkey777', 'zzz999', 'qqq', 'hyphen555', 'pass444', 'sig333', 'tabbed222', 'frag111', 'caps000']) assert.equal((await read('/chat_mcp_servers?q=' + guess)).body.total, 0, guess);
  assert.equal((await read('/chat_mcp_servers?q=beta')).body.total, 1);
  const names = (await read('/chat_mcp_servers')).body.rows.map((row: any) => row.name);
  assert.ok(names.includes('see HTTPS://x.example/cb#access_token=[hidden] and [hidden]'), 'an address inside other text is masked where it sits');
});

test('takes only the table names the database has', async () => {
  const { read } = await setup();
  assert.equal((await read('/sqlite_master')).status, 404);
  assert.equal((await read('/nope')).status, 404);
  assert.equal((await read('/' + encodeURIComponent('users"; DROP TABLE users; --'))).status, 404);
  assert.equal((await read('/users')).body.total, 2);
});
