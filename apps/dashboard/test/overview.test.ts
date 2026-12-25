import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { activeFilterCount, allEndedHidden, chartSubtitle, myEventsSubtitle, clearFilters, DEFAULT_FILTER_STATE, setFilterShown, type OverviewFilterState,  chartableData, buildSeries, citiesOf, defaultEventSelection, eventSelectionIds, MAX_SELECTED_EVENTS, metricValue, priceDomain, reconcileEventSelection, splitOverviewSeries, toggleEventSelection, withoutEnded, type EventSelection, type OverviewEvent, type Series, tickerQuotes } from '../src/lib/overview.ts';

const NOW = Date.parse('2026-12-10T00:00:00Z');
const events: OverviewEvent[] = [
  { id: 'a', title: 'Sosa', venue: 'Pacha', city: 'New York, NY', startsAt: '2027-01-02T00:00:00Z', points: [
    { observationId: 'old', at: '2026-11-01T00:00:00Z', askCents: 5000, bidCents: 4000, ticketType: 'GA' },
    { observationId: 'p1', at: '2026-12-01T00:00:00Z', askCents: 10000, bidCents: 8000, ticketType: 'GA' },
    { observationId: 'p2', at: '2026-12-05T00:00:00Z', askCents: 12000, bidCents: null, ticketType: 'GA' }] },
  { id: 'b', title: 'Other', venue: 'Avant', city: 'Boston, MA', startsAt: '2026-12-31T00:00:00Z', points: [] }
];
const base = { query: '', venues: [] as string[], cities: [] as string[], metric: 'ask' as const, range: '30d' as const };

function chartSeries(id: string, values: number[]): Series {
  const day = Number(id.match(/\d+$/)?.[0] ?? 0);
  return { id, title: id, venue: 'Venue', startsAt: new Date(Date.parse('2027-01-01T00:00:00Z') + day * 86400e3).toISOString(), points: values.map((value, index) => ({ at: index, value, observationId: id + '-' + index })), latest: values.at(-1) ?? null, latestAt: values.length ? values.length - 1 : null, ticketType: null, changeCents: null };
}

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

test('overview keeps upcoming order and sorts ended events newest first', () => {
  const series = [chartSeries('event-2', [5002]), chartSeries('event-4', [5004]), chartSeries('event-3', [5003]), chartSeries('event-1', [5001])];
  const split = splitOverviewSeries(series, new Set(['event-2', 'event-3']));
  assert.deepEqual(split.upcoming.map((item) => item.id), ['event-4', 'event-1']);
  assert.deepEqual(split.past.map((item) => item.id), ['event-3', 'event-2']);
});

test('event selection defaults to the five earliest events with data', () => {
  const series = [chartSeries('event-6', [5006]), chartSeries('event-5', [5005]), chartSeries('event-4', [5004]), chartSeries('event-3', [5003]), chartSeries('event-2', [5002]), chartSeries('event-1', [5001]), chartSeries('event-0', [5000]), chartSeries('no-data', [])];
  assert.deepEqual(defaultEventSelection(series), ['event-0', 'event-1', 'event-2', 'event-3', 'event-4']);
});

test('event selection keeps its five-event cap and default selection is earliest first', () => {
  const series = Array.from({ length: 8 }, (_, index) => chartSeries('event-' + index, [5000 + index]));
  const initial = defaultEventSelection(series);
  assert.equal(initial.length, MAX_SELECTED_EVENTS);
  assert.deepEqual(toggleEventSelection({ kind: 'selected', ids: initial }, 'event-7', series), { kind: 'selected', ids: initial });
  assert.deepEqual(defaultEventSelection(series), ['event-0', 'event-1', 'event-2', 'event-3', 'event-4']);
});

test('initial event selection uses the default five and removing the last event chooses empty', () => {
  const series = Array.from({ length: 8 }, (_, index) => chartSeries('event-' + index, [5000 + index]));
  assert.deepEqual(eventSelectionIds({ kind: 'default' }, series), ['event-0', 'event-1', 'event-2', 'event-3', 'event-4']);
  assert.deepEqual(toggleEventSelection({ kind: 'selected', ids: ['event-0'] }, 'event-0', series), { kind: 'empty' });
  assert.deepEqual(toggleEventSelection({ kind: 'empty' }, 'event-6', series), { kind: 'selected', ids: ['event-6'] });
});

test('explicit empty selection stays empty as filters change', () => {
  const series = Array.from({ length: 8 }, (_, index) => chartSeries('event-' + index, [5000 + index]));
  const empty: EventSelection = { kind: 'empty' };
  const filtered = series.filter((item) => Number(item.id.slice(-1)) >= 5);
  assert.deepEqual(reconcileEventSelection(empty, series), empty);
  assert.deepEqual(reconcileEventSelection(empty, filtered), empty);
  assert.deepEqual(eventSelectionIds(empty, filtered), []);
  assert.deepEqual(reconcileEventSelection(empty, []), empty);
});

test('event selection removes dropped events and falls back when every selected event drops out', () => {
  const series = Array.from({ length: 7 }, (_, index) => chartSeries('event-' + index, [5000 + index]));
  assert.deepEqual(reconcileEventSelection({ kind: 'selected', ids: ['event-0', 'removed'] }, series), { kind: 'selected', ids: ['event-0'] });
  assert.deepEqual(reconcileEventSelection({ kind: 'selected', ids: ['removed'] }, series), { kind: 'selected', ids: ['event-0', 'event-1', 'event-2', 'event-3', 'event-4'] });
});

test('price domain fits only the supplied selected series', () => {
  const cheap = [chartSeries('cheap', [4500, 6000])];
  const expensive = chartSeries('pricey', [22000]);
  const cheapDomain = priceDomain(cheap);
  const combinedDomain = priceDomain([...cheap, expensive]);
  assert.ok(cheapDomain[0] > 0);
  assert.ok(cheapDomain[1] < 22000);
  assert.ok(combinedDomain[0] <= 4500);
  assert.ok(combinedDomain[1] >= 22000);
  assert.ok(combinedDomain[1] > cheapDomain[1]);
});

test('price domain includes bid values in Both mode', () => {
  const asks = [chartSeries('event', [5200])];
  const bids = [chartSeries('event', [3800])];
  const domain = priceDomain(asks, bids);
  assert.ok(domain[0] <= 3800);
  assert.ok(domain[1] >= 5200);
});

test('price domain gives a flat line visible space and a no-data fallback', () => {
  const flat = priceDomain([chartSeries('flat', [5000])]);
  assert.ok(flat[0] < 5000);
  assert.ok(flat[1] > 5000);
  assert.deepEqual(priceDomain([]), [0, 100]);
});

// Seven events, event-0 and event-1 and event-3 have ended.
const hideSeries = Array.from({ length: 7 }, (_, index) => chartSeries('event-' + index, [5000 + index]));
const ended = new Set(['event-0', 'event-1', 'event-3']);

test('hide past events drops ended events and keeps everything when off', () => {
  assert.deepEqual(withoutEnded(hideSeries, ended, true).map((item) => item.id), ['event-2', 'event-4', 'event-5', 'event-6']);
  assert.equal(withoutEnded(hideSeries, ended, false), hideSeries);
});

test('hide past events default five skip ended events', () => {
  assert.deepEqual(defaultEventSelection(hideSeries), ['event-0', 'event-1', 'event-2', 'event-3', 'event-4']);
  assert.deepEqual(defaultEventSelection(withoutEnded(hideSeries, ended, true)), ['event-2', 'event-4', 'event-5', 'event-6']);
});

test('toggling hide past events keeps an empty selection empty', () => {
  const empty: EventSelection = { kind: 'empty' };
  assert.deepEqual(reconcileEventSelection(empty, withoutEnded(hideSeries, ended, true)), empty);
  assert.deepEqual(reconcileEventSelection(empty, hideSeries), empty);
});

test('hiding past events drops a picked ended event and falls back to the default five when nothing is left', () => {
  const visible = withoutEnded(hideSeries, ended, true);
  assert.deepEqual(reconcileEventSelection({ kind: 'selected', ids: ['event-0', 'event-5'] }, visible), { kind: 'selected', ids: ['event-5'] });
  assert.deepEqual(reconcileEventSelection({ kind: 'selected', ids: ['event-0', 'event-1'] }, visible), { kind: 'selected', ids: ['event-2', 'event-4', 'event-5', 'event-6'] });
});

test('hidden past events do not count toward the subtitle or the y-axis', () => {
  const visible = withoutEnded(hideSeries, ended, true);
  assert.equal(visible.length, 4);
  assert.equal(withoutEnded(events, new Set(['a']), true).length, 1);
  assert.ok(priceDomain(visible)[0] > priceDomain(hideSeries)[0] || priceDomain(visible)[1] <= priceDomain(hideSeries)[1]);
});

test('all-ended empty state shows only when hiding is what empties the chart', () => {
  const everyEnded = new Set(hideSeries.map((item) => item.id));
  const visible = withoutEnded(hideSeries, everyEnded, true);
  assert.equal(allEndedHidden(visible, hideSeries), true);
  assert.equal(allEndedHidden(withoutEnded(hideSeries, ended, true), hideSeries), false);
  assert.equal(allEndedHidden([], []), false);
  assert.equal(allEndedHidden(withoutEnded(hideSeries, everyEnded, false), hideSeries), false);
});

test('the chart waits for the events list so ended events never flash', () => {
  const data = { events: [] };
  assert.equal(chartableData(data, true), null);
  assert.equal(chartableData(data, false), data);
  assert.equal(chartableData(null, false), null);
});

test('showing a filter adds it once, and hiding resets only that filter', () => {
  const set: OverviewFilterState = { shown: ['venues'], query: 'hall', venue: ['Hall'], cities: ['NYC'], eventsShown: 'all' };
  assert.deepEqual(setFilterShown(DEFAULT_FILTER_STATE, 'cities', true).shown, ['cities']);
  assert.deepEqual(setFilterShown(setFilterShown(DEFAULT_FILTER_STATE, 'cities', true), 'cities', true).shown, ['cities']);
  assert.deepEqual(setFilterShown(set, 'venues', false), { ...set, shown: [], venue: null });
  assert.deepEqual(setFilterShown(set, 'cities', false), { ...set, cities: null });
  assert.deepEqual(setFilterShown({ ...set, shown: ['events'] }, 'events', false), { ...set, shown: [], eventsShown: 'upcoming' });
});

test('showing a filter keeps its value', () => {
  const set: OverviewFilterState = { ...DEFAULT_FILTER_STATE, cities: ['NYC'] };
  assert.deepEqual(setFilterShown(set, 'cities', true), { ...set, shown: ['cities'] });
});

test('the active count includes shown filters and non-default hidden state', () => {
  assert.equal(activeFilterCount(DEFAULT_FILTER_STATE), 0);
  assert.equal(activeFilterCount({ ...DEFAULT_FILTER_STATE, shown: ['cities', 'events'] }), 2);
  assert.equal(activeFilterCount({ ...DEFAULT_FILTER_STATE, eventsShown: 'all' }), 1);
  assert.equal(activeFilterCount({ ...DEFAULT_FILTER_STATE, shown: ['events'], eventsShown: 'all' }), 1);
  assert.equal(activeFilterCount({ shown: ['cities', 'venues', 'events'], query: 'x', venue: ['A'], cities: ['B'], eventsShown: 'all' }), 3);
});

test('clear filters hides every extra, resets their values and keeps the search text', () => {
  const set: OverviewFilterState = { shown: ['venues', 'events'], query: 'hall', venue: ['Hall'], cities: ['NYC'], eventsShown: 'all' };
  assert.deepEqual(clearFilters(set), { shown: [], query: 'hall', venue: null, cities: null, eventsShown: 'upcoming' });
  assert.equal(activeFilterCount(clearFilters(set)), 0);
});

test('a typed search does not change the active count', () => {
  assert.equal(activeFilterCount({ ...DEFAULT_FILTER_STATE, query: 'hall' }), 0);
  assert.equal(activeFilterCount({ ...DEFAULT_FILTER_STATE, query: 'hall', shown: ['venues'] }), 1);
});

test('the chart subtitle says whether upcoming or all events are counted', () => {
  assert.equal(chartSubtitle(10, 10, 'upcoming', false), '10 of 10 upcoming events with data in this range');
  assert.equal(chartSubtitle(10, 13, 'all', false), '10 of 13 events with data in this range');
  assert.equal(chartSubtitle(1, 1, 'upcoming', true), '1 of 1 upcoming event with data in this range. Solid is ask, dashed is bid.');
  assert.equal(chartSubtitle(0, 0, 'all', false), '0 of 0 events with data in this range');
});

test('the My events subtitle counts tracked upcoming events, and says when filters hide some', () => {
  assert.equal(myEventsSubtitle(12, 12), 'Tracking 12 upcoming events');
  assert.equal(myEventsSubtitle(1, 1), 'Tracking 1 upcoming event');
  assert.equal(myEventsSubtitle(0, 0), 'Tracking 0 upcoming events');
  assert.equal(myEventsSubtitle(3, 12), '3 of 12 upcoming events match your filters');
});

test('the ticker shows tracked events that have not ended, with their 30 day change', () => {
  const history: OverviewEvent[] = ['mine', 'other', 'over'].map((id) => ({ id, title: id, venue: 'V', city: null, startsAt: '2027-01-02T00:00:00Z', points: [
    { observationId: id + '1', at: '2026-12-01T00:00:00Z', askCents: 5000, bidCents: null, ticketType: 'GA' },
    { observationId: id + '2', at: '2026-12-09T00:00:00Z', askCents: 5400, bidCents: null, ticketType: 'GA' }
  ] }));
  const listed = [{ id: 'mine', tracking: true, ended: false }, { id: 'other', tracking: false, ended: false }, { id: 'over', tracking: true, ended: true }];
  assert.deepEqual(tickerQuotes(listed, history, NOW).map(({ id, latest, changeCents }) => ({ id, latest, changeCents })), [{ id: 'mine', latest: 5400, changeCents: 400 }]);
});
