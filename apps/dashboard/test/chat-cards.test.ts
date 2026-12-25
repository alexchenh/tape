import assert from 'node:assert/strict';
import test from 'node:test';
import { centsToGo, priceSeries } from '../src/lib/price-series.ts';

const price = (ticketType: string, bestAskCents: number | null, bestBidCents: number | null) => ({ ticketType, bestAskCents, bestBidCents });

test('a price line reads what alerts read: complete snapshots Tape took, oldest first', () => {
  const history = [
    { source: 'agent', status: 'complete', observedAt: '2026-12-04T00:00:00Z', prices: [price('GA', 1, 1)] },
    { source: 'collector', status: 'partial', observedAt: '2026-12-03T00:00:00Z', prices: [price('GA', 2, 2)] },
    { source: 'collector', status: 'complete', observedAt: '2026-12-02T00:00:00Z', prices: [price('GA', 9000, null), price('VIP', 8000, 7500)] },
    { source: 'collector', status: 'complete', observedAt: '2026-12-01T00:00:00Z', prices: [price('GA', 9500, 7000)] }
  ];
  assert.deepEqual(priceSeries(history, 'GA', 'ask').map((point) => point.cents), [9500, 9000]);
  // Any ticket type takes the lowest ask and the highest bid, and a snapshot with no price on that side is skipped.
  assert.deepEqual(priceSeries(history, null, 'ask').map((point) => point.cents), [9500, 8000]);
  assert.deepEqual(priceSeries(history, 'GA', 'bid').map((point) => point.cents), [7000]);
});

test('how far a price still has to go depends on which way the alert looks', () => {
  assert.equal(centsToGo({ direction: 'below', priceCents: 14000 }, 14200), 200);
  assert.equal(centsToGo({ direction: 'above', priceCents: 8000 }, 7500), 500);
  assert.equal(centsToGo({ direction: 'above', priceCents: 8000 }, 8100), 0);
});
