import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle, Trash2 } from 'lucide-react';
import { Segmented } from '@/components/segmented';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '@/components/ui/item';
import { cn } from '@/lib/utils';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { alertSentence, alertStatus, MAX_ALERTS_PER_EVENT, MAX_DOLLARS, money, parseDollars, type Alert, type AlertDirection, type AlertRule, type AlertSide } from '@/lib/alerts';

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
    {editing && !leading && <div className="text-sm font-medium">Edit alert</div>}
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
        <Button type="submit" disabled={disabled || saving}>{saving && <LoaderCircle data-icon="inline-start" className="animate-spin" />}{editing ? 'Save alert' : 'Add alert'}</Button>
        {onCancel && <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>Cancel</Button>}
      </div>
    </FieldGroup>
    {invalid && <div id="alert-price-error" role="alert" className="text-sm text-destructive">Enter an amount from $0.01 to {money(MAX_DOLLARS * 100)}.</div>}
  </form>;
}

/** The whole row opens the alert for editing. The text is its keyboard target, and the remove button sits outside it. */
const rowId = (id: string) => 'alert-row-' + id;

function AlertRow({ alert, editing, removing, readOnly, onEdit, onRemove }: { alert: Alert; editing: boolean; removing: boolean; readOnly: boolean; onEdit: () => void; onRemove: () => void }) {
  return <Item variant="outline" size="sm" className={cn(!readOnly && 'cursor-pointer hover:bg-muted/50', editing && 'border-ring bg-muted/50')} onClick={readOnly ? undefined : onEdit}>
    <ItemContent {...(!readOnly && { id: rowId(alert.id), role: 'button', tabIndex: 0, 'aria-label': 'Edit alert: ' + alertSentence(alert), 'aria-pressed': editing, onKeyDown: (key: React.KeyboardEvent) => { if (key.key === 'Enter' || key.key === ' ') { key.preventDefault(); onEdit(); } } })}>
      <ItemTitle>{alertSentence(alert)}</ItemTitle>
      <ItemDescription>{alert.ticketType ?? 'Any ticket type'}</ItemDescription>
    </ItemContent>
    <ItemActions>
      <Badge variant={!readOnly && alert.matched ? 'secondary' : 'outline'}>{readOnly ? 'Ended' : alertStatus(alert)}</Badge>
      <Button variant="ghost" size="icon" aria-label={'Remove alert: ' + alertSentence(alert)} disabled={removing} onClick={(click) => { click.stopPropagation(); onRemove(); }}>{removing ? <LoaderCircle className="animate-spin" /> : <Trash2 />}</Button>
    </ItemActions>
  </Item>;
}

/**
 * Email me when the best ask or bid reaches a price. Checked after every complete snapshot; one email each time the price gets there.
 * The form and the list sit in different places on the event page, so this gives both and keeps which alert is being edited.
 */
export function useEventAlerts({ eventId, ticketTypes, startType, tracking, ended, onEdit }: { eventId: string; ticketTypes: string[]; startType: string | null; tracking: boolean; ended: boolean; onEdit: () => void }) {
  const query = useQuery(alertsQuery(eventId));
  const alerts = query.data ?? null;
  const { add, update, remove } = useAlertMutations();
  const [editingId, setEditingId] = useState<string | null>(null);
  const editing = alerts?.find((alert) => alert.id === editingId) ?? null;
  const full = (alerts?.length ?? 0) >= MAX_ALERTS_PER_EVENT;
  const saving = editing ? update : add;
  const saveError = add.isError ? add.error.message : update.isError ? update.error.message : null;
  const startEditing = (id: string | null) => { add.reset(); update.reset(); remove.reset(); setEditingId(id); };
  const submit = (rule: AlertRule) => (editing ? update.mutateAsync({ eventId, id: editing.id, rule }) : add.mutateAsync({ eventId, rule })).then(() => { if (editing) setEditingId(null); return true; }, () => false);

  const form = <div className="flex flex-col gap-3">
    {!tracking ? <p className="text-sm text-muted-foreground">Track this event to set alerts.</p> : <>
      <AlertForm key={editing?.id ?? 'new'} ticketTypes={ticketTypes} startType={startType} editing={editing} disabled={(full && !editing) || !alerts} saving={saving.isPending} onSubmit={submit} onCancel={editing ? () => { startEditing(null); document.getElementById(rowId(editing.id))?.focus(); } : undefined} />
      {saveError && <div role="alert" className="text-sm text-destructive">{saveError}</div>}
      <p className="text-sm text-muted-foreground">
        You get one email and notification when the price reaches your target. If it moves away and comes back, you get another.
        {full && !editing && ` You have ${MAX_ALERTS_PER_EVENT} alerts, the most for one event.`}
      </p>
    </>}
  </div>;

  const list = query.isError || (alerts && alerts.length > 0) ? <Card>
    <CardHeader><CardTitle>Your alerts</CardTitle>{ended && <CardDescription>This event has ended, so its alerts no longer run.</CardDescription>}</CardHeader>
    <CardContent className="flex flex-col gap-3">
      {query.isError && <div role="alert" className="text-sm text-destructive">Couldn’t load your alerts.</div>}
      {remove.isError && <div role="alert" className="text-sm text-destructive">{remove.error.message}</div>}
      {alerts && alerts.length > 0 && <ItemGroup className="gap-2">
        {alerts.map((alert) => <AlertRow key={alert.id} alert={alert} editing={alert.id === editing?.id} readOnly={ended || !tracking} removing={remove.isPending && remove.variables?.id === alert.id} onEdit={() => { if (alert.id !== editingId) startEditing(alert.id); onEdit(); }} onRemove={() => { if (alert.id === editingId) setEditingId(null); remove.mutate({ eventId, id: alert.id }); }} />)}
      </ItemGroup>}
    </CardContent>
  </Card> : null;

  return { form, list, stopEditing: () => { if (editingId) startEditing(null); } };
}
