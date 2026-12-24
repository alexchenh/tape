import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, FieldLabel } from '@/components/ui/field';
import { sendJson, type ChatAction, type ProposalPreview } from '@/lib/chat';
import { useExternalEffect } from '@/lib/effects';
import { actionOutcome, CHAT_COPY } from '@/private-slots';
import { cn } from '@/lib/utils';

type State = ChatAction['state'] | 'expired' | 'unknown';
const STATE: Record<State, { label: string; tone: string }> = {
  pending: { label: 'Waiting for you', tone: 'border-amber-500/40 bg-amber-500/10' },
  running: { label: 'Running', tone: 'border-amber-500/40 bg-amber-500/10' },
  done: { label: 'Done', tone: 'border-chart-3/40 bg-chart-3/10' },
  failed: { label: 'Failed', tone: 'border-destructive/40 bg-destructive/10' },
  rejected: { label: 'Rejected', tone: '' },
  expired: { label: 'Expired', tone: '' },
  unknown: { label: 'Unknown', tone: 'border-amber-500/60 text-amber-600 dark:text-amber-400' }
};

/** Changes that take something away get the destructive button. */
const TAKES_AWAY = /^(delete|remove|cancel|stop|archive)_/;
const TOTALS = new Set(['Most you pay', 'You receive', 'Least you receive']);

function failure(result: unknown) {
  const data = result as { message?: string; error?: string } | null;
  return data?.message ?? data?.error ?? 'It did not work.';
}

/** The change may or may not have happened: the call broke off, or the server failed after sending it on. */
const unclear = (result: unknown) => {
  const data = result as { error?: string; mayHaveRun?: boolean } | null;
  return data?.mayHaveRun === true || data?.error === 'unknown_outcome';
};

const day = (value: string) => new Date(value).toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

function Warning({ children }: { children: React.ReactNode }) {
  return <p className="flex items-start gap-2"><TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-amber-500" /><span>{children}</span></p>;
}

const clock = (value: string) => new Date(value).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** A card's lines, with the totals set apart on a money card. */
function Rows({ card }: { card: ProposalPreview }) {
  return <dl className="grid grid-cols-[auto_1fr] gap-y-1">
    {card.rows.map((row) => {
      const total = card.money && TOTALS.has(row.label);
      return <div key={row.label} className="contents">
        <dt className={cn('pr-4 text-muted-foreground', total && 'mt-1 border-t pt-2 text-foreground')}>{row.label}</dt>
        <dd className={cn('min-w-0 text-right font-medium wrap-break-word tabular-nums', total && 'mt-1 border-t pt-2 text-base font-semibold')}>{row.date ? day(row.value) : row.value}</dd>
      </div>;
    })}
  </dl>;
}

/** What something would cost or pay, when that was the question. It has nothing to press. */
export function PreviewCard({ preview }: { preview: ProposalPreview }) {
  return <Card size="sm" className="w-full max-w-md" role="group" aria-label={preview.title}>
    <CardHeader>
      <CardTitle>{preview.title}</CardTitle>
      <CardAction><Badge variant="outline">Nothing placed</Badge></CardAction>
    </CardHeader>
    <CardContent><Rows card={preview} /></CardContent>
  </Card>;
}

/** The confirmation for one proposed change. Confirming sends only the proposal's id. */
export function ActionCard({ id, action, preview, unattended }: { id: string; action: ChatAction | undefined; preview: ProposalPreview;
  /** It ran without a click, in full access. */
  unattended?: boolean }) {
  const client = useQueryClient();
  const [now, setNow] = useState(() => Date.now());
  const [acknowledged, setAcknowledged] = useState(false);
  const card = action?.preview ?? preview;
  const decide = useMutation({
    mutationFn: (decision: 'confirm' | 'reject') => sendJson<{ action: ChatAction }>('POST', '/api/chat/actions/' + encodeURIComponent(id), { decision, ...(acknowledged && { acknowledged }) }),
    // A build's own action outcome can replace "Done" and its toast.
    onSuccess: ({ action: decided }) => { if (decided.state === 'done' && !actionOutcome(decided.result)) toast.success('Done: ' + card.title.toLowerCase() + '.'); },
    // Whatever happened, read it back, and refresh the pages the change may show up on.
    onSettled: () => client.invalidateQueries()
  });
  // Only for the card. The server refuses a late confirmation whatever this says.
  const expiresAt = action?.state === 'pending' ? Date.parse(action.expiresAt) : null;
  useExternalEffect(() => {
    if (expiresAt === null) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, expiresAt - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [expiresAt], 'A timer: the card has to change when its time runs out, with nothing else happening.');
  const state: State = expiresAt !== null && expiresAt <= now ? 'expired'
    : action?.state === 'failed' && unclear(action.result) ? 'unknown' : action?.state ?? 'pending';
  // A build's own action outcome can report a custom state instead of "Done".
  const outcome = action?.state === 'done' ? actionOutcome(action.result) : null;
  // Nothing happened and nothing will, so it takes two lines instead of a whole card.
  const settled = state === 'rejected' || state === 'expired';
  const busy = decide.isPending || !action;

  return <Card size="sm" className="w-full max-w-md" role="group" aria-label={card.title}>
    <CardHeader>
      <CardTitle className={cn(settled && 'text-muted-foreground')}>{card.title}</CardTitle>
      {unattended && <CardDescription>Ran without a click, in full access</CardDescription>}
      {settled && <CardDescription>{card.rows.map((row) => row.value).join(' · ')}{state === 'expired' && '. Ask again for a fresh one.'}</CardDescription>}
      <CardAction>{outcome?.badge ?? <Badge variant="outline" className={STATE[state].tone}>{STATE[state].label}</Badge>}</CardAction>
    </CardHeader>
    {!settled && <CardContent className="space-y-3">
      <Rows card={card} />
      {card.money && state === 'pending' && <Warning>{card.warning ?? CHAT_COPY.moneyWarning}{action && ` Confirm before ${clock(action.expiresAt)}.`}</Warning>}
      {card.acknowledge && state === 'pending' && <Field orientation="horizontal">
        <Checkbox id={'acknowledge-' + id} name="acknowledged" checked={acknowledged} disabled={busy} onCheckedChange={(checked) => setAcknowledged(checked === true)} />
        <FieldLabel htmlFor={'acknowledge-' + id} className="cursor-pointer">{card.acknowledge}</FieldLabel>
      </Field>}
      {state === 'failed' && <p className="text-destructive">{failure(action?.result)}</p>}
      {state === 'unknown' && <Warning>{card.money ? CHAT_COPY.unknownMoneyOutcome : 'It may or may not have happened. Check before trying again.'}</Warning>}
      {outcome?.note && (outcome.unclear ? <Warning>{outcome.note}</Warning> : <p className="text-destructive">{outcome.note}</p>)}
      {decide.error && <p className="text-destructive" role="alert">{decide.error.message}</p>}
    </CardContent>}
    {state === 'pending' && <CardFooter className="justify-end gap-2">
      <Button variant="outline" disabled={busy} onClick={() => decide.mutate('reject')}>{decide.isPending && decide.variables === 'reject' ? 'Rejecting…' : 'Reject'}</Button>
      {/* Use the card's specific button label when supplied, so the action is unambiguous. */}
      <Button variant={action && TAKES_AWAY.test(action.tool) ? 'destructive' : 'default'} disabled={busy || (!!card.acknowledge && !acknowledged)} onClick={() => decide.mutate('confirm')}>
        {decide.isPending && decide.variables === 'confirm' ? 'Confirming…' : card.confirm ?? (card.money ? card.title : 'Confirm')}
      </Button>
    </CardFooter>}
  </Card>;
}
