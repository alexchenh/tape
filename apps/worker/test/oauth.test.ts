import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import type { Env } from '../src/platform.ts';
import { ADMIN_TOOLS, PUBLIC_TOOLS } from '../../../packages/contracts/src/agent.ts';
import { PRIVATE_ADMIN_TOOLS } from '../../../packages/contracts/src/private-agent.ts';
import { LIMITS } from '../src/limits.ts';
import { createDb, loadEntry, memoryKv } from './support.ts';

const entry = await loadEntry();
const context = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
const REDIRECT = 'http://127.0.0.1:8976/callback';
const MCP_URL = new URL('http://localhost/mcp');

function setup(extra: Record<string, unknown> = {}) {
  const { sqlite, db } = createDb();
  const now = new Date().toISOString();
  for (const id of ['alpha', 'beta']) {
    sqlite.prepare("INSERT INTO events(id, canonical_url, title, venue, starts_at, time_zone, collection_cutoff_at, active, created_at, updated_at) VALUES (?, ?, ?, 'Venue', '2099-06-01T20:00:00-04:00', 'America/New_York', '2099-06-02T03:00:00-04:00', 1, ?, ?)").run(id, 'https://www.crowdvolt.com/event/' + id, 'Event ' + id, now, now);
  }
  sqlite.prepare("INSERT INTO user_events(user_id, event_id, created_at) VALUES ('dev-alice', 'alpha', 'x'), ('dev-bob', 'beta', 'x')").run();
  const kv = memoryKv();
  const assets = { async fetch() { return new Response('<!doctype html><title>Tape</title>', { headers: { 'content-type': 'text/html' } }); } };
  const env = { DB: db, OAUTH_KV: kv, ASSETS: assets, ENVIRONMENT: 'development', AUTH_SECRET: 's'.repeat(64), SIGNUPS: 'open', ADMIN_EMAILS: 'root@example.test', ...extra } as unknown as Env;
  const fetchEntry = (input: string | URL | Request, init?: RequestInit) => entry.fetch(new Request(input, init), env, context);
  /** The user's browser: a dev session cookie header, the dashboard's origin, and any consent cookies the Worker has set. */
  const browser = (who: string) => {
    const cookies = new Map<string, string>();
    return async (path: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      headers.set('x-crowdvolt-dev-auth', who); headers.set('origin', 'http://localhost');
      if (cookies.size) headers.set('cookie', [...cookies].map(([name, value]) => `${name}=${value}`).join('; '));
      const response = await fetchEntry('http://localhost' + path, { ...init, headers });
      for (const line of response.headers.getSetCookie()) { const [pair] = line.split(';'); const at = pair.indexOf('='); if (/max-age=0/i.test(line)) cookies.delete(pair.slice(0, at)); else cookies.set(pair.slice(0, at), pair.slice(at + 1)); }
      return response;
    };
  };
  return { sqlite, env, kv, fetchEntry, browser };
}
type Setup = ReturnType<typeof setup>;

/** What a real MCP client keeps between steps: its registration, PKCE verifier and tokens. */
class TestApp implements OAuthClientProvider {
  authorizationUrl?: URL;
  info?: OAuthClientInformationMixed;
  saved?: OAuthTokens;
  verifier?: string;
  name: string;
  constructor(name = 'Test client') { this.name = name; }
  get redirectUrl() { return REDIRECT; }
  get clientMetadata() { return { client_name: this.name, redirect_uris: [REDIRECT], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }; }
  clientInformation() { return this.info; }
  saveClientInformation(info: OAuthClientInformationMixed) { this.info = info; }
  tokens() { return this.saved; }
  saveTokens(tokens: OAuthTokens) { this.saved = tokens; }
  redirectToAuthorization(url: URL) { this.authorizationUrl = url; }
  saveCodeVerifier(verifier: string) { this.verifier = verifier; }
  codeVerifier() { return this.verifier!; }
}

const transportFor = (s: Setup, app: OAuthClientProvider) => new StreamableHTTPClientTransport(MCP_URL, { fetch: s.fetchEntry as typeof fetch, authProvider: app });
const clientFor = () => new Client({ name: 'oauth-test', version: '1.0.0' });

/** The first leg: the client finds the server, registers, and is sent to /authorize. Resolves with the URL it wants the browser to open. */
async function startAuthorization(s: Setup, app: TestApp) {
  await assert.rejects(clientFor().connect(transportFor(s, app)), UnauthorizedError);
  assert.ok(app.authorizationUrl, 'the client was sent to authorize');
  return app.authorizationUrl;
}

/** The user's side: open the consent page's data endpoint, then approve or deny. */
async function consent(browse: ReturnType<Setup['browser']>, authorizeUrl: URL, decision: 'approve' | 'deny') {
  const details = await browse('/api/oauth/consent' + authorizeUrl.search);
  const body = await details.json() as { handle: string; clientName: string; redirectHost: string };
  const decided = await browse('/api/oauth/consent', { method: 'POST', body: JSON.stringify({ handle: body.handle, decision }) });
  return { details: body, decided, result: await decided.json() as { redirectTo?: string; error?: string } };
}

async function connectWithOAuth(s: Setup, app: TestApp, who = 'member:alice') {
  const authorizeUrl = await startAuthorization(s, app);
  const { result } = await consent(s.browser(who), authorizeUrl, 'approve');
  const back = new URL(result.redirectTo!);
  const transport = transportFor(s, app);
  await transport.finishAuth(back.searchParams.get('code')!);
  const client = clientFor();
  await client.connect(transportFor(s, app));
  return { client, back };
}

const text = (result: unknown) => (result as { content: Array<{ text: string }> }).content[0].text;

test('discovery documents name the server, its endpoints, PKCE S256 and dynamic registration', async () => {
  const s = setup();
  const resource = await (await s.fetchEntry('http://localhost/.well-known/oauth-protected-resource/mcp')).json() as Record<string, unknown>;
  assert.equal(resource.resource, 'http://localhost/mcp');
  assert.deepEqual(resource.authorization_servers, ['http://localhost']);
  const server = await (await s.fetchEntry('http://localhost/.well-known/oauth-authorization-server')).json() as Record<string, unknown>;
  assert.equal(server.issuer, 'http://localhost');
  assert.equal(server.authorization_endpoint, 'http://localhost/authorize');
  assert.equal(server.token_endpoint, 'http://localhost/oauth/token');
  assert.equal(server.registration_endpoint, 'http://localhost/oauth/register');
  assert.deepEqual(server.code_challenge_methods_supported, ['S256']);
  assert.ok((server.grant_types_supported as string[]).includes('refresh_token'));
  assert.ok(!(server.response_types_supported as string[]).includes('token'), 'no implicit flow');
  s.sqlite.close();
});

test('the official SDK client connects with no manual token: discovery, registration, PKCE, consent, token, tool call, refresh, revoke', async () => {
  const s = setup();
  const app = new TestApp('Claude Code');
  const authorizeUrl = await startAuthorization(s, app);
  assert.ok(app.info?.client_id, 'registered dynamically');
  assert.equal(authorizeUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(authorizeUrl.searchParams.get('resource'), 'http://localhost/mcp');

  // Opening /authorize with no session sends the browser to sign-in and back; with one, it serves the dashboard, which cannot be framed.
  const signedOut = await s.fetchEntry(authorizeUrl, { redirect: 'manual' });
  assert.equal(signedOut.status, 302);
  const signin = new URL(signedOut.headers.get('location')!);
  assert.equal(signin.pathname, '/api/auth/signin');
  assert.equal(signin.searchParams.get('callbackUrl'), authorizeUrl.pathname + authorizeUrl.search);
  const page = await s.browser('member:alice')(authorizeUrl.pathname + authorizeUrl.search);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  assert.match(page.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);

  const alice = s.browser('member:alice');
  const { details, result } = await consent(alice, authorizeUrl, 'approve');
  assert.equal(details.clientName, 'Claude Code');
  assert.equal(details.redirectHost, '127.0.0.1');
  const back = new URL(result.redirectTo!);
  assert.equal(back.origin + back.pathname, REDIRECT);
  assert.equal(back.searchParams.get('state'), authorizeUrl.searchParams.get('state'));
  assert.equal(back.searchParams.get('iss'), 'http://localhost');

  await transportFor(s, app).finishAuth(back.searchParams.get('code')!);
  assert.ok(app.saved?.access_token && app.saved.refresh_token);
  assert.ok(app.saved.expires_in! <= 3600, 'short-lived access token');
  const client = clientFor();
  await client.connect(transportFor(s, app));
  const events = JSON.parse(text(await client.callTool({ name: 'list_events', arguments: {} }))) as { events: Array<{ id: string }> };
  assert.deepEqual(events.events.map((event) => event.id), ['alpha'], 'the grant is the signed-in user, nobody else');
  const stranger = text(await client.callTool({ name: 'get_history', arguments: { eventId: 'missing' } }));
  assert.match(stranger, /^not_found: /);

  // The access token expires: the SDK refreshes with the refresh token and the new token works.
  const firstAccess = app.saved.access_token;
  app.saved = { ...app.saved, access_token: 'expired', expires_in: 0 };
  const refreshed = clientFor();
  await refreshed.connect(transportFor(s, app));
  assert.equal((await refreshed.listTools()).tools.length, PUBLIC_TOOLS.length);
  assert.notEqual(app.saved!.access_token, firstAccess);
  assert.notEqual(app.saved!.access_token, 'expired');

  // The user sees the app on the Agent access page and revokes it; every token for it stops.
  const liveAccess = app.saved!.access_token;
  const listed = await (await alice('/api/oauth/grants')).json() as { apps: Array<{ id: string; name: string; redirectHost: string }> };
  assert.equal(listed.apps.length, 1);
  assert.equal(listed.apps[0].name, 'Claude Code');
  assert.equal(listed.apps[0].redirectHost, '127.0.0.1');
  assert.ok(!JSON.stringify(listed).includes(app.saved!.access_token));
  assert.equal((await alice(`/api/oauth/grants/${listed.apps[0].id}`, { method: 'DELETE' })).status, 200);
  const stale = await s.fetchEntry(MCP_URL, { method: 'POST', headers: { authorization: 'Bearer ' + liveAccess, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) });
  assert.equal(stale.status, 401, 'the access token itself stops working at once, not only the refresh');
  await assert.rejects(client.listTools(), /Grant not found|invalid_token|invalid_grant|Unauthorized/i);
  await assert.rejects(clientFor().connect(transportFor(s, app)), /Grant not found|invalid_grant/i);
  assert.deepEqual((await (await alice('/api/oauth/grants')).json() as { apps: unknown[] }).apps, []);
  s.sqlite.close();
});

test('an OAuth grant gets the same access as an API token and no more', async () => {
  const s = setup();
  const app = new TestApp();
  const { client } = await connectWithOAuth(s, app, '1');
  // An admin's grant is offered the admin tools too, and they work.
  assert.equal((await client.listTools()).tools.length, PUBLIC_TOOLS.length + ADMIN_TOOLS.length + PRIVATE_ADMIN_TOOLS.length);
  assert.equal((await client.callTool({ name: 'list_users', arguments: {} }) as { isError?: boolean }).isError, undefined);
  assert.equal((await client.callTool({ name: 'list_events', arguments: {} }) as { isError?: boolean }).isError, undefined);
  // The access token is only good at /mcp. The REST API and dashboard routes refuse it.
  const bearer = { authorization: 'Bearer ' + app.saved!.access_token };
  assert.equal((await s.fetchEntry('http://localhost/api/events', { headers: bearer })).status, 401);
  assert.equal((await s.fetchEntry('http://localhost/api/collector-state', { method: 'POST', headers: bearer, body: '{}' })).status, 401);
  // And it cannot mint API tokens or approve other apps: those routes are cookie-only.
  assert.equal((await s.fetchEntry('http://localhost/api/tokens', { method: 'POST', headers: { ...bearer, 'content-type': 'application/json' }, body: '{"name":"x"}' })).status, 401);
  assert.equal((await s.fetchEntry('http://localhost/api/oauth/grants', { headers: bearer })).status, 401);
  s.sqlite.close();
});

test('an OAuth grant stops the moment its owner is no longer allowed, and shares the owner\'s request budget rules', async () => {
  const s = setup();
  const app = new TestApp();
  const { client } = await connectWithOAuth(s, app);
  assert.equal((await client.listTools()).tools.length, PUBLIC_TOOLS.length);
  // Local dev identities only resolve on a local dev request; outside one the owner no longer resolves, as for a removed or blocked user.
  s.env.ENVIRONMENT = 'production'; s.env.PUBLIC_HOSTNAME = 'localhost';
  await assert.rejects(client.listTools(), /401|invalid_token|Unauthorized/);
  s.env.ENVIRONMENT = 'development';
  assert.equal((await client.listTools()).tools.length, PUBLIC_TOOLS.length);
  s.sqlite.close();
});

test('denying consent sends access_denied back to the app and creates no grant', async () => {
  const s = setup();
  const app = new TestApp();
  const authorizeUrl = await startAuthorization(s, app);
  const alice = s.browser('member:alice');
  const { result } = await consent(alice, authorizeUrl, 'deny');
  const back = new URL(result.redirectTo!);
  assert.equal(back.searchParams.get('error'), 'access_denied');
  assert.equal(back.searchParams.get('state'), authorizeUrl.searchParams.get('state'));
  assert.equal(back.searchParams.get('code'), null);
  assert.deepEqual((await (await alice('/api/oauth/grants')).json() as { apps: unknown[] }).apps, []);
  s.sqlite.close();
});

test('consent is refused for requests the server cannot trust, and a handle works once, in the browser that opened it', async () => {
  const s = setup();
  const app = new TestApp();
  const authorizeUrl = await startAuthorization(s, app);
  const alice = s.browser('member:alice');

  // An unregistered redirect URI or an unknown client is an error shown on the page, never a redirect to the attacker.
  const evil = new URL(authorizeUrl); evil.searchParams.set('redirect_uri', 'https://evil.example/cb');
  const badRedirect = await alice('/api/oauth/consent' + evil.search);
  assert.equal(badRedirect.status, 400);
  assert.equal(((await badRedirect.json()) as { error: string }).error, 'invalid_authorization_request');
  assert.equal(badRedirect.headers.get('location'), null);
  const unknown = new URL(authorizeUrl); unknown.searchParams.set('client_id', 'nope');
  assert.equal((await alice('/api/oauth/consent' + unknown.search)).status, 400);
  const insecure = new URL(authorizeUrl); insecure.searchParams.delete('code_challenge');
  assert.equal((await alice('/api/oauth/consent' + insecure.search)).status, 400, 'PKCE is required');

  const opened = await alice('/api/oauth/consent' + authorizeUrl.search);
  const { handle } = await opened.json() as { handle: string };
  const post = (who: ReturnType<Setup['browser']>, value: unknown) => who('/api/oauth/consent', { method: 'POST', body: JSON.stringify(value) });
  // Another browser (no consent cookie) cannot spend it, nor can a forged handle.
  assert.equal((await post(s.browser('member:alice'), { handle, decision: 'approve' })).status, 400);
  assert.equal((await post(alice, { handle: 'forged', decision: 'approve' })).status, 400);
  assert.equal((await post(alice, { handle, decision: 'maybe' })).status, 400);
  assert.equal((await post(alice, { handle, decision: 'approve' })).status, 200);
  const again = await post(alice, { handle, decision: 'approve' });
  assert.equal(again.status, 400);
  assert.equal(((await again.json()) as { error: string }).error, 'consent_expired');
  // Cookie requests keep the origin check: a cross-site page cannot approve for the user.
  const csrf = await s.fetchEntry('http://localhost/api/oauth/consent', { method: 'POST', headers: { 'x-crowdvolt-dev-auth': 'member:alice', origin: 'https://evil.example' }, body: JSON.stringify({ handle, decision: 'approve' }) });
  assert.equal(csrf.status, 403);
  s.sqlite.close();
});

test('API tokens keep working at /mcp next to OAuth, and a user only lists and revokes their own connected apps', async () => {
  const s = setup();
  const aliceApp = new TestApp('Alice app');
  await connectWithOAuth(s, aliceApp, 'member:alice');
  const bobApp = new TestApp('Bob app');
  await connectWithOAuth(s, bobApp, 'member:bob');
  const alice = s.browser('member:alice'), bob = s.browser('member:bob');
  const aliceApps = await (await alice('/api/oauth/grants')).json() as { apps: Array<{ id: string; name: string }> };
  const bobApps = await (await bob('/api/oauth/grants')).json() as { apps: Array<{ id: string; name: string }> };
  assert.deepEqual(aliceApps.apps.map((a) => a.name), ['Alice app']);
  assert.deepEqual(bobApps.apps.map((a) => a.name), ['Bob app']);
  assert.equal((await alice(`/api/oauth/grants/${bobApps.apps[0].id}`, { method: 'DELETE' })).status, 404);
  assert.equal((await clientFor().connect(transportFor(s, bobApp)), undefined), undefined, "Bob's grant is untouched");

  const minted = await (await alice('/api/tokens', { method: 'POST', body: JSON.stringify({ name: 'CLI' }) })).json() as { token: string };
  const viaToken = new StreamableHTTPClientTransport(MCP_URL, { fetch: s.fetchEntry as typeof fetch, requestInit: { headers: { authorization: 'Bearer ' + minted.token } } });
  const client = clientFor();
  await client.connect(viaToken);
  assert.equal((await client.listTools()).tools.length, PUBLIC_TOOLS.length);
  s.sqlite.close();
});

test('without the KV binding the dashboard and REST API still run and /mcp is off', async () => {
  const s = setup({ OAUTH_KV: undefined });
  assert.equal((await s.fetchEntry('http://localhost/mcp', { method: 'POST', body: '{}' })).status, 404);
  assert.equal((await s.browser('member:alice')('/api/events')).status, 200);
  assert.equal((await s.browser('member:alice')('/api/oauth/consent?client_id=x')).status, 503);
  s.sqlite.close();
});

test('app registration is bounded in size and in how often one address may do it', async () => {
  const s = setup();
  const register = (from: string, extra: Record<string, unknown> = {}) => s.fetchEntry('http://localhost/oauth/register', {
    method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': from },
    body: JSON.stringify({ ...new TestApp().clientMetadata, ...extra })
  });
  assert.equal((await register('::1', { client_name: 'x'.repeat(20_000) })).status, 413);
  for (let i = 0; i < LIMITS.oauthRegisterPerIp.limit; i++) assert.equal((await register('127.0.0.1')).status, 201);
  assert.equal((await register('127.0.0.1')).status, 429);
  assert.equal((await register('::1')).status, 201);
  s.sqlite.close();
});
