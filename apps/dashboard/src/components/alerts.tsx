import { useState } from 'react';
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

type Side = 'ask' | 'bid';
type Direction = 'below' | 'above';
type Alert = { id: string; side: Side; ticketType: string | null; direction: Direction; priceCents: number; matched: boolean; lastSentAt: string | null };
type Rule = Pick<Alert, 'side' | 'ticketType' | 'direction' | 'priceCents'>;

/** The most alerts one person can have on one event. Keep in step with MAX_ALERTS_PER_EVENT in the worker. */
const MAX_ALERTS = 10;
const MAX_DOLLARS = 100_000;
const ANY = '__any__';

const money = (cents: number) => '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const base = (eventId: string) => '/api/events/' + encodeURIComponent(eventId) + '/alerts';
const sentence = (alert: Rule) => `Best ${alert.side} ${alert.direction === 'below' ? 'at or below' : 'at or above'} ${money(alert.priceCents)}`;

const MESSAGES: Record<string, string> = {
  too_many_alerts: `You can have ${MAX_ALERTS} alerts on an event. Remove one to add another.`,
  duplicate_alert: 'You already have that alert.',
  not_tracking: 'Track the event to set alerts.',
  impersonating: 'You can’t change alerts while viewing as someone else.'
};

async function failure(response: Response) {
  const body = await response.json().catch(() => null) as { error?: string } | null;
  return new Error(MESSAGES[body?.error ?? ''] ?? 'Request failed (' + response.status + ')');
}

/** Dollars typed by a person to whole cents, or null when it is not a price between a cent and the cap. */
function parseDollars(text: string): number | null {
  const cleaned = text.trim().replace(/^\$/, '').replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const cents = Math.round(Number(cleaned) * 100);
  return cents >= 1 && cents <= MAX_DOLLARS * 100 ? cents : null;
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

function useAlerts(eventId: string) {
  const queryClient = useQueryClient();
  const query = useQuery(alertsQuery(eventId));
  const key = alertsQuery(eventId).queryKey;
  const add = useMutation({
    mutationFn: async (rule: Rule) => {
      const response = await fetch(base(eventId), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(rule), signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw await failure(response);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key })
  });
  const update = useMutation({
    mutationFn: async ({ id, rule }: { id: string; rule: Rule }) => {
      const response = await fetch(base(eventId) + '/' + encodeURIComponent(id), { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(rule), signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw await failure(response);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key })
  });
  const remove = useMutation({
    mutationFn: async (id: string) => {
      const response = await fetch(base(eventId) + '/' + encodeURIComponent(id), { method: 'DELETE', signal: AbortSignal.timeout(15000) });
      if (!response.ok && response.status !== 404) throw await failure(response);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key })
  });
  return { alerts: query.data ?? null, loadFailed: query.isError, add, update, remove };
}

/** Adds an alert, or changes `editing` when given. `onSubmit` says whether it saved, so a refused one keeps what was typed. */
function AlertForm({ ticketTypes, editing, disabled, saving, onSubmit, onCancel }: { ticketTypes: string[]; editing: Alert | null; disabled: boolean; saving: boolean; onSubmit: (rule: Rule) => Promise<boolean>; onCancel: () => void }) {
  const [side, setSide] = useState<Side>(editing?.side ?? 'ask');
  const [direction, setDirection] = useState<Direction>(editing?.direction ?? 'below');
  const [ticketType, setTicketType] = useState(editing?.ticketType ?? ANY);
  const [price, setPrice] = useState(editing ? (editing.priceCents / 100).toFixed(2) : '');
  const [invalid, setInvalid] = useState(false);
  const types = ticketType === ANY || ticketTypes.includes(ticketType) ? ticketTypes : [ticketType, ...ticketTypes];
  const submit = async () => {
    const priceCents = parseDollars(price);
    setInvalid(priceCents === null);
    if (priceCents === null) return;
    if (await onSubmit({ side, direction, priceCents, ticketType: ticketType === ANY ? null : ticketType }) && !editing) setPrice('');
  };
  return <form className="flex flex-col gap-3" onSubmit={(submitEvent) => { submitEvent.preventDefault(); void submit(); }}>
    {editing && <div className="text-sm font-medium">Edit alert</div>}
    <FieldGroup className="flex-row flex-wrap items-end gap-3">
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
          <InputGroupInput id="alert-price" inputMode="decimal" autoComplete="off" placeholder="0.00" value={price} aria-invalid={invalid || undefined} aria-describedby={invalid ? 'alert-price-error' : undefined} onChange={(change) => { setPrice(change.target.value); setInvalid(false); }} />
        </InputGroup>
      </Field>
      <Field className="w-auto">
        <FieldLabel htmlFor="alert-ticket-type">Ticket type</FieldLabel>
        <Select value={ticketType} onValueChange={(next) => { setTicketType(String(next)); }}>
          <SelectTrigger id="alert-ticket-type" className="max-w-full min-w-44"><SelectValue>{ticketType === ANY ? 'Any ticket type' : ticketType}</SelectValue></SelectTrigger>
          <SelectContent className="w-auto min-w-(--anchor-width)">
            <SelectItem value={ANY}>Any ticket type</SelectItem>
            {types.map((type) => <SelectItem key={type} value={type}>{type}</SelectItem>)}
          </SelectContent>
        </Select>
      </Field>
      <div className="flex gap-2">
        <Button type="submit" disabled={disabled || saving}>{saving && <LoaderCircle data-icon="inline-start" className="animate-spin" />}{editing ? 'Save alert' : 'Add alert'}</Button>
        {editing && <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>Cancel</Button>}
      </div>
    </FieldGroup>
    {invalid && <div id="alert-price-error" role="alert" className="text-sm text-destructive">Enter an amount from $0.01 to {money(MAX_DOLLARS * 100)}.</div>}
  </form>;
}

/** The whole row opens the alert for editing. The text is its keyboard target, and the remove button sits outside it. */
function AlertRow({ alert, editing, removing, onEdit, onRemove }: { alert: Alert; editing: boolean; removing: boolean; onEdit: () => void; onRemove: () => void }) {
  return <Item variant="outline" size="sm" className={cn('cursor-pointer hover:bg-muted/50', editing && 'border-ring bg-muted/50')} onClick={onEdit}>
    <ItemContent role="button" tabIndex={0} aria-label={'Edit alert: ' + sentence(alert)} aria-pressed={editing} onKeyDown={(key) => { if (key.key === 'Enter' || key.key === ' ') { key.preventDefault(); onEdit(); } }}>
      <ItemTitle>{sentence(alert)}</ItemTitle>
      <ItemDescription>{alert.ticketType ?? 'Any ticket type'}</ItemDescription>
    </ItemContent>
    <ItemActions>
      <Badge variant={alert.matched ? 'secondary' : 'outline'}>{alert.matched ? 'Reached' : 'Waiting'}</Badge>
      <Button variant="ghost" size="icon" aria-label={'Remove alert: ' + sentence(alert)} disabled={removing} onClick={(click) => { click.stopPropagation(); onRemove(); }}>{removing ? <LoaderCircle className="animate-spin" /> : <Trash2 />}</Button>
    </ItemActions>
  </Item>;
}

/** Email me when the best ask or bid reaches a price. Checked after every complete snapshot; one email each time the price gets there. */
export function EventAlerts({ eventId, ticketTypes, tracking }: { eventId: string; ticketTypes: string[]; tracking: boolean }) {
  const { alerts, loadFailed, add, update, remove } = useAlerts(eventId);
  const [editingId, setEditingId] = useState<string | null>(null);
  const editing = alerts?.find((alert) => alert.id === editingId) ?? null;
  const full = (alerts?.length ?? 0) >= MAX_ALERTS;
  const saving = editing ? update : add;
  const error = add.isError ? add.error.message : update.isError ? update.error.message : remove.isError ? remove.error.message : null;
  const startEditing = (id: string | null) => { add.reset(); update.reset(); remove.reset(); setEditingId(id); };
  const submit = (rule: Rule) => (editing ? update.mutateAsync({ id: editing.id, rule }) : add.mutateAsync(rule)).then(() => { if (editing) setEditingId(null); return true; }, () => false);

  return <Card>
    <CardHeader><CardTitle>Alerts</CardTitle><CardDescription>Get an email and notification when the best bid or ask reaches your price.</CardDescription></CardHeader>
    <CardContent className="flex flex-col gap-4">
      {loadFailed && <div role="alert" className="text-sm text-destructive">Couldn’t load your alerts.</div>}
      {!tracking && <p className="text-sm text-muted-foreground">Track this event to set alerts.</p>}
      {tracking && <>
        <AlertForm key={editing?.id ?? 'new'} ticketTypes={ticketTypes} editing={editing} disabled={(full && !editing) || !alerts} saving={saving.isPending} onSubmit={submit} onCancel={() => { startEditing(null); }} />
        {error && <div role="alert" className="text-sm text-destructive">{error}</div>}
        <p className="text-sm text-muted-foreground">
          You get one email and notification when the price reaches your target. If it moves away and comes back, you get another.
          {full && !editing && ` You have ${MAX_ALERTS} alerts, the most for one event.`}
        </p>
      </>}
      {alerts && alerts.length > 0 && <ItemGroup className="gap-2">
        {alerts.map((alert) => <AlertRow key={alert.id} alert={alert} editing={alert.id === editing?.id} removing={remove.isPending && remove.variables === alert.id} onEdit={() => { if (alert.id !== editingId) startEditing(alert.id); }} onRemove={() => { if (alert.id === editingId) setEditingId(null); remove.mutate(alert.id); }} />)}
      </ItemGroup>}
    </CardContent>
  </Card>;
}
