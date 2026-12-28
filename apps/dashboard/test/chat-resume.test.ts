import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { noteChat } from '../src/lib/chat-resume.ts';
import { navigate } from '../src/lib/router.ts';

const kept = new Map<string, string>();
const location = { pathname: '/' };
const show = (_state: unknown, _title: string, href: string) => { location.pathname = href; };
Object.assign(globalThis, {
  PopStateEvent: class {},
  window: {
    location, history: { pushState: show, replaceState: show }, dispatchEvent: () => true, scrollTo: () => {},
    localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); }, removeItem: (key: string) => { kept.delete(key); } }
  }
});

/** Where a tap on Chat lands from the given page. */
const tapChat = (from: string) => { location.pathname = from; navigate('/chat'); return location.pathname; };

beforeEach(() => kept.clear());

test('Chat opens the conversation left a moment ago', () => {
  noteChat('abc', Date.now() - 29 * 60_000);
  assert.equal(tapChat('/events/e1'), '/chat/abc');
});

test('and a new one half an hour later', () => {
  noteChat('abc', Date.now() - 31 * 60_000);
  assert.equal(tapChat('/'), '/chat');
});

test('asked for from chat itself, it is a new one', () => {
  noteChat('abc');
  assert.equal(tapChat('/chat/abc'), '/chat');
});

test('after a new chat there is nothing to go back to', () => {
  noteChat('abc');
  noteChat(null);
  assert.equal(tapChat('/alerts'), '/chat');
});
