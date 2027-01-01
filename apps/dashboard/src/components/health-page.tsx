import { useQuery } from '@tanstack/react-query';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { Alert, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '@/components/ui/item';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { getJson } from '@/lib/api';
import { failureReason, type CollectionHealth, type HealthState } from '../../../../packages/contracts/src/health.ts';

const STATE: Record<HealthState, { label: string; variant: 'secondary' | 'destructive' | 'outline' }> = {
  ok: { label: 'Working', variant: 'secondary' },
  behind: { label: 'Some events behind', variant: 'outline' },
  failing: { label: 'Mostly failing', variant: 'destructive' },
  stopped: { label: 'Stopped', variant: 'destructive' },
  paused: { label: 'Paused', variant: 'outline' }
};

const LOGS = 'https://dash.cloudflare.com/?to=/:account/workers-and-pages';
const when = (at: string | null) => at ? new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Never';
const every = (minutes: number) => minutes % 1440 === 0 ? `${minutes / 1440} d` : minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`;

/** One event with what is wrong with it. The whole row opens the event. */
function EventRow({ eventId, title, detail, at }: { eventId: string; title: string; detail: string; at: string }) {
  return <div role="listitem">
    <Item size="xs" className="rounded-none px-0" render={<a href={'/events/' + encodeURIComponent(eventId)} />}>
      <ItemContent className="min-w-0">
        <ItemTitle className="line-clamp-1">{title}</ItemTitle>
        <ItemDescription>{detail}</ItemDescription>
      </ItemContent>
      <ItemActions className="text-sm text-muted-foreground tabular-nums">{at}</ItemActions>
    </Item>
  </div>;
}

function Rows({ heading, none, loading, children }: { heading: string; none: string; loading: boolean; children: React.ReactNode[] }) {
  return <section className="flex flex-col gap-1">
    <h3 className="text-sm font-medium">{heading}</h3>
    {loading ? <div className="flex flex-col gap-2 py-2"><Skeleton className="h-9 w-full" /><Skeleton className="h-9 w-full" /></div>
      : children.length ? <ItemGroup className="gap-0 divide-y">{children}</ItemGroup>
      : <p className="py-2 text-sm text-muted-foreground">{none}</p>}
  </section>;
}

/** Whether price collection is working. `ready` is false until you are known to be an admin. */
export function HealthPage({ ready }: { ready: boolean }) {
  const query = useQuery({ queryKey: ['collection-health'], enabled: ready, queryFn: () => getJson<{ health: CollectionHealth }>('/api/coverage') });
  const health = query.data?.health;
  const waiting = !health && !query.isError;
  const state = health && STATE[health.state];
  const facts: Array<[string, string | undefined]> = [
    ['Tries in the last 2 hours', health && `${health.recent.succeeded} of ${health.recent.tries} stored`],
    ['Latest snapshot', health && when(health.lastSuccessAt)],
    ['Events behind', health && String(health.behind.length)]
  ];
  return <div className="flex flex-col gap-4">
    <div className="flex items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground">Emails you when most tries fail or none are made.</p>
      <Button variant="outline" size="sm" disabled={query.isFetching} onClick={() => void query.refetch()}>
        {query.isFetching ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />}Refresh
      </Button>
    </div>
    {query.isError && <Alert variant="destructive"><AlertTitle>Couldn’t load health. Try again.</AlertTitle></Alert>}
    <Card>
      <CardHeader>
        <CardTitle>Price collection</CardTitle>
        <CardDescription>Crashes are listed in Cloudflare’s logs, not here.</CardDescription>
        <CardAction>{state ? <Badge variant={state.variant}>{state.label}</Badge> : waiting && <Skeleton className="h-5 w-16" />}</CardAction>
      </CardHeader>
      <CardContent>
        <ItemGroup className="gap-0 divide-y">
          {facts.map(([label, value]) => <Item key={label} role="listitem" size="xs" className="rounded-none px-0">
            <ItemContent><ItemTitle className="font-normal text-muted-foreground">{label}</ItemTitle></ItemContent>
            <ItemActions className="h-5 tabular-nums">{waiting ? <Skeleton className="h-4 w-24" /> : value ?? '—'}</ItemActions>
          </Item>)}
        </ItemGroup>
      </CardContent>
      <CardFooter>
        <Button variant="outline" size="sm" nativeButton={false} render={<a href={LOGS} target="_blank" rel="noreferrer" />}>Open Cloudflare<ExternalLink data-icon="inline-end" /></Button>
      </CardFooter>
    </Card>
    <Card>
      <CardContent className="flex flex-col gap-6">
        <Rows heading="Behind schedule" none="No tracked event is behind." loading={waiting}>
          {(health?.behind ?? []).map((event) => <EventRow key={event.eventId} eventId={event.eventId} title={event.title} detail={`Collected every ${every(event.everyMinutes)}`} at={when(event.lastCollectedAt)} />)}
        </Rows>
        <Rows heading="Recent failed tries" none="No failed tries." loading={waiting}>
          {(health?.failures ?? []).map((failure) => <EventRow key={failure.eventId + failure.at} eventId={failure.eventId} title={failure.title} detail={failureReason(failure.reason)} at={when(failure.at)} />)}
        </Rows>
      </CardContent>
    </Card>
  </div>;
}
