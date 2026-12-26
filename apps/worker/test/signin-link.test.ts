import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createAuthHarness } from './support.ts';
import { LIMITS } from '../src/limits.ts';

const pairs = (response: Response) => response.headers.getSetCookie().map((value) => value.split(';')[0]);
const session = (response: Response) => pairs(response).find((value) => value.includes('session-token=') && !value.endsWith('='));

function setup() {
  const harness = createAuthHarness();
  const sent: string[] = [];
  (harness.env as unknown as { AUTH_EMAIL: { send(email: { text: string }): Promise<void> } }).AUTH_EMAIL.send = async (email) => { sent.push(email.text); };
  // No cookies of its own: what a browser that has never been here sends.
  const call = (url: string, init: RequestInit = {}) => harness.api(String((init.headers as Record<string, string> | undefined)?.cookie ?? ''), url.replace('https://tape.example', ''), init);
  let visitor = 0;
  async function ask(email: string, headers: Record<string, string> = {}) {
    const csrf = await call('/api/auth/csrf');
    const { csrfToken } = await csrf.json() as { csrfToken: string };
    const cookie = pairs(csrf).join('; ');
    const before = sent.length;
    const response = await call('/api/auth/signin/email', { method: 'POST', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': `203.0.113.${visitor++}`, ...headers }, body: new URLSearchParams({ csrfToken, email, callbackUrl: 'https://tape.example/' }) });
    const link = sent.length > before ? new URL(sent.at(-1)!.match(/https:\/\/\S+/)![0]) : null;
    return { response, link, cookie: [cookie, ...pairs(response)].join('; ') };
  }
  return { ...harness, call, ask };
}

test('a link opened where it was not asked for says whose account it opens, and signs in only on the button', async () => {
  const { sqlite, call, ask } = setup();
  const { link } = await ask('sender@example.test');

  const opened = await call(link!.href);
  assert.equal(opened.status, 200);
  assert.equal(session(opened), undefined);
  assert.match(await opened.text(), /sender@example\.test/);

  for (const path of ['/api/auth/callback/email', '/api/auth/callback//email', '/api/auth/callback/email/']) {
    const posted = await call(path + link!.search, { method: 'POST' });
    assert.equal(posted.status, 403, path);
    assert.equal(session(posted), undefined, path);
    assert.equal(session(await call(path + link!.search)), undefined, path);
  }

  const form = { email: 'sender@example.test', token: link!.searchParams.get('token')!, callbackUrl: 'https://tape.example/' };
  const press = (headers: Record<string, string>) => call('/api/auth/confirm', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(form) });
  assert.equal((await press({ origin: 'https://elsewhere.example' })).status, 403, 'another site cannot press the button');
  const pressed = await press({});
  assert.equal(pressed.status, 303);
  const landed = await call(pressed.headers.get('location')!, { headers: { cookie: pairs(pressed).join('; ') } });
  assert.ok(session(landed), 'the link was not used up by being looked at');
  sqlite.close();
});

test('the browser that asked goes straight in, and a second address in the link does not ride along', async () => {
  const { sqlite, call, ask } = setup();
  const own = await ask('owner@example.test');
  const theirs = await ask('sender@example.test');
  const mixed = new URL(theirs.link!);
  mixed.searchParams.delete('email');
  mixed.search += '&email=owner%40example.test&email=sender%40example.test';
  assert.equal(session(await call(mixed.href, { headers: { cookie: own.cookie } })), undefined);
  assert.ok(session(await call(own.link!.href, { headers: { cookie: own.cookie } })));
  sqlite.close();
});

test('a form on another site spends none of a visitor’s allowance', async () => {
  const { sqlite, ask } = setup();
  for (const headers of [{ origin: 'https://elsewhere.example' }, { 'sec-fetch-site': 'cross-site' }] as Record<string, string>[]) {
    assert.equal((await ask('owner@example.test', headers)).response.status, 403);
  }
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM rate_limits').get()!.n, 0);
  sqlite.close();
});

test('a flood of new addresses leaves members able to sign in, and the answer does not tell them apart', async () => {
  const { sqlite, ask } = setup();
  sqlite.prepare("INSERT INTO users(id, email) VALUES ('m1', 'member@example.test')").run();
  for (let i = 0; i < LIMITS.signinGlobalNew.limit; i++) assert.ok((await ask(`made-up-${i}@example.test`)).link);
  const stranger = await ask('one-more@example.test');
  const member = await ask('member@example.test');
  assert.equal(stranger.link, null);
  assert.ok(member.link);
  assert.equal(stranger.response.status, member.response.status);
  assert.equal(stranger.response.headers.get('location'), member.response.headers.get('location'));
  sqlite.close();
});

test('an admin address has its own cap', async () => {
  const { sqlite, ask } = setup();
  let sent = 0;
  for (let i = 0; i < LIMITS.signinPerAdmin.limit + 2; i++) if ((await ask('boss@example.test')).link) sent++;
  assert.equal(sent, LIMITS.signinPerAdmin.limit);
  sqlite.close();
});
