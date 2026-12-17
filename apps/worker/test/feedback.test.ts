import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { createAuthHarness } from './support.ts';

type Mail = { to: string; subject: string; text: string; html?: string };

async function setup(email: 'works' | 'fails' | 'missing' = 'works') {
  const outbox: Mail[] = [];
  const extra: Record<string, unknown> = email === 'missing' ? {} : { ALERT_EMAIL_FROM: 'alerts@tape.example', ALERT_EMAIL_TO: 'owner@example.test', ALERT_EMAIL: { async send(mail: Mail) { if (email === 'fails') throw new Error('mail is down'); outbox.push(mail); } } };
  const harness = createAuthHarness(extra);
  const cookie = await harness.signIn('alice@example.test');
  const send = (body: unknown, as = cookie) => harness.api(as, '/api/feedback', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const saved = () => harness.sqlite.prepare('SELECT user_id AS userId, email, message, created_at AS createdAt FROM feedback ORDER BY created_at').all() as Array<{ userId: string; email: string; message: string; createdAt: string }>;
  const userId = (harness.sqlite.prepare("SELECT id FROM users WHERE email = 'alice@example.test'").get() as { id: string }).id;
  /** What went to the owner about feedback; sign-up notices share the same email binding. */
  const feedbackMail = () => outbox.filter((mail) => mail.subject === 'Tape feedback');
  return { ...harness, cookie, feedbackMail, send, saved, userId };
}

test('feedback is saved in D1 with who sent it, and the owner is emailed', async () => {
  const s = await setup();
  const response = await s.send({ message: '  Love it\nbut add dark mode  ' });
  assert.equal(response.status, 200);
  const [row] = s.saved();
  assert.deepEqual([row.userId, row.email, row.message], [s.userId, 'alice@example.test', 'Love it\nbut add dark mode']);
  assert.ok(!Number.isNaN(Date.parse(row.createdAt)));
  assert.equal(s.feedbackMail().length, 1);
  assert.equal(s.feedbackMail()[0].to, 'owner@example.test');
  assert.match(s.feedbackMail()[0].text, /Love it\nbut add dark mode/);
});

test('a failed or missing email never loses the feedback or fails the send', async () => {
  for (const email of ['fails', 'missing'] as const) {
    const s = await setup(email);
    assert.equal((await s.send({ message: 'still here' })).status, 200, email);
    assert.deepEqual(s.saved().map((row) => row.message), ['still here'], email);
  }
});

test('invalid feedback is refused and not saved', async () => {
  const s = await setup();
  for (const body of [{}, { message: '' }, { message: '   ' }, { message: 5 }, { message: 'x'.repeat(2001) }, { message: 'ok', extra: 1 }, [] as unknown]) assert.equal((await s.send(body)).status, 400, JSON.stringify(body)?.slice(0, 30));
  assert.equal(s.saved().length, 0);
  assert.equal(s.feedbackMail().length, 0);
});

test('a person can send five an hour, and the sixth is refused without being saved', async () => {
  const s = await setup();
  for (let n = 1; n <= 5; n++) assert.equal((await s.send({ message: 'note ' + n })).status, 200);
  assert.equal((await s.send({ message: 'one too many' })).status, 429);
  assert.equal(s.saved().length, 5);
});

test('feedback needs a signed-in person', async () => {
  const s = await setup();
  assert.ok(!(await s.send({ message: 'hi' }, '')).ok);
  assert.equal(s.saved().length, 0);
});
