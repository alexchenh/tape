import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import worker from '../src/index.ts';
import { ADMIN_TOOLS, PUBLIC_TOOLS, TOOLS } from '../../../packages/contracts/src/agent.ts';
import { COMMANDS } from '../../../packages/cli/src/tape.ts';
import { tokenMayCall } from '../src/tokens.ts';
import type { Env } from '../src/platform.ts';
import { createDb, memoryKv } from './support.ts';

/**
 * Agents (MCP and the tape CLI) must be able to do what the dashboard does, unless a person decided they should not.
 * Every signed-in API route the Worker serves is classified here, so adding a route without deciding about agents fails CI:
 *
 *   - covered by a tool: nothing to write. The tools in packages/contracts/src/agent.ts are read as they are.
 *   - AGENT_SUPPORT: an agent may call it, but it is not a tool (the CLI uses it).
 *   - HUMAN_ONLY: a person's decision that agents stay out, with the reason. The token allowlist must refuse it.
 *
 * Fix a failure by adding a tool (and opening the route in tokens.ts), or by adding the route below with a reason.
 */

const AGENT_SUPPORT: Record<string, string> = {
  'GET /api/me': 'The tape login command calls it to check a token and show who it belongs to.'
};

const HUMAN_ONLY: Record<string, string> = {
  'POST /api/me/profile': 'Name and profile choices belong to the person, not to something acting for them.',
  'POST /api/me/visibility': 'Whether the person is shown to other trackers is their own decision.',
  'GET /api/events/:/share-ref': 'Share-link references are issued to a person in a signed-in browser.',
  'GET /api/public/events/:': 'The signed-out event preview is for people opening public event links.',
  'HEAD /api/public/events/:': 'The signed-out event preview is for people opening public event links.',
  'POST /api/me/avatar': 'Profile picture.',
  'DELETE /api/me/avatar': 'Profile picture.',
  'GET /api/avatars/:': 'Serves profile pictures to the dashboard.',
  'POST /api/feedback': 'Feedback goes to the owner from the person, in their own words.',
  'GET /api/overview': 'A dashboard summary of data the tools already return (list_events, get_history).',
  'POST /api/events': 'Adding an event by hand needs a page read first. track_event does the lookup and the add in one call.',
  'POST /api/events/lookup': 'The first half of adding an event. track_event does the lookup and the add in one call.',
  'GET /api/collector-status': 'Feeds the dashboard banner. A tool call reports the same outcome when collection is unavailable.',
  'POST /api/admin/impersonation': 'Viewing as someone else is a browser cookie, so it means nothing to an agent.',
  'POST /api/admin/impersonation/stop': 'Admin viewing as someone else.',
  'GET /api/tokens': 'Token management is for a signed-in browser, so a leaked token cannot mint or list others.',
  'POST /api/tokens': 'Token management is for a signed-in browser, so a leaked token cannot mint or list others.',
  'DELETE /api/tokens/:': 'Token management is for a signed-in browser, so a leaked token cannot mint or list others.',
  'GET /api/oauth/consent': 'Approving an app connection is a person clicking Allow in a browser.',
  'POST /api/oauth/consent': 'Approving an app connection is a person clicking Allow in a browser.',
  'GET /api/oauth/grants': 'Connected apps are managed in a signed-in browser.',
  'DELETE /api/oauth/grants/:': 'Connected apps are managed in a signed-in browser.',
  // Everything under /api/chat/. The chat is itself an agent, and its changes wait for a person, so no agent may reach it.
  'GET /api/chat/:': 'The in-app chat is for the signed-in person. Agents already have these tools directly.',
  'POST /api/chat/:': 'Confirming what the chat proposed is the person clicking, so an agent must never reach it.',
  'PUT /api/chat/:': 'Chat instructions, skills and defaults belong to the person.',
  'PATCH /api/chat/:': 'Which outside tools may run without a click is the person\'s decision.',
  'DELETE /api/chat/:': 'Conversations, memories and added servers are the person\'s to remove.',
};

type Route = { method: string; path: string };

/** `:` stands for any one dynamic segment, so `/api/events/abc/alerts` and `/api/events/:id/alerts` compare equal. */
const normalize = (path: string) => path.split('?')[0].replace(/:[A-Za-z]+/g, ':').replace(/EVENT_ID|ALERT_ID|OBSERVATION_ID|USER_ID|TABLE_NAME|FEEDBACK_ID/g, ':');

/** What each tool asks of the API, read from the registry itself. Placeholder arguments stand in for ids. */
function toolRoutes(): Array<Route & { tool: string }> {
  const args = { userId: 'USER_ID', table: 'TABLE_NAME', eventId: 'EVENT_ID', alertId: 'ALERT_ID', observationId: 'OBSERVATION_ID', id: 'FEEDBACK_ID', url: 'https://www.crowdvolt.com/event/x', paused: true, side: 'ask', direction: 'below', price: 1 };
  // A build's own tools ask for its own routes, which route() does not list. That build tests them itself.
  return [...PUBLIC_TOOLS, ...ADMIN_TOOLS].flatMap((tool) => {
    const requests = [tool.request(args)];
    // A tool whose event id is optional asks for a different route without it.
    if (tool.input.eventId?.isOptional()) requests.push(tool.request({ ...args, eventId: undefined }));
    return requests.map((request) => ({ tool: tool.name, method: request.method, path: normalize(request.path) }));
  });
}

/**
 * Every /api path the signed-in router (`route()` in src/index.ts) handles, with the methods that can be read off the same line.
 * It reads the source on purpose: it is the only place that lists the routes, and a new one has to show up here to be noticed.
 * It sees literal paths, and the regex matches with their alternatives (the per-event and admin routes). The methods of the per-event
 * routes cannot be read from the source, so `eventRouteMethods` asks the router itself.
 */
function workerRoutes(): Map<string, Set<string>> {
  const source = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
  const start = source.search(/export async function route\(/);
  assert.ok(start >= 0, 'could not find route() in src/index.ts, so the parity test cannot read the routes');
  const region = source.slice(start, source.indexOf('\nexport default', start));
  const found = new Map<string, Set<string>>();
  const add = (path: string, methods: string[] = []) => { const set = found.get(normalize(path)) ?? new Set<string>(); methods.forEach((method) => set.add(method)); found.set(normalize(path), set); };
  const methodsOn = (line: string) => [...line.matchAll(/request\.method === '(\w+)'/g)].map((match) => match[1]);
  for (const line of region.split('\n')) {
    for (const match of line.matchAll(/url\.pathname === '(\/api\/[^']+)'/g)) add(match[1], methodsOn(line));
  }
  for (const match of region.matchAll(/const (\w+) = url\.pathname\.match\((\/\^\\\/api\\\/.+?\$\/)\)/g)) {
    const [, name, literal] = match;
    const methods = region.split('\n').filter((line) => line.includes(name + ' &&')).flatMap(methodsOn);
    const body = literal.slice(2, -2).replaceAll('\\/', '/').replaceAll('([^/]+)', ':id').replaceAll('(.+)', ':rest');
    const group = body.match(/\(([^()]*\|[^()]*(?:\([^()]*\)[^()]*)*)\)$/);
    if (!group) { add(body, methods); continue; }
    const prefix = body.slice(0, group.index);
    for (const alternative of group[1].split('|')) {
      const optional = '(?:/[^/]+)?';
      const variants = alternative.includes(optional) ? [alternative.replace(optional, ''), alternative.replace(optional, '/:id')] : [alternative];
      for (const variant of variants) add(prefix + variant.replace('/.+', '/:rest'), []);
    }
  }
  if (source.includes('const publicPreview = url.pathname.match(')) add('/api/public/events/:', ['GET', 'HEAD']);
  return found;
}

/**
 * Which methods the per-event routes answer, found by calling the real router as a person who tracks an event and has one alert.
 * A method counts as served unless the answer is 405 or the router's generic 404. Each probe gets a fresh database, because some
 * methods change it (stop tracking, delete an alert).
 */
async function eventRouteMethods(paths: string[]): Promise<Map<string, Set<string>>> {
  const served = new Map<string, Set<string>>();
  for (const path of paths) {
    for (const method of ['GET', 'POST', 'PATCH', 'PUT', 'DELETE']) {
      const { sqlite, db } = createDb();
      const now = new Date().toISOString();
      sqlite.prepare("INSERT INTO events(id, canonical_url, title, venue, starts_at, time_zone, collection_cutoff_at, active, created_at, updated_at) VALUES ('alpha', 'https://www.crowdvolt.com/event/alpha', 'Alpha', 'Venue', '2099-06-01T20:00:00-04:00', 'America/New_York', '2099-06-02T03:00:00-04:00', 1, ?, ?)").run(now, now);
      sqlite.prepare("INSERT INTO user_events(user_id, event_id, created_at) VALUES ('dev-alice', 'alpha', 'x')").run();
      sqlite.prepare("INSERT INTO event_alerts(id, user_id, event_id, side, ticket_type, direction, price_cents, matched, created_at) VALUES ('alert1', 'dev-alice', 'alpha', 'ask', NULL, 'below', 5000, 0, ?)").run(now);
      const env = { DB: db, OAUTH_KV: memoryKv(), ENVIRONMENT: 'development', AUTH_SECRET: 's'.repeat(64), SIGNUPS: 'open' } as unknown as Env;
      const concretePath = path.replace('/alerts/:', '/alerts/alert1').replace('/order-book/:', '/order-book/latest').replace('/events/:', '/events/alpha');
      const headers = { 'x-crowdvolt-dev-auth': 'member:alice', origin: 'http://localhost', 'content-type': 'application/json' };
      let status = 500, error: unknown = null;
      try {
        const response = await worker.fetch(new Request('http://localhost' + concretePath, { method, headers, ...(method === 'GET' ? {} : { body: '{}' }) }), env);
        status = response.status;
        error = ((await response.json().catch(() => null)) as { error?: string } | null)?.error ?? null;
      } catch { /* a handler that throws is still a handler */ }
      sqlite.close();
      if (status === 405 || (status === 404 && error === 'not_found')) continue;
      served.set(path, (served.get(path) ?? new Set()).add(method));
    }
  }
  return served;
}

const asRoute = (key: string): Route => { const [method, path] = key.split(' '); return { method, path }; };
const concrete = (path: string) => path.replaceAll(':', 'x');

test('every API route the Worker serves is an agent tool, agent support, or a recorded human-only decision', async () => {
  const classified = new Map<string, Set<string>>();
  for (const { method, path } of [...toolRoutes(), ...Object.keys(AGENT_SUPPORT).map(asRoute), ...Object.keys(HUMAN_ONLY).map(asRoute)]) {
    classified.set(normalize(path), (classified.get(normalize(path)) ?? new Set()).add(method));
  }
  const served = workerRoutes();
  assert.ok(served.size > 25, 'the route reader found suspiciously few routes: ' + served.size);
  const unclassified = [...served.keys()].filter((path) => !classified.has(path));
  assert.deepEqual(unclassified, [], `These routes have no agent tool and no HUMAN_ONLY entry. Add a tool in packages/contracts/src/agent.ts (and open the route in src/tokens.ts), or add "METHOD path" to HUMAN_ONLY in this file with the reason:\n${unclassified.join('\n')}`);
  const stale = [...classified.keys()].filter((path) => !served.has(path));
  assert.deepEqual(stale, [], `These classified routes are no longer in route(). Remove them here:\n${stale.join('\n')}`);
  const probed = await eventRouteMethods([...served.keys()].filter((path) => path.startsWith('/api/events/:/')));
  for (const [path, methods] of probed) served.set(path, new Set([...(served.get(path) ?? []), ...methods]));
  for (const [path, methods] of served) {
    const missing = [...methods].filter((method) => !classified.get(path)!.has(method));
    assert.deepEqual(missing, [], `${path} now answers ${missing.join(', ')} with no tool and no HUMAN_ONLY entry.`);
  }
  for (const path of probed.keys()) {
    const gone = [...classified.get(path)!].filter((method) => !probed.get(path)!.has(method));
    assert.deepEqual(gone, [], `${path} is classified for ${gone.join(', ')}, but the router does not answer that method any more. Remove the entry.`);
  }
});

test('the token allowlist opens exactly what the tools and agent support use, and nothing a person kept to themselves', () => {
  for (const { tool, method, path } of toolRoutes()) assert.ok(tokenMayCall(method, concrete(path)), `${tool} (${method} ${path}) is refused for tokens, so the tool would fail with token_forbidden`);
  for (const key of Object.keys(AGENT_SUPPORT)) { const { method, path } = asRoute(key); assert.ok(tokenMayCall(method, concrete(path)), `${key} is agent support but tokens are refused`); }
  for (const key of Object.keys(HUMAN_ONLY)) { const { method, path } = asRoute(key); assert.equal(tokenMayCall(method, concrete(path)), false, `${key} is human only but a token may call it`); }
});

/** Lists that are not narrowed by event, with why. Anything else that lists takes `event`, so a question about one artist shows only that. */
const NOT_BY_EVENT: Record<string, string> = {
  list_events: 'It is the list of events. Its names are what the others are narrowed by.',
  list_notifications: 'A short feed of the newest ones.',
  list_users: 'People, not events.',
  list_chat_feedback: 'Ratings of chat answers, not events.',
  list_audit_log: 'Narrowed by table, row and actor.',
  list_tables: 'The database\u2019s tables.'
};

test('every list an agent can read narrows to the event asked about, or says why not', () => {
  const lists = TOOLS.filter((tool) => tool.name.startsWith('list_'));
  const missing = lists.filter((tool) => !('event' in tool.input) && !(tool.name in NOT_BY_EVENT)).map((tool) => tool.name);
  assert.deepEqual(missing, [], `These lists cannot be narrowed to one event, so a question about one shows all of them. Give each an \`event\` input (see list_alerts), or add it to NOT_BY_EVENT with the reason: ${missing.join(', ')}`);
  assert.deepEqual(Object.keys(NOT_BY_EVENT).filter((name) => !lists.some((tool) => tool.name === name && !('event' in tool.input))), [], 'remove the entries that no longer apply');
});

test('every tool has a CLI command, so an agent with a shell can do what one with MCP can', () => {
  const reached = new Set(Object.values(COMMANDS).flatMap(({ tool }) => typeof tool === 'string' ? [tool] : [tool({}), tool({ confirm: true, sync: true })]));
  assert.deepEqual(TOOLS.map((tool) => tool.name).filter((name) => !reached.has(name)), [], 'Add a command in packages/cli/src/tape.ts for these tools.');
});

test('track_event documents the best-effort first collection result', () => {
  const description = TOOLS.find((tool) => tool.name === 'track_event')?.description;
  assert.ok(description);
  assert.match(description, /collection "started" or "queued_for_cron"/);
  assert.match(description, /Joining an existing event does not request an immediate collection/);
});

test('a route has one classification, and every human-only decision says why', () => {
  const covered = new Set(toolRoutes().map(({ method, path }) => `${method} ${path}`));
  for (const key of [...Object.keys(AGENT_SUPPORT), ...Object.keys(HUMAN_ONLY)]) assert.ok(!covered.has(key), `${key} is also covered by a tool`);
  assert.deepEqual(Object.keys(AGENT_SUPPORT).filter((key) => key in HUMAN_ONLY), []);
  for (const reason of [...Object.values(AGENT_SUPPORT), ...Object.values(HUMAN_ONLY)]) assert.match(reason, /^[A-Z].*[.]$/);
});

test('the parity check notices a route that nobody classified (a canary, so the check cannot pass by reading nothing)', () => {
  const served = workerRoutes();
  for (const path of ['/api/events/:/alerts', '/api/events/:/alerts/:', '/api/events/:/order-book/:', '/api/me/collection', '/api/tokens/:', '/api/admin/users/:/archive']) assert.ok(served.has(path), path);
});
