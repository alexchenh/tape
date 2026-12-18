import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readCommentBodies } from './comments.ts';

test('comment bodies preserve empty values as empty strings', async () => {
  assert.deepEqual(await readCommentBodies(async () => [{ body: 'with evidence' }, { body: null }], false), ['with evidence', '']);
});

test('text-only mode continues when the comment API is unavailable', async () => {
  let warned = false;
  const comments = await readCommentBodies(async () => { throw new Error('403'); }, true, () => { warned = true; });
  assert.deepEqual(comments, []);
  assert.equal(warned, true);
});

test('comment API errors still fail in posting mode', async () => {
  const failure = new Error('403');
  await assert.rejects(readCommentBodies(async () => { throw failure; }, false), (error) => error === failure);
});
