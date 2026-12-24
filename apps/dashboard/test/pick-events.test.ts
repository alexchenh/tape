import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { pickableEvents } from '../src/lib/pick-events.ts';

const event = (id: string, over: Partial<{ active: boolean; ended: boolean; tracking: boolean; trackerCount: number; startsAt: string }> = {}) =>
  ({ id, active: true, ended: false, tracking: false, trackerCount: 1, startsAt: '2027-01-10T00:00:00.000Z', ...over });

test('only live events someone else tracks are offered', () => {
  const offered = pickableEvents([event('live'), event('mine', { tracking: true }), event('over', { ended: true }), event('dropped', { active: false }), event('nobody', { trackerCount: 0 })]);
  assert.deepEqual(offered.map((item) => item.id), ['live']);
});

test('the most followed come first, then the soonest', () => {
  const offered = pickableEvents([event('later', { startsAt: '2027-02-01T00:00:00.000Z' }), event('popular', { trackerCount: 3, startsAt: '2027-03-01T00:00:00.000Z' }), event('sooner')]);
  assert.deepEqual(offered.map((item) => item.id), ['popular', 'sooner', 'later']);
});
