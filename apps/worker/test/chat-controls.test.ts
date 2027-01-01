import assert from 'node:assert/strict';
import test from 'node:test';
import { CHAT_MODELS, SUGGESTION_MODEL, chatModel, effortSettings, maxOutputTokens, modelEffort } from '../src/chat/models.ts';
import { chatHarness } from './chat-support.ts';

const CHAT = 'conversation-1';
const PICTURE = 'data:image/png;base64,iVBORw0KGgo=';
const ALERT = { tool: 'create_alert', input: { eventId: 'alpha', side: 'ask', direction: 'below', price: 50 } };

type Detail = { messages: Array<{ id: string; role: string; parts: Array<{ type: string; text?: string; url?: string }> }>; actions: Array<{ id: string; state: string }>; runs: Array<{ finishReason: string | null; error: string | null; durationMs: number | null }> };
const textsOf = (detail: Detail) => detail.messages.map((message) => message.parts.map((part) => part.text ?? '').join(''));
const detailOf = async (h: ReturnType<typeof chatHarness>) => (await h.call('alice', 'GET', '/api/chat/conversations/' + CHAT)).data as Detail;

/** Waits until the answer has started, then presses Stop. */
async function sendAndStop(h: ReturnType<typeof chatHarness>) {
  const sending = h.say('alice', CHAT);
  while (h.prompts.length === 0) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal((await h.call('alice', 'POST', `/api/chat/conversations/${CHAT}/stop`)).status, 200);
  return sending;
}

test('stop ends the answer and keeps what was said', async () => {
  const h = chatHarness();
  h.script({ hang: 'Half an ans' });
  const { detail, text } = await sendAndStop(h) as { detail: Detail; text: string };
  assert.match(text, /"type":"abort"/);
  assert.deepEqual(textsOf(detail), ['Please do it.', 'Half an ans']);
  assert.deepEqual([detail.runs[0].finishReason, detail.runs[0].error], ['stopped', null]);
  assert.notEqual(detail.runs[0].durationMs, null);
});

test('a stopped request is marked, so the model does not carry it out on the next turn', async () => {
  const h = chatHarness();
  h.script({ hang: '' });
  const { detail } = await sendAndStop(h) as { detail: Detail };
  assert.deepEqual(detail.messages.map((message) => message.role), ['user', 'assistant']);
  await h.say('alice', CHAT, { text: 'Something else.' });
  const prompt = h.prompts.at(-1)!;
  assert.deepEqual(prompt.map((message) => message.role), ['system', 'user', 'assistant', 'user']);
  assert.match(JSON.stringify(prompt[2].content), /stopped this answer/);
});

test('asking again from an earlier message removes what followed and turns down what was waiting there', async () => {
  const h = chatHarness();
  h.script({ text: 'First.' });
  await h.say('alice', CHAT, { text: 'one', messageId: 'message-one' });
  h.script(ALERT, { text: 'Waiting.' });
  const second = (await h.say('alice', CHAT, { text: 'two', messageId: 'message-two', mode: 'ask' })).detail as Detail;
  const [waiting] = second.actions;
  h.script({ text: 'Better.' });
  const after = (await h.say('alice', CHAT, { text: 'two, rephrased', messageId: 'message-three', replaceFrom: 'message-two' })).detail as Detail;
  assert.deepEqual(textsOf(after), ['one', 'First.', 'two, rephrased', 'Better.']);
  assert.equal(after.messages[2].id, 'message-three');
  assert.equal(after.actions.find((action) => action.id === waiting.id)!.state, 'rejected');
  assert.equal((await h.call('alice', 'POST', '/api/chat/actions/' + waiting.id, { decision: 'confirm' })).status, 409);
  assert.equal(h.count('event_alerts'), 0);
});

test('nothing is removed for a message of another conversation or person', async () => {
  const h = chatHarness();
  await h.say('alice', CHAT, { text: 'mine', messageId: 'message-one' });
  assert.equal((await h.call('bob', 'POST', '/api/chat/messages', { conversationId: 'conversation-2', text: 'x', replaceFrom: 'message-one' })).status, 404);
  assert.equal((await h.call('alice', 'POST', '/api/chat/messages', { conversationId: CHAT, text: 'x', replaceFrom: 'message-none' })).status, 404);
  assert.deepEqual(textsOf(await detailOf(h)), ['mine', 'Done.']);
});

test('a picture reaches the model and counts as outside content', async () => {
  const h = chatHarness();
  h.script({ tool: 'stop_tracking', input: { eventId: 'alpha' } }, { text: 'Waiting.' });
  const { detail } = await h.say('alice', CHAT, { text: '', images: [PICTURE], mode: 'dangerously' }) as { detail: Detail };
  assert.equal(detail.messages[0].parts[0].url, PICTURE);
  assert.match(JSON.stringify(h.prompts[0]), /"type":"file"/);
  assert.equal(h.count('user_events'), 2);
  assert.equal(detail.actions[0].state, 'pending');
});

/** Every model offered today takes pictures, so a test of one that does not borrows Inkling and takes its sight. */
async function withoutSight(run: (id: string) => Promise<void>) {
  const model = CHAT_MODELS[1];
  model.vision = false;
  try { await run(model.id); } finally { model.vision = true; }
}

test('only the newest pictures are sent again, and a model without sight gets none', async () => {
  const h = chatHarness();
  for (const text of ['a', 'b', 'c']) await h.say('alice', CHAT, { text, images: [PICTURE] });
  const files = () => JSON.stringify(h.prompts.at(-1)).match(/"type":"file"/g)?.length ?? 0;
  assert.equal(files(), 2);
  await withoutSight(async (model) => { await h.say('alice', CHAT, { text: 'd', model }); });
  assert.equal(files(), 0);
});

test('a picture is refused for a model without sight, and anything that is not a picture for any', async () => {
  const h = chatHarness();
  const send = (extra: Record<string, unknown>) => h.call('alice', 'POST', '/api/chat/messages', { conversationId: CHAT, text: 'look', ...extra });
  await withoutSight(async (model) => assert.equal((await send({ images: [PICTURE], model })).data.error, 'images_not_supported'));
  for (const images of [['https://example.com/a.png'], ['data:text/html;base64,PGI+'], [PICTURE, PICTURE, PICTURE, PICTURE]]) assert.equal((await send({ images })).status, 400);
  assert.equal((await send({ text: '' })).status, 400);
  assert.equal(h.count('chat_messages'), 0);
});

test('thinking is kept for the page and not sent back to the model', async () => {
  const h = chatHarness();
  h.script({ text: 'Answer.', think: 'Let me see.' });
  const { detail } = await h.say('alice', CHAT) as { detail: Detail };
  assert.equal(detail.messages[1].parts.find((part) => part.type === 'reasoning')!.text, 'Let me see.');
  await h.say('alice', CHAT, { text: 'And?' });
  assert.doesNotMatch(JSON.stringify(h.prompts.at(-1)), /Let me see/);
});

test('only the owner renames or stops a conversation', async () => {
  const h = chatHarness();
  await h.say('alice', CHAT);
  const path = '/api/chat/conversations/' + CHAT;
  assert.equal((await h.call('bob', 'PATCH', path, { title: 'Theirs' })).status, 404);
  assert.equal((await h.call('bob', 'POST', path + '/stop')).status, 404);
  assert.equal((await h.call('alice', 'PATCH', path, { title: '  Ticket hunt  ' })).status, 200);
  assert.equal((await h.call('alice', 'GET', path)).data.conversation.title, 'Ticket hunt');
});

test('each model offers the efforts it takes, and is told them its own way', () => {
  assert.deepEqual(CHAT_MODELS.map((model) => model.label), ['DeepSeek V4.1 Flash', 'Inkling 2 Small']);
  const [deepseek, inkling] = CHAT_MODELS;
  assert.deepEqual(effortSettings(deepseek, 'max'), { reasoningEffort: 'max' });
  assert.deepEqual(effortSettings(SUGGESTION_MODEL, 'none'), { chatTemplateKwargs: { enable_thinking: false } });
  assert.deepEqual(effortSettings(SUGGESTION_MODEL, 'high'), { chatTemplateKwargs: { enable_thinking: true } });
  // A choice saved from when GLM was offered answers with the default.
  assert.equal(chatModel(SUGGESTION_MODEL.id), deepseek);
  assert.equal(modelEffort(deepseek, 'medium'), 'low');
  assert.equal(modelEffort(inkling, 'medium'), 'medium');
  assert.equal(chatModel('@cf/openai/gpt-oss-120b'), deepseek);
  assert.ok(maxOutputTokens('max') > maxOutputTokens('high') && maxOutputTokens('high') > maxOutputTokens('low'));
});
