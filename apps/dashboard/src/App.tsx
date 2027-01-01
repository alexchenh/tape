import { lazy, Suspense, useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getJson } from '@/lib/api';
import { useExternalEffect } from '@/lib/effects';
import type { ColumnDef } from '@tanstack/react-table';
import { ChevronLeft, Ellipsis, ExternalLink, Eye, Monitor, Moon, Pause, RefreshCw, Search, Sun } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '@/components/ui/item';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTable, SortHeader, type Compact, type TableFeatures } from '@/components/data-table';
import { whereWhen } from '@/lib/short-when';
import { PriceChart } from '@/components/price-chart';
import { PriceMarkProvider } from '@/components/price-marks';
import { CollapsibleCard } from '@/components/collapsible-card';
import { useEventAlerts } from '@/components/alerts';
import { alertMarks } from '@/lib/alerts';
import { EventActionBar, EventActions } from '@/components/event-actions';
import { AlertsPage } from '@/components/alerts-page';
import { EXTRA_ADMIN_VIEWS, EventActivity, useEventActions, useExtraPages, useBookRows, useExtraPriceMarks, useExtraSettings, useWelcomeStep } from '@/private-slots';
import { Welcome } from '@/components/welcome';
import { OrderBook, type QuoteRow } from '@/components/order-book';
import { CollectionSchedule, PausedBadge, useSchedule } from '@/components/collection-schedule';
import { AuditPage } from '@/components/audit-page';
import { AdminUsersPage } from '@/components/admin-users-page';
import { DataExplorerPage } from '@/components/data-explorer-page';
import { HealthPage } from '@/components/health-page';
import { onRefreshBusy, onRefreshSaved, useRefresh } from '@/lib/refresh-store';
import { eventHref, interceptLinks, TRACK_EVENT_HREF, legacyHashPath, movedPath, navigate, parseLocation, settingsHref, type Route, type SettingsSection, welcomeHref } from '@/lib/router';
import { HomePage } from '@/components/home-page';
import { EventsTicker } from '@/components/events-ticker';
import { AddedBy, copyShareLink, ShareButton, StopTrackingDialog, stopTrackingEvent, TrackButton, trackEvent, TrackedRowActions, Trackers, type Person } from '@/components/people';
import { toast } from 'sonner';
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '@/components/ui/breadcrumb';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Segmented } from '@/components/segmented';
import { Toaster } from '@/components/ui/sonner';
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarInset, SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar';
import { CountBadge } from '@/components/count-badge';
import { readSidebarOpen, writeSidebarOpen } from '@/lib/sidebar-state';
import { TapeLogo } from '@/components/tape-logo';
import { NameForm } from '@/components/name-form';
import { ProfileCard, type Profile } from '@/components/profile-card';
import { AccountMenu } from '@/components/account-menu';
import { AgentAccessPage } from '@/components/agent-access';
import { TrackEventForm } from '@/components/track-event';
import { CommandPalette } from '@/components/command-palette';
import { barItems, navGroups, navPages, type NavPage } from '@/lib/pages';
import { useKeyboardViewport } from '@/hooks/use-keyboard-viewport';
import { BottomBar, ViewTabs } from '@/components/phone-nav';
import { CHAT_COLUMN, useChatEnabled } from '@/lib/chat';
import { FeedbackDialog } from '@/components/feedback-dialog';
import { Notifications } from '@/components/notifications';
import { ConsentPage } from '@/components/oauth-consent';
import { SharedEventPage } from '@/components/shared-event';
import { Page } from '@/components/page';
import { ChatLoading } from '@/components/chat/chat-frame';
import { StartTime } from '@/components/start-time';
import { toPricePoints } from '@/lib/chart-math';
import { cn } from '@/lib/utils';
import { useIsMobile } from '@/hooks/use-mobile';
import pluralize from 'pluralize';
import { Spinner } from '@/components/ui/spinner';

// Loaded when opened: the model and markdown libraries are large, and only an account with chat turned on needs them.
const ChatPage = lazy(async () => ({ default: (await import('@/components/chat/chat-page')).ChatPage }));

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


type Theme = 'system' | 'light' | 'dark';
const storedTheme = (): Theme => { try { const value = window.localStorage.getItem('theme'); return value === 'light' || value === 'dark' ? value : 'system'; } catch { return 'system'; } };
const THEMES: { value: Theme; label: string; icon: typeof Sun }[] = [{ value: 'system', label: 'System', icon: Monitor }, { value: 'light', label: 'Light', icon: Sun }, { value: 'dark', label: 'Dark', icon: Moon }];
const money = (cents: number | null | undefined) => cents == null ? '—' : '$' + (cents / 100).toFixed(2);
const dateTime = (value: string) => new Date(value).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const time = (value: string | null | undefined) => value ? dateTime(value) : 'No accepted snapshot';
const NO_HISTORY: HistoryEntry[] = [];
const HISTORY_LIMIT = 500;
const NO_EVENTS: EventSummary[] = [];


/** How far up a toast sits on a phone, clear of the bar along the bottom. */
const toastBottom = 'calc(5rem + env(safe-area-inset-bottom))';
const chatToastTop = '4.5rem';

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

function Metric({ label, value, small, className, loading, onOpen, openLabel, badge }: { label: string; value: string; small?: boolean; className?: string; loading?: boolean; onOpen?: () => void; openLabel?: string; badge?: ReactNode }) {
  return <Card size="sm" className={cn(onOpen && 'relative hover:bg-muted/50', className)}><CardHeader><CardDescription>{label}</CardDescription><CardTitle className={cn('tabular-nums', small ? 'text-base leading-7' : 'text-xl')}>
    {loading ? <Skeleton className="h-7 w-20" /> : onOpen ? <span className="flex flex-wrap items-center gap-2"><button type="button" className="text-left after:absolute after:inset-0" aria-label={openLabel} onClick={onOpen}>{value}</button>{badge}</span> : value}
  </CardTitle></CardHeader></Card>;
}

function ErrorNotice({ message }: { message: string }) {
  return <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{message}</div>;
}

const EVENT_FOLD = { addedBy: '@max-2xl/table:hidden', startsAt: '@max-xl/table:hidden', trackerCount: '@max-xl/table:hidden' };
const EVENT_COLUMNS = (onTracked: () => void): ColumnDef<TableFeatures, EventSummary>[] => [
  { accessorKey: 'title', header: ({ column }) => <SortHeader column={column} label="Event" />, cell: ({ row }) => <div><div className="font-medium">{row.original.title}</div><div className="text-xs text-muted-foreground">{row.original.venue}</div><div className="text-xs text-muted-foreground @xl/table:hidden">{dateTime(row.original.startsAt)}</div></div>, filterFn: 'includesString' },
  { accessorKey: 'startsAt', header: ({ column }) => <SortHeader column={column} label="Starts" />, cell: ({ row }) => <StartTime value={row.original.startsAt} /> },
  { accessorKey: 'sellPriceCents', header: ({ column }) => <SortHeader column={column} label="Best ask" />, cell: ({ row }) => <span className="tabular-nums">{money(row.original.sellPriceCents)}{row.original.ticketType && <span className="block text-xs text-muted-foreground">{row.original.ticketType}</span>}</span> },
  { id: 'addedBy', header: 'Added by', accessorFn: (event) => event.addedBy?.name ?? '', cell: ({ row }) => <AddedBy person={row.original.addedBy} /> },
  { accessorKey: 'trackerCount', header: ({ column }) => <SortHeader column={column} label="Tracking" />, cell: ({ row }) => <Trackers trackers={row.original.trackers} count={row.original.trackerCount} /> },
  { id: 'mine', header: '', accessorFn: (event) => event.tracking ? 'mine' : 'other', filterFn: 'includesString', cell: ({ row }) => <div className="flex justify-end">{row.original.tracking ? <TrackedRowActions eventId={row.original.id} title={row.original.title} trackerCount={row.original.trackerCount} onStopped={onTracked} onError={(message) => { toast.error(message); }} /> : <TrackButton eventId={row.original.id} onTracked={onTracked} />}</div> }
];

const PRICE_SORTS = [
  { label: 'Lowest ask', sorting: [{ id: 'sellPriceCents', desc: false }] },
  { label: 'Highest ask', sorting: [{ id: 'sellPriceCents', desc: true }] },
  { label: 'Name', sorting: [{ id: 'title', desc: false }] }
];

const compactEvents = (onTracked: () => void, firstSort: { label: string; sorting: { id: string; desc: boolean }[] }): Compact<EventSummary> => ({
  sorts: [firstSort, ...PRICE_SORTS],
  row: (event) => ({
    title: event.title,
    value: money(event.sellPriceCents),
    details: [whereWhen(event.venue, event.startsAt), [event.sellPriceCents != null && event.ticketType, event.tracking && !event.ended && 'Tracking'].filter(Boolean).join(' · ')],
    action: event.ended ? undefined : event.tracking
      ? <TrackedRowActions compact eventId={event.id} title={event.title} trackerCount={event.trackerCount} onStopped={onTracked} onError={(message) => { toast.error(message); }} />
      : <TrackButton eventId={event.id} onTracked={onTracked} />
  })
});

function EventsPage({ events, loading, adding, onTracked }: { events: EventSummary[]; loading: boolean; adding: boolean; onTracked: (id: string) => void }) {
  const columns = useMemo(() => EVENT_COLUMNS(() => { onTracked(''); }), [onTracked]);
  const pastColumns = useMemo(() => columns.filter((column) => column.id !== 'mine'), [columns]);
  const upcoming = useMemo(() => events.filter((event) => !event.ended), [events]);
  const past = useMemo(() => events.filter((event) => event.ended), [events]);
  const changed = () => { onTracked(''); };
  const compact = compactEvents(changed, { label: 'Soonest', sorting: [{ id: 'startsAt', desc: false }] });
  const pastCompact = compactEvents(changed, { label: 'Most recent', sorting: [{ id: 'startsAt', desc: true }] });
  const filters = [{ column: 'mine', label: 'Show', options: [{ value: 'mine', label: 'My events' }, { value: 'other', label: 'Not tracking' }] }];
  return <div className="space-y-4">
    {adding && <TrackEventForm onOpenEvent={(id) => { navigate(eventHref(id)); }} onCancel={() => { navigate('/events'); }} onTracked={(id) => { navigate('/events', true); onTracked(id); }} />}
  <Card>
    <CardHeader><CardTitle>Upcoming events</CardTitle>{!adding && <CardAction><Button size="sm" render={<a href={TRACK_EVENT_HREF} />}>Add event</Button></CardAction>}</CardHeader>
    <CardContent><DataTable columns={columns} compact={compact} fold={EVENT_FOLD} data={upcoming} filterColumn="title" placeholder="Filter events…" loading={loading} empty={'No upcoming events. Select Add event to add one.'} onRowClick={(event) => { navigate(eventHref(event.id)); }}
      filters={filters} initialSorting={[{ id: 'startsAt', desc: false }]} /></CardContent>
  </Card>
  {past.length > 0 && <CollapsibleCard title="Past events" summary={'Price history for the ' + pluralize('event', past.length, true) + ' that ' + pluralize('have', past.length) + ' ended.'}>
    <DataTable columns={pastColumns} compact={pastCompact} fold={EVENT_FOLD} data={past} filterColumn="title" placeholder="Filter past events…" empty={'No past events.'} onRowClick={(event) => { navigate(eventHref(event.id)); }} initialSorting={[{ id: 'startsAt', desc: true }]} />
  </CollapsibleCard>}
  </div>;
}

function EventNotFound() {
  return <Card>
    <CardHeader><CardTitle>Event not found</CardTitle><CardDescription>There is no event with this link.</CardDescription></CardHeader>
    <CardContent><Button variant="outline" render={<a href="/events" />}>Back to events</Button></CardContent>
  </Card>;
}

function EventPage({ eventId, observationId, selectedType, join, event, collecting, isAdmin, onRefreshed }: { eventId: string; observationId?: string; selectedType?: string; join?: boolean; event?: EventSummary; collecting: boolean; isAdmin: boolean; onRefreshed: () => void }) {
  const [stopOpen, setStopOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [action, setAction] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const isMobile = useIsMobile();
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const paused = useSchedule(eventId, onRefreshed).schedule?.paused;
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
    { accessorKey: 'observedAt', header: ({ column }) => <SortHeader column={column} label="Observed" />, cell: ({ row }) => <span className={cn('max-md:whitespace-nowrap', row.original.observationId === observationId && 'font-semibold')}>{time(row.original.observedAt)}{row.original.source === 'agent' && <Badge variant="outline" className="ml-2">Agent</Badge>}</span>, filterFn: 'includesString' },
    { accessorKey: 'status', header: 'Status', cell: ({ row }) => <StatusBadge status={row.original.status} />, filterFn: 'includesString' },
    { accessorKey: 'sellPriceCents', header: ({ column }) => <SortHeader column={column} label="Ask" />, cell: ({ row }) => <span className="tabular-nums">{money(row.original.sellPriceCents)}</span> },
    { accessorKey: 'buyPriceCents', header: ({ column }) => <SortHeader column={column} label="Bid" />, cell: ({ row }) => <span className="tabular-nums">{money(row.original.buyPriceCents)}</span> },
    { id: 'rows', header: 'Rows (ask / bid)', cell: ({ row }) => row.original.askRowsSeen + ' / ' + row.original.bidRowsSeen }
  ], [observationId]);

  const openSnapshot = (id: string) => { navigate(eventHref(eventId, id, ticketType)); };
  const live = !!event?.tracking && !event.ended;
  // Until the event is known, hold room for what a tracked one has beside its chart.
  const beside = !event || live;
  const alerts = useEventAlerts({ eventId, eventTitle: event?.title ?? '', ticketTypes: priceTypes, startType: priceTypes.length > 1 ? ticketType : null, tracking: !!event?.tracking, ended: !!event?.ended });
  const extra = useEventActions({ eventId, ticketType, onPlaced: () => { setDrawerOpen(false); } });
  const orderMarks = useExtraPriceMarks(eventId, ticketType);
  const marks = [...orderMarks, ...alertMarks(alerts.waiting, ticketType)];
  const actions = [...extra.actions, { value: 'alert', label: 'Alert', element: alerts.form }];
  const current = actions.some((item) => item.value === action) ? action : actions[0].value;
  const pricePoints = useMemo(() => toPricePoints(matchingHistory.filter((row) => row.source !== 'agent')), [matchingHistory]);
  const snapshot = book?.snapshot ?? null;
  const bookRows = useBookRows(eventId, book?.rows ?? [], snapshot ? { observedAt: snapshot.observedAt, latest: !observationId } : null);
  const snapshotTime = snapshot ? new Date(snapshot.observedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'No snapshot yet';
  return <div className={cn(isMobile && live && 'pb-20')}><Page title={event?.title ?? null}
    details={!event ? <><Skeleton className="h-5 w-64 max-w-full" /><Skeleton className="h-6 w-56 max-w-full" /></> : <>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1"><span>{[event.venue, event.city].filter(Boolean).join(', ')} · {dateTime(event.startsAt)}</span>{event.ended && <Badge variant="outline">Ended</Badge>}</p>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1"><span className="flex items-center gap-2">Added by <span className="text-foreground"><AddedBy person={event.addedBy} /></span></span><span className="flex items-center gap-2 text-muted-foreground">Tracking <span className="text-foreground"><Trackers trackers={event.trackers} count={event.trackerCount} /></span></span></div>
    </>}
    actions={!event ? <Skeleton className="h-8 w-40" aria-hidden /> : <div className="flex flex-wrap items-center gap-2 [&_button]:touch-manipulation">
        {joinable && <TrackButton eventId={eventId} size="default" onTracked={onRefreshed} />}
        {!joinable && canRefresh && <Button variant="outline" disabled={snapshotAction.running} onClick={() => void snapshotAction.refresh()}>{snapshotAction.running ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />}{snapshotAction.running ? 'Refreshing…' : 'Refresh snapshot'}</Button>}
        {!joinable && <ShareButton eventId={eventId} />}
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" size="icon" aria-label="More actions" />}><Ellipsis /></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-40 pointer-coarse:min-w-48">
            <DropdownMenuGroup>
              {joinable && canRefresh && <DropdownMenuItem className="pointer-coarse:py-3" disabled={snapshotAction.running} onClick={() => void snapshotAction.refresh()}>{snapshotAction.running ? 'Refreshing…' : 'Refresh snapshot'}</DropdownMenuItem>}
              {joinable && <DropdownMenuItem className="pointer-coarse:py-3" onClick={() => void copyShareLink(eventId).then((copied) => { if (copied) toast.success('Link copied.'); else toast.error('Couldn’t copy the link.'); })}>Copy share link</DropdownMenuItem>}
              <DropdownMenuItem className="pointer-coarse:py-3" onClick={() => { setScheduleOpen(true); }}>Collection schedule</DropdownMenuItem>
              <DropdownMenuItem className="pointer-coarse:py-3" render={<a href={event.canonicalUrl} target="_blank" rel="noreferrer" />}>Open CrowdVolt<ExternalLink className="ml-auto" /></DropdownMenuItem>
              {event.tracking && <DropdownMenuItem className="pointer-coarse:py-3" variant="destructive" onClick={() => { setDeleteError(null); setStopOpen(true); }}>Stop tracking</DropdownMenuItem>}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {event.tracking && <StopTrackingDialog eventId={eventId} soleTracker={soleTracker} open={stopOpen} onOpenChange={setStopOpen} onStopped={() => { onRefreshed(); navigate('/events'); }} onError={setDeleteError} />}
      </div>}>
    {!snapshotAction.running && snapshotAction.result && !snapshotAction.result.ok && <ErrorNotice message={snapshotAction.result.text} />}
    {error && <ErrorNotice message={error} />}
    {deleteError && <ErrorNotice message={deleteError} />}
    {observationId && <div className="flex items-center justify-between gap-3 rounded-lg border bg-muted/50 px-3 py-2 text-sm"><span>Viewing snapshot from {time(snapshot?.observedAt)}{snapshot?.status === 'partial' && ' (partial)'}{snapshot?.source === 'agent' && ' (submitted by your agent, only you can see it)'}</span><Button size="sm" variant="outline" render={<a href={eventHref(eventId, undefined, ticketType)} />}>Back to latest</Button></div>}
    {loading && !ticketType && <Skeleton className="h-8 w-72 max-w-full" aria-hidden />}
    {ticketType && <div className="flex flex-wrap items-center gap-3"><label htmlFor="ticket-type" className="text-sm font-medium">Ticket type</label><Select value={ticketType} onValueChange={(next) => { navigate(eventHref(eventId, observationId, String(next))); }}><SelectTrigger id="ticket-type" className="max-w-full"><SelectValue /></SelectTrigger><SelectContent>{(priceTypes.includes(ticketType) ? priceTypes : [ticketType, ...priceTypes]).map(type => <SelectItem key={type} value={type}>{type}</SelectItem>)}</SelectContent></Select></div>}
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-[repeat(4,minmax(0,1fr))_minmax(0,1.4fr)]">
      <Metric loading={loading} label="Best visible ask" value={money(selectedPrice?.bestAskCents)} />
      <Metric loading={loading} label="Best visible bid" value={money(selectedPrice?.bestBidCents)} />
      <Metric loading={loading} label="Open asks" value={book?.snapshot ? String(sideCount('ask')) : '—'} />
      <Metric loading={loading} label="Open bids" value={book?.snapshot ? String(sideCount('bid')) : '—'} />
      <Metric loading={loading} small className="col-span-2 whitespace-nowrap lg:col-span-1" label={observationId ? 'Observed' : 'Latest full snapshot'} value={snapshotTime} openLabel={snapshotTime + ', open the collection schedule'} onOpen={() => { setScheduleOpen(true); }} badge={paused && <PausedBadge />} />
    </div>
    <PriceMarkProvider>
    <div className={cn('grid grid-cols-1 items-start gap-6', beside && 'xl:grid-cols-[minmax(0,1fr)_22rem] xl:grid-rows-[auto_auto_1fr]')}>
      <Card>
        <CardHeader><CardTitle>Bid and ask over time</CardTitle>{(loading || pricePoints.length > 0) && <CardDescription>Select a time to open its snapshot.</CardDescription>}</CardHeader>
        <CardContent><PriceChart points={pricePoints} loading={loading} onSelect={openSnapshot} marks={marks} /></CardContent>
      </Card>
      {/* What you can do here and what you have here. Beside the market on a wide screen, under the chart otherwise. */}
      <div className={cn('flex min-w-0 flex-col gap-4 empty:hidden', beside && 'xl:col-start-2 xl:row-span-3 xl:row-start-1')}>
        {!event && !isMobile && <Card aria-hidden><CardContent className="flex flex-col gap-3"><Skeleton className="h-8" /><Skeleton className="h-40" /></CardContent></Card>}
        {live && !isMobile && <Card><CardContent><EventActions actions={actions} pending={extra.pending} value={current} onValueChange={setAction} /></CardContent></Card>}
        {event && <EventActivity eventId={eventId} live={live} />}
        {alerts.list}
      </div>
      <Card>
        <CardHeader><CardTitle>Order book</CardTitle></CardHeader>
        <CardContent>
          {!loading && !snapshot
            ? <p className="text-sm text-muted-foreground">No accepted snapshot yet.</p>
            : <OrderBook key={(snapshot?.observationId ?? 'none') + ':' + ticketType} rows={bookRows} ticketType={ticketType} loading={loading} />}
        </CardContent>
      </Card>
      <CollapsibleCard title="Snapshot history" summary={loading ? <Skeleton className="h-5 w-24" /> : history.length === 0 ? 'No snapshots yet.' : history.length >= HISTORY_LIMIT ? HISTORY_LIMIT + '+ ' + pluralize('snapshot', HISTORY_LIMIT) : pluralize('snapshot', history.length, true)}>
        <DataTable columns={historyColumns} fold={{ rows: '@max-xl/table:hidden' }} data={matchingHistory} filterColumn="observedAt" placeholder="Filter by date…" loading={loading} empty={'No snapshots yet.'} onRowClick={(entry) => { openSnapshot(entry.observationId); }}
          filters={[{ column: 'status', label: 'Status', options: [{ value: 'complete', label: 'Full' }, { value: 'partial', label: 'Partial' }] }]} initialSorting={[{ id: 'observedAt', desc: true }]} />
      </CollapsibleCard>
    </div>
    </PriceMarkProvider>
    {live && isMobile && <EventActionBar title={event.title} actions={actions} pending={extra.pending} value={current} onValueChange={setAction} open={drawerOpen} onOpenChange={setDrawerOpen} />}
    <CollectionSchedule eventId={eventId} collecting={collecting} running={snapshotAction.running} canManage={isAdmin} onChanged={onRefreshed} open={scheduleOpen} onOpenChange={setScheduleOpen} />
  </Page></div>;
}

function ProfileSettings({ viewer }: { viewer: ViewerSession }) {
  return <>
    {viewer.state === 'ready' && viewer.profile && <ProfileCard key={viewer.profile.firstName + '|' + viewer.profile.lastName} profile={viewer.profile} />}
    <Card>
      <CardHeader><CardTitle>Session</CardTitle></CardHeader>
      <CardContent>
        <Item variant="outline">
          <ItemContent><ItemDescription>Signed in as</ItemDescription><ItemTitle className="break-all">{viewer.state === 'loading' ? <Skeleton className="h-5 w-48" /> : viewer.state === 'ready' ? viewer.email : 'Unavailable'}</ItemTitle></ItemContent>
        </Item>
      </CardContent>
    </Card>
  </>;
}

type SettingsTab = { section: SettingsSection; label: string; listed: boolean };

/** The tabs in order. A build's own tabs sit after Profile. */
const settingsTabs = (extra: readonly SettingsTab[]): SettingsTab[] => [
  { section: 'profile', label: 'Profile', listed: true },
  ...extra,
  { section: 'collection', label: 'Price collection', listed: true },
  { section: 'agent-access', label: 'Agent access', listed: true },
  { section: 'appearance', label: 'Appearance', listed: true }
];
/** The pages inside the Admin tab, which only admins have. */
const ADMIN_VIEWS: Array<{ value: SettingsSection; label: string }> = [{ value: 'users', label: 'Users' }, { value: 'health', label: 'Health' }, { value: 'audit-log', label: 'Audit log' }, { value: 'data', label: 'Data' }, ...EXTRA_ADMIN_VIEWS.map(({ section, label }) => ({ value: section, label }))];
const isAdminSection = (section: SettingsSection) => ADMIN_VIEWS.some((view) => view.value === section);
const settingsLabel = (section: SettingsSection, tabs: readonly SettingsTab[]) => isAdminSection(section) ? 'Admin' : tabs.find((tab) => tab.section === section)?.label ?? 'Settings';

function SettingsPage({ section, tabs, collectionPaused, isAdmin, children }: { section: SettingsSection; tabs: readonly SettingsTab[]; collectionPaused: boolean; isAdmin: boolean; children: ReactNode }) {
  const inAdmin = isAdminSection(section);
  return <Page title="Settings">
    <Tabs value={inAdmin ? 'users' : section} onValueChange={(value) => value && navigate(settingsHref(value as SettingsSection))}>
      <div className="overflow-x-auto">
        <TabsList aria-label="Settings" className="min-w-max">
          {tabs.filter((tab) => tab.listed).map((page) => <TabsTrigger key={page.section} value={page.section}>
            {page.label}{page.section === 'collection' && collectionPaused && <span className="size-2 rounded-full bg-amber-500" role="img" aria-label="Paused" />}
          </TabsTrigger>)}
          {isAdmin && <TabsTrigger value="users">Admin</TabsTrigger>}
        </TabsList>
      </div>
    </Tabs>
    {inAdmin && <Segmented label="Admin page" value={section} options={ADMIN_VIEWS} onChange={(next) => { navigate(settingsHref(next)); }} />}
    {children}
  </Page>;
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
  const extraPages = useExtraPages();
  const extraSettings = useExtraSettings();
  const welcomeStep = useWelcomeStep();
  const tabs = settingsTabs(extraSettings);
  const chat = useChatEnabled();
  const pages = navPages(extraPages, chat.enabled);
  const isMobile = useIsMobile();
  const keyboard = useKeyboardViewport();
  // Dialogs are portals centred in the window, so the keyboard's numbers go to the root, where styles.css moves them into view.
  const visibleTop = keyboard?.top;
  const visibleHeight = keyboard?.height;
  useExternalEffect(() => {
    const root = document.documentElement;
    if (visibleHeight === undefined) { delete root.dataset.keyboard; return; }
    root.dataset.keyboard = '';
    root.style.setProperty('--visible-top', `${visibleTop}px`);
    root.style.setProperty('--visible-height', `${visibleHeight}px`);
  }, [visibleTop, visibleHeight], 'Tells the stylesheet what the on-screen keyboard leaves in view.');
  const extraPage = route.page === 'extra' ? extraPages.find((item) => item.path === route.path) : undefined;
  const activePage = route.page === 'extra' ? route.path : route.page === 'settings' ? 'settings' : route.page === 'home' ? 'home' : route.page === 'alerts' ? 'alerts' : route.page === 'chat' ? 'chat' : 'events';
  const pageTitle = route.page === 'extra' ? extraPage?.label ?? 'Not found' : route.page === 'settings' ? 'Settings' : route.page === 'notfound' ? 'Not found' : route.page === 'event' ? (events.find((item) => item.id === route.eventId)?.title ?? 'Event') : route.page === 'home' ? 'Overview' : route.page === 'alerts' ? 'Alerts' : route.page === 'chat' ? 'Chat' : route.page === 'welcome' ? 'Welcome' : 'Events';
  useExternalEffect(() => { document.title = pageTitle + ' · Tape'; }, [pageTitle], 'set the browser tab title');

  const eventName = route.page === 'event' ? pageTitle : null;
  const chatKeyboard = isMobile && route.page === 'chat' ? keyboard : null;
  // A live event has its own bar of actions on a phone, which takes the place of the page bar. It waits for the list, so neither flashes.
  // The chat drops the bar while the on-screen keyboard is open, which leaves its message box right above the keys.
  const shownEvent = route.page === 'event' ? events.find((item) => item.id === route.eventId) : undefined;
  const bottomBar = isMobile && !chatKeyboard && (route.page !== 'event' || (!eventsLoading && !(shownEvent?.tracking && !shownEvent.ended)));
  // Chat holds the middle of the bar while we find out whether this person has it, so the other buttons don't move. A page without the bar has it in the header, except the chat itself.
  const barPages = navPages(extraPages, chat.enabled || chat.loading);
  const chatInHeader = isMobile && !bottomBar && route.page !== 'chat' && !(route.page === 'event' && eventsLoading);
  // iOS can leave the window scrolled once the keyboard closes, with the top of the chat above the screen. The chat never scrolls the window itself.
  const chatAtRest = isMobile && route.page === 'chat' && !keyboard;
  useExternalEffect(() => { if (chatAtRest) window.scrollTo(0, 0); }, [chatAtRest], 'Puts the window’s scroll position back after the on-screen keyboard leaves.');
  // Pages under no heading sit by Search in the sidebar. On a phone they are in the bar, or in the header when a page has no bar.
  const ungrouped = pages.filter((page) => !page.group);
  const sidebarItem = ({ key, label, href, icon: Icon, count }: NavPage) => <SidebarMenuItem key={key}><SidebarMenuButton tooltip={label} isActive={activePage === key} render={<a href={href} aria-current={activePage === key ? 'page' : undefined} />}><Icon />{label}</SidebarMenuButton>{!!count && <SidebarMenuBadge><CountBadge count={count} /></SidebarMenuBadge>}</SidebarMenuItem>;
  const views = pages.filter((page) => page.view);
  const account = viewer.state === 'ready' ? { email: viewer.email, name: viewer.profile ? [viewer.profile.firstName, viewer.profile.lastName].filter(Boolean).join(' ') : '', avatarUrl: viewer.profile?.avatarUrl ?? null } : null;
  const accountMenu = (compact: boolean) => <AccountMenu compact={compact} user={account} active={activePage === 'settings' ? activePage : null} collectionPaused={collectionPaused} signingOut={signingOut} onFeedback={openFeedback} onSignOut={() => void signOut()} />;
  // Someone who came for one thing, such as a shared event or an agent to connect, goes on to it instead of the welcome.
  if (me?.needsName && me.email) return <NameForm email={me.email} steps={welcomeStep.pending ? null : welcomeStep.step ? 3 : 2} onSaved={() => { if (route.page === 'home') navigate('/welcome', true); }} />;
  if (route.page === 'welcome' && route.step === 'name') return me?.email ? <NameForm email={me.email} preview steps={welcomeStep.pending ? null : welcomeStep.step ? 3 : 2} onSaved={() => { navigate(welcomeHref('events', true)); }} /> : null;
  if (route.page === 'welcome') return <Welcome step={route.step === 'setup' ? 'setup' : 'events'} preview={route.preview} events={events} loading={eventsLoading} failed={eventsQuery.isError && !eventsQuery.data} onRetry={() => { void eventsQuery.refetch(); }} extra={welcomeStep} />;
  const notices = <>
    {error && <ErrorNotice message={error} />}
    {signOutError && <ErrorNotice message="Couldn’t sign out. Check your connection and try again." />}
    {viewer.state === 'ready' && viewer.impersonatedBy && <Alert>
      <Eye />
      <AlertTitle>Viewing as {viewer.email}</AlertTitle>
      <AlertDescription>Actions are recorded against your admin account. This session ends after 15 minutes.</AlertDescription>
      <AlertAction><Button size="sm" variant="outline" disabled={stoppingImpersonation} onClick={() => void stopImpersonating()}>{stoppingImpersonation ? 'Stopping…' : 'Stop viewing'}</Button></AlertAction>
    </Alert>}
    {collectionPaused && !chatKeyboard && !(route.page === 'settings' && route.section === 'collection') && <Alert>
      <Pause />
      <AlertTitle>{globalPaused ? 'Collection is paused' : 'Your collection is paused'}</AlertTitle>
      <AlertDescription>{globalPaused ? (isAdmin ? 'No prices update until you resume.' : 'An admin paused collection for everyone. Your history is kept.') : 'Events only you track aren’t updating. Your history is kept.'}</AlertDescription>
      {(isAdmin || !globalPaused) && <AlertAction><Button size="sm" variant="outline" disabled={switching} onClick={() => void (globalPaused ? setCollectorPaused(false) : setMyPaused(false))}>{switching ? 'Resuming…' : 'Resume'}</Button></AlertAction>}
    </Alert>}
  </>;
  return <SidebarProvider open={sidebarOpen} onOpenChange={chooseSidebarOpen}>
    <CommandPalette pages={pages} settings={extraSettings.filter((tab) => tab.listed)} events={events} isAdmin={isAdmin} open={paletteOpen} onOpenChange={setPaletteOpen} onGiveFeedback={openFeedback} />
    <FeedbackDialog key={feedbackSession} open={feedbackOpen} onOpenChange={setFeedbackOpen} />
    {/* A phone has the bar and the header instead. */}
    {!isMobile && <Sidebar variant="inset" collapsible="icon">
      <SidebarHeader>
        <SidebarMenu><SidebarMenuItem><SidebarMenuButton size="lg" tooltip="Tape home" render={<a href="/" aria-label="Tape home" />}><span className="flex size-8 shrink-0 items-center justify-center"><TapeLogo className="size-8! group-data-[collapsible=icon]:size-6!" /></span><span className="text-lg font-semibold tracking-tight">Tape</span></SidebarMenuButton></SidebarMenuItem></SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent><SidebarMenu>
            <SidebarMenuItem><SidebarMenuButton tooltip="Search" onClick={() => { setPaletteOpen(true); }}><Search /><span>Search</span><kbd className="ml-auto rounded border border-sidebar-border px-1.5 text-[10px] text-muted-foreground group-data-[collapsible=icon]:hidden">⌘K</kbd></SidebarMenuButton></SidebarMenuItem>
            {ungrouped.map(sidebarItem)}
          </SidebarMenu></SidebarGroupContent>
        </SidebarGroup>
        {navGroups(pages).map((group) => <SidebarGroup key={group.group}>
          <SidebarGroupLabel>{group.group}</SidebarGroupLabel>
          <SidebarGroupContent><SidebarMenu>
            {group.pages.map(sidebarItem)}
          </SidebarMenu></SidebarGroupContent>
        </SidebarGroup>)}
      </SidebarContent>
      <SidebarFooter>
        {accountMenu(false)}
      </SidebarFooter>
    </Sidebar>}
    {/* The chat fills the window and scrolls inside itself, so its message box stays in view. */}
    <SidebarInset className={cn('min-w-0', route.page === 'chat' && 'h-svh md:peer-data-[variant=inset]:h-[calc(100svh-1rem)]')} style={chatKeyboard ? { height: chatKeyboard.height, translate: `0 ${chatKeyboard.top}px` } : undefined}>
      {/* On a phone it stays at the top, solid: iOS 26 blurs the top of an installed app unless such a bar is there. With the chat keyboard open the box is moved by hand instead. */}
      <header className={cn('flex h-14 shrink-0 items-center gap-2 border-b px-4 max-md:sticky max-md:top-0 max-md:z-30 max-md:bg-background', chatKeyboard && 'max-md:static')}>
        {isMobile
          ? route.page === 'event'
            ? <a href="/events" aria-label="Back to events" className={cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), '-ml-1')}><ChevronLeft /></a>
            // link-ok: the logo
            : <a href="/" aria-label="Tape home" className="mr-1 flex shrink-0"><TapeLogo className="size-7" /></a>
          : <><SidebarTrigger className="-ml-1" /><Separator orientation="vertical" className="mr-1 data-vertical:h-4" /></>}
        <Breadcrumb className="min-w-0"><BreadcrumbList className="flex-nowrap">
          {eventName ? <><BreadcrumbItem className="hidden sm:block"><BreadcrumbLink render={<a href="/events" />}>Events</BreadcrumbLink></BreadcrumbItem><BreadcrumbSeparator className="hidden sm:block" />{route.page === 'event' && route.observationId ? <><BreadcrumbItem className="min-w-0"><BreadcrumbLink className="truncate" render={<a href={eventHref(route.eventId, undefined, route.ticketType)} />}>{eventName}</BreadcrumbLink></BreadcrumbItem><BreadcrumbSeparator /><BreadcrumbItem><BreadcrumbPage>Snapshot</BreadcrumbPage></BreadcrumbItem></> : <BreadcrumbItem className="min-w-0"><BreadcrumbPage className="truncate">{eventName}</BreadcrumbPage></BreadcrumbItem>}</>
            : route.page === 'settings' ? <><BreadcrumbItem className="hidden sm:block"><BreadcrumbLink render={<a href="/settings" />}>Settings</BreadcrumbLink></BreadcrumbItem><BreadcrumbSeparator className="hidden sm:block" /><BreadcrumbItem><BreadcrumbPage>{settingsLabel(route.section, tabs)}</BreadcrumbPage></BreadcrumbItem></> : <BreadcrumbItem><BreadcrumbPage>{pageTitle}</BreadcrumbPage></BreadcrumbItem>}
        </BreadcrumbList></Breadcrumb>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {isMobile && <Button variant="ghost" size="icon-sm" aria-label="Search" onClick={() => { setPaletteOpen(true); }}><Search /></Button>}
          {chatInHeader && ungrouped.map(({ key, label, href, icon: Icon }) => <a key={key} href={href} aria-label={label} aria-current={activePage === key ? 'page' : undefined} className={cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), activePage === key && 'text-primary hover:text-primary')}><Icon /></a>)}
          <Notifications />
          {isMobile && accountMenu(true)}
        </div>
      </header>
      {route.page === 'events' && <EventsTicker events={events} loading={eventsLoading} />}
      <div className={cn('mx-auto w-full min-w-0 flex-1 py-6 md:py-8', route.page === 'chat' ? cn('flex min-h-0 flex-col gap-3 max-md:pt-3', chatKeyboard ? 'max-md:pb-3' : 'max-md:pb-[calc(4rem+max(0.25rem,env(safe-area-inset-bottom)))]') : cn('max-w-6xl space-y-6 px-4 md:px-8', bottomBar && 'pb-24'))}>
        {route.page === 'chat' ? <div className={cn(CHAT_COLUMN, 'flex flex-col gap-3 empty:hidden')}>{notices}</div> : notices}
        {route.page === 'home' && <HomePage events={myEvents} allEvents={events} eventsLoading={eventsLoading} />}
        {route.page === 'settings' && isAdminSection(route.section) && !isAdmin && viewer.state !== 'loading' && <EventNotFound />}
        {route.page === 'alerts' && <AlertsPage events={events} />}
        {route.page === 'chat' && (chat.enabled ? <Suspense fallback={<ChatLoading saved={!!route.conversationId} />}><ChatPage conversationId={route.conversationId} /></Suspense> : chat.loading ? <ChatLoading saved={!!route.conversationId} /> : <EventNotFound />)}
        {route.page === 'events' && <Page title="Events"><EventsPage events={events} loading={eventsLoading} adding={!!route.adding} onTracked={() => { reloadEvents().catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Unable to reload events')); }} /></Page>}
        {route.page === 'event' && (!eventsLoading && !events.some((item) => item.id === route.eventId) ? <EventNotFound /> : <EventPage key={route.eventId} eventId={route.eventId} observationId={route.observationId} selectedType={route.ticketType} join={route.join} event={events.find((item) => item.id === route.eventId)} collecting={collectorOk} isAdmin={isAdmin} onRefreshed={() => { reloadEvents().catch((reason: unknown) => setError(reason instanceof Error ? reason.message : 'Unable to reload events')); }} />)}
        {route.page === 'extra' && (isMobile && extraPage && views.length > 1
          ? <ViewTabs label={extraPage.group} pages={views} active={route.path}>{extraPage.element}</ViewTabs>
          : extraPage?.element ?? <EventNotFound />)}
        {route.page === 'settings' && (isAdmin || viewer.state === 'loading' || !isAdminSection(route.section)) && <SettingsPage section={route.section} tabs={tabs} collectionPaused={collectionPaused} isAdmin={isAdmin}>
          {route.section === 'profile' && <ProfileSettings viewer={viewer} />}
          {extraSettings.find((tab) => tab.section === route.section)?.element}
          {route.section === 'appearance' && <AppearanceSettings theme={theme} onTheme={chooseTheme} />}
          {route.section === 'collection' && <CollectionSettings isAdmin={isAdmin} collector={status} switching={switching} setCollectorPaused={setCollectorPaused} setMyPaused={setMyPaused} />}
          {route.section === 'agent-access' && <AgentAccessPage isAdmin={isAdmin} />}
          {route.section === 'users' && <AdminUsersPage ready={isAdmin} />}
          {route.section === 'health' && <HealthPage ready={isAdmin} />}
          {route.section === 'audit-log' && <AuditPage ready={isAdmin} />}
          {route.section === 'data' && <DataExplorerPage ready={isAdmin} table={route.table} />}
          {EXTRA_ADMIN_VIEWS.find((view) => view.section === route.section)?.element(isAdmin)}
        </SettingsPage>}
        {route.page === 'notfound' && <EventNotFound />}
      </div>
    </SidebarInset>
    {bottomBar && <BottomBar items={barItems(barPages)} active={activePage} />}
    {/* Toasts stay clear of the bar along the bottom of a phone. On a phone's chat they go under the header, so none covers the message box. */}
    {isMobile && route.page === 'chat'
      ? <Toaster theme={theme} position="top-center" offset={{ top: chatToastTop }} mobileOffset={{ top: chatToastTop }} />
      : <Toaster theme={theme} offset={isMobile ? { bottom: toastBottom } : undefined} mobileOffset={{ bottom: toastBottom }} />}
  </SidebarProvider>;
}

export default function App() {
  const route = useRoute();
  if (route.page === 'authorize') return <ConsentPage />;
  if (route.page === 'shared') return <SharedEventPage eventId={route.eventId} shareRef={route.shareRef} />;
  return <Dashboard />;
}
