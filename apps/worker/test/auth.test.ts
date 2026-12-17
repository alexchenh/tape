import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from '../src/index.ts';
import type { Env } from '../src/platform.ts';

test('email sign-in issues a single-use session only for allowed addresses', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../migrations/0001_initial.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('../migrations/0008_auth.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('../migrations/0009_beta_access.sql', import.meta.url), 'utf8'));
  sqlite.exec(readFileSync(new URL('../migrations/0011_multi_user.sql', import.meta.url), 'utf8'));
  const db = { prepare(sql: string) {
    const statement = sqlite.prepare(sql); let values: unknown[] = [];
    return { bind(...args: unknown[]) { values = args; return this; },
      async first() { return statement.get(...values as never[]) ?? null; },
      async run() { statement.run(...values as never[]); return { success: true }; } };
  } };
  let message = '';
  const env = { DB: db, ENVIRONMENT: 'production', PUBLIC_HOSTNAME: 'tape.example', AUTH_SECRET: 'a'.repeat(64), AUTH_EMAIL_FROM: 'login@tape.example', ADMIN_EMAILS: 'beta@example.com', AUTH_EMAIL: { async send(email: { text: string }) { message = email.text; } } } as unknown as Env;
  const call = (path: string, init?: RequestInit) => worker.fetch(new Request('https://tape.example' + path, init), env);
  const signIn = await call('/api/auth/signin');
  assert.equal(signIn.status, 200);
  assert.match(signIn.headers.get('content-type') || '', /text\/html/);
  const markup = await signIn.text();
  assert.match(markup, /action="\/api\/auth\/signin\/email"/);
  const pageToken = markup.match(/name="csrfToken" value="([^"]+)"/)?.[1];
  assert.ok(pageToken);
  const pageCookie = signIn.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  assert.ok(pageCookie.includes('csrf-token='));
  const verificationPage = await call('/api/auth/verify-request');
  assert.match(await verificationPage.text(), /Check your email/);
  const errorPage = await call('/api/auth/error?error=Verification');
  assert.match(await errorPage.text(), /expired or has already been used/);
  const csrfToken = pageToken;
  const cookie = pageCookie;
  const submit = (email: string) => call('/api/auth/signin/email', { method: 'POST', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ csrfToken, email, callbackUrl: 'https://tape.example/' }) });
  await submit('other@example.com');
  assert.equal(message, '');
  await submit('beta@example.com');
  const link = message.match(/https:\/\/\S+/)?.[0];
  assert.ok(link, 'allowed address receives a magic link');
  const callback = await worker.fetch(new Request(link, { headers: { cookie } }), env);
  const sessionCookie = callback.headers.getSetCookie().map(value => value.split(';')[0]).filter(value => value.includes('session-token=')).join('; ');
  assert.ok(sessionCookie);
  const authenticated = await call('/api/auth/session', { headers: { cookie: sessionCookie } });
  assert.equal((await authenticated.json() as { user: { email: string } }).user.email, 'beta@example.com');
  const replay = await worker.fetch(new Request(link, { headers: { cookie } }), env);
  assert.ok(!replay.headers.getSetCookie().some(value => value.includes('session-token=')));
  const missingCsrf = await call('/api/auth/signout', { method: 'POST', headers: { cookie: sessionCookie, 'content-type': 'application/x-www-form-urlencoded', 'X-Auth-Return-Redirect': '1' }, body: new URLSearchParams({ callbackUrl: '/api/auth/signin' }) });
  assert.ok(!missingCsrf.headers.getSetCookie().some(value => value.includes('session-token=') && /max-age=0/i.test(value)), 'sign-out without a CSRF token does not clear the session');
  const signout = await call('/api/auth/signout', { method: 'POST', headers: { cookie: cookie + '; ' + sessionCookie, 'content-type': 'application/x-www-form-urlencoded', 'X-Auth-Return-Redirect': '1' }, body: new URLSearchParams({ csrfToken, callbackUrl: '/api/auth/signin' }) });
  assert.equal(signout.status, 200);
  assert.ok(signout.headers.getSetCookie().some(value => value.includes('session-token=') && /max-age=0/i.test(value)), 'sign-out clears the session cookie');
  const clearedCookie = signout.headers.getSetCookie().map(value => value.split(';')[0]).filter(value => value.includes('session-token=')).join('; ');
  const signedOut = await call('/api/auth/session', { headers: { cookie: clearedCookie } });
  assert.ok(!(await signedOut.json() as { user?: unknown } | null)?.user);
  env.ADMIN_EMAILS = '';
  assert.equal((await call('/api/events', { headers: { cookie: sessionCookie } })).status, 403);
  sqlite.close();
});

test('app routes redirect to sign-in when signed out, but static assets stay public', async () => {
  const env = { DB: {}, ENVIRONMENT: 'production', PUBLIC_HOSTNAME: 'tape.example', AUTH_SECRET: 'a'.repeat(64), ASSETS: { fetch: async () => new Response('asset') } } as unknown as Env;
  for (const path of ['/', '/events', '/events/abc/def', '/account', '/index.html']) {
    const response = await worker.fetch(new Request('https://tape.example' + path, { redirect: 'manual' }), env);
    assert.equal(response.status, 302, path);
    assert.equal(new URL(response.headers.get('location')!).pathname, '/api/auth/signin');
  }
  const asset = await worker.fetch(new Request('https://tape.example/assets/main.js'), env);
  assert.equal(await asset.text(), 'asset');
});

test('the owner is emailed once for a new sign-up, and a failed email never blocks it', async () => {
  const { createDb } = await import('./support.ts');
  const { notifySignup } = await import('../src/signup-notice.ts');
  const { db } = createDb();
  await db.prepare('INSERT INTO users(id, email) VALUES (?, ?)').bind('u1', 'first@example.com').run();
  await db.prepare('INSERT INTO users(id, email) VALUES (?, ?)').bind('u2', 'second@example.com').run();
  const sent: Array<{ to: string; subject: string; text: string }> = [];
  let fail = false;
  const env = { DB: db, ALERT_EMAIL_FROM: 'alerts@example.com', ALERT_EMAIL_TO: 'owner@example.com', ALERT_EMAIL: { async send(message: { to: string; subject: string; text: string }) { if (fail) throw new Error('delivery failed'); sent.push(message); } } } as unknown as Env;
  await notifySignup(env, 'second@example.com');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'owner@example.com');
  assert.equal(sent[0].subject, 'New Tape sign-up (2 total)');
  assert.match(sent[0].text, /second@example\.com just signed up/);
  fail = true;
  await notifySignup(env, 'third@example.com');
  assert.equal(sent.length, 1);
  await notifySignup({ DB: db } as unknown as Env, 'fourth@example.com');
  assert.equal(sent.length, 1);
});
