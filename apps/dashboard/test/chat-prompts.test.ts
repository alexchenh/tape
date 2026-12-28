import assert from 'node:assert/strict';
import test from 'node:test';
import { shownPrompts } from '../src/lib/chat-prompts.ts';

test('an empty chat shows three prompts however many of the person’s own are left, theirs first', () => {
  const own = ['Chart Alpha', 'Compare Beta', 'Show Gamma', 'Chart Delta'];
  for (const left of [undefined, null, [], own.slice(0, 1), own.slice(0, 2), own.slice(0, 3), own]) {
    const shown = shownPrompts(left);
    assert.equal(new Set(shown).size, 3, JSON.stringify(left));
    assert.deepEqual(shown.slice(0, left?.length ?? 0), (left ?? []).slice(0, 3));
  }
});
