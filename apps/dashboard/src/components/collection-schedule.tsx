import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { everyLabel } from '@/lib/cadence';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';

type Tier = { minutes: number; defaultMinutes: number; options: number[]; from: string | null; until: string; state: 'past' | 'current' | 'upcoming' };
type Schedule = { paused: boolean; tracking: boolean; mine: (number | null)[] | null; minutes: number | null; timeZone: string; nextRunAt: string | null; tiers: Tier[] };

// Runs are scheduled in the event's time zone (9 AM aligned), so show exact times there, not in the viewer's zone.
const when = (value: string, timeZone: string, zone = false) => new Date(value).toLocaleString([], { timeZone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', ...(zone ? { timeZoneName: 'short' as const } : {}) });
const base = (eventId: string) => '/api/events/' + encodeURIComponent(eventId) + '/schedule';

export function useSchedule(eventId: string, onChanged: () => void) {
  const queryClient = useQueryClient();
  const key = ['schedule', eventId];
  const query = useQuery({
    queryKey: key,
    queryFn: async () => {
      const response = await fetch(base(eventId));
      if (!response.ok) throw new Error('Request failed (' + response.status + ')');
      return ((await response.json()) as { schedule: Schedule }).schedule;
    }
  });
  const mutation = useMutation({
    mutationFn: async (patch: { paused: boolean } | { cadence: (number | null)[] }) => {
      const response = await fetch(base(eventId), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch), signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error('Request failed (' + response.status + ')');
      return ((await response.json()) as { schedule: Schedule }).schedule;
    },
    onSuccess: (schedule) => { queryClient.setQueryData(key, schedule); onChanged(); }
  });
  const error = mutation.isError ? 'Couldn’t save the schedule. Try again.' : query.isError ? 'Couldn’t load the schedule.' : null;
  return { schedule: query.data ?? null, saving: mutation.isPending, error, save: mutation.mutate };
}

export function PausedBadge() {
  return <Badge variant="outline" className="border-amber-500/60 text-amber-600 dark:text-amber-400">Paused</Badge>;
}

/** A side sheet. `collecting` is whether the collector is on; `running` is whether this event is being collected right now. */
export function CollectionSchedule({ eventId, collecting, running, canManage, onChanged, open, onOpenChange }: { eventId: string; collecting: boolean; running: boolean; canManage: boolean; onChanged: () => void; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { schedule, saving, error, save } = useSchedule(eventId, onChanged);
  const summary = !schedule ? <Skeleton className="h-5 w-64" />
    : schedule.minutes === null ? 'Collection has ended.'
    : schedule.paused ? 'Paused. Skipped until you resume.'
    : everyLabel(schedule.minutes) + (schedule.minutes >= 1440 ? ' (' + schedule.timeZone.replace(/_/g, ' ') + ' time)' : '') + (running ? '. ' : schedule.nextRunAt ? '. Next run ' + when(schedule.nextRunAt, schedule.timeZone, true) + '.' : '.');

  return <Sheet open={open} onOpenChange={onOpenChange}>
    <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-md">
      <SheetHeader>
        <SheetTitle className="flex items-center gap-2">Collection schedule {schedule?.paused && <PausedBadge />}</SheetTitle>
        <SheetDescription render={<div />}>{summary}{schedule && schedule.minutes !== null && !schedule.paused && running && <span className="inline-flex items-center gap-1.5 align-bottom"><LoaderCircle className="size-3.5 animate-spin" />Collecting now…</span>}{schedule && schedule.minutes !== null && !collecting && ' Collection is paused or off.'}</SheetDescription>
      </SheetHeader>
      <div className="flex flex-col gap-4 overflow-y-auto px-4 pb-4">
        {!schedule && !error && <div className="space-y-2" aria-hidden><Skeleton className="h-8 w-36" /><Skeleton className="h-24 w-full" /></div>}
        {schedule && schedule.minutes !== null && canManage && <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" size="sm" disabled={saving} onClick={() => void save({ paused: !schedule.paused })}>{schedule.paused ? 'Resume collecting' : 'Pause collecting'}</Button>
          {saving && <LoaderCircle className="size-4 animate-spin text-muted-foreground" aria-label="Saving" />}
        </div>}
        {error && <div role="alert" className="text-sm text-destructive">{error}</div>}
        {schedule && <ul className="divide-y rounded-lg border text-sm">
          {schedule.tiers.map((tier, index) => { const mine = schedule.mine?.[index] ?? tier.defaultMinutes; const adjustable = canManage && schedule.tracking && tier.state !== 'past'; return <li key={tier.defaultMinutes} className={cn('flex flex-wrap items-center justify-between gap-2 px-3 py-1.5', tier.state === 'past' && 'text-muted-foreground line-through', tier.state === 'current' && 'bg-muted/50 font-medium')}>
            <span className="flex items-center gap-2">
              {adjustable
                ? <Select value={String(mine)} disabled={saving} onValueChange={(next) => void save({ cadence: Array.from({ length: schedule.tiers.length }, (_, tierIndex) => tierIndex === index ? (Number(next) === tier.defaultMinutes ? null : Number(next)) : schedule.mine?.[tierIndex] ?? null) })}>
                  <SelectTrigger size="sm" aria-label={'Collection frequency, tier ' + (index + 1)}><SelectValue>{everyLabel(mine)}</SelectValue></SelectTrigger>
                  <SelectContent>{tier.options.map((minutes) => <SelectItem key={minutes} value={String(minutes)}>{everyLabel(minutes)}{minutes === tier.defaultMinutes ? ' (default)' : ''}</SelectItem>)}</SelectContent>
                </Select>
                : everyLabel(tier.minutes)}
              {tier.state === 'current' && <Badge variant="secondary">Now</Badge>}
              {adjustable && tier.minutes < mine && <span className="text-xs font-normal text-muted-foreground">Runs {everyLabel(tier.minutes).toLowerCase()} for someone else</span>}
            </span>
            <span className="text-muted-foreground">{tier.from ? <>{when(tier.from, schedule.timeZone)} to {when(tier.until, schedule.timeZone, true)}</> : <>Until {when(tier.until, schedule.timeZone, true)}</>}</span>
          </li>; })}
        </ul>}
      </div>
    </SheetContent>
  </Sheet>;
}
