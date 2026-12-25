import pluralize from 'pluralize';

export type OverviewPoint = { observationId: string; at: string; askCents: number | null; bidCents: number | null; ticketType: string | null };
export type OverviewEvent = { id: string; title: string; venue: string; city: string | null; startsAt: string; points: OverviewPoint[]; trackedBy?: string[] };

export type Metric = 'ask' | 'bid';
export type Range = '7d' | '30d' | '90d';
export type Filters = { query: string; venues: string[]; cities: string[]; metric: Metric; range: Range };
export type Series = { id: string; title: string; venue: string; startsAt: string; points: { at: number; value: number; observationId: string }[]; latest: number | null; latestAt: number | null; ticketType: string | null; changeCents: number | null; trackedBy?: string[] };
export type EventSelection = { kind: 'default' } | { kind: 'selected'; ids: string[] } | { kind: 'empty' };

export const RANGE_DAYS: Record<Range, number> = { '7d': 7, '30d': 30, '90d': 90 };
export const MAX_SELECTED_EVENTS = 5;

export function metricValue(point: Pick<OverviewPoint, 'askCents' | 'bidCents'>, metric: Metric): number | null {
  return metric === 'ask' ? point.askCents : point.bidCents;
}

export function buildSeries(events: OverviewEvent[], filters: Filters, now = Date.now()): Series[] {
  const since = now - RANGE_DAYS[filters.range] * 86400e3;
  const query = filters.query.trim().toLowerCase();
  return events
    .filter((event) => (filters.venues.length === 0 || filters.venues.includes(event.venue)) && (filters.cities.length === 0 || (event.city !== null && filters.cities.includes(event.city))) && (!query || (event.title + ' ' + event.venue).toLowerCase().includes(query)))
    .map((event) => {
      const points = event.points
        .map((point) => ({ at: Date.parse(point.at), value: metricValue(point, filters.metric), observationId: point.observationId }))
        .filter((point): point is { at: number; value: number; observationId: string } => point.value !== null && point.at >= since)
        .sort((a, b) => a.at - b.at);
      const first = points[0]?.value, last = points[points.length - 1]?.value ?? null;
      const lastAt = points[points.length - 1]?.at ?? null;
      const ticketType = event.points.find((point) => point.observationId === points[points.length - 1]?.observationId)?.ticketType ?? null;
      const changeCents = points.length > 1 && first !== undefined ? (last as number) - first : null;
      return { id: event.id, title: event.title, venue: event.venue, startsAt: event.startsAt, points, latest: last, latestAt: lastAt, ticketType, changeCents, trackedBy: event.trackedBy };
    })
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
}

/** The ticker's events: the ones the person tracks that have not ended, with the best ask and its change over 30 days. */
export function tickerQuotes(listed: { id: string; tracking: boolean; ended: boolean }[], history: OverviewEvent[], now = Date.now()): Series[] {
  const live = new Set(listed.filter((event) => event.tracking && !event.ended).map((event) => event.id));
  return buildSeries(history.filter((event) => live.has(event.id)), { query: '', venues: [], cities: [], metric: 'ask', range: '30d' }, now);
}

export function splitOverviewSeries(series: Series[], endedIds: ReadonlySet<string>): { upcoming: Series[]; past: Series[] } {
  const upcoming: Series[] = [];
  const past: Series[] = [];
  for (const item of series) (endedIds.has(item.id) ? past : upcoming).push(item);
  past.sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt));
  return { upcoming, past };
}

/** The chart area's view of the events: with `hidePast` on, ended events are left out. Works on series and on raw events. */
export function withoutEnded<T extends { id: string }>(items: T[], endedIds: ReadonlySet<string>, hidePast: boolean): T[] {
  return hidePast ? items.filter((item) => !endedIds.has(item.id)) : items;
}

/** Which events have ended comes from the events list, so price data is not drawn until that list has loaded. Drawing earlier shows ended events for a moment. */
export function chartableData<T>(data: T | null, eventsLoading: boolean): T | null {
  return eventsLoading ? null : data;
}

/** True when the filter alone is why the chart has nothing to draw: events have data, and every one of them has ended. */
export function allEndedHidden(visible: Series[], all: Series[], bids?: Series[]): boolean {
  return !visible.some((item) => hasVisibleData(item, bids)) && all.some((item) => hasVisibleData(item, bids));
}

function hasVisibleData(series: Series, bids?: Series[]): boolean {
  return series.points.length > 0 || (bids?.find((bid) => bid.id === series.id)?.points.length ?? 0) > 0;
}

export function defaultEventSelection(series: Series[], bids?: Series[], limit = MAX_SELECTED_EVENTS): string[] {
  return series.filter((item) => hasVisibleData(item, bids)).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt)).slice(0, limit).map((item) => item.id);
}

export function reconcileEventSelection(selection: EventSelection, series: Series[], bids?: Series[], limit = MAX_SELECTED_EVENTS): EventSelection {
  if (selection.kind !== 'selected') return selection;
  const available = series.filter((item) => hasVisibleData(item, bids));
  const availableIds = new Set(available.map((item) => item.id));
  const retained = selection.ids.filter((id) => availableIds.has(id)).slice(0, limit);
  if (retained.length > 0) return { kind: 'selected', ids: retained };
  const defaults = defaultEventSelection(available, bids, limit);
  return defaults.length > 0 ? { kind: 'selected', ids: defaults } : { kind: 'default' };
}

export function eventSelectionIds(selection: EventSelection, series: Series[], bids?: Series[], limit = MAX_SELECTED_EVENTS): string[] {
  const reconciled = reconcileEventSelection(selection, series, bids, limit);
  if (reconciled.kind === 'empty') return [];
  if (reconciled.kind === 'selected') return reconciled.ids;
  return defaultEventSelection(series, bids, limit);
}

export function toggleEventSelection(selection: EventSelection, id: string, series: Series[], bids?: Series[], limit = MAX_SELECTED_EVENTS): EventSelection {
  const available = series.filter((item) => hasVisibleData(item, bids));
  const current = reconcileEventSelection(selection, available, bids, limit);
  const selectedIds = eventSelectionIds(current, available, bids, limit);
  if (!available.some((item) => item.id === id)) return current;
  if (selectedIds.includes(id)) {
    const remaining = selectedIds.filter((selectedId) => selectedId !== id);
    return remaining.length > 0 ? { kind: 'selected', ids: remaining } : { kind: 'empty' };
  }
  return selectedIds.length >= limit ? current : { kind: 'selected', ids: [...selectedIds, id] };
}

export function priceDomain(series: Series[], bids?: Series[]): [number, number] {
  const values = series.flatMap((item) => [
    ...item.points.map((point) => point.value),
    ...(bids?.find((bid) => bid.id === item.id)?.points.map((point) => point.value) ?? [])
  ]).filter(Number.isFinite);
  if (values.length === 0) return [0, 100];

  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  const range = maximum - minimum;
  const padding = range === 0 ? Math.max(maximum * 0.05, 500) : range * 0.05;
  const paddedMinimum = Math.max(0, minimum - padding);
  const paddedMaximum = maximum + padding;
  const targetStepDollars = Math.max((paddedMaximum - paddedMinimum) / 500, 0.01);
  const magnitude = 10 ** Math.floor(Math.log10(targetStepDollars));
  const fraction = targetStepDollars / magnitude;
  const stepDollars = (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) * magnitude;
  const step = stepDollars * 100;
  const lower = Math.max(0, Math.floor(paddedMinimum / step) * step);
  const upper = Math.ceil(paddedMaximum / step) * step;
  return [lower, upper > lower ? upper : lower + step];
}

export function citiesOf(events: OverviewEvent[]) {
  return [...new Set(events.flatMap((event) => event.city ? [event.city] : []))].sort();
}

export function venuesOf(events: OverviewEvent[]) {
  return [...new Set(events.map((event) => event.venue))].sort();
}

export type EventsShown = 'upcoming' | 'all';
export type ExtraFilter = 'cities' | 'venues' | 'events';
export const EXTRA_FILTERS: { id: ExtraFilter; label: string }[] = [{ id: 'cities', label: 'Cities' }, { id: 'venues', label: 'Venues' }, { id: 'events', label: 'Events shown' }];

/** The search text, which is always on the row, and the optional filters with the ones that have a control on the row. Shared by the page and the full screen dialog. */
export type OverviewFilterState = { shown: ExtraFilter[]; query: string; venue: string[] | null; cities: string[] | null; eventsShown: EventsShown };
export const DEFAULT_FILTER_STATE: OverviewFilterState = { shown: [], query: '', venue: null, cities: null, eventsShown: 'upcoming' };

/** Showing a filter adds its control. Hiding it resets that filter to its default, so a hidden filter never keeps a value. Events shown resets to Upcoming events, which stays applied. */
export function setFilterShown(state: OverviewFilterState, filter: ExtraFilter, show: boolean): OverviewFilterState {
  const shown = show ? (state.shown.includes(filter) ? state.shown : [...state.shown, filter]) : state.shown.filter((id) => id !== filter);
  if (show) return { ...state, shown };
  const reset: Record<ExtraFilter, Partial<OverviewFilterState>> = { cities: { cities: null }, venues: { venue: null }, events: { eventsShown: DEFAULT_FILTER_STATE.eventsShown } };
  return { ...state, ...reset[filter], shown };
}

/** Hides and resets the optional filters. The search text is always visible in its own box, so it stays. */
export function clearFilters(state: OverviewFilterState): OverviewFilterState {
  return { ...DEFAULT_FILTER_STATE, query: state.query };
}

/** How many extras the button should flag: those with a control on the row, plus any set to a non-default value while hidden. The search text never counts. */
export function activeFilterCount(state: OverviewFilterState): number {
  const nonDefault: Record<ExtraFilter, boolean> = { cities: state.cities !== null, venues: state.venue !== null, events: state.eventsShown !== DEFAULT_FILTER_STATE.eventsShown };
  return EXTRA_FILTERS.filter(({ id }) => state.shown.includes(id) || nonDefault[id]).length;
}

/** Under My events: how many upcoming events are tracked, and how many of them are listed when filters narrow the list. */
export function myEventsSubtitle(listed: number, total: number): string {
  if (listed < total) return listed + ' of ' + pluralize('event', total, true).replace(' ', ' upcoming ') + ' match your filters';
  return 'Tracking ' + pluralize('event', total, true).replace(' ', ' upcoming ');
}

/** Says which events the chart counts, because Upcoming events can be applied while its control is hidden. */
export function chartSubtitle(withData: number, total: number, eventsShown: EventsShown, hasBids: boolean): string {
  const events = pluralize('event', total, true);
  return withData + ' of ' + (eventsShown === 'upcoming' ? events.replace(' ', ' upcoming ') : events) + ' with data in this range' + (hasBids ? '. Solid is ask, dashed is bid.' : '');
}
