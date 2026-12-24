import { useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useExternalEffect } from '@/lib/effects';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { ChevronRight, Maximize2, SlidersHorizontal, XIcon } from 'lucide-react';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Segmented } from '@/components/segmented';
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { CollapsibleCard } from '@/components/collapsible-card';
import { eventHref, navigate, TRACK_EVENT_HREF } from '@/lib/router';
import { EventPicker, type PickableEvent } from '@/components/event-picker';
import { pickableEvents } from '@/lib/pick-events';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty';
import { activeFilterCount, allEndedHidden, chartSubtitle, clearFilters, myEventsSubtitle, chartableData, DEFAULT_FILTER_STATE, EXTRA_FILTERS, setFilterShown, type EventsShown, type ExtraFilter, type OverviewFilterState, buildSeries, citiesOf, defaultEventSelection, eventSelectionIds, priceDomain, reconcileEventSelection, splitOverviewSeries, toggleEventSelection, venuesOf, withoutEnded, type EventSelection, type Metric, type OverviewEvent, type Range, type Series } from '@/lib/overview';
import { OverviewEventSelector } from '@/components/overview-event-selector';
import { Page } from '@/components/page';
import { cn } from '@/lib/utils';

type Overview = { ticketTypes: string[]; events: OverviewEvent[] };
const money = (cents: number | null) => cents === null ? '—' : '$' + (cents / 100).toFixed(2);
const dollars = (cents: number) => '$' + Math.round(cents / 100).toLocaleString();
const PALETTE = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)'];
type View = Metric | 'both';
const METRICS: { value: View; label: string }[] = [{ value: 'ask', label: 'Ask' }, { value: 'bid', label: 'Bid' }, { value: 'both', label: 'Both' }];
const RANGES: Range[] = ['7d', '30d', '90d'];

const EVENTS_SHOWN_LABELS: Record<EventsShown, string> = { upcoming: 'Upcoming events', all: 'All events' };
const ALL = '__all__';
function Filter({ label, value, allLabel, options, onChange }: { label: string; value: string; allLabel: string; options: string[]; onChange: (value: string) => void }) {
  return <Select value={value || ALL} onValueChange={(next) => onChange(next === ALL ? '' : String(next))}>
    <SelectTrigger aria-label={label}><SelectValue>{value || allLabel}</SelectValue></SelectTrigger>
    <SelectContent><SelectItem value={ALL}>{allLabel}</SelectItem>{options.map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}</SelectContent>
  </Select>;
}

/** `picked` is null while everything is selected, which is the default; clearing the last pick goes back to everything. */
function MultiFilter({ label, noun, picked, allLabel, options, onChange }: { label: string; noun: string; picked: string[] | null; allLabel: string; options: string[]; onChange: (picked: string[] | null) => void }) {
  const values = picked ?? options;
  return <Select multiple value={values} onValueChange={(next) => { const chosen = next as string[]; onChange(chosen.length === 0 || chosen.length === options.length ? null : chosen); }}>
    <SelectTrigger aria-label={label}><SelectValue>{picked === null ? allLabel : picked.length === 1 ? picked[0] : picked.length + ' ' + noun}</SelectValue></SelectTrigger>
    <SelectContent>{options.map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}</SelectContent>
  </Select>;
}

type OverviewControlsProps = {
  filters: OverviewFilterState;
  ticketType: string;
  metric: View;
  range: Range;
  venues: string[];
  cityOptions: string[];
  ticketTypes: string[];
  onFiltersChange: (filters: OverviewFilterState) => void;
  onTicketTypeChange: (ticketType: string) => void;
  onMetricChange: (metric: View) => void;
  onRangeChange: (range: Range) => void;
};

/** The optional filters sit behind this button, so the row stays short. The badge counts the extras that are shown or changed, so a filter that is narrowing the chart is never out of sight. */
function FiltersMenu({ filters, cityOptions, onFiltersChange }: { filters: OverviewFilterState; cityOptions: string[]; onFiltersChange: (filters: OverviewFilterState) => void }) {
  const count = activeFilterCount(filters);
  return <DropdownMenu>
    <Tooltip>
      <TooltipTrigger render={<DropdownMenuTrigger render={<Button type="button" variant="outline" size="icon" className="relative" aria-label={count > 0 ? 'Filters, ' + count + ' active' : 'Filters'} />} />}>
        <SlidersHorizontal />
        {count > 0 && <Badge className="pointer-events-none absolute -top-1.5 -right-1.5 h-4 min-w-4 justify-center px-1 text-[0.625rem]">{count}</Badge>}
      </TooltipTrigger>
      <TooltipContent>Filters</TooltipContent>
    </Tooltip>
    <DropdownMenuContent align="end" className="w-48">
      <DropdownMenuGroup>
        <DropdownMenuLabel>Add filters</DropdownMenuLabel>
        {EXTRA_FILTERS.filter(({ id }) => id !== 'cities' || cityOptions.length > 0 || filters.shown.includes(id)).map(({ id, label }) =>
          <DropdownMenuCheckboxItem key={id} checked={filters.shown.includes(id)} onCheckedChange={(checked) => onFiltersChange(setFilterShown(filters, id, checked))}>{label}</DropdownMenuCheckboxItem>)}
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem disabled={count === 0} onClick={() => onFiltersChange(clearFilters(filters))}>Clear filters</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>;
}

function OverviewControls({ filters, ticketType, metric, range, venues, cityOptions, ticketTypes, onFiltersChange, onTicketTypeChange, onMetricChange, onRangeChange }: OverviewControlsProps) {
  const shows = (filter: ExtraFilter) => filters.shown.includes(filter);
  const change = (patch: Partial<OverviewFilterState>) => onFiltersChange({ ...filters, ...patch });
  return <div className="flex flex-wrap items-center gap-2">
    <Input className="w-full sm:min-w-52 sm:flex-1" type="search" autoComplete="off" aria-label="Search events" placeholder="Search events or venues…" value={filters.query} onChange={(event) => change({ query: event.target.value })} />
    <Filter label="Ticket type" value={ticketType} allLabel="Lowest-ask type" options={ticketTypes} onChange={onTicketTypeChange} />
    {shows('cities') && cityOptions.length > 0 && <MultiFilter label="Cities" noun="cities" picked={filters.cities} allLabel="All cities" options={cityOptions} onChange={(cities) => change({ cities })} />}
    {shows('venues') && <MultiFilter label="Venues" noun="venues" picked={filters.venue} allLabel="All venues" options={venues} onChange={(venue) => change({ venue })} />}
    {shows('events') && <Select value={filters.eventsShown} onValueChange={(next) => change({ eventsShown: next as EventsShown })}>
      <SelectTrigger aria-label="Events shown"><SelectValue>{EVENTS_SHOWN_LABELS[filters.eventsShown]}</SelectValue></SelectTrigger>
      <SelectContent><SelectItem value="upcoming">{EVENTS_SHOWN_LABELS.upcoming}</SelectItem><SelectItem value="all">{EVENTS_SHOWN_LABELS.all}</SelectItem></SelectContent>
    </Select>}
    <Segmented label="Metric" value={metric} options={METRICS} onChange={onMetricChange} />
    <Segmented label="Time range" value={range} options={RANGES.map((value) => ({ value, label: value }))} onChange={onRangeChange} />
    <FiltersMenu filters={filters} cityOptions={cityOptions} onFiltersChange={onFiltersChange} />
  </div>;
}

/** `bids` is set in Both mode: each event gets its ask line (solid) and bid line (dashed) in one color. */
function Chart({ series, bids, focus, onOpen, height = 'card', emptySelection = false, allEnded = false }: { series: Series[]; bids?: Series[]; focus: string | null; onOpen: (series: Series) => void; height?: 'card' | 'fill'; emptySelection?: boolean; allEnded?: boolean }) {
  const bidOf = (item: Series) => bids?.find((candidate) => candidate.id === item.id);
  // Hovering a dot shows that dot's price. The chart's own tooltip follows the x position, so events whose snapshots share a time would show the wrong one.
  const [hover, setHover] = useState<{ id: string; key: string; value: number; row: Record<string, number | string>; x: number; y: number } | null>(null);
  // Whatever the cursor is over, a dot or a line, is highlighted and the rest dim. Otherwise the event row being hovered below.
  const [overLine, setOverLine] = useState<string | null>(null);
  const current = hover?.id ?? overLine ?? focus;
  // A hovered dot is redrawn under the cursor, so the browser never reports the pointer leaving it. Watch the pointer instead and clear
  // the highlight as soon as it is over anything that is not a dot or a line.
  useExternalEffect(() => {
    if (!hover && !overLine) return;
    const move = (event: MouseEvent) => {
      if (!(event.target as Element | null)?.closest?.('[data-hit], .recharts-line-curve')) { setHover(null); setOverLine(null); }
    };
    window.addEventListener('mousemove', move);
    return () => { window.removeEventListener('mousemove', move); };
  }, [hover, overLine], 'clear the chart highlight when the pointer is over anything but a dot or a line');
  const drawn = series.filter((item) => item.points.length > 0 || (bidOf(item)?.points.length ?? 0) > 0);
  if (!drawn.length) {
    const message = allEnded
      ? <Empty className={cn('border-0 gap-1 p-4', height === 'fill' ? 'min-h-0 flex-1' : 'h-80')}>
        <EmptyHeader className="gap-1">
          <EmptyTitle className="text-muted-foreground">No upcoming events</EmptyTitle>
          <EmptyDescription>All events with data have ended. Open Filters, add Events shown and choose All events to see them.</EmptyDescription>
        </EmptyHeader>
      </Empty>
      : emptySelection
      ? <Empty className={cn('border-0 gap-1 p-4', height === 'fill' ? 'min-h-0 flex-1' : 'h-80')}>
        <EmptyHeader className="gap-1">
          <EmptyTitle className="text-muted-foreground">No events selected</EmptyTitle>
          <EmptyDescription>Choose up to 5 events below.</EmptyDescription>
        </EmptyHeader>
      </Empty>
      : <p className="py-16 text-center text-sm text-muted-foreground">No snapshots match these filters.</p>;
    return height === 'fill' ? <div className="flex min-h-0 w-full flex-1 flex-col">{message}</div> : message;
  }
  const domain = priceDomain(drawn, bids);
  const keyOf = (index: number) => 's' + index;
  const bidKey = (index: number) => 'b' + index;
  const config = Object.fromEntries(drawn.flatMap((item, index) => [
    [keyOf(index), { label: item.title, color: PALETTE[index % PALETTE.length] }],
    ...(bids ? [[bidKey(index), { label: item.title + ' bid', color: PALETTE[index % PALETTE.length] }]] : [])
  ])) as ChartConfig;
  // One row per snapshot, so a snapshot's ask and bid share an x position.
  const rowsById = new Map<string, Record<string, number | string>>();
  const put = (item: Series, key: string, point: Series['points'][number]) => {
    const rowKey = item.id + '|' + point.observationId;
    const row = rowsById.get(rowKey) ?? { at: point.at };
    row[key] = point.value;
    rowsById.set(rowKey, row);
  };
  drawn.forEach((item, index) => {
    item.points.forEach((point) => put(item, keyOf(index), point));
    bidOf(item)?.points.forEach((point) => put(item, bidKey(index), point));
  });
  const rows = [...rowsById.values()].sort((x, y) => (x.at as number) - (y.at as number));
  const spanDays = ((rows[rows.length - 1].at as number) - (rows[0].at as number)) / 86400e3;
  const fmtX = (t: number) => new Date(t).toLocaleString([], spanDays > 1 ? { month: 'short', day: 'numeric' } : { hour: 'numeric', minute: '2-digit' });
  const first = rows[0].at as number;
  const last = rows[rows.length - 1].at as number;
  const days: number[] = [];
  for (const day = new Date(first); day.getTime() <= last; day.setDate(day.getDate() + 1)) {
    day.setHours(0, 0, 0, 0);
    if (day.getTime() >= first) days.push(day.getTime());
  }
  const step = Math.ceil(days.length / 4);
  const even = [1, 3, 5].map((part) => Math.round(first + ((last - first) * part) / 6));
  const ticks = spanDays > 1 && days.length > 1 ? days.filter((_, index) => index % step === 0) : last > first ? even : undefined;
  const chart = <ChartContainer config={config} className={cn('aspect-auto w-full [&_.recharts-cartesian-axis_text]:pointer-events-none', height === 'fill' ? 'min-h-0 flex-1' : 'h-80')} role="img" aria-label="Price history for your events. Select a line or point to open its event.">
    <LineChart data={rows} margin={{ left: 4, right: 12, top: 8 }}>
      <CartesianGrid vertical={false} />
      <XAxis dataKey="at" type="number" scale="time" domain={['dataMin', 'dataMax']} ticks={ticks} interval={0} tickLine={false} axisLine={false} tickMargin={8} minTickGap={56} tickFormatter={fmtX} />
      <YAxis width={56} tickLine={false} axisLine={false} tickMargin={4} domain={domain} tickFormatter={(value: number) => dollars(value)} />
      <ChartTooltip active={hover !== null} position={hover ? { x: hover.x, y: hover.y } : undefined} cursor={false} content={() => hover ? <ChartTooltipContent active indicator="dot" payload={[{ graphicalItemId: hover.key, dataKey: hover.key, name: hover.key, value: hover.value, color: 'var(--color-' + hover.key + ')', payload: hover.row }]} labelFormatter={(_, items) => items?.[0]?.payload ? new Date(items[0].payload.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''} formatter={(value, name) => <div className="flex w-full items-center justify-between gap-4"><span className="text-muted-foreground">{config[name as string]?.label}{bids && String(name).startsWith('s') ? ' ask' : ''}</span><span className="font-medium tabular-nums">{money(Number(value))}</span></div>} /> : null} />
      {drawn.flatMap((item, index) => {
        const dim = current !== null && current !== item.id;
        const line = (key: string, dashed: boolean) => {
          return <Line key={item.id + key} dataKey={key} className="cursor-pointer" onClick={() => { onOpen(item); }} onMouseEnter={() => { setOverLine(item.id); }} onMouseLeave={() => { setOverLine(null); }} type="monotone" connectNulls stroke={'var(--color-' + key + ')'} strokeWidth={current === item.id ? 3 : 2} strokeOpacity={dim ? 0.2 : 1} strokeDasharray={dashed ? '5 4' : undefined} legendType={dashed ? 'none' : undefined} isAnimationActive={false}
            dot={(dotProps: { cx?: number; cy?: number; payload?: Record<string, number | string>; index?: number }) => {
              const { cx, cy, payload } = dotProps;
              if (cx === undefined || cy === undefined || !payload || typeof payload[key] !== 'number') return <g key={item.id + key + String(dotProps.index)} />;
              return <g key={item.id + key + String(dotProps.index)} data-hit="" className="cursor-pointer" onMouseEnter={(event) => { const box = event.currentTarget.ownerSVGElement?.getBoundingClientRect(); setHover({ id: item.id, key, value: payload[key] as number, row: payload, x: box && cx > box.width / 2 ? cx - 200 : cx + 12, y: box && cy > box.height / 2 ? cy - 70 : cy + 12 }); }} onMouseLeave={() => { setHover(null); }} onClick={() => { onOpen(item); }}>
                <circle cx={cx} cy={cy} r={10} fill="transparent" />
                <circle cx={cx} cy={cy} r={3} strokeWidth={2} stroke={'var(--color-' + key + ')'} fill="var(--background)" strokeOpacity={dim ? 0.2 : 1} />
              </g>;
            }}
            activeDot={false} />;
        };
        return bids ? [line(keyOf(index), false), line(bidKey(index), true)] : [line(keyOf(index), false)];
      })}
    </LineChart>
  </ChartContainer>;
  return height === 'fill' ? <div className="flex min-h-0 min-w-0 w-full flex-1 flex-col">{chart}</div> : chart;
}

const NO_TYPES: string[] = [];
const overviewQuery = (ticketType: string) => ({
  queryKey: ['overview', ticketType],
  queryFn: async () => {
    const response = await fetch('/api/overview' + (ticketType ? '?ticketType=' + encodeURIComponent(ticketType) : ''));
    if (!response.ok) throw new Error('Request failed (' + response.status + ')');
    return await response.json() as Overview;
  }
});

type OverviewEventStatus = { id: string; ended: boolean };

function OverviewEventRow({ item, ticketType, focus, onFocusChange }: { item: Series; ticketType: string; focus: string | null; onFocusChange: (id: string | null) => void }) {
  return <li>
    {/* link-ok: the whole row is the link */}
    <a href={eventHref(item.id, undefined, ticketType || undefined)} onMouseEnter={() => onFocusChange(item.id)} onMouseLeave={() => onFocusChange(null)} onFocus={() => onFocusChange(item.id)} onBlur={() => onFocusChange(null)}
      className={cn('grid min-h-14 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 px-(--card-spacing) py-2 sm:grid-cols-[minmax(0,1fr)_11rem_6rem] outline-none transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50', focus === item.id && 'bg-muted')}>
      <span className="min-w-0"><span className="block truncate font-medium">{item.title}</span><span className="block truncate text-xs text-muted-foreground">{item.venue} · {new Date(item.startsAt).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}</span></span>
      <span className="hidden truncate text-xs text-muted-foreground sm:block">{item.ticketType ?? ''}</span>
      <span className="text-right tabular-nums"><span className="block">{money(item.latest)}</span>
        {item.changeCents === null ? <span className="block text-xs text-muted-foreground">{item.points.length ? 'One snapshot' : 'No data'}</span>
          : item.changeCents === 0 ? <span className="block text-xs text-muted-foreground">Flat</span>
          : <span className={cn('block text-xs', item.changeCents > 0 ? 'text-chart-3' : 'text-destructive')}>{item.changeCents > 0 ? '+' : '−'}{money(Math.abs(item.changeCents))}</span>}</span>
    </a>
  </li>;
}

export function HomePage({ events, allEvents, eventsLoading }: { events: OverviewEventStatus[]; allEvents: PickableEvent[]; eventsLoading: boolean }) {
  const [ticketType, setTicketType] = useState('');
  // The optional filters and which of them are shown. Page and full screen dialog share it. Not persisted: every visit starts with none shown.
  const [filters, setFilters] = useState<OverviewFilterState>(DEFAULT_FILTER_STATE);
  const { query, venue, cities, eventsShown } = filters;
  const [metric, setMetric] = useState<View>('ask');
  const [range, setRange] = useState<Range>('30d');
  // eventsShown only affects the chart area. My events and My past events below keep listing everything. It starts on Upcoming events and stays applied while its control is hidden.
  const [focus, setFocus] = useState<string | null>(null);
  const [fullScreen, setFullScreen] = useState(false);
  const [eventSelection, setEventSelection] = useState<{ key: string; selection: EventSelection }>({ key: '', selection: { kind: 'default' } });
  const expandButton = useRef<HTMLElement | null>(null);

  // The unfiltered overview also lists every ticket type, so the type filter keeps its options while one type is picked.
  const everything = useQuery(overviewQuery(''));
  const picked = useQuery({ ...overviewQuery(ticketType), placeholderData: keepPreviousData });
  const data = picked.data ?? null;
  const error = picked.isError ? 'Couldn’t load price history. Try again.' : null;
  const listLoading = (!data && !error) || (!!data && eventsLoading);
  // Which events have ended comes from the events list, so nothing is drawn until both have loaded. Otherwise ended events flash while it loads.
  const chartData = chartableData(data, eventsLoading);
  const hidePast = eventsShown === 'upcoming';
  const knownTypes = everything.data?.ticketTypes ?? NO_TYPES;

  // The list and its change figures follow ask in Both mode; the chart adds the bid lines.
  const series = useMemo(() => data ? buildSeries(data.events, { query, venues: venue ?? [], cities: cities ?? [], metric: metric === 'bid' ? 'bid' : 'ask', range }) : [], [data, query, venue, cities, metric, range]);
  const endedIds = useMemo(() => new Set(events.filter((event) => event.ended).map((event) => event.id)), [events]);
  const { upcoming, past } = useMemo(() => splitOverviewSeries(series, endedIds), [series, endedIds]);
  const bids = useMemo(() => data && metric === 'both' ? buildSeries(data.events, { query, venues: venue ?? [], cities: cities ?? [], metric: 'bid', range }) : undefined, [data, query, venue, cities, metric, range]);
  const venues = useMemo(() => data ? venuesOf(data.events) : [], [data]);
  const cityOptions = useMemo(() => data ? citiesOf(data.events) : [], [data]);
  // The selection only contains events the current range and metric can draw.
  const hasData = (item: Series) => item.points.length > 0 || (bids?.find((bid) => bid.id === item.id)?.points.length ?? 0) > 0;
  const charted = withoutEnded(series, endedIds, hidePast).filter(hasData);
  const allEnded = hidePast && allEndedHidden(charted, series, bids);
  const eventTotal = chartData ? withoutEnded(chartData.events, endedIds, hidePast).length : 0;
  const selectionKey = JSON.stringify(charted.map((item) => item.id));
  const reconciledSelection = reconcileEventSelection(eventSelection.selection, charted, bids);
  if (eventSelection.key !== selectionKey) setEventSelection({ key: selectionKey, selection: reconciledSelection });
  const currentSelection = eventSelection.key === selectionKey ? eventSelection.selection : reconciledSelection;
  const selectedEventIds = eventSelectionIds(currentSelection, charted, bids);
  const noEventsSelected = currentSelection.kind === 'empty';
  const selectedSet = new Set(selectedEventIds);
  const chartedIds = new Set(charted.filter((item) => selectedSet.has(item.id)).map((item) => item.id));
  // Counted without the filters above, so the number says what is tracked rather than what is on screen.
  const trackedUpcoming = everything.data && !eventsLoading ? everything.data.events.filter((event) => !endedIds.has(event.id)).length : null;
  const open = (item: Series) => navigate(eventHref(item.id, undefined, ticketType || undefined));
  const withData = charted.length;
  const controls: OverviewControlsProps = { filters, ticketType, metric, range, venues, cityOptions, ticketTypes: knownTypes, onFiltersChange: setFilters, onTicketTypeChange: setTicketType, onMetricChange: setMetric, onRangeChange: setRange };
  const chartSeries = charted.filter((item) => chartedIds.has(item.id));
  const chartBids = bids?.filter((item) => chartedIds.has(item.id));
  const colorById = new Map(chartSeries.map((item, index) => [item.id, PALETTE[index % PALETTE.length]]));
  const toggleEvent = (id: string) => setEventSelection({ key: selectionKey, selection: toggleEventSelection(currentSelection, id, charted, bids) });
  const deselectAllEvents = () => setEventSelection({ key: selectionKey, selection: { kind: 'empty' } });
  const resetEvents = () => {
    const ids = defaultEventSelection(charted, bids);
    setEventSelection({ key: selectionKey, selection: ids.length > 0 ? { kind: 'selected', ids } : { kind: 'default' } });
  };
  const eventSelector = chartData && <OverviewEventSelector events={charted} selectedIds={selectedEventIds} colorById={colorById} onToggle={toggleEvent} onDeselectAll={deselectAllEvents} onReset={resetEvents} />;

  // Nothing tracked yet: the overview is your own events, so offer the ones others already track.
  if (data && data.events.length === 0) return <Page title="Overview">
    {eventsLoading ? <Skeleton className="h-64 w-full" aria-hidden />
      : events.length === 0 && pickableEvents(allEvents).length > 0 ? <div className="mx-auto w-full max-w-md"><EventPicker events={allEvents} onDone={() => {}} /></div>
      : <Empty className="border">
      <EmptyHeader>
        <EmptyTitle>You aren’t tracking any events yet</EmptyTitle>
        <EmptyDescription>Pick an event others track, or search for one by artist, event or venue.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="flex-row justify-center">
        <Button render={<a href="/events" />}>Browse events</Button>
        <Button variant="outline" render={<a href={TRACK_EVENT_HREF} />}>Add event</Button>
      </EmptyContent>
    </Empty>}
  </Page>;

  return <Page title="Overview">
    <OverviewControls {...controls} />
    {error && <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</div>}
    <Card>
      <CardHeader>
        <CardTitle>Price history</CardTitle>
        <CardDescription>{chartData ? chartSubtitle(withData, eventTotal, eventsShown, !!bids) : <Skeleton className="h-5 w-56" />}</CardDescription>
        <CardAction>
          <Tooltip>
            <TooltipTrigger render={<Button ref={expandButton} type="button" variant="ghost" size="icon-sm" aria-label="Full screen" onClick={() => setFullScreen(true)} />}><Maximize2 /></TooltipTrigger>
            <TooltipContent>Full screen</TooltipContent>
          </Tooltip>
        </CardAction>
      </CardHeader>
      <CardContent>
        {chartData ? <Chart series={chartSeries} bids={chartBids} focus={focus !== null && chartedIds.has(focus) ? focus : null} onOpen={open} emptySelection={noEventsSelected} allEnded={allEnded} /> : error ? null : <><Skeleton className="h-80 w-full" aria-label="Loading price history" /><Skeleton className="mx-auto mt-2 h-7 w-64 max-w-full" aria-hidden /></>}
        {eventSelector}
      </CardContent>
    </Card>
    {/* Only the full screen view is the dialog. A drawer or dialog anywhere inside `Dialog` counts as nested in it. */}
    <Dialog open={fullScreen} onOpenChange={setFullScreen}>
      <DialogContent
        className="flex h-[calc(100dvh_-_1rem_-_env(safe-area-inset-top)_-_env(safe-area-inset-bottom))] w-[calc(100vw_-_1rem_-_env(safe-area-inset-left)_-_env(safe-area-inset-right))] max-w-none flex-col overflow-hidden rounded-xl border p-6 ring-1 sm:h-[min(92dvh,920px)] sm:w-[min(96vw,1440px)] sm:max-w-none"
        showCloseButton={false}
        finalFocus={expandButton}
      >
        <Tooltip>
          <TooltipTrigger render={<Button type="button" variant="ghost" size="icon-sm" aria-label="Close full screen" className="absolute top-2 right-2" onClick={() => setFullScreen(false)} />}><XIcon /></TooltipTrigger>
          <TooltipContent side="left">Close</TooltipContent>
        </Tooltip>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain">
          <DialogHeader className="shrink-0 gap-1">
            <DialogTitle className="text-lg">Price history</DialogTitle>
            <DialogDescription className="line-clamp-1 pr-8">{chartData ? chartSubtitle(withData, eventTotal, eventsShown, !!bids) : 'Compare ticket prices over time for your events.'}</DialogDescription>
          </DialogHeader>
          <div className="min-w-0 [&>div>input]:max-w-full [&>div>input]:sm:max-w-72"><OverviewControls {...controls} /></div>
          {error && <div role="alert" className="shrink-0 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</div>}
          <div className="flex min-h-[12rem] min-w-0 flex-1 flex-col overflow-hidden">
            {chartData ? <Chart series={chartSeries} bids={chartBids} focus={focus !== null && chartedIds.has(focus) ? focus : null} onOpen={open} height="fill" emptySelection={noEventsSelected} allEnded={allEnded} /> : error ? null : <Skeleton className="h-full min-h-0 w-full" aria-label="Loading price history" />}
          </div>
          {eventSelector}
        </div>
      </DialogContent>
    </Dialog>
    <Card>
      <CardHeader><CardTitle>My events</CardTitle><CardDescription>{trackedUpcoming === null || listLoading ? <Skeleton className="h-5 w-44" /> : myEventsSubtitle(upcoming.length, trackedUpcoming)}</CardDescription><CardAction><Button size="sm" variant="outline" render={<a href="/events" />}>All events<ChevronRight data-icon="inline-end" /></Button></CardAction></CardHeader>
      <CardContent className="px-0">
        <ul className="divide-y">
          {upcoming.map((item) => <OverviewEventRow key={item.id} item={item} ticketType={ticketType} focus={focus} onFocusChange={setFocus} />)}
          {listLoading && Array.from({ length: 4 }, (_, i) => <li key={i} className="flex min-h-14 items-center justify-between gap-4 px-(--card-spacing) py-2" aria-hidden><div className="space-y-1.5"><Skeleton className="h-4 w-48" /><Skeleton className="h-3 w-32" /></div><Skeleton className="h-8 w-14" /></li>)}
          {data && !listLoading && !series.length && <li className="px-(--card-spacing) py-6 text-center text-sm text-muted-foreground">No events match these filters.</li>}
          {data && !listLoading && series.length > 0 && !upcoming.length && <li className="px-(--card-spacing) py-6 text-center text-sm text-muted-foreground">No upcoming events.</li>}
        </ul>
      </CardContent>
    </Card>
    {data && !listLoading && past.length > 0 && <CollapsibleCard title="My past events"className="pt-4 [&_a]:no-underline">
      <ul className="divide-y">
        {past.map((item) => <OverviewEventRow key={item.id} item={item} ticketType={ticketType} focus={focus} onFocusChange={setFocus} />)}
      </ul>
    </CollapsibleCard>}
  </Page>;
}
