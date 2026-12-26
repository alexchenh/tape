import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createAuthHarness } from './support.ts';

test('viewing as someone reads their pages and changes nothing in their name', async () => {
  const { sqlite, signIn, api } = createAuthHarness();
  const boss = await signIn('boss@example.test');
  await signIn('alice@example.test');
  const aliceId = (sqlite.prepare("SELECT id FROM users WHERE email = 'alice@example.test'").get() as { id: string }).id;
  const started = await api(boss, '/api/admin/impersonation', { method: 'POST', body: JSON.stringify({ userId: aliceId }) });
  const viewing = boss + '; ' + started.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');

  assert.equal((await api(viewing, '/api/alerts')).status, 200);
  assert.equal((await api(viewing, '/api/tokens')).status, 200);

  const writes: [string, string, unknown?][] = [
    ['POST', '/api/tokens', { name: 'outlasts the view' }],
    ['DELETE', '/api/tokens/anything'],
    ['POST', '/api/oauth/consent', {}],
    ['DELETE', '/api/oauth/grants/anything'],
    ['DELETE', '/api/events/anything/tracking'],
    ['POST', '/api/me/collection', { paused: true }],
    ['POST', '/api/feedback', { message: 'not from them' }],
  ];
  for (const [method, path, body] of writes) {
    const response = await api(viewing, path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
    assert.equal(response.status, 403, `${method} ${path}`);
    assert.equal(((await response.json()) as { error: string }).error, 'impersonating', `${method} ${path}`);
  }

  assert.equal((await api(viewing, '/api/admin/impersonation/stop', { method: 'POST' })).status, 204);
  sqlite.close();
});
