import assert from 'node:assert/strict';
import test from 'node:test';
import type { Viewer } from '../src/tenancy.ts';
import { listFeedback, type Feedback } from '../src/chat/store.ts';
import { registryTools } from '../src/chat/tools.ts';
import { chatHarness } from './chat-support.ts';

const CHAT = 'conversation-one';

/** One answered question, and what an admin and its owner can do with it. */
async function answered(who = 'alice') {
  const h = chatHarness();
  h.script({ tool: 'list_events', input: {} }, { text: 'You track Alpha.' });
  const { detail } = await h.say(who, CHAT, { text: 'What do I track?' });
  const runId: string = detail.runs[0].id;
  const rate = (value: number, note?: string, as = who) => h.call(as, 'POST', `/api/chat/runs/${runId}/feedback`, { value, ...(note === undefined ? {} : { note }) });
  /** The admin's view over the real route: an admin who rated nothing here. */
  const list = async (identity = '1') => {
    const response = await h.fetcher('http://localhost/api/admin/chat-feedback', { headers: { 'x-crowdvolt-dev-auth': identity } });
    return { status: response.status, feedback: ((await response.json()) as { feedback?: Feedback[] }).feedback };
  };
  return { ...h, runId, rate, list };
}

test('a note is kept with the question, the answer and the tools behind it', async () => {
  const h = await answered();
  assert.equal((await h.rate(-1)).status, 200);
  assert.equal((await h.rate(-1, '  It left out the price.  ')).status, 200);
  const [entry, ...rest] = (await h.list()).feedback!;
  assert.equal(rest.length, 0);
  assert.deepEqual([entry.rating, entry.note, entry.question, entry.answer, entry.tools, entry.mine], ['bad', 'It left out the price.', 'What do I track?', 'You track Alpha.', ['list_events'], false]);
  assert.deepEqual((await listFeedback(h.env.DB, 'dev-alice')).map((own) => own.mine), [true]);
});

test('asking again removes the messages and keeps what was rated', async () => {
  const h = await answered();
  await h.rate(-1, 'Wrong.');
  const first = (await h.call('alice', 'GET', '/api/chat/conversations/' + CHAT)).data.messages[0].id;
  h.script({ text: 'A different answer.' });
  await h.say('alice', CHAT, { text: 'What do I track?', replaceFrom: first });
  const [entry] = (await h.list()).feedback!;
  assert.deepEqual([entry.note, entry.question, entry.answer], ['Wrong.', 'What do I track?', 'You track Alpha.']);
});

test('another person’s rating is listed only once they write a note', async () => {
  const h = await answered('bob');
  await h.rate(1);
  assert.deepEqual((await h.list()).feedback, []);
  await h.rate(1, 'Quick and right.');
  const [entry] = (await h.list()).feedback!;
  assert.deepEqual([entry.note, entry.mine], ['Quick and right.', false]);
});

test('removing the rating or the chat removes the note', async () => {
  const h = await answered();
  await h.rate(1, 'Good.');
  await h.rate(0);
  assert.deepEqual((await h.list()).feedback, []);
  assert.deepEqual({ ...h.sqlite.prepare('SELECT feedback_note AS note, feedback_question AS question, feedback_answer AS answer FROM chat_runs').get() as object }, { note: null, question: null, answer: null });
  await h.rate(1, 'Good.');
  await h.call('alice', 'DELETE', '/api/chat/conversations/' + CHAT);
  assert.deepEqual((await h.list()).feedback, []);
});

test('only the person who got the answer can rate it, only an admin reads the list, and the chat cannot', async () => {
  const h = await answered();
  assert.equal((await h.rate(-1, 'Not mine.', 'bob')).status, 404);
  assert.equal((await h.rate(-1, 'x'.repeat(2001))).status, 400);
  assert.equal((await h.list('member:alice')).status, 403);
  assert.ok(!registryTools({ role: 'admin' } as Viewer, true).some((tool) => tool.name === 'list_chat_feedback'));
});
