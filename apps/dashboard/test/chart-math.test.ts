import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { toPricePoints, snapshotTicks } from '../src/lib/chart-math.ts';

test('toPricePoints keeps snapshots with either side, drops empty ones, and sorts by time', () => {
  const row = (id: string, observedAt: string, sellPriceCents: number | null, buyPriceCents: number | null, status = 'complete') => ({ observationId: id, observedAt, status, sellPriceCents, buyPriceCents });
  const points = toPricePoints([
    row('late', '2026-12-01T02:00:00Z', 9000, 7000),
    row('empty', '2026-12-01T01:30:00Z', null, null),
    row('ask-only', '2026-12-01T01:00:00Z', 8800, null, 'partial'),
    row('bid-only', '2026-12-01T00:30:00Z', null, 6500)
  ]);
  assert.deepEqual(points.map((point) => point.id), ['bid-only', 'ask-only', 'late']);
  assert.deepEqual({ ...points[1] }, { id: 'ask-only', at: Date.parse('2026-12-01T01:00:00Z'), askCents: 8800, bidCents: null, partial: true });
});

test('snapshot ticks keep apart, and the newest is always marked', () => {
  assert.deepEqual(snapshotTicks([0, 220]), [0, 220]);
  assert.deepEqual(snapshotTicks([0, 0.5, 100, 219.5, 220]), [0, 100, 220]);
  const hourly = Array.from({ length: 2000 }, (_, hour) => hour);
  const ticks = snapshotTicks(hourly);
  assert.ok(ticks.length <= 221 && ticks[0] === 0 && ticks.at(-1) === 1999);
});
