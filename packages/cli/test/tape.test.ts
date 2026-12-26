import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run, type Io } from '../src/tape.ts';

const TOKEN = 'tape_' + 'a'.repeat(43);
type Call = { url: string; init: RequestInit };

function harness(responses: Array<{ status?: number; body: unknown }>, env: Record<string, string> = { TAPE_URL: 'https://tape.example.test', TAPE_TOKEN: TOKEN }, stdin = '') {
  const calls: Call[] = [], out: string[] = [], err: string[] = [];
  const queue = [...responses];
  const io: Io = {
    env, configDir: mkdtempSync(join(tmpdir(), 'tape-cli-')), stdinIsTty: !stdin, readStdin: async () => stdin,
    stdout: (text) => out.push(text), stderr: (text) => err.push(text),
    fetch: (async (url: string, init: RequestInit) => { calls.push({ url, init }); const next = queue.shift() ?? { body: {} }; return new Response(next.status === 204 ? null : JSON.stringify(next.body), { status: next.status ?? 200 }); }) as unknown as typeof fetch
  };
  return { io, calls, out, err };
}

test('events sends the bearer token and prints a table, or the raw body with --json', async () => {
  const body = { events: [{ id: 'alpha', title: 'Alpha', startsAt: '2099-06-01T20:00:00-04:00', sellPriceCents: 2500, buyPriceCents: 1500, latestObservedAt: '2099-01-01T00:00:00Z' }] };
  const human = harness([{ body }]);
  assert.equal(await run(['events'], human.io), 0);
  assert.equal(human.calls[0].url, 'https://tape.example.test/api/events');
  assert.equal((human.calls[0].init.headers as Record<string, string>).authorization, 'Bearer ' + TOKEN);
  assert.match(human.out.join(''), /alpha\s+Alpha\s+2099-06-01T20:00\s+\$25\.00\s+\$15\.00/);
  const browse = harness([{ body: { events: [{ ...body.events[0], tracking: true }, { ...body.events[0], id: 'beta', title: 'Beta', tracking: false }, { ...body.events[0], id: 'old', title: 'Old', ended: true, tracking: false }] } }]);
  assert.equal(await run(['events', '--all'], browse.io), 0);
  assert.match(browse.out.join(''), /alpha\s.*\stracking\n/);
  assert.match(browse.out.join(''), /beta\s.*\snot tracking\n/);
  assert.match(browse.out.join(''), /old\s.*\sended\n/);
  const machine = harness([{ body }]);
  assert.equal(await run(['events', '--json'], machine.io), 0);
  assert.deepEqual(JSON.parse(machine.out.join('')), body);
  assert.ok(!machine.out.join('').includes(TOKEN) && !human.out.join('').includes(TOKEN));
});

test('commands make the same requests as the MCP tools', async () => {
  const cases: Array<[string[], string, string, unknown?]> = [
    [['search', 'ocula elsewhere'], 'GET', '/api/events/search?q=ocula+elsewhere', undefined],
    [['track', 'https://www.crowdvolt.com/event/x'], 'POST', '/api/events/track', { url: 'https://www.crowdvolt.com/event/x' }],
    [['events', '--all'], 'GET', '/api/events?scope=all'],
    [['join', 'e'], 'POST', '/api/events/e/tracking'],
    [['snapshot', 'a b'], 'POST', '/api/events/a%20b/refresh'],
    [['book', 'e'], 'GET', '/api/events/e/order-book/latest'],
    [['book', 'e', '--observation', 'o1'], 'GET', '/api/events/e/order-book/o1'],
    [['history', 'e'], 'GET', '/api/events/e/history'],
    [['schedule', 'e'], 'GET', '/api/events/e/schedule'],
    [['pause'], 'POST', '/api/me/collection', { paused: true }],
    [['resume'], 'POST', '/api/me/collection', { paused: false }],
    [['untrack', 'e'], 'DELETE', '/api/events/e/tracking'],
    [['alerts', 'e'], 'GET', '/api/events/e/alerts'],
    [['alerts'], 'GET', '/api/alerts'],
    [['alerts', '--event', 'ocula'], 'GET', '/api/alerts?event=ocula'],
    [['alert', 'e', 'ask', 'below', '125.5'], 'POST', '/api/events/e/alerts', { side: 'ask', direction: 'below', priceCents: 12550, ticketType: null }],
    [['alert', 'e', 'bid', 'above', '90', '--type', 'General Admission'], 'POST', '/api/events/e/alerts', { side: 'bid', direction: 'above', priceCents: 9000, ticketType: 'General Admission' }],
    [['edit-alert', 'e', 'a1', 'bid', 'below', '80'], 'PATCH', '/api/events/e/alerts/a1', { side: 'bid', direction: 'below', priceCents: 8000, ticketType: null }],
    [['delete-alert', 'e', 'a1'], 'DELETE', '/api/events/e/alerts/a1']
  ];
  for (const [argv, method, path, body] of cases) {
    const h = harness([{ body: { snapshot: null, prices: [], history: [], event: { id: 'x' } } }]);
    assert.equal(await run([...argv, '--json'], h.io), 0, argv.join(' '));
    assert.equal(h.calls[0].url, 'https://tape.example.test' + path, argv.join(' '));
    assert.equal(h.calls[0].init.method, method);
    assert.deepEqual(h.calls[0].init.body ? JSON.parse(h.calls[0].init.body as string) : undefined, body);
  }
});

test('alerts print as a table and a sentence', async () => {
  const alert = { id: 'a1', side: 'ask', ticketType: 'General Admission', direction: 'below', priceCents: 12000, matched: false, lastSentAt: null };
  const listed = harness([{ body: { alerts: [alert, { ...alert, id: 'a2', side: 'bid', ticketType: null, direction: 'above', matched: true, lastSentAt: '2099-01-01T00:00:00Z' }] } }]);
  assert.equal(await run(['alerts', 'e'], listed.io), 0);
  assert.match(listed.out.join(''), /a1\s+best ask for General Admission at or below \$120\.00\s+Waiting/);
  assert.match(listed.out.join(''), /a2\s+best bid at or above \$120\.00\s+Reached\s+2099-01-01T00:00:00Z/);
  const all = harness([{ body: { alerts: [{ ...alert, event: { id: 'e', title: 'Event', venue: 'V', startsAt: '2099-01-01T00:00:00Z', ended: false } }], truncated: true } }]);
  assert.equal(await run(['alerts'], all.io), 0);
  assert.match(all.out.join(''), /EVENT\s+ID\s+ALERT/);
  assert.match(all.out.join(''), /e\s+a1\s+best ask for General Admission/);
  assert.match(all.out.join(''), /Showing the newest 1 alerts\./);
  const empty = harness([{ body: { alerts: [] } }]);
  await run(['alerts', 'e'], empty.io);
  assert.match(empty.out.join(''), /No alerts\. Add one with: tape alert/);
  const added = harness([{ status: 201, body: { alert } }]);
  await run(['alert', 'e', 'ask', 'below', '120', '--type', 'General Admission'], added.io);
  assert.equal(added.out.join(''), 'Alert a1 added: best ask for General Admission at or below $120.00.\n');
  const gone = harness([{ status: 204, body: null }]);
  assert.equal(await run(['delete-alert', 'e', 'a1'], gone.io), 0);
});

test('a bad alert is a usage error before any request', async () => {
  for (const argv of [['alert', 'e', 'mid', 'below', '5'], ['alert', 'e', 'ask', 'under', '5'], ['alert', 'e', 'ask', 'below', 'cheap'], ['alert', 'e', 'ask', 'below', '5.005'], ['alert', 'e', 'ask', 'below'], ['edit-alert', 'e', 'ask', 'below', '5']]) {
    const h = harness([]);
    assert.equal(await run(argv, h.io), 2, argv.join(' '));
    assert.equal(h.calls.length, 0);
  }
});

test('there are no commands that write price data', async () => {
  for (const command of [['submit', 'alpha', '--file', '-'], ['delete', 'alpha', 'o1']]) {
    const run1 = harness([]);
    assert.equal(await run(command, run1.io), 2, command[0]);
    assert.equal(run1.calls.length, 0);
  }
});

test('failures exit non-zero with the error code and a sentence; --json puts the error on stdout', async () => {
  const human = harness([{ status: 404, body: { error: 'not_found' } }]);
  assert.equal(await run(['history', 'nope'], human.io), 1);
  assert.match(human.err.join(''), /Error: .*\(not_found\)/);
  assert.equal(human.out.join(''), '');
  const machine = harness([{ status: 422, body: { error: 'invalid_observation', errors: [{ code: 'currency' }] } }]);
  assert.equal(await run(['book', 'e', '--json'], machine.io), 1);
  const printed = JSON.parse(machine.out.join(''));
  assert.equal(printed.error, 'invalid_observation');
  assert.equal(printed.status, 422);
  assert.ok(printed.message.length > 10);
  assert.deepEqual(printed.details.errors, [{ code: 'currency' }]);
  const refresh = harness([{ status: 409, body: { outcome: 'busy' } }]);
  assert.equal(await run(['snapshot', 'e', '--json'], refresh.io), 1);
  assert.equal(JSON.parse(refresh.out.join('')).error, 'busy');
  const network = harness([]);
  network.io.fetch = (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch;
  assert.equal(await run(['events', '--json'], network.io), 1);
  assert.equal(JSON.parse(network.out.join('')).error, 'network');
});

test('usage and configuration problems exit 2 before any request', async () => {
  for (const [argv, env] of [
    [['events'], {}],
    [['events'], { TAPE_URL: 'https://tape.example.test' }],
    [['events'], { TAPE_URL: 'http://tape.example.test', TAPE_TOKEN: TOKEN }],
    [['events'], { TAPE_URL: 'https://tape.example.test', TAPE_TOKEN: 'sk-wrong' }],
    [['nope'], undefined], [['track'], undefined], [['events', '--bogus'], undefined], [['book', 'a', 'b'], undefined], [[], undefined]
  ] as Array<[string[], Record<string, string> | undefined]>) {
    const h = harness([], env);
    assert.equal(await run(argv, h.io), 2, argv.join(' ') + JSON.stringify(env));
    assert.equal(h.calls.length, 0);
  }
  // Plain http is fine for localhost.
  const local = harness([{ body: { events: [] } }], { TAPE_URL: 'http://localhost:8787/', TAPE_TOKEN: TOKEN });
  assert.equal(await run(['events'], local.io), 0);
  assert.equal(local.calls[0].url, 'http://localhost:8787/api/events');
});

test('login checks the token, saves it with owner-only permissions, and later commands use it', async () => {
  const h = harness([{ body: { email: 'me@example.test', role: 'member' } }, { body: { events: [] } }], { TAPE_URL: '' });
  assert.equal(await run(['login', '--token', TOKEN, '--url', 'https://tape.example.test/'], h.io), 0);
  const file = join(h.io.configDir, 'config.json');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { url: 'https://tape.example.test', token: TOKEN });
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.ok(!h.out.join('').includes(TOKEN));
  assert.equal(await run(['events', '--json'], { ...h.io, env: {} }), 0);
  assert.equal((h.calls[1].init.headers as Record<string, string>).authorization, 'Bearer ' + TOKEN);

  const rejected = harness([{ status: 401, body: { error: 'invalid_token' } }], {});
  assert.equal(await run(['login', '--token', TOKEN, '--url', 'https://tape.example.test'], rejected.io), 1);
  assert.equal(existsSync(join(rejected.io.configDir, 'config.json')), false);
  const piped = harness([{ body: { email: 'me@example.test', role: 'member' } }], {}, TOKEN + '\n');
  assert.equal(await run(['login', '--url', 'https://tape.example.test'], piped.io), 0);
});

test('the real tape binary talks HTTP, prints JSON and sets the exit code', async () => {
  const seen: Array<{ method?: string; url?: string; auth?: string }> = [];
  const server = createServer((request, response) => {
    seen.push({ method: request.method, url: request.url, auth: request.headers.authorization });
    const ok = request.headers.authorization === 'Bearer ' + TOKEN;
    response.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' }).end(JSON.stringify(ok ? { events: [] } : { error: 'invalid_token' }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  const tape = (args: string[], token: string) => new Promise<{ code: number; stdout: string }>((resolve) => {
    execFile(process.execPath, [new URL('../src/tape.ts', import.meta.url).pathname, ...args], { env: { PATH: process.env.PATH, HOME: tmpdir(), XDG_CONFIG_HOME: tmpdir(), TAPE_URL: `http://127.0.0.1:${port}`, TAPE_TOKEN: token } }, (error, stdout) => resolve({ code: error ? (error as { code?: number }).code ?? 1 : 0, stdout }));
  });
  try {
    const good = await tape(['events', '--json'], TOKEN);
    assert.equal(good.code, 0);
    assert.deepEqual(JSON.parse(good.stdout), { events: [] });
    const bad = await tape(['events', '--json'], 'tape_' + 'b'.repeat(43));
    assert.equal(bad.code, 1);
    assert.equal(JSON.parse(bad.stdout).error, 'invalid_token');
    assert.deepEqual(seen.map((s) => s.url), ['/api/events', '/api/events']);
  } finally { server.close(); }
});
