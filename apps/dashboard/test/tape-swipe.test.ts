import assert from 'node:assert/strict';
import test from 'node:test';
import { pushedTime } from '../src/lib/tape-swipe.ts';

test('pushing the tape left moves it on, pushing it right takes it back, and both wrap round the loop', () => {
  assert.equal(pushedTime(1000, -100, 1000, 40_000), 5000);
  assert.equal(pushedTime(5000, 100, 1000, 40_000), 1000);
  assert.equal(pushedTime(0, 100, 1000, 40_000), 36_000);
  assert.equal(pushedTime(39_000, -100, 1000, 40_000), 3000);
});
