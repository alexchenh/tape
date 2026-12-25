import { useMemo, useState } from 'react';
import { TextLink } from '@/components/text-link';
import { useQuery } from '@tanstack/react-query';
import { Ellipsis, Pencil, Trash2 } from 'lucide-react';
import type { ColumnDef } from '@tanstack/react-table';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList, useComboboxAnchor } from '@/components/ui/combobox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { StillTape } from '@/components/tape-art';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { DataTable, SortHeader, type Compact, type TableFeatures } from '@/components/data-table';
import { whereWhen } from '@/lib/short-when';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { AlertForm, EditAlertDialog, useAlertMutations } from '@/components/alerts';
import { Page } from '@/components/page';
import { StartTime } from '@/components/start-time';
import { alertsLeft, alertSentence, alertStatus, MAX_ALERTS_PER_EVENT, money, pickableEvents, relativeTime, type AlertWithEvent } from '@/lib/alerts';
import { eventHref, navigate, TRACK_EVENT_HREF } from '@/lib/router';

type PickableEvent = { id: string; title: string; venue: string; startsAt: string; tracking: boolean; ended: boolean };
type AllAlerts = { alerts: AlertWithEvent[]; truncated: boolean };

const allAlertsQuery = {
  queryKey: ['alerts', 'all'],
  queryFn: async (): Promise<AllAlerts> => {
    const response = await fetch('/api/alerts');
    if (!response.ok) throw new Error('Request failed (' + response.status + ')');
    return await response.json() as AllAlerts;
  }
};

/** An event's ticket types, from its latest snapshot. */
const ticketTypesQuery = (eventId: string) => ({
  queryKey: ['alerts', 'ticket-types', eventId],
  queryFn: async () => {
    const response = await fetch('/api/events/' + encodeURIComponent(eventId) + '/order-book/latest');
    if (!response.ok) throw new Error('Request failed (' + response.status + ')');
    const book = await response.json() as { prices?: Array<{ ticketType: string }> };
    return [...new Set((book.prices ?? []).map((price) => price.ticketType))].sort();
  }
});

const dateTime = (value: string) => new Date(value).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Searchable by title or venue. Only events the person tracks that have not ended are offered. */
function EventPicker({ events, value, onChange }: { events: PickableEvent[]; value: PickableEvent | null; onChange: (event: PickableEvent | null) => void }) {
  // The list opens under the whole field, not under its chevron.
  const anchor = useComboboxAnchor();
  return <Field className="w-full">
    <FieldLabel htmlFor="alert-event">Event</FieldLabel>
    <Combobox items={events} value={value} onValueChange={onChange} itemToStringLabel={(event) => event.title} itemToStringValue={(event) => event.id} isItemEqualToValue={(a, b) => a.id === b.id}
      filter={(event, query) => (event.title + ' ' + event.venue).toLowerCase().includes(query.trim().toLowerCase())}>
      <div ref={anchor} className="w-full"><ComboboxInput id="alert-event" name="event" autoComplete="off" placeholder="Search events or venues…" className="w-full" /></div>
      <ComboboxContent anchor={anchor}>
        <ComboboxEmpty>No tracked events match.</ComboboxEmpty>
        <ComboboxList>
          {(event: PickableEvent) => <ComboboxItem key={event.id} value={event} className="cursor-pointer">
            <span className="min-w-0 flex-1"><span className="block truncate">{event.title}</span><span className="block truncate text-xs text-muted-foreground">{event.venue} · {dateTime(event.startsAt)}</span></span>
          </ComboboxItem>}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  </Field>;
}

function AddAlertDialog({ open, onOpenChange, events, alerts }: { open: boolean; onOpenChange: (open: boolean) => void; events: PickableEvent[]; alerts: AlertWithEvent[] }) {
  const { add } = useAlertMutations();
  const [picked, setPicked] = useState<PickableEvent | null>(null);
  const types = useQuery({ ...ticketTypesQuery(picked?.id ?? ''), enabled: !!picked });
  const left = picked ? alertsLeft(alerts, picked.id) : MAX_ALERTS_PER_EVENT;
  const close = (next: boolean) => { if (!next) { add.reset(); setPicked(null); } onOpenChange(next); };
  return <Dialog open={open} onOpenChange={close}>
    <DialogContent className="sm:max-w-xl">
      <DialogHeader><DialogTitle>Add alert</DialogTitle><DialogDescription>You get an email and a notification.</DialogDescription></DialogHeader>
      {events.length === 0
        ? <p className="text-sm text-muted-foreground">You aren’t tracking an upcoming event. <TextLink href={TRACK_EVENT_HREF}>Add an event</TextLink> to set an alert on it.</p>
        : <AlertForm ticketTypes={types.data ?? []} editing={null} disabled={!picked || left === 0 || types.isPending && !!picked} saving={add.isPending}
          leading={<>
            <EventPicker events={events} value={picked} onChange={(next) => { add.reset(); setPicked(next); }} />
            {left === 0 && <FieldDescription className="w-full text-destructive" role="alert">You have {MAX_ALERTS_PER_EVENT} alerts on this event, the most allowed. Remove one to add another.</FieldDescription>}
          </>}
          onSubmit={(rule) => picked ? add.mutateAsync({ eventId: picked.id, rule }).then(() => { close(false); return true; }, () => false) : Promise.resolve(false)} />}
      {add.isError && <div role="alert" className="text-sm text-destructive">{add.error.message}</div>}
    </DialogContent>
  </Dialog>;
}

/** The shared edit dialog, with the ticket types of whichever event the alert is on. */
function EditAlert({ alert, onClose }: { alert: AlertWithEvent | null; onClose: () => void }) {
  const types = useQuery({ ...ticketTypesQuery(alert?.event.id ?? ''), enabled: !!alert });
  return <EditAlertDialog eventId={alert?.event.id ?? ''} eventTitle={alert?.event.title ?? ''} ticketTypes={types.data ?? []} alert={alert} onClose={onClose} />;
}

function DeleteAlertDialog({ alert, onClose }: { alert: AlertWithEvent | null; onClose: () => void }) {
  const { remove } = useAlertMutations();
  return <AlertDialog open={!!alert} onOpenChange={(next) => { if (!next) { remove.reset(); onClose(); } }}>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>Delete this alert?</AlertDialogTitle>
        <AlertDialogDescription>{alert && `${alertSentence(alert)} on ${alert.event.title}. You will no longer get an email or notification for it.`}</AlertDialogDescription>
      </AlertDialogHeader>
      {remove.isError && <div role="alert" className="text-sm text-destructive">{remove.error.message}</div>}
      <AlertDialogFooter>
        <AlertDialogCancel>Keep alert</AlertDialogCancel>
        <AlertDialogAction variant="destructive" disabled={remove.isPending} onClick={(click) => { click.preventDefault(); if (alert) remove.mutate({ eventId: alert.event.id, id: alert.id }, { onSuccess: onClose }); }}>{remove.isPending ? 'Deleting…' : 'Delete alert'}</AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}

/** Alerts on an ended event stay listed but dimmed, since nothing will fire on them. */
const dim = (alert: AlertWithEvent) => alert.event.ended ? 'opacity-60' : undefined;

function columnsFor(now: number, onEdit: (alert: AlertWithEvent) => void, onDelete: (alert: AlertWithEvent) => void): ColumnDef<TableFeatures, AlertWithEvent>[] {
  return [
    { id: 'event', header: ({ column }) => <SortHeader column={column} label="Event" />, accessorFn: (alert) => `${alert.event.title} ${alert.event.venue} ${alert.ticketType ?? ''}`, filterFn: 'includesString',
      cell: ({ row }) => { const { event } = row.original; return <div className={dim(row.original)}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className="font-medium">{event.title}</span>{event.ended && <Badge variant="outline">Ended</Badge>}</div>
        <div className="text-xs text-muted-foreground">{event.venue}<span className="@4xl/table:hidden"> · {row.original.ticketType ?? 'Any ticket'}</span></div>
        <div className="text-xs @xl/table:hidden">{alertSentence(row.original)}{row.original.matched && ' · Reached'}</div>
        <div className="text-xs text-muted-foreground @xl/table:hidden">{dateTime(event.startsAt)}</div>
      </div>; } },
    { id: 'startsAt', header: ({ column }) => <SortHeader column={column} label="Starts" />, accessorFn: (alert) => new Date(alert.event.startsAt).getTime(), cell: ({ row }) => <StartTime value={row.original.event.startsAt} className={dim(row.original)} /> },
    { id: 'ticketType', header: ({ column }) => <SortHeader column={column} label="Ticket type" />, accessorFn: (alert) => alert.ticketType ?? '', cell: ({ row }) => <span className={dim(row.original)}>{row.original.ticketType ?? 'Any'}</span> },
    { id: 'side', header: ({ column }) => <SortHeader column={column} label="Watch" />, accessorFn: (alert) => alert.side, filterFn: 'includesString', cell: ({ row }) => <span className={dim(row.original)}>{row.original.side === 'ask' ? 'Ask' : 'Bid'}, {row.original.direction === 'below' ? 'at or below' : 'at or above'}</span> },
    { id: 'price', header: ({ column }) => <SortHeader column={column} label="Price" />, accessorFn: (alert) => alert.priceCents, cell: ({ row }) => <span className={'tabular-nums ' + (dim(row.original) ?? '')}>{money(row.original.priceCents)}</span> },
    { id: 'status', header: ({ column }) => <SortHeader column={column} label="Status" />, accessorFn: (alert) => alertStatus(alert).toLowerCase(), filterFn: 'includesString',
      cell: ({ row }) => <Badge className={dim(row.original)} variant={row.original.matched ? 'secondary' : 'outline'}>{alertStatus(row.original)}</Badge> },
    { id: 'lastSentAt', header: ({ column }) => <SortHeader column={column} label="Last fired" />, accessorFn: (alert) => alert.lastSentAt ?? '',
      cell: ({ row }) => { const at = row.original.lastSentAt; return <span className={'text-muted-foreground ' + (dim(row.original) ?? '')}>{at ? <time dateTime={at} title={dateTime(at)}>{relativeTime(at, now)}</time> : 'Never'}</span>; } },
    { id: 'actions', header: '', enableSorting: false, cell: ({ row }) => <div className="flex justify-end gap-1">
      <Button variant="ghost" size="icon" aria-label={`Edit alert: ${alertSentence(row.original)} on ${row.original.event.title}`} onClick={(event) => { event.stopPropagation(); onEdit(row.original); }} onKeyDown={(event) => { event.stopPropagation(); }}><Pencil /></Button>
      <Button variant="ghost" size="icon" aria-label={`Delete alert: ${alertSentence(row.original)} on ${row.original.event.title}`} onClick={(event) => { event.stopPropagation(); onDelete(row.original); }} onKeyDown={(event) => { event.stopPropagation(); }}><Trash2 /></Button>
    </div> }
  ];
}

/** A narrow table keeps the event, with the rest of the alert under it, and the buttons. */
const FOLD = {
  ticketType: '@max-4xl/table:hidden', lastSentAt: '@max-4xl/table:hidden',
  startsAt: '@max-xl/table:hidden', side: '@max-xl/table:hidden', price: '@max-xl/table:hidden', status: '@max-xl/table:hidden'
};

const SOONEST = [{ id: 'startsAt', desc: false }, { id: 'side', desc: false }, { id: 'price', desc: false }];

const compactAlerts = (onEdit: (alert: AlertWithEvent) => void, onDelete: (alert: AlertWithEvent) => void): Compact<AlertWithEvent> => ({
  sorts: [
    { label: 'Soonest', sorting: SOONEST },
    { label: 'Reached first', sorting: [{ id: 'status', desc: false }] },
    { label: 'Recently fired', sorting: [{ id: 'lastSentAt', desc: true }] },
    { label: 'Lowest price', sorting: [{ id: 'price', desc: false }] }
  ],
  row: (alert) => ({
    title: alert.event.title,
    value: money(alert.priceCents),
    note: <Badge variant={alert.matched && !alert.event.ended ? 'secondary' : 'outline'}>{alert.event.ended ? 'Ended' : alertStatus(alert)}</Badge>,
    dim: alert.event.ended,
    details: [
      `${alert.side === 'ask' ? 'Ask' : 'Bid'} ${alert.direction === 'below' ? 'at or below' : 'at or above'} · ${alert.ticketType ?? 'Any ticket'}`,
      whereWhen(alert.event.venue, alert.event.startsAt)
    ],
    action: <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon" className="relative after:absolute after:-inset-1.5" aria-label={`More actions: ${alertSentence(alert)} on ${alert.event.title}`} />}><Ellipsis /></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-48">
        <DropdownMenuGroup>
          <DropdownMenuItem className="pointer-coarse:py-3" onClick={() => { onEdit(alert); }}>Edit</DropdownMenuItem>
          <DropdownMenuItem className="pointer-coarse:py-3" variant="destructive" onClick={() => { onDelete(alert); }}>Delete</DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  })
});

const FILTERS = [
  { column: 'status', label: 'Status', options: [{ value: 'waiting', label: 'Waiting' }, { value: 'reached', label: 'Reached' }] },
  { column: 'side', label: 'Side', options: [{ value: 'ask', label: 'Ask' }, { value: 'bid', label: 'Bid' }] }
];

/** Every price alert the signed-in person has, across their events, with the form to add one without opening an event first. */
export function AlertsPage({ events }: { events: PickableEvent[] }) {
  const query = useQuery(allAlertsQuery);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<AlertWithEvent | null>(null);
  const [deleting, setDeleting] = useState<AlertWithEvent | null>(null);
  const alerts = query.data?.alerts;
  // Relative times are measured from when the list was fetched, so a render never shifts them.
  const fetchedAt = query.dataUpdatedAt;
  const columns = useMemo(() => columnsFor(fetchedAt, setEditing, setDeleting), [fetchedAt]);
  const choices = useMemo(() => pickableEvents(events), [events]);
  const addButton = <Button size="sm" onClick={() => { setAdding(true); }}>Add alert</Button>;
  return <Page title="Alerts">
    {query.isError && <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">Couldn’t load your alerts. Reload to try again.</div>}
    {alerts && alerts.length === 0
      ? <Card><CardContent><Empty className="border-0">
        <EmptyHeader>
          <EmptyMedia><StillTape line="target" /></EmptyMedia>
          <EmptyTitle>No alerts yet</EmptyTitle>
          <EmptyDescription>Get an email and a notification when a price reaches your target.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>{addButton}</EmptyContent>
      </Empty></CardContent></Card>
      : !query.isError && <Card>
        <CardHeader><CardTitle>Your alerts</CardTitle><CardAction>{addButton}</CardAction></CardHeader>
        <CardContent className="space-y-3">
          <DataTable columns={columns} compact={compactAlerts(setEditing, setDeleting)} data={alerts ?? []} loading={!alerts} fold={FOLD} filterColumn="event" placeholder="Filter alerts…" empty="No alerts match." filters={FILTERS} onRowClick={(alert) => { navigate(eventHref(alert.event.id)); }} initialSorting={SOONEST} />
          {query.data?.truncated && <p className="text-sm text-muted-foreground">Showing your newest {alerts?.length} alerts.</p>}
        </CardContent>
      </Card>}
    <AddAlertDialog open={adding} onOpenChange={setAdding} events={choices} alerts={alerts ?? []} />
    <EditAlert alert={editing} onClose={() => { setEditing(null); }} />
    <DeleteAlertDialog alert={deleting} onClose={() => { setDeleting(null); }} />
  </Page>;
}
