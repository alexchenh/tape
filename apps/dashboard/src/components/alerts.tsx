import { useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { Segmented } from '@/components/segmented';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '@/components/ui/item';
import { cn } from '@/lib/utils';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { alertSentence, alertStatus, MAX_ALERTS_PER_EVENT, MAX_DOLLARS, money, parseDollars, type Alert, type AlertDirection, type AlertRule, type AlertSide } from '@/lib/alerts';
import { Spinner } from '@/components/ui/spinner';
import { useShowsMark } from '@/lib/price-marks';

const ANY = '__any__';

const base = (eventId: string) => '/api/events/' + encodeURIComponent(eventId) + '/alerts';

const MESSAGES: Record<string, string> = {
  too_many_alerts: `You can have ${MAX_ALERTS_PER_EVENT} alerts on an event. Remove one to add another.`,
  duplicate_alert: 'You already have that alert.',
  not_tracking: 'Track the event to set alerts.',
  impersonating: 'You can’t change alerts while viewing as someone else.'
};

async function failure(response: Response) {
  const body = await response.json().catch(() => null) as { error?: string } | null;
  return new Error(MESSAGES[body?.error ?? ''] ?? 'Request failed (' + response.status + ')');
}

/** The viewer's alerts on an event. Shared with the stop tracking dialog, which says how many would be deleted. */
export const alertsQuery = (eventId: string) => ({
  queryKey: ['alerts', eventId],
  queryFn: async () => {
    const response = await fetch(base(eventId));
    if (!response.ok) throw new Error('Request failed (' + response.status + ')');
    return ((await response.json()) as { alerts: Alert[] }).alerts;
  }
});

/** Adding, changing and removing an alert on any event. Each refreshes every alert list, the event's and the all-events page's. */
export function useAlertMutations() {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['alerts'] });
  const send = async (url: string, init: RequestInit, allow404 = false) => {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(15000) });
    if (!response.ok && !(allow404 && response.status === 404)) throw await failure(response);
  };
  const json = (method: string, rule: AlertRule) => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(rule) });
  const add = useMutation({ mutationFn: ({ eventId, rule }: { eventId: string; rule: AlertRule }) => send(base(eventId), json('POST', rule)), onSuccess: refresh });
  const update = useMutation({ mutationFn: ({ eventId, id, rule }: { eventId: string; id: string; rule: AlertRule }) => send(base(eventId) + '/' + encodeURIComponent(id), json('PATCH', rule)), onSuccess: refresh });
  const remove = useMutation({ mutationFn: ({ eventId, id }: { eventId: string; id: string }) => send(base(eventId) + '/' + encodeURIComponent(id), { method: 'DELETE' }, true), onSuccess: refresh });
  return { add, update, remove };
}

/**
 * Adds an alert, or changes `editing` when given. `leading` is extra fields before the rule (the Alerts page puts its event picker there).
 * `onSubmit` says whether it saved, so a refused one keeps what was typed. A ticket type that is not one of `ticketTypes` counts as any,
 * except on an alert being edited, which keeps its own.
 */
export function AlertForm({ ticketTypes, startType = null, editing, disabled, saving, leading, onSubmit, onCancel }: { ticketTypes: string[]; /** The type a new alert starts on. */ startType?: string | null; editing: AlertRule | null; disabled: boolean; saving: boolean; leading?: ReactNode; onSubmit: (rule: AlertRule) => Promise<boolean>; onCancel?: () => void }) {
  const [side, setSide] = useState<AlertSide>(editing?.side ?? 'ask');
  const [direction, setDirection] = useState<AlertDirection>(editing?.direction ?? 'below');
  const [chosenType, setTicketType] = useState(editing ? editing.ticketType ?? ANY : null);
  const [price, setPrice] = useState(editing ? (editing.priceCents / 100).toFixed(2) : '');
  const [invalid, setInvalid] = useState(false);
  const types = editing?.ticketType && !ticketTypes.includes(editing.ticketType) ? [editing.ticketType, ...ticketTypes] : ticketTypes;
  const picked = chosenType ?? startType ?? ANY;
  const ticketType = types.includes(picked) ? picked : ANY;
  const submit = async () => {
    const priceCents = parseDollars(price);
    setInvalid(priceCents === null);
    if (priceCents === null) return;
    if (await onSubmit({ side, direction, priceCents, ticketType: ticketType === ANY ? null : ticketType }) && !editing) setPrice('');
  };
  return <form className="flex flex-col gap-3" onSubmit={(submitEvent) => { submitEvent.preventDefault(); void submit(); }}>
    <FieldGroup className="flex-row flex-wrap items-end gap-3">
      {leading}
      <Field className="w-auto">
        <FieldLabel id="alert-side">Watch</FieldLabel>
        <Segmented labelledBy="alert-side" value={side} onChange={setSide} options={[{ value: 'ask', label: 'Best ask' }, { value: 'bid', label: 'Best bid' }]} />
      </Field>
      <Field className="w-auto">
        <FieldLabel id="alert-direction">When it is</FieldLabel>
        <Segmented labelledBy="alert-direction" value={direction} onChange={setDirection} options={[{ value: 'below', label: 'At or below' }, { value: 'above', label: 'At or above' }]} />
      </Field>
      <Field className="w-auto" data-invalid={invalid || undefined}>
        <FieldLabel htmlFor="alert-price">Amount</FieldLabel>
        <InputGroup className="w-32">
          <InputGroupAddon>$</InputGroupAddon>
          <InputGroupInput id="alert-price" name="price" autoFocus={!!editing} inputMode="decimal" autoComplete="off" placeholder="0.00" value={price} aria-invalid={invalid || undefined} aria-describedby={invalid ? 'alert-price-error' : undefined} onChange={(change) => { setPrice(change.target.value); setInvalid(false); }} />
        </InputGroup>
      </Field>
      <Field className="w-auto">
        <FieldLabel htmlFor="alert-ticket-type">Ticket type</FieldLabel>
        <Select value={ticketType} onValueChange={(next) => { setTicketType(String(next)); }}>
          <SelectTrigger id="alert-ticket-type" className="max-w-full"><SelectValue>{ticketType === ANY ? 'Any ticket type' : ticketType}</SelectValue></SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>Any ticket type</SelectItem>
            {types.map((type) => <SelectItem key={type} value={type}>{type}</SelectItem>)}
          </SelectContent>
        </Select>
      </Field>
      <div className="flex gap-2">
        <Button type="submit" disabled={disabled || saving}>{saving && <Spinner data-icon="inline-start" />}{editing ? 'Save alert' : 'Add alert'}</Button>
        {onCancel && <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>Cancel</Button>}
      </div>
    </FieldGroup>
    {invalid && <div id="alert-price-error" role="alert" className="text-sm text-destructive">Enter an amount from $0.01 to {money(MAX_DOLLARS * 100)}.</div>}
  </form>;
}

/** Changing an alert happens in a dialog, on top of the page it was clicked on. */
export function EditAlertDialog({ eventId, eventTitle, ticketTypes, alert, onClose, returnFocus }: { eventId: string; eventTitle: string; ticketTypes: string[]; alert: Alert | null; onClose: () => void; /** Where focus goes afterwards, for an opener that is not a button. */ returnFocus?: () => HTMLElement | null }) {
  const { update } = useAlertMutations();
  const close = () => { update.reset(); onClose(); };
  return <Dialog open={!!alert} onOpenChange={(next) => { if (!next) close(); }}>
    <DialogContent className="sm:max-w-xl" finalFocus={returnFocus}>
      <DialogHeader><DialogTitle>Edit alert</DialogTitle><DialogDescription>{eventTitle}</DialogDescription></DialogHeader>
      {alert && <AlertForm key={alert.id} ticketTypes={ticketTypes} editing={alert} disabled={false} saving={update.isPending} onCancel={close}
        onSubmit={(rule) => update.mutateAsync({ eventId, id: alert.id, rule }).then(() => { close(); return true; }, () => false)} />}
      {update.isError && <div role="alert" className="text-sm text-destructive">{update.error.message}</div>}
    </DialogContent>
  </Dialog>;
}

/** The whole row opens the alert for editing. The text is its keyboard target, and the remove button sits outside it. */
const rowId = (id: string) => 'alert-row-' + id;

function AlertRow({ alert, removing, readOnly, onEdit, onRemove }: { alert: Alert; removing: boolean; readOnly: boolean; onEdit: () => void; onRemove: () => void }) {
  const shows = useShowsMark(alert.id);
  return <Item variant="outline" size="sm" {...shows} className={cn(!readOnly && 'cursor-pointer hover:bg-muted/50')} onClick={readOnly ? undefined : onEdit}>
    <ItemContent {...(!readOnly && { id: rowId(alert.id), role: 'button', tabIndex: 0, 'aria-label': 'Edit alert: ' + alertSentence(alert), 'aria-haspopup': 'dialog' as const, onKeyDown: (key: React.KeyboardEvent) => { if (key.key === 'Enter' || key.key === ' ') { key.preventDefault(); onEdit(); } } })}>
      <ItemTitle>{alertSentence(alert)}</ItemTitle>
      <ItemDescription>{alert.ticketType ?? 'Any ticket type'}</ItemDescription>
    </ItemContent>
    <ItemActions>
      <Badge variant={!readOnly && alert.matched ? 'secondary' : 'outline'}>{readOnly ? 'Ended' : alertStatus(alert)}</Badge>
      <Button variant="ghost" size="icon" aria-label={'Remove alert: ' + alertSentence(alert)} disabled={removing} onClick={(click) => { click.stopPropagation(); onRemove(); }}>{removing ? <Spinner /> : <Trash2 />}</Button>
    </ItemActions>
  </Item>;
}

/**
 * Email me when the best ask or bid reaches a price. Checked after every complete snapshot; one email each time the price gets there.
 * The form and the list sit in different places on the event page, so this gives both. The form adds; a listed alert opens in a dialog.
 */
export function useEventAlerts({ eventId, eventTitle, ticketTypes, startType, tracking, ended }: { eventId: string; eventTitle: string; ticketTypes: string[]; startType: string | null; tracking: boolean; ended: boolean }) {
  const query = useQuery(alertsQuery(eventId));
  const alerts = query.data ?? null;
  const { add, remove } = useAlertMutations();
  const [editingId, setEditingId] = useState<string | null>(null);
  const editing = alerts?.find((alert) => alert.id === editingId) ?? null;
  // Remembered past closing, when the dialog asks where to put focus.
  const edited = useRef('');
  const full = (alerts?.length ?? 0) >= MAX_ALERTS_PER_EVENT;
  const submit = (rule: AlertRule) => add.mutateAsync({ eventId, rule }).then(() => true, () => false);

  const form = <div className="flex flex-col gap-3">
    {!tracking ? <p className="text-sm text-muted-foreground">Track this event to set alerts.</p> : <>
      <AlertForm ticketTypes={ticketTypes} startType={startType} editing={null} disabled={full || !alerts} saving={add.isPending} onSubmit={submit} />
      {add.isError && <div role="alert" className="text-sm text-destructive">{add.error.message}</div>}
      <p className="text-sm text-muted-foreground">
        You get one email and notification when the price reaches your target. If it moves away and comes back, you get another.
        {full && ` You have ${MAX_ALERTS_PER_EVENT} alerts, the most for one event.`}
      </p>
    </>}
  </div>;

  const list = query.isError || (alerts && alerts.length > 0) ? <Card>
    <CardHeader><CardTitle>Your alerts</CardTitle>{ended && <CardDescription>This event has ended, so its alerts no longer run.</CardDescription>}</CardHeader>
    <CardContent className="flex flex-col gap-3">
      {query.isError && <div role="alert" className="text-sm text-destructive">Couldn’t load your alerts.</div>}
      {remove.isError && <div role="alert" className="text-sm text-destructive">{remove.error.message}</div>}
      {alerts && alerts.length > 0 && <ItemGroup className="gap-2">
        {alerts.map((alert) => <AlertRow key={alert.id} alert={alert} readOnly={ended || !tracking} removing={remove.isPending && remove.variables?.id === alert.id} onEdit={() => { edited.current = alert.id; setEditingId(alert.id); }} onRemove={() => { remove.mutate({ eventId, id: alert.id }); }} />)}
      </ItemGroup>}
    </CardContent>
  </Card> : null;

  // The ones that can still fire, for the chart.
  const waiting = tracking && !ended ? alerts ?? [] : [];

  return { form, waiting, list: <>{list}<EditAlertDialog eventId={eventId} eventTitle={eventTitle} ticketTypes={ticketTypes} alert={editing} onClose={() => { setEditingId(null); }} returnFocus={() => document.getElementById(rowId(edited.current))} /></> };
}
