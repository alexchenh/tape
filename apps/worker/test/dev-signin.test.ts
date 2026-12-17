import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import worker from '../src/index.ts';
import type { Env } from '../src/platform.ts';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { MIGRATIONS } from './support.ts';

function createDb() {
  const sqlite = new DatabaseSync(':memory:');
  for (const migration of MIGRATIONS) sqlite.exec(readFileSync(new URL('../migrations/' + migration, import.meta.url), 'utf8'));
  const db = { prepare(query: string) {
    const statement = sqlite.prepare(query); let values: unknown[] = [];
    return { bind(...args: unknown[]) { values = args; return this; },
      async first() { return statement.get(...values as never[]) ?? null; },
      async all() { return { results: statement.all(...values as never[]) }; },
      async run() { statement.run(...values as never[]); return { success: true }; } };
  } } as unknown as Env['DB'];
  return { db };
}

const call = (env: Partial<Env>, url: string, headers: Record<string, string> = {}, method = 'GET') => worker.fetch(new Request(url, { method, headers, redirect: 'manual' }), env as Env);

test('dev sign-in sets a cookie that authenticates local requests and reports the agent session', async () => {
  const { db } = createDb();
  const env = { DB: db, ENVIRONMENT: 'development' };
  assert.equal((await call(env, 'http://localhost:8787/api/events')).status, 403);
  const signin = await call(env, 'http://localhost:8787/api/dev/signin?next=/%23/events');
  assert.equal(signin.status, 302);
  assert.equal(signin.headers.get('location'), '/#/events');
  const cookie = signin.headers.get('set-cookie')!;
  assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Strict/);
  const jar = { cookie: cookie.split(';')[0] };
  assert.equal((await call(env, 'http://127.0.0.1:8787/api/events', jar)).status, 200);
  assert.deepEqual(await (await call(env, 'http://localhost:8787/api/auth/session', jar)).json(), { user: { email: 'agent@localhost' } });
  const out = await call(env, 'http://localhost:8787/api/dev/signout', jar);
  assert.match(out.headers.get('set-cookie')!, /Max-Age=0/);
});

test('dev sign-in never redirects off-site', async () => {
  const { db } = createDb();
  for (const next of ['//evil.test', 'https://evil.test', '/\\evil.test']) {
    const response = await call({ DB: db, ENVIRONMENT: 'development' }, 'http://localhost/api/dev/signin?next=' + encodeURIComponent(next));
    assert.equal(response.headers.get('location'), '/', next);
  }
});

test('dev sign-in is unavailable unless ENVIRONMENT is development', async () => {
  const { db } = createDb();
  for (const environment of ['production', undefined, 'Development', 'staging']) {
    const env = { DB: db, ENVIRONMENT: environment, PUBLIC_HOSTNAME: 'localhost' };
    assert.equal((await call(env, 'http://localhost/api/dev/signin')).status, 404, String(environment));
    const forged = { cookie: 'tape_dev_agent=1', 'x-crowdvolt-dev-auth': '1' };
    assert.equal((await call(env, 'http://localhost/api/events', forged)).status, 403, String(environment));
    assert.equal((await call(env, 'http://localhost/', forged)).status, 302, 'root redirects to sign-in');
  }
});

test('dev sign-in is refused for non-loopback hosts and requests that came through Cloudflare', async () => {
  const { db } = createDb();
  const env = { DB: db, ENVIRONMENT: 'development' };
  const forged = { cookie: 'tape_dev_agent=1', 'x-crowdvolt-dev-auth': '1' };
  assert.equal((await call(env, 'https://tape.alexchen.dev/api/dev/signin')).status, 403 /* host not allowed */);
  assert.equal((await call({ ...env, PUBLIC_HOSTNAME: 'tape.example' }, 'https://tape.example/api/dev/signin')).status, 404);
  assert.equal((await call({ ...env, PUBLIC_HOSTNAME: 'tape.example' }, 'https://tape.example/api/events', forged)).status, 403);
  for (const edge of [{ 'cf-ray': 'abc' }, { 'cf-connecting-ip': '1.2.3.4' }]) {
    assert.ok([403, 404].includes((await call(env, 'http://localhost/api/dev/signin', edge)).status), 'edge requests never get a cookie');
    assert.equal((await call(env, 'http://localhost/api/events', { ...forged, ...edge })).status, 403);
  }
  assert.equal((await call(env, 'http://localhost/api/dev/signin', {}, 'POST')).status, 405);
});

test('dev sign-in works under cf dev, which sets cf-connecting-ip to the loopback address', async () => {
  const { db } = createDb();
  const env = { DB: db, ENVIRONMENT: 'development' };
  for (const ip of ['::1', '127.0.0.1']) assert.equal((await call(env, 'http://localhost:8787/api/dev/signin', { 'cf-connecting-ip': ip })).status, 302);
});
