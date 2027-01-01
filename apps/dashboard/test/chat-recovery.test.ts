import assert from 'node:assert/strict';
import test from 'node:test';
import { serverAhead, STALL_MS, unanswered, runningTool } from '../src/lib/chat-recovery.ts';

const asked = Date.parse('2026-12-01T12:00:00Z');
const at = (ms: number) => new Date(asked + ms).toISOString();
const question = { role: 'user' as const, createdAt: at(0) };

test('a saved question is owed an answer until one is stored, its run ends, or too long passes', () => {
  const running = { startedAt: at(0), durationMs: null };
  assert.equal(unanswered({ messages: [question], runs: [running] }, asked + 5_000), 'answering');
  assert.equal(unanswered({ messages: [question], runs: [running] }, asked + STALL_MS), 'stalled');
  assert.equal(unanswered({ messages: [question], runs: [{ startedAt: at(0), durationMs: 900 }] }, asked + 5_000), 'stalled');
  assert.equal(unanswered({ messages: [question, { role: 'assistant', createdAt: at(900) }], runs: [] }, asked + 5_000), null);
  assert.equal(unanswered(undefined, asked), null);
});

test('asking again is timed from the new run, not from the question', () => {
  const runs = [{ startedAt: at(0), durationMs: null }, { startedAt: at(STALL_MS * 3), durationMs: null }];
  assert.equal(unanswered({ messages: [question], runs }, asked + STALL_MS * 3 + 5_000), 'answering');
});

test('a tool is running from the moment its input is complete until its result arrives', () => {
  const answer = (...parts: Array<{ type: string; state?: string }>) => ({ role: 'assistant', parts });
  assert.equal(runningTool(answer({ type: 'tool-list_events', state: 'input-available' })), true);
  assert.equal(runningTool(answer({ type: 'dynamic-tool', state: 'input-available' })), true);
  // Arguments still being written have run nothing.
  assert.equal(runningTool(answer({ type: 'tool-list_events', state: 'input-streaming' })), false);
  assert.equal(runningTool(answer({ type: 'tool-list_events', state: 'output-available' }, { type: 'text', state: 'streaming' })), false);
  assert.equal(runningTool({ role: 'user', parts: [] }), false);
  assert.equal(runningTool(undefined), false);
});

test('an answer the page is missing is taken from the server, and one it is ahead with is not lost', () => {
  const user = { role: 'user' }, answer = { role: 'assistant' };
  assert.equal(serverAhead([user, answer], [user], false), true);
  assert.equal(serverAhead([user, answer], [user, answer], true), true, 'the stream broke partway');
  assert.equal(serverAhead([user, answer], [user, answer], false), false);
  assert.equal(serverAhead([user, answer], [user, answer, user], false), false, 'the new question is not saved yet');
  assert.equal(serverAhead([user], [user], false), false);
});
