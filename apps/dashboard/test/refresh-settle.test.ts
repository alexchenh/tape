import { afterEach, test } from 'node:test';
import { strict as assert } from 'node:assert';
import { waitForCollection } from '../src/lib/refresh-settle.ts';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const instantly = async () => {};

type Step = Error | number | { collecting: boolean; collectionStatus?: string | null; latestObservedAt?: string | null } | null;

/** Each call answers with the next step: a thrown error, an HTTP status, the event, or no event at all. */
function server(steps: Step[]) {
  let calls = 0;
  globalThis.fetch = (async () => {
    const step = steps[Math.min(calls++, steps.length - 1)];
    if (step instanceof Error) throw step;
    if (typeof step === 'number') return new Response('{}', { status: step });
    return Response.json({ events: step ? [{ id: 'e1', collectionStatus: null, latestObservedAt: null, ...step }] : [] });
  }) as typeof fetch;
  return () => calls;
}

test('waits while the event is collecting and returns how it ended', async () => {
  const calls = server([{ collecting: true, collectionStatus: 'collecting' }, { collecting: true, collectionStatus: 'collecting' }, { collecting: false, collectionStatus: 'complete', latestObservedAt: 'new' }]);
  assert.deepEqual(await waitForCollection('e1', instantly), { status: 'complete', latestObservedAt: 'new' });
  assert.equal(calls(), 3);
});

test('reports the collector status when the collection ended badly', async () => {
  server([{ collecting: false, collectionStatus: 'blocked', latestObservedAt: 'old' }]);
  assert.deepEqual(await waitForCollection('e1', instantly), { status: 'blocked', latestObservedAt: 'old' });
});

test('network and server errors while waiting are retried, not reported', async () => {
  server([new TypeError('Load failed'), 502, 500, { collecting: false, collectionStatus: 'complete', latestObservedAt: 'new' }]);
  assert.deepEqual(await waitForCollection('e1', instantly), { status: 'complete', latestObservedAt: 'new' });
});

test('an event that is gone is reported as gone', async () => {
  server([null]);
  assert.equal(await waitForCollection('e1', instantly), 'gone');
});

test('a collection that never ends is unknown, not a failure', async () => {
  server([{ collecting: true, collectionStatus: 'collecting' }]);
  assert.equal(await waitForCollection('e1', instantly), 'unknown');
});
