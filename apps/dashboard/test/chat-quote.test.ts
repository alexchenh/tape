import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { addToQuote, QUOTE_CHARS, splitQuote, withQuote } from '../src/lib/chat-quote.ts';

test('a quote and the words under it come apart as they went together', () => {
  for (const [quote, text] of [['One line.', 'Why?'], ['First.\n\nSecond.', 'And\n\nthis?'], ['Only a passage.', ''], ['> already quoted', '\nkept as typed']]) {
    assert.deepEqual(splitQuote(withQuote(quote, text)), { quote, text });
  }
});

test('a message with no quote is left as it was typed', () => {
  for (const text of ['Hello', '>5 tickets please', 'a\n> not at the top']) assert.deepEqual(splitQuote(text), { text });
  assert.equal(withQuote(undefined, 'Hello'), 'Hello');
});

test('passages add up, to a limit', () => {
  assert.equal(addToQuote(addToQuote(undefined, ' One. '), 'Two.'), 'One.\n\nTwo.');
  assert.equal(addToQuote(undefined, 'x'.repeat(QUOTE_CHARS + 50)).length, QUOTE_CHARS);
});
