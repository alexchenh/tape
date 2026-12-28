import assert from 'node:assert/strict';
import test from 'node:test';
import { readPrompts } from '../src/chat/suggestions.ts';
import { chatHarness } from './chat-support.ts';

const WRITTEN = '1. What is the lowest ask for Alpha?\n2. Chart Alpha over the last week\n3. Which of my events moved most?';
const PROMPTS = ['What is the lowest ask for Alpha?', 'Chart Alpha over the last week', 'Which of my events moved most?'];

type Harness = ReturnType<typeof chatHarness>;
const visit = async (h: Harness, who = 'alice') => {
  const answer = await h.call(who, 'GET', '/api/chat/suggestions');
  await Promise.all(h.deferred.splice(0));
  return answer.data.prompts;
};
const lastPrompt = (h: Harness) => JSON.stringify(h.prompts.at(-1));
const STARTERS = ['Chart Alpha’s price history', 'What are Alpha tickets going for?', 'How wide is the spread on Alpha?'];

test('prompts are written after the first visit and shown from then on', async () => {
  const h = chatHarness();
  h.script({ text: WRITTEN });
  assert.deepEqual(await visit(h), STARTERS);
  assert.deepEqual(await visit(h), PROMPTS);
  assert.deepEqual(await visit(h), PROMPTS);
  assert.equal(h.prompts.length, 1);
  assert.match(lastPrompt(h), /Alpha, 2099-06-01/);
});

test('an event with an alert on it comes before sooner ones they only track', async () => {
  const h = chatHarness();
  h.sqlite.prepare(`INSERT INTO events(id, canonical_url, title, venue, starts_at, time_zone, collection_cutoff_at, active, created_at, updated_at)
    VALUES ('omega', 'https://www.crowdvolt.com/event/omega', 'Omega', 'Venue', '2099-07-01T20:00:00-04:00', 'America/New_York', '2099-07-02T03:00:00-04:00', 1, 'x', 'x')`).run();
  h.sqlite.prepare("INSERT INTO user_events(user_id, event_id, created_at) VALUES ('dev-alice', 'omega', 'x')").run();
  h.sqlite.prepare("INSERT INTO event_alerts(id, user_id, event_id, side, direction, price_cents, created_at) VALUES ('a1', 'dev-alice', 'omega', 'ask', 'below', 12000, 'x')").run();
  h.script({ text: WRITTEN });
  assert.deepEqual(await visit(h), ['Chart Omega’s price history', 'What are Alpha tickets going for?', 'How wide is the spread on Omega?']);
  const sent = lastPrompt(h);
  assert.ok(sent.indexOf('Omega, 2099-07-01') < sent.indexOf('Alpha, 2099-06-01'));
  assert.match(sent, /Price alerts they set:\\n- Omega, ask below \$120/);
});

test('they are written from the person’s own past questions, and nobody else’s', async () => {
  const h = chatHarness();
  await h.say('alice', 'conversation-alice', { text: 'How is Alpha doing?' });
  await h.say('bob', 'conversation-bob', { text: 'Something only Bob asked' });
  h.script({ text: WRITTEN });
  await visit(h);
  assert.match(lastPrompt(h), /How is Alpha doing\?/);
  assert.doesNotMatch(lastPrompt(h), /only Bob/);
});

const age = (h: Harness) => h.sqlite.prepare("UPDATE chat_suggestions SET next_at = '2000-01-01T00:00:00.000Z'").run();
const did = (h: Harness, actor: string, at = new Date().toISOString()) =>
  h.sqlite.prepare("INSERT INTO audit_log(at, actor, table_name, row_id, op) VALUES (?, ?, 'user_events', 'x', 'update')").run(at, actor);

test('they are written again once a day old, for someone who did something that week', async () => {
  const h = chatHarness();
  h.script({ text: WRITTEN });
  await visit(h);
  const days = () => (Date.parse((h.sqlite.prepare('SELECT next_at AS at FROM chat_suggestions').get() as { at: string }).at) - Date.now()) / 86_400_000;
  assert.ok(days() > 0.9 && days() <= 1);
  assert.doesNotMatch(lastPrompt(h), /shown to them last/);
  did(h, 'user:dev-alice');
  age(h);
  h.script({ text: WRITTEN.replaceAll('Alpha', 'Beta') });
  assert.deepEqual(await visit(h), PROMPTS);
  assert.equal((await visit(h))[0], 'What is the lowest ask for Beta?');
  assert.match(lastPrompt(h), /shown to them last, so write different ones:\\n- What is the lowest ask for Alpha\?/);
});

test('after a week of nothing they stay as they are and no model is called', async () => {
  const h = chatHarness();
  h.script({ text: WRITTEN });
  await visit(h);
  // Too long ago, someone else, and someone else looking at their account.
  did(h, 'user:dev-alice', new Date(Date.now() - 8 * 86_400_000).toISOString());
  did(h, 'user:dev-bob');
  did(h, 'user:dev-bob (impersonating user:dev-alice)');
  age(h);
  assert.deepEqual(await visit(h), PROMPTS);
  assert.equal(h.prompts.length, 1);
});

test('a change made by their agent, or a question in the chat, counts as doing something', async () => {
  for (const act of [(h: Harness) => did(h, 'agent:cli (user:dev-alice)'), (h: Harness) => h.say('alice', 'conversation-alice')]) {
    const h = chatHarness();
    h.script({ text: WRITTEN });
    await visit(h);
    await act(h);
    age(h);
    const before = h.prompts.length;
    h.script({ text: WRITTEN });
    await visit(h);
    assert.equal(h.prompts.length, before + 1);
  }
});

test('a reply that is no use leaves the last ones and waits a day', async () => {
  const h = chatHarness();
  h.script({ text: 'I cannot help with that.' });
  await visit(h);
  assert.deepEqual(await visit(h), STARTERS);
  assert.equal(h.prompts.length, 1);
});

test('deleting a chat drops the prompts written from it', async () => {
  const h = chatHarness();
  await h.say('alice', 'conversation-alice', { text: 'How is Alpha doing?' });
  h.script({ text: WRITTEN });
  await visit(h);
  await h.call('alice', 'DELETE', '/api/chat/conversations/conversation-alice');
  assert.equal(h.count('chat_suggestions'), 0);
});

test('someone without the chat gets none, and no model is called', async () => {
  const h = chatHarness();
  assert.equal((await h.call('carol', 'GET', '/api/chat/suggestions')).status, 403);
  assert.equal(h.prompts.length, 0);
});

test('one they have asked today makes way for a spare, and is offered again the day after', async () => {
  const h = chatHarness();
  const spare = 'How has Alpha moved this month?';
  h.script({ text: `${WRITTEN}\n${spare}` });
  await visit(h);
  assert.deepEqual(await visit(h), [...PROMPTS, spare]);
  await h.say('bob', 'conversation-bob', { text: PROMPTS[1] });
  await h.say('alice', 'conversation-alice', { text: PROMPTS[0] });
  assert.deepEqual(await visit(h), [PROMPTS[1], PROMPTS[2], spare]);
  h.sqlite.prepare("UPDATE chat_messages SET created_at = ?").run(new Date(Date.now() - 25 * 3_600_000).toISOString());
  assert.deepEqual(await visit(h), [...PROMPTS, spare]);
});

test('an asked one is also taken from the plain ones that stand in until prompts are written', async () => {
  const h = chatHarness();
  h.script({ text: 'I cannot help with that.' });
  await visit(h);
  await h.say('alice', 'conversation-alice', { text: STARTERS[0] });
  assert.deepEqual(await visit(h), STARTERS.slice(1));
});

test('with every written one asked, plain ones naming their events take their place', async () => {
  const h = chatHarness();
  h.script({ text: WRITTEN });
  await visit(h);
  for (const [index, text] of PROMPTS.entries()) await h.say('alice', 'conversation-' + index, { text });
  assert.deepEqual(await visit(h), STARTERS);
});

test('only prompts that ask to see something are kept', () => {
  assert.equal(readPrompts('Delete my Alpha alert now\nStop tracking Alpha today\nWhat is Alpha at today?'), null);
  assert.equal(readPrompts('What is at https://example.invalid today?\nShow [this](x) to me please\nIs Alpha up?'), null);
  assert.deepEqual(readPrompts('- "Is Alpha up this week?"\n\nShow my alerts for Alpha.\n2) How wide is the Alpha spread?'),
    ['Is Alpha up this week?', 'Show my alerts for Alpha', 'How wide is the Alpha spread?']);
});
