export type OverviewPoint = { observationId: string; at: string; askCents: number | null; bidCents: number | null; ticketType: string | null };
export type OverviewEvent = { id: string; title: string; venue: string; city: string | null; startsAt: string; points: OverviewPoint[]; trackedBy?: string[] };

export type Metric = 'ask' | 'bid';
export type Range = '7d' | '30d' | '90d';
export type Filters = { query: string; venues: string[]; cities: string[]; metric: Metric; range: Range };
export type Series = { id: string; title: string; venue: string; startsAt: string; points: { at: number; value: number; observationId: string }[]; latest: number | null; latestAt: number | null; ticketType: string | null; changeCents: number | null; trackedBy?: string[] };

export const RANGE_DAYS: Record<Range, number> = { '7d': 7, '30d': 30, '90d': 90 };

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

export function citiesOf(events: OverviewEvent[]) {
  return [...new Set(events.flatMap((event) => event.city ? [event.city] : []))].sort();
}

export function venuesOf(events: OverviewEvent[]) {
  return [...new Set(events.map((event) => event.venue))].sort();
}

