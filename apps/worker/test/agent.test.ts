import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import type { DatabaseSync } from 'node:sqlite';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import worker from '../src/index.ts';
import { createToken } from '../src/tokens.ts';
import { sha256Hex } from '../src/limits.ts';
import { PUBLIC_TOOLS, TOOLS } from '../../../packages/contracts/src/agent.ts';
import type { Env } from '../src/platform.ts';
import { createDb, loadEntry, memoryKv } from './support.ts';

const entry = await loadEntry();
const context = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;

function seedEvent(sqlite: DatabaseSync, id: string) {
  sqlite.prepare("INSERT INTO events(id, canonical_url, title, venue, starts_at, time_zone, collection_cutoff_at, active, created_at, updated_at) VALUES (?, ?, ?, 'Venue', '2099-06-01T20:00:00-04:00', 'America/New_York', '2099-06-02T03:00:00-04:00', 1, 'x', 'x')").run(id, 'https://www.crowdvolt.com/event/' + id, 'Event ' + id);
  sqlite.prepare("INSERT INTO snapshots(observation_id, run_id, event_id, observed_at, status, currency, price_basis, buy_price_cents, sell_price_cents, ask_state, bid_state, ask_rows_seen, bid_rows_seen, payload_hash, created_at) VALUES (?, ?, ?, '2099-01-01T00:00:00Z', 'complete', 'USD', 'x', 1000, 2000, 'complete', 'complete', 1, 1, 'h', 'x')").run('obs-' + id, 'run-' + id, id);
  sqlite.prepare("INSERT INTO quote_rows(observation_id, side, rank, ticket_type, price_cents, quantity_min, quantity_max, status) VALUES (?, 'ask', 1, 'GA', 2000, 1, 2, 'available')").run('obs-' + id);
}
const watch = (sqlite: DatabaseSync, user: string, event: string) => sqlite.prepare("INSERT INTO user_events(user_id, event_id, created_at) VALUES (?, ?, 'x')").run(user, event);

const ENV = { ENVIRONMENT: 'development', AUTH_SECRET: 's'.repeat(64), KERNEL_API_KEY: 'k', SIGNUPS: 'open', ADMIN_EMAILS: 'root@example.test' };

function setup() {
  const { sqlite, db } = createDb();
  seedEvent(sqlite, 'alpha'); seedEvent(sqlite, 'beta');
  watch(sqlite, 'dev-alice', 'alpha'); watch(sqlite, 'dev-bob', 'alpha'); watch(sqlite, 'dev-bob', 'beta');
  const env = { DB: db, OAUTH_KV: memoryKv(), ...ENV } as unknown as Env;
  const call = (init: RequestInit & { path: string }) => worker.fetch(new Request('http://localhost' + init.path, init), env);
  /** A browser session: the dev header plus the same-origin Origin header the dashboard sends. */
  const session = (who: string) => (path: string, init: RequestInit = {}) => call({ ...init, path, headers: { 'x-crowdvolt-dev-auth': who, origin: 'http://localhost', 'content-type': 'application/json', ...(init.headers || {}) } });
  /** An agent: a bearer token and nothing else. No cookie, no Origin. */
  const agent = (token: string) => (path: string, init: RequestInit = {}) => call({ ...init, path, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', ...(init.headers || {}) } });
  const mint = async (who: string, name = 'Test agent') => {
    const response = await session(who)('/api/tokens', { method: 'POST', body: JSON.stringify({ name }) });
    assert.equal(response.status, 201);
    return await response.json() as { id: string; token: string; name: string };
  };
  return { sqlite, db, env, session, agent, mint, alice: session('member:alice'), bob: session('member:bob'), admin: session('1') };
}
type Setup = ReturnType<typeof setup>;
const post = (body: unknown, extra: RequestInit = {}) => ({ method: 'POST', body: JSON.stringify(body), ...extra });

// ---------- Tokens ----------

test('a signed-in user creates, lists and revokes tokens; the secret is shown once and only its hash is stored', async () => {
  const { sqlite, alice, mint } = setup();
  const created = await mint('member:alice', 'Claude Code');
  assert.match(created.token, /^tape_[A-Za-z0-9_-]{43}$/);
  const stored = sqlite.prepare('SELECT * FROM api_tokens WHERE id = ?').get(created.id) as Record<string, string>;
  assert.equal(stored.token_hash, await sha256Hex(created.token));
  assert.ok(!JSON.stringify(stored).includes(created.token));
  const listed = await (await alice('/api/tokens')).json() as { tokens: Array<Record<string, unknown>> };
  assert.equal(listed.tokens.length, 1);
  assert.deepEqual(Object.keys(listed.tokens[0]).sort(), ['createdAt', 'id', 'lastUsedAt', 'name']);
  assert.ok(!JSON.stringify(listed).includes(created.token) && !JSON.stringify(listed).includes(stored.token_hash));
  assert.equal((await alice(`/api/tokens/${created.id}`, { method: 'DELETE' })).status, 200);
  assert.deepEqual((await (await alice('/api/tokens')).json() as { tokens: unknown[] }).tokens, []);
  sqlite.close();
});

test('a token works without cookies or an Origin header, and records its last use', async () => {
  const { sqlite, agent, mint, alice } = setup();
  const { token } = await mint('member:alice');
  const me = await agent(token)('/api/me');
  assert.equal(me.status, 200);
  assert.deepEqual(await me.json(), { email: 'alice@localhost', role: 'member', firstName: null, lastName: null, avatarUrl: null, needsName: false, profileChoice: 'shown' });
  const events = await (await agent(token)('/api/events')).json() as { events: Array<{ id: string }> };
  assert.deepEqual(events.events.map((e) => e.id), ['alpha']);
  // A state-changing request needs no Origin for a token.
  assert.equal((await agent(token)('/api/me/collection', post({ paused: true }))).status, 200);
  const listed = await (await alice('/api/tokens')).json() as { tokens: Array<{ lastUsedAt: string | null }> };
  assert.ok(listed.tokens[0].lastUsedAt);
  sqlite.close();
});

test('a revoked token stops working at once; wrong and malformed tokens are refused', async () => {
  const { sqlite, agent, mint, alice } = setup();
  const { id, token } = await mint('member:alice');
  assert.equal((await agent(token)('/api/me')).status, 200);
  await alice(`/api/tokens/${id}`, { method: 'DELETE' });
  for (const bad of [token, token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A'), 'tape_nope', 'not-a-tape-token', '']) {
    const response = await agent(bad)('/api/me');
    assert.equal(response.status, 401, bad);
    assert.equal(response.headers.get('www-authenticate'), 'Bearer realm="tape"');
    assert.equal(((await response.json()) as { error: string }).error, 'invalid_token');
  }
  // A bad token never falls back to a cookie that happens to be present.
  assert.equal((await agent('tape_nope')('/api/me', { headers: { 'x-crowdvolt-dev-auth': '1' } })).status, 401);
  sqlite.close();
});

test('tokens are isolated per user: nobody lists, revokes or borrows another user\'s token or events', async () => {
  const { sqlite, agent, mint, alice, bob } = setup();
  const a = await mint('member:alice'), b = await mint('member:bob');
  assert.deepEqual(((await (await alice('/api/tokens')).json()) as { tokens: Array<{ id: string }> }).tokens.map((t) => t.id), [a.id]);
  assert.equal((await alice(`/api/tokens/${b.id}`, { method: 'DELETE' })).status, 404);
  assert.equal((await agent(b.token)('/api/me')).status, 200);
  assert.deepEqual(((await (await agent(a.token)('/api/events')).json()) as { events: Array<{ id: string }> }).events.map((e) => e.id), ['alpha']);
  // Reading is open to everyone signed in. Changing needs tracking.
  assert.equal((await agent(a.token)('/api/events/beta/history')).status, 200);
  assert.equal((await agent(a.token)('/api/events/beta/refresh', { method: 'POST' })).status, 409);
  assert.equal((await agent(a.token)('/api/events/beta/tracking', { method: 'DELETE' })).status, 404);
  assert.equal((await bob('/api/tokens')).status, 200);
  sqlite.close();
});

test('at most 5 tokens per user', async () => {
  const { sqlite, alice, mint } = setup();
  for (let i = 0; i < 5; i += 1) await mint('member:alice', 'Agent ' + i);
  const sixth = await alice('/api/tokens', post({ name: 'One too many' }));
  assert.equal(sixth.status, 409);
  assert.deepEqual(await sixth.json(), { error: 'token_limit' });
  assert.equal((await mint('member:bob')).name, 'Test agent');
  assert.equal((await alice('/api/tokens', post({ name: '  ' }))).status, 400);
  sqlite.close();
});

test('a blocked address, a removed user or closed sign-ups stop a token at once', async () => {
  const { sqlite, db, env, agent } = setup();
  sqlite.exec("INSERT INTO users(id, email) VALUES ('u-carol', 'carol@example.test'), ('u-dave', 'dave@example.test'), ('u-root', 'root@example.test')");
  const carol = await createToken(db, 'u-carol', 'c') as { token: string }, dave = await createToken(db, 'u-dave', 'd') as { token: string }, root = await createToken(db, 'u-root', 'r') as { token: string };
  for (const t of [carol, dave, root]) assert.equal((await agent(t.token)('/api/me')).status, 200);
  assert.equal(((await (await agent(root.token)('/api/me')).json()) as { role: string }).role, 'admin');
  sqlite.exec("INSERT INTO blocked_emails(email, reason, created_at) VALUES ('carol@example.test', 'abuse', 'x')");
  assert.equal((await agent(carol.token)('/api/me')).status, 401);
  sqlite.exec("DELETE FROM users WHERE id = 'u-dave'");
  assert.equal((await agent(dave.token)('/api/me')).status, 401);
  // With sign-ups closed only admins keep access, the same as their cookie sessions.
  sqlite.exec("INSERT INTO users(id, email) VALUES ('u-erin', 'erin@example.test')");
  const erin = await createToken(db, 'u-erin', 'e') as { token: string };
  env.SIGNUPS = 'closed';
  assert.equal((await agent(erin.token)('/api/me')).status, 401);
  assert.equal((await agent(root.token)('/api/me')).status, 200);
  sqlite.close();
});

test('admin routes open to an admin owner\'s token and not a member\'s, and token management stays closed to both', async () => {
  const { sqlite, agent, mint } = setup();
  const member = (await mint('member:alice')).token, admin = (await mint('1')).token;
  const call = (token: string, [method, path, body]: [string, string, unknown?]) => agent(token)(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const adminOnly: Array<[string, string, unknown?]> = [
    ['GET', '/api/coverage'], ['GET', '/api/audit'], ['GET', '/api/admin/users'], ['POST', '/api/collector-state', { paused: true, reason: 'x' }], ['POST', '/api/events/alpha/schedule', { paused: true }]
  ];
  for (const request of adminOnly) {
    const refused = await call(member, request);
    assert.deepEqual([refused.status, ((await refused.json()) as { error: string }).error], [403, 'admin_required'], request.join(' '));
    const allowed = await call(admin, request);
    assert.equal(allowed.status, 200, request.join(' '));
  }
  const closed: Array<[string, string, unknown?]> = [
    ['GET', '/api/tokens'], ['POST', '/api/tokens', { name: 'mint another' }], ['DELETE', '/api/tokens/anything'], ['POST', '/api/admin/impersonation', { userId: 'x' }],
    ['GET', '/api/oauth/grants'], ['GET', '/api/collector-status'], ['POST', '/api/events', {}], ['POST', '/api/events/lookup', { url: 'https://www.crowdvolt.com/event/x' }], ['GET', '/api/overview']
  ];
  for (const token of [member, admin]) {
    for (const request of closed) {
      const response = await call(token, request);
      assert.deepEqual([response.status, ((await response.json()) as { error: string }).error], [403, 'token_forbidden'], request.join(' '));
    }
  }
  sqlite.close();
});

test('cookie requests keep the origin check; only token requests skip it', async () => {
  const { sqlite, call, agent, mint } = (() => { const s = setup(); return { ...s, call: (init: RequestInit & { path: string }) => worker.fetch(new Request('http://localhost' + init.path, init), s.env) }; })();
  const { token } = await mint('member:alice');
  const cookie = { 'x-crowdvolt-dev-auth': 'member:alice', 'content-type': 'application/json' };
  assert.equal((await call({ path: '/api/me/collection', ...post({ paused: true }, { headers: cookie }) })).status, 403);
  assert.equal((await call({ path: '/api/me/collection', ...post({ paused: true }, { headers: { ...cookie, origin: 'https://evil.example' } }) })).status, 403);
  assert.equal((await call({ path: '/api/me/collection', ...post({ paused: true }, { headers: { ...cookie, origin: 'http://localhost' } }) })).status, 200);
  assert.equal((await agent(token)('/api/me/collection', post({ paused: false }))).status, 200);
  sqlite.close();
});

test('each token is rate limited', async () => {
  const { sqlite, agent, mint } = setup();
  const one = (await mint('member:alice')).token, other = (await mint('member:alice')).token;
  let limited = 0;
  for (let i = 0; i < 125; i += 1) if ((await agent(one)('/api/me')).status === 429) limited += 1;
  assert.equal(limited, 5);
  assert.equal((await agent(other)('/api/me')).status, 200);
  sqlite.close();
});

test('local dev identities only resolve on a local dev request', async () => {
  const { sqlite, db, mint } = setup();
  const { token } = await mint('member:alice');
  const production = { DB: db, ENVIRONMENT: 'production', PUBLIC_HOSTNAME: 'tape.example.test', AUTH_SECRET: 's'.repeat(64), SIGNUPS: 'open' } as unknown as Env;
  const response = await worker.fetch(new Request('https://tape.example.test/api/me', { headers: { authorization: 'Bearer ' + token } }), production);
  assert.equal(response.status, 401);
  sqlite.close();
});

// ---------- Observations ----------

test('agents cannot write price data: the observation routes are closed to tokens and sessions', async () => {
  const s = setup();
  const token = (await s.mint('member:alice')).token;
  const body = JSON.stringify({ observationId: 'x', rows: [] });
  const before = (s.sqlite.prepare('SELECT COUNT(*) AS n FROM snapshots').get() as { n: number }).n;
  assert.equal((await s.agent(token)('/api/events/alpha/observations', { method: 'POST', headers: { 'content-type': 'application/json' }, body })).status, 403);
  assert.equal((await s.agent(token)('/api/events/alpha/observations/obs-alpha', { method: 'DELETE' })).status, 403);
  assert.notEqual((await s.alice('/api/events/alpha/observations', { method: 'POST', headers: { 'content-type': 'application/json' }, body })).status, 201);
  assert.equal((s.sqlite.prepare('SELECT COUNT(*) AS n FROM snapshots').get() as { n: number }).n, before, 'nothing was stored');
  s.sqlite.close();
});

const asEntry = (s: Setup) => (input: string | URL | Request, init?: RequestInit) => entry.fetch(new Request(input, init), s.env, context);
const MCP_URL = new URL('http://localhost/mcp');

/** Connects the official MCP client to /mcp the way a real one does: streamable HTTP with a bearer token. */
async function connect(s: Setup, token: string) {
  const transport = new StreamableHTTPClientTransport(MCP_URL, { fetch: asEntry(s) as typeof fetch, requestInit: { headers: { authorization: 'Bearer ' + token } } });
  const client = new Client({ name: 'agent-test', version: '1.0.0' });
  await client.connect(transport);
  return client;
}
const callTool = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
  const result = await client.callTool({ name, arguments: args }) as { isError?: boolean; content: Array<{ type: string; text: string }> };
  return { isError: result.isError === true, text: result.content[0].text };
};
const rawMcp = (s: Setup, init: RequestInit) => entry.fetch(new Request(MCP_URL, init), s.env, context);

test('/mcp takes one message in a request, and measures the body it reads', async () => {
  const s = setup();
  const { token } = await s.mint('member:alice');
  const send = async (body: BodyInit) => {
    const response = await rawMcp(s, { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body, duplex: 'half' } as RequestInit);
    return [response.status, ((await response.json()) as { error?: string }).error];
  };
  const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
  assert.deepEqual(await send(JSON.stringify([list, { ...list, id: 2 }])), [400, 'batch_not_supported']);
  assert.deepEqual(await send(new Blob([JSON.stringify({ ...list, params: { pad: 'x'.repeat(301 * 1024) } })]).stream()), [413, 'payload_too_large']);
  assert.deepEqual(await send(JSON.stringify(list)), [200, undefined]);
});

test('the SDK client connects to /mcp with an API token and lists the registry\'s tools with their schemas', async () => {
  const s = setup();
  const { token } = await s.mint('member:alice');
  const client = await connect(s, token);
  assert.equal(client.getServerVersion()?.name, 'tape');
  assert.match(client.getInstructions() ?? '', /list_events/);
  const { tools } = await client.listTools();
  // A build's own tools are listed only for people it lets in, and nobody is here.
  assert.deepEqual(tools.map((tool) => tool.name).sort(), PUBLIC_TOOLS.map((tool) => tool.name).sort());
  for (const tool of tools) {
    assert.ok((tool.description ?? '').length > 20, tool.name);
    assert.equal(tool.inputSchema.type, 'object');
    assert.ok((tool.title ?? '').trim().length > 0, tool.name + ' has a title');
  }
  const joinDescription = tools.find((tool) => tool.name === 'join_event')?.description ?? '';
  assert.match(joinDescription, /^Follow an event that is already on Tape/);
  assert.match(joinDescription, /instead of track_event/);
  // The icon travels inside serverInfo as data URIs, so no second request (and no bot challenge) is involved.
  const info = client.getServerVersion();
  assert.equal(info?.title, 'Tape');
  assert.ok(info?.websiteUrl?.startsWith('http'));
  assert.deepEqual(info?.icons?.map((icon) => icon.mimeType), ['image/png', 'image/svg+xml']);
  assert.ok(info?.icons?.every((icon) => icon.src.startsWith('data:' + icon.mimeType + ';base64,')));
  // The embedded copies match the dashboard's current logo files.
  const publicDir = new URL('../../dashboard/public/', import.meta.url);
  assert.equal(info?.icons?.[0]?.src.split(',')[1], readFileSync(new URL('tape-logo.png', publicDir)).toString('base64'));
  assert.equal(atob(info?.icons?.[1]?.src.split(',')[1] ?? ''), readFileSync(new URL('favicon.svg', publicDir), 'utf8').trim());
  assert.ok(!tools.some((tool) => /observation/.test(tool.name)), 'agents have no tool that writes price data');
  await client.close();
  s.sqlite.close();
});

test('/mcp refuses missing and wrong tokens, foreign origins and anything but POST', async () => {
  const s = setup();
  const { token } = await s.mint('member:alice');
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  const none = await rawMcp(s, { method: 'POST', body, headers });
  assert.equal(none.status, 401);
  assert.match(none.headers.get('www-authenticate') ?? '', /resource_metadata="http:\/\/localhost\/\.well-known\/oauth-protected-resource\/mcp"/);
  assert.equal((await rawMcp(s, { method: 'POST', body, headers: { ...headers, authorization: 'Bearer tape_wrong' } })).status, 401);
  assert.equal((await rawMcp(s, { method: 'POST', body, headers: { ...headers, authorization: 'Bearer something-else' } })).status, 401);
  assert.equal((await rawMcp(s, { method: 'POST', body, headers: { ...headers, authorization: 'Bearer ' + token, origin: 'https://evil.example' } })).status, 403);
  assert.equal((await rawMcp(s, { method: 'GET', headers: { authorization: 'Bearer ' + token } })).status, 405);
  assert.equal((await rawMcp(s, { method: 'POST', body, headers: { ...headers, authorization: 'Bearer ' + token } })).status, 200);
  await assert.rejects(connect(s, 'tape_wrong'), /invalid_token/);
  // Revoking the token ends access at once, even for a connected client.
  const client = await connect(s, token);
  await s.alice(`/api/tokens/${(await (await s.alice('/api/tokens')).json() as { tokens: Array<{ id: string }> }).tokens[0].id}`, { method: 'DELETE' });
  await assert.rejects(client.listTools(), /invalid_token/);
  s.sqlite.close();
});

test('MCP tools run as the token owner: same events, same errors, same limits', async () => {
  const s = setup();
  const { token } = await s.mint('member:alice');
  const client = await connect(s, token);
  const events = await callTool(client, 'list_events');
  assert.equal(events.isError, false);
  assert.deepEqual((JSON.parse(events.text) as { events: Array<{ id: string }> }).events.map((e) => e.id), ['alpha']);
  // Browsing: every event, with whether the owner tracks it. The default stays the owner's own.
  const everything = await callTool(client, 'list_events', { scope: 'all' });
  assert.equal(everything.isError, false);
  assert.deepEqual((JSON.parse(everything.text) as { events: Array<{ id: string; tracking: boolean }> }).events.map((e) => [e.id, e.tracking]), [['alpha', true], ['beta', false]]);
  assert.deepEqual((JSON.parse((await callTool(client, 'list_events', { scope: 'mine' })).text) as { events: Array<{ id: string }> }).events.map((e) => e.id), ['alpha']);
  // Following one found that way takes no page read, and an event nobody tracks now comes back to life.
  const followed = await callTool(client, 'join_event', { eventId: 'beta' });
  assert.equal(followed.isError, false, followed.text);
  assert.deepEqual(JSON.parse(followed.text), { joined: true, eventId: 'beta' });
  assert.match((await callTool(client, 'join_event', { eventId: 'beta' })).text, /^already_tracked: /);
  assert.match((await callTool(client, 'join_event', { eventId: 'missing' })).text, /^not_found: /);
  assert.ok(!events.text.includes(token));

  const missing = await callTool(client, 'get_history', { eventId: 'missing' });
  assert.equal(missing.isError, true);
  assert.match(missing.text, /^not_found: .+\./);
  // The SDK validates arguments against the zod schema before the tool runs.
  const bad = await callTool(client, 'get_history', {});
  assert.equal(bad.isError, true);
  assert.match(bad.text, /eventId/);
  const unknown = await callTool(client, 'delete_everything');
  assert.equal(unknown.isError, true);
  assert.match(unknown.text, /delete_everything/);

  assert.equal((await callTool(client, 'submit_observation', { eventId: 'alpha', observation: {} })).isError, true, 'there is no tool that writes prices');
  assert.equal((await callTool(client, 'get_order_book', { eventId: 'alpha' })).isError, false);
  assert.equal((await callTool(client, 'set_collection_paused', { paused: true })).isError, false);
  assert.equal((await callTool(client, 'set_collection_paused', { paused: 'yes' })).isError, true);

  // Quotas: refresh needs Kernel and spends the per-user daily quota exactly as in the dashboard.
  s.env.KERNEL_API_KEY = undefined;
  const snapshot = await callTool(client, 'take_snapshot', { eventId: 'alpha' });
  assert.equal(snapshot.isError, true);
  assert.match(snapshot.text, /^collection_unavailable: /);
  assert.equal((await callTool(client, 'stop_tracking', { eventId: 'alpha' })).isError, false);
  assert.equal((await callTool(client, 'stop_tracking', { eventId: 'alpha' })).isError, true);
  s.sqlite.close();
});

test('MCP tool calls cannot reach what the token cannot: other users\' events and admin routes', async () => {
  const s = setup();
  const { token } = await s.mint('member:alice');
  const client = await connect(s, token);
  for (const [name, args, code] of [['take_snapshot', { eventId: 'beta' }, 'not_tracking'], ['stop_tracking', { eventId: 'beta' }, 'not_found'], ['get_schedule', { eventId: 'missing' }, 'not_found']] as const) {
    const result = await callTool(client, name, args);
    assert.equal(result.isError, true, name);
    assert.match(result.text, new RegExp('^' + code + ': '), name);
  }
  // Every tool maps to a route the allowlist opens.
  const { tokenMayCall } = await import('../src/tokens.ts');
  for (const tool of TOOLS) {
    const request = tool.request({ eventId: 'e', observationId: 'o', url: 'https://www.crowdvolt.com/event/x', paused: true, observation: {}, supersedes: 's', alertId: 'a', side: 'ask', direction: 'below', price: 20 });
    assert.ok(tokenMayCall(request.method, request.path.split('?')[0]), tool.name);
  }
  s.sqlite.close();
});

test('alert tools manage the token owner\'s own alerts, the same ones the dashboard shows', async () => {
  const s = setup();
  const alice = await connect(s, (await s.mint('member:alice')).token);
  const bob = await connect(s, (await s.mint('member:bob')).token);
  const created = await callTool(alice, 'create_alert', { eventId: 'alpha', side: 'ask', direction: 'below', price: 150.5, ticketType: 'GA' });
  assert.equal(created.isError, false, created.text);
  const alert = (JSON.parse(created.text) as { alert: { id: string; priceCents: number; ticketType: string; matched: boolean } }).alert;
  // Cents on the wire, and already met by the seeded $20 ask, so it waits for the next crossing.
  assert.deepEqual({ priceCents: alert.priceCents, ticketType: alert.ticketType, matched: alert.matched }, { priceCents: 15050, ticketType: 'GA', matched: true });
  // The dashboard's own API shows it, and another person's agent does not.
  assert.deepEqual(((await (await s.alice('/api/events/alpha/alerts')).json()) as { alerts: Array<{ id: string }> }).alerts.map((a) => a.id), [alert.id]);
  assert.deepEqual((JSON.parse((await callTool(bob, 'list_alerts', { eventId: 'alpha' })).text) as { alerts: unknown[] }).alerts, []);
  // Without an event id the tool lists every alert the owner has, with its event, and still only the owner's.
  const everywhere = JSON.parse((await callTool(alice, 'list_alerts', {})).text) as { alerts: Array<{ id: string; event: { id: string } }>; truncated: boolean };
  assert.deepEqual(everywhere.alerts.map((a) => [a.id, a.event.id]), [[alert.id, 'alpha']]);
  assert.deepEqual(JSON.parse((await callTool(bob, 'list_alerts', {})).text), { alerts: [], truncated: false });
  assert.equal((await callTool(bob, 'delete_alert', { eventId: 'alpha', alertId: alert.id })).isError, true, 'someone else\'s alert is not theirs to delete');
  // A duplicate rule, and an event the owner does not track.
  const duplicate = await callTool(alice, 'create_alert', { eventId: 'alpha', side: 'ask', direction: 'below', price: 150.5, ticketType: 'GA' });
  assert.match(duplicate.text, /^duplicate_alert: /);
  assert.match((await callTool(alice, 'create_alert', { eventId: 'beta', side: 'ask', direction: 'below', price: 10 })).text, /^not_tracking: /);
  // Edit replaces the rule, and the list shows it.
  assert.equal((await callTool(alice, 'update_alert', { eventId: 'alpha', alertId: alert.id, side: 'bid', direction: 'above', price: 12 })).isError, false);
  const listed = JSON.parse((await callTool(alice, 'list_alerts', { eventId: 'alpha' })).text) as { alerts: Array<{ side: string; direction: string; priceCents: number; ticketType: string | null }> };
  assert.deepEqual(listed.alerts.map(({ side, direction, priceCents, ticketType }) => ({ side, direction, priceCents, ticketType })), [{ side: 'bid', direction: 'above', priceCents: 1200, ticketType: null }]);
  assert.equal((await callTool(alice, 'delete_alert', { eventId: 'alpha', alertId: alert.id })).isError, false);
  assert.match((await callTool(alice, 'delete_alert', { eventId: 'alpha', alertId: alert.id })).text, /^not_found: /);
  assert.deepEqual((JSON.parse((await callTool(alice, 'list_alerts', { eventId: 'alpha' })).text) as { alerts: unknown[] }).alerts, []);
  // The SDK rejects a price with a fraction of a cent before anything is sent.
  assert.equal((await callTool(alice, 'create_alert', { eventId: 'alpha', side: 'ask', direction: 'below', price: 10.005 })).isError, true);
  await alice.close(); await bob.close();
  s.sqlite.close();
});

test('a token reaches alert routes only for events and rules the tools use', async () => {
  const s = setup();
  const { token } = await s.mint('member:alice');
  const api = s.agent(token);
  const rule = { side: 'ask', direction: 'below', priceCents: 5000, ticketType: null };
  const created = await api('/api/events/alpha/alerts', { method: 'POST', body: JSON.stringify(rule) });
  assert.equal(created.status, 201);
  const { alert } = await created.json() as { alert: { id: string } };
  assert.equal((await api(`/api/events/alpha/alerts/${alert.id}`, { method: 'PATCH', body: JSON.stringify({ ...rule, priceCents: 4000 }) })).status, 200);
  assert.equal((await api(`/api/events/alpha/alerts/${alert.id}`, { method: 'DELETE' })).status, 204);
  // Routes next to them stay closed.
  assert.equal((await api('/api/events/alpha/alerts/x/y', { method: 'GET' })).status, 403);
  assert.equal((await api(`/api/events/alpha/alerts/${alert.id}`, { method: 'GET' })).status, 403);
  assert.equal((await api('/api/events/alpha/alerts', { method: 'DELETE' })).status, 403);
  assert.equal((await api('/api/events/alpha/alerts', { method: 'PATCH', body: '{}' })).status, 403);
  s.sqlite.close();
});

test('join_event brings back an event nobody tracks, and refuses one that ended', async () => {
  const s = setup();
  seedEvent(s.sqlite, 'gamma'); seedEvent(s.sqlite, 'delta');
  s.sqlite.prepare("UPDATE events SET active = 0 WHERE id = 'gamma'").run();
  s.sqlite.prepare("UPDATE events SET active = 0, collection_cutoff_at = '2020-01-01T00:00:00Z' WHERE id = 'delta'").run();
  const client = await connect(s, (await s.mint('member:alice')).token);
  const listed = JSON.parse((await callTool(client, 'list_events', { scope: 'all' })).text) as { events: Array<{ id: string; active: boolean; ended: boolean }> };
  assert.deepEqual(listed.events.filter((e) => ['gamma', 'delta'].includes(e.id)).map((e) => [e.id, e.active, e.ended]).sort(), [['delta', false, true], ['gamma', false, false]]);
  assert.deepEqual(JSON.parse((await callTool(client, 'join_event', { eventId: 'gamma' })).text), { joined: true, eventId: 'gamma' });
  assert.equal((s.sqlite.prepare("SELECT active FROM events WHERE id = 'gamma'").get() as { active: number }).active, 1);
  assert.equal((s.sqlite.prepare("SELECT COUNT(*) AS n FROM user_events WHERE user_id = 'dev-alice' AND event_id = 'gamma'").get() as { n: number }).n, 1);
  // Collection starts again from now, as it does for the dashboard's Track button.
  assert.equal((s.sqlite.prepare("SELECT status FROM event_collection_state WHERE event_id = 'gamma'").get() as { status: string }).status, 'new');
  // An ended event stays closed.
  assert.match((await callTool(client, 'join_event', { eventId: 'delta' })).text, /^not_found: /);
  assert.equal((s.sqlite.prepare("SELECT active FROM events WHERE id = 'delta'").get() as { active: number }).active, 0);
  await client.close();
  s.sqlite.close();
});
