import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildSeries, citiesOf, metricValue, type OverviewEvent } from '../src/lib/overview.ts';

const NOW = Date.parse('2026-12-10T00:00:00Z');
const events: OverviewEvent[] = [
  { id: 'a', title: 'Sosa', venue: 'Pacha', city: 'New York, NY', startsAt: '2027-01-02T00:00:00Z', points: [
    { observationId: 'old', at: '2026-11-01T00:00:00Z', askCents: 5000, bidCents: 4000, ticketType: 'GA' },
    { observationId: 'p1', at: '2026-12-01T00:00:00Z', askCents: 10000, bidCents: 8000, ticketType: 'GA' },
    { observationId: 'p2', at: '2026-12-05T00:00:00Z', askCents: 12000, bidCents: null, ticketType: 'GA' }] },
  { id: 'b', title: 'Other', venue: 'Avant', city: 'Boston, MA', startsAt: '2026-12-31T00:00:00Z', points: [] }
];
const base = { query: '', venues: [] as string[], cities: [] as string[], metric: 'ask' as const, range: '30d' as const };

test('metricValue picks the requested side and keeps a missing side null', () => {
  assert.equal(metricValue({ askCents: 9300, bidCents: 6300 }, 'ask'), 9300);
  assert.equal(metricValue({ askCents: 9300, bidCents: null }, 'bid'), null);
});

test('buildSeries applies range, venue and search filters and computes change', () => {
  const all = buildSeries(events, base, NOW);
  assert.equal(all[0].id, 'b', 'sorted by event date');
  const a = all.find((s) => s.id === 'a')!;
  assert.deepEqual(a.points.map((p) => p.observationId), ['p1', 'p2'], 'drops points outside the range');
  assert.equal(a.latest, 12000); assert.equal(a.changeCents, 2000);
  assert.equal(buildSeries(events, { ...base, range: '90d' }, NOW).find((s) => s.id === 'a')!.points.length, 3);
  assert.deepEqual(buildSeries(events, { ...base, venues: ['Avant'] }, NOW).map((s) => s.id), ['b']);
  assert.deepEqual(buildSeries(events, { ...base, venues: ['Avant', 'Pacha'] }, NOW).map((s) => s.id).sort(), ['a', 'b'], 'several venues match any of them');
  assert.deepEqual(buildSeries(events, { ...base, cities: ['Boston, MA'] }, NOW).map((s) => s.id), ['b']);
  assert.deepEqual(buildSeries(events, { ...base, cities: ['Boston, MA', 'New York, NY'] }, NOW).map((s) => s.id).sort(), ['a', 'b'], 'several cities match any of them');
  assert.deepEqual(citiesOf([...events, { ...events[1], id: 'c', city: null }]), ['Boston, MA', 'New York, NY'], 'unique, sorted, no empty city');
  assert.deepEqual(buildSeries(events, { ...base, query: 'sos' }, NOW).map((s) => s.id), ['a']);
  assert.equal(buildSeries(events, { ...base, metric: 'bid' }, NOW).find((s) => s.id === 'a')!.points.length, 1, 'skips points missing the metric');
});
