import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getJson } from '@/lib/api';
import { useExternalEffect } from '@/lib/effects';
import type { ColumnDef } from '@tanstack/react-table';
import { BellRing, CalendarDays, ChartLine, Ellipsis, ExternalLink, Eye, LoaderCircle, Monitor, Moon, Pause, RefreshCw, ScrollText, Search, Sun, Users } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '@/components/ui/item';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTable, SortHeader, type TableFeatures } from '@/components/data-table';
import { PriceChart } from '@/components/price-chart';
import { CollapsibleCard } from '@/components/collapsible-card';
import { EventAlerts } from '@/components/alerts';
import { AlertsPage } from '@/components/alerts-page';
import { AccountSidePanel, EventSidePanel } from '@/private-slots';
import { OrderBook, type QuoteRow } from '@/components/order-book';
import { CollectionSchedule } from '@/components/collection-schedule';
import { AuditPage } from '@/components/audit-page';
import { AdminUsersPage } from '@/components/admin-users-page';
import { onRefreshBusy, onRefreshSaved, useRefresh } from '@/lib/refresh-store';
import { eventHref, interceptLinks, TRACK_EVENT_HREF, canOpenSettings, legacyHashPath, movedPath, navigate, parseLocation, settingsHref, type Route, type SettingsSection } from '@/lib/router';
import { HomePage } from '@/components/home-page';
import { AddedBy, copyShareLink, ShareButton, StopTrackingDialog, stopTrackingEvent, TrackButton, trackEvent, TrackedRowActions, Trackers, type Person } from '@/components/people';
import { toast } from 'sonner';
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '@/components/ui/breadcrumb';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Segmented } from '@/components/segmented';
import { Toaster } from '@/components/ui/sonner';
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarInset, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarTrigger, useSidebar } from '@/components/ui/sidebar';
import { readSidebarOpen, writeSidebarOpen } from '@/lib/sidebar-state';
import { TapeLogo } from '@/components/tape-logo';
import { NameForm } from '@/components/name-form';
import { ProfileCard, type Profile } from '@/components/profile-card';
import { AccountMenu } from '@/components/account-menu';
import { AgentAccessPage } from '@/components/agent-access';
import { TrackEventForm } from '@/components/track-event';
import { CommandPalette } from '@/components/command-palette';
import { FeedbackDialog } from '@/components/feedback-dialog';
import { Notifications } from '@/components/notifications';
import { ConsentPage } from '@/components/oauth-consent';
import { SharedEventPage } from '@/components/shared-event';
import { toPricePoints } from '@/lib/chart-math';
import { cn } from '@/lib/utils';
import pluralize from 'pluralize';

type EventSummary = { id: string; canonicalUrl: string; title: string; venue: string; city: string | null; startsAt: string; timeZone: string; latestObservedAt: string | null; latestStatus: 'complete' | 'partial' | null; ticketType: string | null; buyPriceCents: number | null; sellPriceCents: number | null; collecting: boolean; paused: boolean; tracking: boolean; cadenceMinutes: number | null; active: boolean; ended: boolean; trackerCount: number; trackers: Person[]; addedBy: Person | null; idle: boolean; trackedBy?: string[] };
type TicketPrice = { ticketType: string; bestAskCents: number | null; bestBidCents: number | null };
type Book = {
  prices: TicketPrice[]; defaultTicketType: string | null;
  snapshot: { observationId: string; observedAt: string; status?: string; source?: 'collector' | 'agent'; buyPriceCents: number | null; sellPriceCents: number | null; askRowsSeen: number; bidRowsSeen: number } | null;
  bestAskCents: number | null; bestBidCents: number | null; spreadCents: number | null; rows: QuoteRow[];
};
type HistoryEntry = { source: 'collector' | 'agent'; prices: TicketPrice[]; observationId: string; observedAt: string; status: 'complete' | 'partial'; buyPriceCents: number | null; sellPriceCents: number | null; askState: string; bidState: string; askRowsSeen: number; bidRowsSeen: number };
type CollectorStatus = {
  enabled: boolean; collector: { paused: number; reason?: string | null; updatedAt?: string } | null; mine?: { paused: boolean }; quarantinedRuns?: { count: number };
  latestRun?: { runId: string; eventId: string; observedAt: string; status: string; manifestVersion: string } | null;
  manifest?: { version: string; validatedEvents: number; status: string } | null;
};
type ViewerSession = { state: 'loading' } | { state: 'ready'; email: string; role: 'admin' | 'member'; profile: Profile | null; impersonatedBy?: { email: string } } | { state: 'unavailable' };
type ConnectedAccount = { idTail: string | null; balance: string | null; sales: number | null; orders: number | null; sessionExpiresAt: string | null };
type AccountStatus = { phase: string; sessionHealth: 'unchecked' | 'signed_in' | 'signed_out' | 'unknown'; sessionCheckedAt: string | null; sessionCheckEnabled: boolean; sessionAlertStatus: string; checking?: boolean; account?: ConnectedAccount | null };

const accountLine = (account: ConnectedAccount) => [account.idTail && `Account ending ${account.idTail}`, account.balance && `Balance ${account.balance}`, account.sales !== null && `Sales ${account.sales}`, account.orders !== null && `Orders ${account.orders}`].filter(Boolean).join(' · ');
const hasNoSalesOrOrders = (account: ConnectedAccount) => account.sales === 0 && account.orders === 0;

type Theme = 'system' | 'light' | 'dark';
const storedTheme = (): Theme => { try { const value = window.localStorage.getItem('theme'); return value === 'light' || value === 'dark' ? value : 'system'; } catch { return 'system'; } };
const THEMES: { value: Theme; label: string; icon: typeof Sun }[] = [{ value: 'system', label: 'System', icon: Monitor }, { value: 'light', label: 'Light', icon: Sun }, { value: 'dark', label: 'Dark', icon: Moon }];
const money = (cents: number | null | undefined) => cents == null ? '—' : '$' + (cents / 100).toFixed(2);
const dateTime = (value: string) => new Date(value).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const time = (value: string | null | undefined) => value ? dateTime(value) : 'No accepted snapshot';
const NO_HISTORY: HistoryEntry[] = [];
const HISTORY_LIMIT = 500;
const NO_EVENTS: EventSummary[] = [];
const STALE_MS = 12 * 60 * 60 * 1000;


function useRoute() {
  const [route, setRoute] = useState<Route>(() => {
    const legacy = legacyHashPath(window.location.hash);
    if (legacy) window.history.replaceState(null, '', legacy);
    const moved = movedPath(window.location.pathname);
    if (moved) window.history.replaceState(null, '', moved + window.location.search);
    return parseLocation(window.location.pathname, window.location.search);
  });
  useExternalEffect(() => {
    const onChange = () => setRoute(parseLocation(window.location.pathname, window.location.search));
    window.addEventListener('popstate', onChange);
    const stop = interceptLinks();
    return () => { window.removeEventListener('popstate', onChange); stop(); };
  }, [], 'listen for back and forward, and turn same-site link clicks into route changes');
  return route;
}

const SNAPSHOT_LABELS: Record<string, string> = { complete: 'Full', partial: 'Partial' };
function StatusBadge({ status }: { status: string | null }) {
  if (!status) return <Badge variant="outline">No data</Badge>;
  return <Badge variant={status === 'complete' ? 'secondary' : 'outline'} className={status === 'partial' ? 'border-amber-500/60 text-amber-600 dark:text-amber-400' : undefined}>{SNAPSHOT_LABELS[status] ?? status.charAt(0).toUpperCase() + status.slice(1)}</Badge>;
}

function Metric({ label, value, small, className }: { label: string; value: string; small?: boolean; className?: string }) {
  return <Card size="sm" className={className}><CardHeader><CardDescription>{label}</CardDescription><CardTitle className={cn('tabular-nums', small ? 'text-base leading-7' : 'text-xl')}>{value}</CardTitle></CardHeader></Card>;
}

function ErrorNotice({ message }: { message: string }) {
  return <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{message}</div>;
}

const EVENT_COLUMNS = (onTracked: () => void): ColumnDef<TableFeatures, EventSummary>[] => [
  { accessorKey: 'title', header: ({ column }) => <SortHeader column={column} label="Event" />, cell: ({ row }) => <div><div className="font-medium">{row.original.title}</div><div className="text-xs text-muted-foreground">{row.original.venue}</div></div>, filterFn: 'includesString' },
  { accessorKey: 'startsAt', header: ({ column }) => <SortHeader column={column} label="Starts" />, cell: ({ row }) => dateTime(row.original.startsAt) },
  { accessorKey: 'sellPriceCents', header: ({ column }) => <SortHeader column={column} label="Best ask" />, cell: ({ row }) => <span className="tabular-nums">{money(row.original.sellPriceCents)}{row.original.ticketType && <span className="block text-xs text-muted-foreground">{row.original.ticketType}</span>}</span> },
  { id: 'addedBy', header: 'Added by', accessorFn: (event) => event.addedBy?.name ?? '', cell: ({ row }) => <AddedBy person={row.original.addedBy} /> },
  { accessorKey: 'trackerCount', header: ({ column }) => <SortHeader column={column} label="Tracking" />, cell: ({ row }) => <Trackers trackers={row.original.trackers} count={row.original.trackerCount} /> },
  { id: 'mine', header: '', accessorFn: (event) => event.tracking ? 'mine' : 'other', filterFn: 'includesString', cell: ({ row }) => <div className="flex justify-end">{row.original.tracking ? <TrackedRowActions eventId={row.original.id} title={row.original.title} trackerCount={row.original.trackerCount} onStopped={onTracked} onError={(message) => { toast.error(message); }} /> : <TrackButton eventId={row.original.id} onTracked={onTracked} />}</div> }
];

function EventsPage({ events, loading, adding, onTracked }: { events: EventSummary[]; loading: boolean; adding: boolean; onTracked: (id: string) => void }) {
  const columns = useMemo(() => EVENT_COLUMNS(() => { onTracked(''); }), [onTracked]);
  const pastColumns = useMemo(() => columns.filter((column) => column.id !== 'mine'), [columns]);
  const upcoming = useMemo(() => events.filter((event) => !event.ended), [events]);
  const past = useMemo(() => events.filter((event) => event.ended), [events]);
  const filters = [{ column: 'mine', label: 'Show', options: [{ value: 'mine', label: 'My events' }, { value: 'other', label: 'Not tracking' }] }];
  return <div className="space-y-4">
    {adding && <TrackEventForm onOpenEvent={(id) => { navigate(eventHref(id)); }} onCancel={() => { navigate('/events'); }} onTracked={(id) => { navigate('/events', true); onTracked(id); }} />}
  <Card>
    <CardHeader><CardTitle>Upcoming events</CardTitle><CardDescription>What everyone is tracking, soonest first.</CardDescription>{!adding && <CardAction><Button size="sm" render={<a href={TRACK_EVENT_HREF} />}>Add event</Button></CardAction>}</CardHeader>
    <CardContent><DataTable columns={columns} data={upcoming} filterColumn="title" placeholder="Filter events…" loading={loading} empty={'No upcoming events. Select Add event to add one.'} onRowClick={(event) => { navigate(eventHref(event.id)); }}
      filters={filters} initialSorting={[{ id: 'startsAt', desc: false }]} /></CardContent>
  </Card>
  {past.length > 0 && <CollapsibleCard title="Past events" summary={'Price history for the ' + pluralize('event', past.length, true) + ' that ' + pluralize('have', past.length) + ' ended.'}>
    <DataTable columns={pastColumns} data={past} filterColumn="title" placeholder="Filter past events…" empty={'No past events.'} onRowClick={(event) => { navigate(eventHref(event.id)); }} initialSorting={[{ id: 'startsAt', desc: true }]} />
  </CollapsibleCard>}
  </div>;
}

function EventNotFound() {
  return <Card>
    <CardHeader><CardTitle>Event not found</CardTitle><CardDescription>There is no event with this link.</CardDescription></CardHeader>
    <CardContent><Button variant="outline" render={<a href="/events" />}>Back to events</Button></CardContent>
  </Card>;
}

function CloseMobileSidebar({ route }: { route: unknown }) {
  const { setOpenMobile } = useSidebar();
  useExternalEffect(() => { setOpenMobile(false); }, [route, setOpenMobile], 'close the mobile sidebar when the route changes');
  return null;
}

function EventPage({ eventId, observationId, selectedType, join, event, collecting, isAdmin, onRefreshed }: { eventId: string; observationId?: string; selectedType?: string; join?: boolean; event?: EventSummary; collecting: boolean; isAdmin: boolean; onRefreshed: () => void }) {
  const [stopOpen, setStopOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const soleTracker = (event?.trackerCount ?? 0) <= 1;
  const joinable = !!event && !event.tracking && !event.ended;
  const canRefresh = !!event && (event.tracking || isAdmin) && !event.ended;
  const joined = useRef(false);
  useExternalEffect(() => {
    if (!join || !event || joined.current) return;
    joined.current = true;
    navigate(eventHref(eventId, observationId, selectedType), true);
    if (!joinable) return;
    trackEvent(eventId).then(() => {
      onRefreshed();
      toast.success('Now tracking ' + event.title + '.', { action: { label: 'Undo', onClick: () => { stopTrackingEvent(eventId).then(onRefreshed, () => toast.error('Couldn’t stop tracking. Try again.')); } } });
    }, (reason: unknown) => { toast.error(reason instanceof Error ? reason.message : 'Couldn’t track this event. Try again.'); });
  }, [join, event, joinable, eventId, observationId, selectedType, onRefreshed], 'track the event a share link asked for, once, as the signed-in page loads');
  const queryClient = useQueryClient();
  const reloadEventData = useCallback(() => Promise.all([queryClient.invalidateQueries({ queryKey: ['event', eventId] }), queryClient.invalidateQueries({ queryKey: ['schedule', eventId] })]), [queryClient, eventId]);
  const afterSaved = useCallback(() => { onRefreshed(); void reloadEventData(); if (observationId) navigate(eventHref(eventId, undefined, selectedType)); }, [onRefreshed, reloadEventData, eventId, observationId, selectedType]);
  const snapshotAction = useRefresh(eventId, event?.collecting === true, event?.latestObservedAt ?? null, afterSaved);
  const wasCollecting = useRef(false);
  useExternalEffect(() => { if (wasCollecting.current && event?.collecting === false) void reloadEventData(); wasCollecting.current = event?.collecting === true; }, [event?.collecting, reloadEventData], 'reload the event when a collection finishes, including one started elsewhere');
  const eventData = useQuery({
    queryKey: ['event', eventId, observationId ?? ''],
    queryFn: async () => {
      const base = '/api/events/' + encodeURIComponent(eventId);
      const [book, history, latest] = await Promise.all([getJson<Book>(base + '/order-book/' + (observationId ? encodeURIComponent(observationId) : 'latest')), getJson<{ history: HistoryEntry[] }>(base + '/history'), observationId ? getJson<Book>(base + '/order-book/latest') : Promise.resolve(null)]);
      return { book, history: history.history, latestDefault: (latest ?? book).defaultTicketType };
    }
  });
  const book = eventData.data?.book ?? null;
  const history = eventData.data?.history ?? NO_HISTORY;
  const latestDefault = eventData.data?.latestDefault ?? null;
  const loading = eventData.isPending;
  const error = eventData.error ? eventData.error.message : null;

  const priceTypes = useMemo(() => [...new Set([...(book?.rows ?? []).map(p => p.ticketType), ...history.flatMap(row => row.prices.map(p => p.ticketType))])].sort(), [book, history]);
  const ticketType = selectedType ?? latestDefault ?? priceTypes[0] ?? null;
  const selectedPrice = book?.prices.find(price => price.ticketType === ticketType);
  const sideCount = (side: 'ask' | 'bid') => (book?.rows ?? []).filter((row) => row.side === side && row.ticketType === ticketType && row.status === 'available').length;
  const matchingHistory = useMemo(() => history.map(row => { const price = row.prices.find(p => p.ticketType === ticketType); return { ...row, buyPriceCents: price?.bestBidCents ?? null, sellPriceCents: price?.bestAskCents ?? null }; }), [history, ticketType]);
  const historyColumns = useMemo<ColumnDef<TableFeatures, HistoryEntry>[]>(() => [
    { accessorKey: 'observedAt', header: ({ column }) => <SortHeader column={column} label="Observed" />, cell: ({ row }) => <span className={row.original.observationId === observationId ? 'font-semibold' : undefined}>{time(row.original.observedAt)}{row.original.source === 'agent' && <Badge variant="outline" className="ml-2">Agent</Badge>}</span>, filterFn: 'includesString' },
    { accessorKey: 'status', header: 'Status', cell: ({ row }) => <StatusBadge status={row.original.status} />, filterFn: 'includesString' },
    { accessorKey: 'sellPriceCents', header: ({ column }) => <SortHeader column={column} label="Ask" />, cell: ({ row }) => <span className="tabular-nums">{money(row.original.sellPriceCents)}</span> },
    { accessorKey: 'buyPriceCents', header: ({ column }) => <SortHeader column={column} label="Bid" />, cell: ({ row }) => <span className="tabular-nums">{money(row.original.buyPriceCents)}</span> },
    { id: 'rows', header: 'Rows (ask / bid)', cell: ({ row }) => row.original.askRowsSeen + ' / ' + row.original.bidRowsSeen }
  ], [observationId]);

  const pricePoints = useMemo(() => toPricePoints(matchingHistory.filter((row) => row.source !== 'agent')), [matchingHistory]);
  const snapshot = book?.snapshot ?? null;
  return <div className="space-y-6">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        {event ? <>
          <h1 className="text-2xl font-semibold tracking-tight">{event.title}</h1>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground"><span>{[event.venue, event.city].filter(Boolean).join(', ')} · {dateTime(event.startsAt)}</span>{event.ended && <Badge variant="outline">Ended</Badge>}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm"><span className="flex items-center gap-2 text-muted-foreground">Added by <span className="text-foreground"><AddedBy person={event.addedBy} /></span></span><span className="flex items-center gap-2 text-muted-foreground">Tracking <span className="text-foreground"><Trackers trackers={event.trackers} count={event.trackerCount} /></span></span></div>
        </> : <>
          <h1 className="sr-only">Event</h1>
          <Skeleton className="h-8 w-64 max-w-full" />
          <Skeleton className="mt-2 h-5 w-48 max-w-full" />
        </>}
      </div>
      {event && <div className="flex flex-wrap items-center gap-2 [&_button]:touch-manipulation">
        {joinable && <TrackButton eventId={eventId} size="default" onTracked={onRefreshed} />}
        {!joinable && canRefresh && <Button variant="outline" disabled={snapshotAction.running} onClick={() => void snapshotAction.refresh()}>{snapshotAction.running ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}{snapshotAction.running ? 'Refreshing…' : 'Refresh snapshot'}</Button>}
        {!joinable && <ShareButton eventId={eventId} />}
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" size="icon" aria-label="More actions" />}><Ellipsis /></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-40 pointer-coarse:min-w-48">
            <DropdownMenuGroup>
              {joinable && canRefresh && <DropdownMenuItem className="pointer-coarse:py-3" disabled={snapshotAction.running} onClick={() => void snapshotAction.refresh()}>{snapshotAction.running ? 'Refreshing…' : 'Refresh snapshot'}</DropdownMenuItem>}
              {joinable && <DropdownMenuItem className="pointer-coarse:py-3" onClick={() => void copyShareLink(eventId).then((copied) => { if (copied) toast.success('Link copied.'); else toast.error('Couldn’t copy the link.'); })}>Copy share link</DropdownMenuItem>}
              <DropdownMenuItem className="pointer-coarse:py-3" render={<a href={event.canonicalUrl} target="_blank" rel="noreferrer" />}>Open CrowdVolt<ExternalLink className="ml-auto" /></DropdownMenuItem>
              {event.tracking && <DropdownMenuItem className="pointer-coarse:py-3" variant="destructive" onClick={() => { setDeleteError(null); setStopOpen(true); }}>Stop tracking</DropdownMenuItem>}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {event.tracking && <StopTrackingDialog eventId={eventId} soleTracker={soleTracker} open={stopOpen} onOpenChange={setStopOpen} onStopped={() => { onRefreshed(); navigate('/events'); }} onError={setDeleteError} />}
      </div>}
    </div>
    {!snapshotAction.running && snapshotAction.result && !snapshotAction.result.ok && <ErrorNotice message={snapshotAction.result.text} />}
    {error && <ErrorNotice message={error} />}
    {deleteError && <ErrorNotice message={deleteError} />}
    {observationId && <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/50 px-3 py-2 text-sm"><span>Viewing snapshot from {time(snapshot?.observedAt)}{snapshot?.status === 'partial' && ' (partial)'}{snapshot?.source === 'agent' && ' (submitted by your agent, only you can see it)'}</span><Button size="sm" variant="outline" render={<a href={eventHref(eventId, undefined, ticketType)} />}>Back to latest</Button></div>}
    {loading && !ticketType && <Skeleton className="h-8 w-72 max-w-full" aria-hidden />}
    {ticketType && <div className="flex flex-wrap items-center gap-3"><label htmlFor="ticket-type" className="text-sm font-medium">Ticket type</label><Select value={ticketType} onValueChange={(next) => { navigate(eventHref(eventId, observationId, String(next))); }}><SelectTrigger id="ticket-type" className="max-w-full"><SelectValue /></SelectTrigger><SelectContent>{(priceTypes.includes(ticketType) ? priceTypes : [ticketType, ...priceTypes]).map(type => <SelectItem key={type} value={type}>{type}</SelectItem>)}</SelectContent></Select></div>}
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      <Metric label="Best visible ask" value={money(selectedPrice?.bestAskCents)} />
      <Metric label="Best visible bid" value={money(selectedPrice?.bestBidCents)} />
      <Metric label="Open asks" value={String(sideCount('ask'))} />
      <Metric label="Open bids" value={String(sideCount('bid'))} />
      <Metric small className="col-span-2 lg:col-span-1" label={observationId ? 'Observed' : 'Latest full snapshot'} value={snapshot ? new Date(snapshot.observedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'No snapshot yet'} />
    </div>
    <Card>
      <CardHeader><CardTitle>Bid and ask over time</CardTitle><CardDescription>Select a point to open its snapshot.</CardDescription></CardHeader>
      <CardContent><PriceChart points={pricePoints} loading={loading} onSelect={(id) => { navigate(eventHref(eventId, id, ticketType)); }} /></CardContent>
    </Card>
    {isAdmin && event?.tracking && !event.ended && <EventSidePanel eventId={eventId} />}
    {event?.tracking && !event.ended && <EventAlerts eventId={eventId} ticketTypes={priceTypes} tracking />}
    <CollectionSchedule eventId={eventId} collecting={collecting} running={snapshotAction.running} canManage={isAdmin} onChanged={onRefreshed} />
    <CollapsibleCard key={observationId ?? 'latest'} defaultOpen={!!observationId} title="Order book" summary={snapshot ? pluralize('ask row', snapshot.askRowsSeen, true) + ' · ' + pluralize('bid row', snapshot.bidRowsSeen, true) : loading ? <Skeleton className="h-5 w-48" /> : 'No accepted snapshot yet.'}>
      <OrderBook key={snapshot?.observationId ?? 'none'} rows={book?.rows ?? []} loading={loading} />
    </CollapsibleCard>
    <CollapsibleCard title="Snapshot history" summary={loading ? <Skeleton className="h-5 w-24" /> : history.length === 0 ? 'No snapshots yet.' : history.length >= HISTORY_LIMIT ? HISTORY_LIMIT + '+ ' + pluralize('snapshot', HISTORY_LIMIT) : pluralize('snapshot', history.length, true)}>
      <DataTable columns={historyColumns} data={matchingHistory} filterColumn="observedAt" placeholder="Filter by date…" loading={loading} empty={'No snapshots yet.'} onRowClick={(entry) => { navigate(eventHref(eventId, entry.observationId, ticketType)); }}
        filters={[{ column: 'status', label: 'Status', options: [{ value: 'complete', label: 'Full' }, { value: 'partial', label: 'Partial' }] }]} initialSorting={[{ id: 'observedAt', desc: true }]} />
    </CollapsibleCard>
  </div>;
}

function AccountPage({ viewer }: { viewer: ViewerSession }) {
  return <div className="space-y-6">
    <h1 className="text-2xl font-semibold tracking-tight">Account</h1>
    {viewer.state === 'ready' && viewer.profile && <ProfileCard key={viewer.profile.firstName + '|' + viewer.profile.lastName} profile={viewer.profile} />}
    <Card>
      <CardHeader><CardTitle>Session</CardTitle></CardHeader>
      <CardContent>
        <Item variant="outline">
          <ItemContent><ItemDescription>Signed in as</ItemDescription><ItemTitle className="break-all">{viewer.state === 'loading' ? <Skeleton className="h-5 w-48" /> : viewer.state === 'ready' ? viewer.email : 'Unavailable'}</ItemTitle></ItemContent>
        </Item>
      </CardContent>
    </Card>
  </div>;
}

const SETTINGS_PAGES: { section: SettingsSection; label: string; adminOnly?: true }[] = [
  { section: 'appearance', label: 'Appearance' },
  { section: 'collection', label: 'Price collection' },
  { section: 'agent-access', label: 'Agent access' },
  { section: 'crowdvolt', label: 'CrowdVolt connection', adminOnly: true }
];
const settingsLabel = (section: SettingsSection) => SETTINGS_PAGES.find((page) => page.section === section)?.label ?? 'Settings';

function SettingsPage({ section, isAdmin, collectionPaused, children }: { section: SettingsSection; isAdmin: boolean; collectionPaused: boolean; children: ReactNode }) {
  return <div className="space-y-6">
    <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
    <Tabs value={section} onValueChange={(value) => value && navigate(settingsHref(value as SettingsSection))}>
      <div className="overflow-x-auto">
        <TabsList aria-label="Settings" className="min-w-max">
          {SETTINGS_PAGES.filter((page) => isAdmin || !page.adminOnly).map((page) => <TabsTrigger key={page.section} value={page.section}>
            {page.label}{page.section === 'collection' && collectionPaused && <span className="size-2 rounded-full bg-amber-500" role="img" aria-label="Paused" />}
          </TabsTrigger>)}
        </TabsList>
      </div>
    </Tabs>
    {children}
  </div>;
}

function AppearanceSettings({ theme, onTheme }: { theme: Theme; onTheme: (theme: Theme) => void }) {
  return <Card>
    <CardHeader><CardTitle>Appearance</CardTitle></CardHeader>
    <CardContent>
      <Item variant="outline">
        <ItemContent><ItemTitle id="theme-label">Theme</ItemTitle><ItemDescription>System follows your device and changes with it.</ItemDescription></ItemContent>
        <ItemActions>
          <Segmented labelledBy="theme-label" value={theme} options={THEMES} onChange={onTheme} />
        </ItemActions>
      </Item>
    </CardContent>
  </Card>;
}

function CollectionSettings({ isAdmin, collector, switching, setCollectorPaused, setMyPaused }: { isAdmin: boolean; collector: CollectorStatus | null; switching: boolean; setCollectorPaused: (paused: boolean) => Promise<void>; setMyPaused: (paused: boolean) => Promise<void> }) {
  const paused = !!collector?.collector?.paused;
  const myPaused = !!collector?.mine?.paused;
  return <Card>
    <CardHeader>
      <CardTitle>Price collection</CardTitle>
      {collector && <CardAction><Badge variant="outline" className={!collector.enabled ? undefined : paused || myPaused ? 'border-amber-500/60 text-amber-600 dark:text-amber-400' : 'border-chart-3/40 bg-chart-3/10 text-chart-3'}>{!collector.enabled ? 'Unavailable' : paused || myPaused ? 'Paused' : 'Active'}</Badge></CardAction>}
    </CardHeader>
    <CardContent>
      {!collector ? <ErrorNotice message="Status unavailable. Try again later." /> : <Item variant="outline">
        <ItemContent>
          <ItemTitle><label htmlFor="my-collection-switch">Update prices for my events</label></ItemTitle>
          <ItemDescription>{!collector.enabled ? 'Collection isn’t available right now.' : paused ? (isAdmin ? 'Collection is paused for everyone, including your events.' : 'An admin paused collection for everyone. Your events update again once they resume it.') : myPaused ? 'Paused. Events only you track aren’t updating. Events other people track still update.' : 'Prices for your events update on their schedules. Turn off to stop updates for events only you track.'}</ItemDescription>
        </ItemContent>
        <ItemActions>{paused && isAdmin ? <Button variant="outline" disabled={switching} onClick={() => void setCollectorPaused(false)}>{switching ? 'Resuming…' : 'Resume for everyone'}</Button> : <Switch id="my-collection-switch" checked={collector.enabled && !paused && !myPaused} disabled={!collector.enabled || paused || switching} onCheckedChange={(next) => void setMyPaused(!next)} />}</ItemActions>
      </Item>}
    </CardContent>
  </Card>;
}

function CrowdVoltSettings({ account, refresh, isAdmin }: { account: AccountStatus | null; refresh: () => Promise<void>; isAdmin: boolean }) {
  const [busy, setBusy] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const phase = account?.phase ?? 'idle';

  function connectionActionMessage(action: 'start' | 'finish' | 'close' | 'resume' | 'check', code: string | undefined) {
    if (code === 'browser_expired') {
      if (phase === 'verify') return 'The private browser timed out; your login is saved, so select Check session to confirm it.';
      if (phase === 'login') return 'The private browser timed out before you signed in; connect the account again.';
      return 'The private browser timed out; connect the account again.';
    }
    if (code === 'browser_unavailable') return "Couldn't open the private browser; try again.";
    if (code === 'provider_not_configured') return "Private browser access isn't configured; try again later.";
    if (code === 'connection_in_progress') return 'A CrowdVolt connection is already in progress; try again shortly.';
    if (code === 'no_active_browser') return 'The private browser is no longer available; connect the account again.';
    if (action === 'check' && code === 'busy') return 'A session check is already running; try again shortly.';
    if (action === 'check' && code === 'disabled') return "Couldn't check the CrowdVolt session; try again later.";
    if (action === 'finish' && code === 'still_signed_out') return 'Sign in to CrowdVolt, then select “I’m signed in”.';
    if (action === 'finish' && code === 'profile_save_failed') return "Couldn't save your CrowdVolt login; try again.";
    if (action === 'finish' && code === 'verification_browser_failed') return "Couldn't open the private browser to verify your login; try again.";
    if (action === 'close' && code === 'browser_close_failed') return "Couldn't close the private browser; try again.";
    if (action === 'start' && code === 'connection_start_failed') return "Couldn't start the private browser; try again.";
    if (action === 'check') return "Couldn't check the CrowdVolt session; try again.";
    if (action === 'finish') return "Couldn't finish connecting your CrowdVolt account; try again.";
    if (action === 'close') return "Couldn't close the private browser; try again.";
    if (action === 'start') return "Couldn't start the private browser; try again.";
    return "Couldn't open the private browser; try again.";
  }

  async function act(action: 'start' | 'finish' | 'close' | 'resume' | 'check', browserTab?: Window | null) {
    setBusy(true); setConnectionError(null);
    let errorCode: string | undefined;
    let requestSucceeded = false;
    try {
      const response = await fetch('/api/account/connection/' + action, { method: 'POST' });
      const result = await response.json() as { phase?: string; liveViewUrl?: string; error?: string };
      if (!response.ok) {
        errorCode = result.error;
        if (errorCode === 'browser_expired') await refresh().catch(() => {});
        throw new Error('account connection action failed');
      }
      if (action === 'resume' && !result.liveViewUrl) {
        errorCode = 'browser_unavailable';
        throw new Error('account browser URL missing');
      }
      setUrl(result.liveViewUrl || '');
      if (browserTab && result.liveViewUrl) browserTab.location.href = result.liveViewUrl;
      requestSucceeded = true;
      await refresh();
    } catch {
      if (browserTab && !requestSucceeded) browserTab.close();
      setConnectionError(requestSucceeded ? "Couldn't refresh the connection status; try again." : connectionActionMessage(action, errorCode));
    }
    finally { setBusy(false); }
  }

  function openPrivateBrowser() {
    setConnectionError(null);
    const browserTab = window.open('about:blank', '_blank');
    if (!browserTab) {
      setConnectionError('Allow pop-ups to open the private browser; try again.');
      return;
    }
    browserTab.opener = null;
    void act('resume', browserTab);
  }

  const [openedAt] = useState(Date.now);
  const stale = !!account?.sessionCheckedAt && openedAt - Date.parse(account.sessionCheckedAt) > STALE_MS;
  const health = account?.sessionHealth;
  const connection = !account ? { label: 'Unavailable', className: '' }
    : health === 'signed_in' && !stale ? { label: 'Connected', className: 'border-chart-3/40 bg-chart-3/10 text-chart-3' }
    : health === 'signed_in' || health === 'unknown' ? { label: health === 'unknown' ? 'Unverified' : 'Check needed', className: 'border-amber-500/60 text-amber-600 dark:text-amber-400' }
    : health === 'signed_out' ? { label: 'Expired', className: 'border-destructive/40 bg-destructive/10 text-destructive' }
    : { label: 'Not checked', className: '' };
  return <div className="space-y-6">
    <Card>
      <CardHeader>
        <CardTitle>CrowdVolt connection</CardTitle>
        <CardDescription>For future buying and selling, not price collection. Log in through the private browser, never in Tape.</CardDescription>
        <CardAction><Badge variant="outline" className={connection.className}>{connection.label}</Badge></CardAction>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {connectionError && <ErrorNotice message={connectionError} />}
        {health === 'signed_out' && <ErrorNotice message="Your CrowdVolt session expired. Reconnect to use your account." />}
        {health === 'signed_out' && account?.sessionAlertStatus === 'sent' && <p className="text-muted-foreground">We emailed you an alert.</p>}
        {health === 'signed_out' && ['failed', 'unconfigured'].includes(account?.sessionAlertStatus ?? '') && <p className="text-amber-600 dark:text-amber-400">The alert email didn’t send. We’ll retry.</p>}
        {health === 'signed_in' && <p>Last checked {time(account?.sessionCheckedAt)}.</p>}
        {account?.account && accountLine(account.account) && <p className="text-muted-foreground">{accountLine(account.account)}{account.account.sessionExpiresAt && <> · Session lasts until {new Date(account.account.sessionExpiresAt).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}</>}</p>}
        {account?.account && hasNoSalesOrOrders(account.account) && <p className="text-amber-600 dark:text-amber-400">This account has no sales or orders. If you expected your history, you signed in to a different CrowdVolt account. Reconnect with the same sign-in method you use on CrowdVolt.</p>}
        {stale && <p className="text-amber-600 dark:text-amber-400">Last checked over 12 hours ago. Check again.</p>}
        {health === 'unknown' && <p className="text-amber-600 dark:text-amber-400">Couldn’t verify the session. Last checked {time(account?.sessionCheckedAt)}. Check again.</p>}
        {health === 'unchecked' && <p className="text-muted-foreground">Not checked yet.</p>}
        {!account && <p className="text-muted-foreground">Status unavailable. Try again later.</p>}
        <div className="flex flex-wrap gap-2">
          {phase === 'idle' && <Button variant={health === 'signed_out' ? 'default' : 'outline'} disabled={busy} onClick={() => void act('start')}>{health === 'unchecked' || !health ? 'Connect account' : 'Reconnect account'}</Button>}
          <Button variant="outline" disabled={busy || !!account?.checking} onClick={() => void act('check')}>{busy ? 'Working…' : account?.checking ? 'Checking…' : 'Check session'}</Button>
        </div>
        {(phase === 'login' || phase === 'verify') && <Item variant="outline" className="flex-col items-stretch">
          <ItemContent><ItemDescription>{phase === 'login' ? 'Log in to CrowdVolt in the private browser with the same sign-in method you normally use, or CrowdVolt may create a second account. Then come back and select “I’m signed in”.' : 'Check that this is your account, then close the private browser.'}</ItemDescription></ItemContent>
          <div className="flex flex-wrap gap-2">
            {url ? <Button variant="outline" render={<a href={url} target="_blank" rel="noreferrer" />}>Open private browser <ExternalLink /></Button> : <Button variant="outline" disabled={busy} onClick={openPrivateBrowser}>Open private browser</Button>}
            {phase === 'login' && <Button disabled={busy} onClick={() => void act('finish')}>I’m signed in</Button>}
            <Button variant="ghost" disabled={busy} onClick={() => void act('close')}>{phase === 'login' ? 'Cancel' : 'Close browser'}</Button>
          </div>
        </Item>}
        {!['idle', 'login', 'verify'].includes(phase) && <p className="text-muted-foreground">Connecting…</p>}
      </CardContent>
    </Card>
    {isAdmin && <AccountSidePanel />}
  </div>;
}

function Dashboard() {
  const route = useRoute();
  const queryClient = useQueryClient();
  const eventsQuery = useQuery({
    queryKey: ['events'],
    queryFn: async () => (await getJson<{ events: EventSummary[] }>('/api/events?scope=all')).events,
    refetchInterval: (query) => query.state.data?.some((item) => item.collecting) ? 5000 : 30000
  });
  const events = eventsQuery.data ?? NO_EVENTS;
  const myEvents = useMemo(() => events.filter((item) => item.tracking), [events]);
  const eventsLoading = eventsQuery.isPending;
  const statusQuery = useQuery({ queryKey: ['collector-status'], queryFn: () => getJson<CollectorStatus>('/api/collector-status') });
  const status = statusQuery.data ?? null;
  const meQuery = useQuery({ queryKey: ['me'], queryFn: () => getJson<{ email?: string; role?: 'admin' | 'member'; needsName?: boolean; firstName?: string | null; lastName?: string | null; avatarUrl?: string | null; profileChoice?: 'shown' | 'hidden'; impersonatedBy?: { email?: string } }>('/api/me') });
  const me = meQuery.data;
  const viewer: ViewerSession = meQuery.isPending ? { state: 'loading' } : me?.email && me.role ? { state: 'ready', email: me.email, role: me.role, profile: me.impersonatedBy ? null : { email: me.email, firstName: me.firstName ?? null, lastName: me.lastName ?? null, avatarUrl: me.avatarUrl ?? null, shown: me.profileChoice !== 'hidden' }, ...(me.impersonatedBy?.email ? { impersonatedBy: { email: me.impersonatedBy.email } } : {}) } : { state: 'unavailable' };
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackSession, setFeedbackSession] = useState(0);
  const openFeedback = () => { setPaletteOpen(false); setFeedbackOpen(true); setFeedbackSession((session) => session + 1); };
  const landedOnHome = useRef(route.page === 'home');
  const firstVisitChecked = useRef(false);
  useExternalEffect(() => {
    if (eventsLoading || firstVisitChecked.current) return;
    firstVisitChecked.current = true;
    if (landedOnHome.current && route.page === 'home' && !myEvents.some((item) => item.latestObservedAt)) navigate('/events', true);
  }, [eventsLoading, myEvents, route.page], 'send a first-time user to the Events page once, when the first events load');
  const [actionError, setError] = useState<string | null>(null);
  const [stoppingImpersonation, setStoppingImpersonation] = useState(false);
  const loadError = eventsQuery.error ?? statusQuery.error;
  const error = actionError ?? (loadError ? loadError.message : null);
  const [theme, setTheme] = useState<Theme>(storedTheme);
  const [sidebarOpen, setSidebarOpen] = useState(readSidebarOpen);
  const chooseSidebarOpen = (next: boolean) => { setSidebarOpen(next); writeSidebarOpen(next); };
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  const dark = theme === 'dark' || (theme === 'system' && systemDark);
  const chooseTheme = (next: Theme) => { setTheme(next); try { if (next === 'system') localStorage.removeItem('theme'); else localStorage.setItem('theme', next); } catch { /* storage blocked: the choice lasts until reload */ } };
  useExternalEffect(() => {
    const query = matchMedia('(prefers-color-scheme: dark)');
    const change = () => { setSystemDark(query.matches); };
    query.addEventListener('change', change);
    return () => { query.removeEventListener('change', change); };
  }, [], 'follow the device theme while it is set to System');
  useExternalEffect(() => { document.documentElement.classList.toggle('dark', dark); }, [dark], 'put the dark class on the page');
  const reloadEvents = useCallback(() => queryClient.invalidateQueries({ queryKey: ['events'] }), [queryClient]);
  useExternalEffect(() => onRefreshSaved(() => { void reloadEvents(); }), [reloadEvents], 'refresh the events when any snapshot is saved');
  useExternalEffect(() => onRefreshBusy(() => { void reloadEvents(); }), [reloadEvents], 'show the collecting state when a refresh finds the event already being collected');
  const isAdmin = viewer.state === 'ready' && viewer.role === 'admin';
  const accountQuery = useQuery({ queryKey: ['account'], queryFn: () => getJson<AccountStatus>('/api/account/connection'), enabled: isAdmin, refetchInterval: (query) => query.state.data?.checking ? 3000 : false });
  const account = accountQuery.data ?? null;
  const refreshAccount = useCallback(async () => { await queryClient.invalidateQueries({ queryKey: ['account'] }); }, [queryClient]);

  const globalPaused = !!status?.enabled && !!status.collector?.paused;
  const myPaused = !!status?.enabled && !!status.mine?.paused;
  const collectorOk = !!status?.enabled && !globalPaused && !myPaused;
  const collectionPaused = globalPaused || myPaused;
  const [switching, setSwitching] = useState(false);
  async function setCollectorPaused(paused: boolean) {
    setSwitching(true);
    try {
      const response = await fetch('/api/collector-state', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paused, reason: paused ? 'manual_pause' : null }), signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error('Request failed (' + response.status + ')');
      await queryClient.invalidateQueries({ queryKey: ['collector-status'] });
    } catch {
      setError('Couldn’t change collection. Try again.');
    } finally {
      setSwitching(false);
    }
  }
  async function setMyPaused(paused: boolean) {
    setSwitching(true);
    try {
      const response = await fetch('/api/me/collection', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paused }), signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error('Request failed (' + response.status + ')');
      await queryClient.invalidateQueries({ queryKey: ['collector-status'] });
    } catch {
      setError('Couldn’t change collection. Try again.');
    } finally {
      setSwitching(false);
    }
  }
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState(false);
  async function signOut() {
    setSigningOut(true); setSignOutError(false);
    try {
      const csrfResponse = await fetch('/api/auth/csrf', { cache: 'no-store' });
      if (!csrfResponse.ok) throw new Error('Sign-in is unavailable. Try again.');
      const { csrfToken } = await csrfResponse.json() as { csrfToken?: string };
      if (!csrfToken) throw new Error('Sign-in is unavailable. Try again.');
      const response = await fetch('/api/auth/signout', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'X-Auth-Return-Redirect': '1' },
        body: new URLSearchParams({ csrfToken, callbackUrl: '/api/auth/signin' })
      });
      if (!response.ok) throw new Error('Sign out failed. Try again.');
      const sessionResponse = await fetch('/api/auth/session', { cache: 'no-store' });
      if (!sessionResponse.ok) throw new Error('session unavailable');
      const session = await sessionResponse.json() as { user?: unknown } | null;
      if (session?.user) throw new Error('session still active');
      window.location.assign('/api/auth/signin');
    } catch {
      setSignOutError(true); setSigningOut(false);
    }
  }
  async function stopImpersonating() {
    setStoppingImpersonation(true);
    try {
      const response = await fetch('/api/admin/impersonation/stop', { method: 'POST', signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error('Request failed (' + response.status + ')');
      window.location.replace('/');
    } catch {
      setError('Couldn’t stop viewing as this user. Try again.');
      setStoppingImpersonation(false);
    }
  }
  const nav = [{ page: 'home', label: 'Overview', href: '/', icon: ChartLine }, { page: 'events', label: 'Events', href: '/events', icon: CalendarDays }, { page: 'alerts', label: 'Alerts', href: '/alerts', icon: BellRing }] as const;
  const activePage = route.page === 'account' ? 'account' : route.page === 'settings' ? 'settings' : route.page === 'audit' ? 'audit' : route.page === 'users' ? 'users' : route.page === 'home' ? 'home' : route.page === 'alerts' ? 'alerts' : 'events';
  const pageTitle = route.page === 'account' ? 'Account' : route.page === 'settings' ? 'Settings' : route.page === 'notfound' ? 'Not found' : route.page === 'audit' ? 'Audit log' : route.page === 'users' ? 'Users' : route.page === 'event' ? (events.find((item) => item.id === route.eventId)?.title ?? 'Event') : route.page === 'home' ? 'Overview' : route.page === 'alerts' ? 'Alerts' : 'Events';
  useExternalEffect(() => { document.title = pageTitle + ' · Tape'; }, [pageTitle], 'set the browser tab title');

  const eventName = route.page === 'event' ? pageTitle : null;
  if (me?.needsName && me.email) return <NameForm email={me.email} />;
  return <SidebarProvider open={sidebarOpen} onOpenChange={chooseSidebarOpen}>
    <CloseMobileSidebar route={route} />
    <CommandPalette events={events} isAdmin={isAdmin} open={paletteOpen} onOpenChange={setPaletteOpen} onGiveFeedback={openFeedback} />
    <FeedbackDialog key={feedbackSession} open={feedbackOpen} onOpenChange={setFeedbackOpen} />
    <Sidebar variant="inset" collapsible="icon">
      <SidebarHeader>
        <SidebarMenu><SidebarMenuItem><SidebarMenuButton size="lg" tooltip="Tape home" render={<a href="/" aria-label="Tape home" />}><span className="flex size-8 shrink-0 items-center justify-center"><TapeLogo className="size-8! group-data-[collapsible=icon]:size-6!" /></span><span className="text-lg font-semibold tracking-tight">Tape</span></SidebarMenuButton></SidebarMenuItem></SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent><SidebarMenu>
            <SidebarMenuItem><SidebarMenuButton tooltip="Search" onClick={() => { setPaletteOpen(true); }}><Search /><span>Search</span><kbd className="ml-auto rounded border border-sidebar-border px-1.5 text-[10px] text-muted-foreground group-data-[collapsible=icon]:hidden">⌘K</kbd></SidebarMenuButton></SidebarMenuItem>
          </SidebarMenu></SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupContent><SidebarMenu>
            {nav.map(({ page, label, href, icon: Icon }) => <SidebarMenuItem key={page}><SidebarMenuButton tooltip={label} isActive={activePage === page} render={<a href={href} aria-current={activePage === page ? 'page' : undefined} />}><Icon />{label}</SidebarMenuButton></SidebarMenuItem>)}
          </SidebarMenu></SidebarGroupContent>
        </SidebarGroup>
        {isAdmin && <SidebarGroup>
          <SidebarGroupLabel>Admin</SidebarGroupLabel>
          <SidebarGroupContent><SidebarMenu>
            <SidebarMenuItem><SidebarMenuButton tooltip="Audit log" isActive={activePage === 'audit'} render={<a href="/audit" aria-current={activePage === 'audit' ? 'page' : undefined} />}><ScrollText />Audit log</SidebarMenuButton></SidebarMenuItem>
            <SidebarMenuItem><SidebarMenuButton tooltip="Users" isActive={activePage === 'users'} render={<a href="/admin/users" aria-current={activePage === 'users' ? 'page' : undefined} />}><Users />Users</SidebarMenuButton></SidebarMenuItem>
          </SidebarMenu></SidebarGroupContent>
        </SidebarGroup>}
      </SidebarContent>
      <SidebarFooter>
        <AccountMenu user={viewer.state === 'ready' ? { email: viewer.email, name: viewer.profile ? [viewer.profile.firstName, viewer.profile.lastName].filter(Boolean).join(' ') : '', avatarUrl: viewer.profile?.avatarUrl ?? null } : null} active={activePage === 'account' || activePage === 'settings' ? activePage : null} collectionPaused={collectionPaused} signingOut={signingOut} onSignOut={() => void signOut()} />
      </SidebarFooter>
    </Sidebar>
    <SidebarInset className="min-w-0">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
        <SidebarTrigger className="-ml-1" />
        <Separator orientation="vertical" className="mr-1 data-vertical:h-4" />
        <Breadcrumb><BreadcrumbList>
          {eventName ? <><BreadcrumbItem className="hidden sm:block"><BreadcrumbLink render={<a href="/events" />}>Events</BreadcrumbLink></BreadcrumbItem><BreadcrumbSeparator className="hidden sm:block" />{route.page === 'event' && route.observationId ? <><BreadcrumbItem><BreadcrumbLink render={<a href={eventHref(route.eventId, undefined, route.ticketType)} />}>{eventName}</BreadcrumbLink></BreadcrumbItem><BreadcrumbSeparator /><BreadcrumbItem><BreadcrumbPage>Snapshot</BreadcrumbPage></BreadcrumbItem></> : <BreadcrumbItem><BreadcrumbPage>{eventName}</BreadcrumbPage></BreadcrumbItem>}</>
            : route.page === 'settings' ? <><BreadcrumbItem className="hidden sm:block"><BreadcrumbLink render={<a href="/settings" />}>Settings</BreadcrumbLink></BreadcrumbItem><BreadcrumbSeparator className="hidden sm:block" /><BreadcrumbItem><BreadcrumbPage>{settingsLabel(route.section)}</BreadcrumbPage></BreadcrumbItem></> : <BreadcrumbItem><BreadcrumbPage>{pageTitle}</BreadcrumbPage></BreadcrumbItem>}
        </BreadcrumbList></Breadcrumb>
        <div className="ml-auto flex items-center gap-1"><Notifications /></div>
      </header>
      <main className="mx-auto w-full min-w-0 max-w-6xl flex-1 space-y-6 px-4 py-6 md:px-8 md:py-8">
        {error && <ErrorNotice message={error} />}
        {signOutError && <ErrorNotice message="Couldn’t sign out. Check your connection and try again." />}
        {viewer.state === 'ready' && viewer.impersonatedBy && <Alert>
          <Eye />
          <AlertTitle>Viewing as {viewer.email}</AlertTitle>
          <AlertDescription>Actions are recorded against your admin account. This session ends after 15 minutes.</AlertDescription>
          <AlertAction><Button size="sm" variant="outline" disabled={stoppingImpersonation} onClick={() => void stopImpersonating()}>{stoppingImpersonation ? 'Stopping…' : 'Stop viewing'}</Button></AlertAction>
        </Alert>}
        {collectionPaused && !(route.page === 'settings' && route.section === 'collection') && <Alert>
          <Pause />
          <AlertTitle>{globalPaused ? 'Collection is paused' : 'Your collection is paused'}</AlertTitle>
          <AlertDescription>{globalPaused ? (isAdmin ? 'No prices update until you resume.' : 'An admin paused collection for everyone. Your history is kept.') : 'Events only you track aren’t updating. Your history is kept.'}</AlertDescription>
          {(isAdmin || !globalPaused) && <AlertAction><Button size="sm" variant="outline" disabled={switching} onClick={() => void (globalPaused ? setCollectorPaused(false) : setMyPaused(false))}>{switching ? 'Resuming…' : 'Resume'}</Button></AlertAction>}
        </Alert>}
        {route.page === 'home' && <HomePage events={myEvents} eventsLoading={eventsLoading} />}
        {route.page === 'audit' && (isAdmin ? <AuditPage /> : <EventNotFound />)}
        {route.page === 'users' && (isAdmin ? <AdminUsersPage /> : <EventNotFound />)}
        {route.page === 'alerts' && <AlertsPage events={events} />}
        {route.page === 'events' && <><h1 className="text-2xl font-semibold tracking-tight">Events</h1><EventsPage events={events} loading={eventsLoading} adding={!!route.adding} onTracked={() => { reloadEvents().catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Unable to reload events')); }} /></>}
        {route.page === 'event' && (!eventsLoading && !events.some((item) => item.id === route.eventId) ? <EventNotFound /> : <EventPage eventId={route.eventId} observationId={route.observationId} selectedType={route.ticketType} join={route.join} event={events.find((item) => item.id === route.eventId)} collecting={collectorOk} isAdmin={isAdmin} onRefreshed={() => { reloadEvents().catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Unable to reload events')); }} />)}
        {route.page === 'account' && <AccountPage viewer={viewer} />}
        {route.page === 'settings' && (!canOpenSettings(route.section, isAdmin) ? <EventNotFound /> : <SettingsPage section={route.section} isAdmin={isAdmin} collectionPaused={collectionPaused}>
          {route.section === 'appearance' && <AppearanceSettings theme={theme} onTheme={chooseTheme} />}
          {route.section === 'collection' && <CollectionSettings isAdmin={isAdmin} collector={status} switching={switching} setCollectorPaused={setCollectorPaused} setMyPaused={setMyPaused} />}
          {route.section === 'agent-access' && <AgentAccessPage />}
          {route.section === 'crowdvolt' && <CrowdVoltSettings account={account} refresh={refreshAccount} isAdmin={isAdmin} />}
        </SettingsPage>)}
        {route.page === 'notfound' && <EventNotFound />}
      </main>
    </SidebarInset>
    <Toaster theme={theme} />
  </SidebarProvider>;
}

export default function App() {
  const route = useRoute();
  if (route.page === 'authorize') return <ConsentPage />;
  if (route.page === 'shared') return <SharedEventPage eventId={route.eventId} shareRef={route.shareRef} />;
  return <Dashboard />;
}
