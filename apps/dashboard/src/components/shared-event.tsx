import { useQuery } from '@tanstack/react-query';
import { CalendarDays, ChartLine, LockIcon } from 'lucide-react';
import pluralize from 'pluralize';
import { Badge } from '@/components/ui/badge';
import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '@/components/ui/breadcrumb';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader, SidebarInset, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar';
import { Skeleton } from '@/components/ui/skeleton';
import { TapeLogo } from '@/components/tape-logo';
import { useExternalEffect } from '@/lib/effects';
import { joinHref } from '@/lib/router';
import { shapePath, SHAPE_VIEW } from '@/lib/shape-path';

/** Heights from 0 to 1 only, the ask and bid on one scale. */
type Shape = { ask: number[] | null; bid: number[] | null };
type Preview = { id: string; title: string; venue: string | null; city: string | null; startsAt: string; timeZone: string | null; trackerCount: number; bestAskCents: number | null; bestBidCents: number | null; asOf: string | null; ended: boolean; signupsOpen: boolean; shape: Shape | null; sharedBy?: { firstName: string } };

const money = (cents: number | null) => cents == null ? '—' : '$' + (cents / 100).toFixed(2);
const when = (value: string, timeZone: string | null) => new Date(value).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', ...(timeZone ? { timeZone } : {}) });
const trackedByText = (preview: Preview) => {
  if (!preview.sharedBy) return pluralize('person', preview.trackerCount, true);
  return preview.trackerCount > 1 ? `${preview.sharedBy.firstName} and ${pluralize('other', preview.trackerCount - 1, true)}` : preview.sharedBy.firstName;
};

/** The outline of the chart under the blur. With a shape from the preview it draws the event's real ask and bid, as heights only: no axes, numbers, dates or tooltip, and never a value. Without one it draws fixed decorative lines. */
function ChartOutline({ shape }: { shape: Shape | null }) {
  const ask = shape?.ask ? shapePath(shape.ask) : null, bid = shape?.bid ? shapePath(shape.bid) : null;
  const real = ask !== null || bid !== null;
  return <svg aria-hidden viewBox={`0 0 ${SHAPE_VIEW.width} ${SHAPE_VIEW.height}`} preserveAspectRatio="none" className="h-56 w-full">
    {[40, 90, 140].map((y) => <line key={y} x1="0" x2="600" y1={y} y2={y} className="stroke-border" />)}
    {real ? <>
      {ask && <path d={ask} fill="none" className="stroke-chart-1" strokeWidth="3" vectorEffect="non-scaling-stroke" />}
      {bid && <path d={bid} fill="none" className="stroke-chart-2" strokeWidth="3" vectorEffect="non-scaling-stroke" />}
    </> : <>
      <path d="M0 120 C60 110 90 70 150 80 S250 130 310 100 S420 40 480 60 S560 90 600 70" fill="none" className="stroke-chart-1" strokeWidth="3" />
      <path d="M0 160 C70 150 100 130 160 140 S260 165 320 140 S430 100 490 115 S570 135 600 120" fill="none" className="stroke-chart-2" strokeWidth="3" />
    </>}
  </svg>;
}

/** What a signed-out visitor sees at /e/:id: the app's own event page, with the real facts filled in and the rest blurred behind a sign-up card. */
export function SharedEventPage({ eventId, shareRef }: { eventId: string; shareRef?: string }) {
  const preview = useQuery({
    queryKey: ['shared-event', eventId, shareRef ?? ''],
    retry: false,
    queryFn: async (): Promise<Preview | null> => {
      const params = new URLSearchParams();
      if (shareRef !== undefined) params.set('ref', shareRef);
      const query = params.size ? '?' + params.toString() : '';
      const response = await fetch('/api/public/events/' + encodeURIComponent(eventId) + query);
      if (response.status === 404) return null;
      if (!response.ok) throw new Error('Preview failed');
      return await response.json() as Preview;
    }
  });
  const data = preview.data;
  const signIn = '/api/auth/signin?callbackUrl=' + encodeURIComponent(joinHref(eventId, shareRef));
  const cta = data?.signupsOpen === false ? 'Sign in to see more' : 'Sign up to see more';
  const title = preview.isPending ? 'Event' : data ? data.title : 'Event not found';
  useExternalEffect(() => { document.title = title + ' · Tape'; }, [title], 'set the browser tab title');
  return <SidebarProvider>
    <Sidebar variant="inset" collapsible="icon">
      <SidebarHeader>
        <SidebarMenu><SidebarMenuItem><SidebarMenuButton size="lg" tooltip="Tape home" render={<a href="/" aria-label="Tape home" />}><span className="flex size-8 shrink-0 items-center justify-center"><TapeLogo className="size-8! group-data-[collapsible=icon]:size-6!" /></span><span className="text-lg font-semibold tracking-tight">Tape</span></SidebarMenuButton></SidebarMenuItem></SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Market</SidebarGroupLabel>
          <SidebarGroupContent><SidebarMenu>
            <SidebarMenuItem><SidebarMenuButton tooltip="Overview" render={<a href={signIn} />}><ChartLine />Overview</SidebarMenuButton></SidebarMenuItem>
            <SidebarMenuItem><SidebarMenuButton tooltip="Events" isActive render={<a href={signIn} />}><CalendarDays />Events</SidebarMenuButton></SidebarMenuItem>
          </SidebarMenu></SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="gap-2 group-data-[collapsible=icon]:hidden">
        <p className="px-2 text-xs text-muted-foreground">Track CrowdVolt ticket prices with bid and ask history.</p>
        <Button render={<a href={signIn} />}>{data?.signupsOpen === false ? 'Sign in' : 'Sign up'}</Button>
      </SidebarFooter>
    </Sidebar>
    <SidebarInset className="min-w-0">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
        <SidebarTrigger className="-ml-1" />
        <Separator orientation="vertical" className="mr-1 data-vertical:h-4" />
        <Breadcrumb><BreadcrumbList>
          <BreadcrumbItem className="hidden sm:block">Events</BreadcrumbItem><BreadcrumbSeparator className="hidden sm:block" />
          <BreadcrumbItem><BreadcrumbPage>{title}</BreadcrumbPage></BreadcrumbItem>
        </BreadcrumbList></Breadcrumb>
        <Button size="sm" variant="outline" className="ml-auto" render={<a href={signIn} />}>{data?.signupsOpen === false ? 'Sign in' : 'Sign up'}</Button>
      </header>
      <main className="space-y-6 p-4 md:p-8">
        {preview.isPending && <div className="space-y-6" aria-busy><div><Skeleton className="h-8 w-64 max-w-full" /><Skeleton className="mt-2 h-5 w-48 max-w-full" /></div><div className="grid grid-cols-2 gap-3 lg:grid-cols-5">{[0, 1, 2, 3, 4].map((key) => <Skeleton key={key} className="h-20" />)}</div><Skeleton className="h-72" /></div>}
        {(preview.isError || data === null) && <Card className="mx-auto mt-10 max-w-md text-center"><CardHeader><CardTitle className="text-xl">{preview.isError ? 'Couldn’t load this event' : 'There is no event with this link'}</CardTitle><CardDescription>{preview.isError ? 'Check your connection and try again.' : 'It may have been mistyped, or the event is no longer on Tape.'}</CardDescription></CardHeader><CardContent><Button variant="outline" render={<a href="/" />}>Back to Tape</Button></CardContent></Card>}
        {data && <>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{data.title}</h1>
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground"><span>{[data.venue, data.city].filter(Boolean).join(', ')}{(data.venue || data.city) && ' · '}{when(data.startsAt, data.timeZone)}</span>{data.ended && <Badge variant="outline">Ended</Badge>}</p>
            <p className="mt-2 text-sm text-muted-foreground">Tracked by <span className="text-foreground tabular-nums">{trackedByText(data)}</span></p>
          </div>
          <div className="flex flex-col gap-6">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              <Card size="sm"><CardHeader><CardDescription>Best visible ask</CardDescription><CardTitle className="text-xl tabular-nums">{money(data.bestAskCents)}</CardTitle></CardHeader></Card>
              <Card size="sm"><CardHeader><CardDescription>Best visible bid</CardDescription><CardTitle className="text-xl tabular-nums">{money(data.bestBidCents)}</CardTitle></CardHeader></Card>
              {['Sellers', 'Buyers'].map((label) => <Card key={label} size="sm" aria-hidden className="select-none blur-sm"><CardHeader><CardDescription>{label}</CardDescription><CardTitle className="text-xl">$00.00</CardTitle></CardHeader></Card>)}
              <Card size="sm" className="col-span-2 lg:col-span-1"><CardHeader><CardDescription>Latest full snapshot</CardDescription><CardTitle className="text-base leading-7">{data.asOf ? new Date(data.asOf).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'No snapshot yet'}</CardTitle></CardHeader></Card>
            </div>
            <div className="relative">
              <div aria-hidden className="pointer-events-none flex select-none flex-col gap-6 blur-sm">
                <Card><CardHeader><CardTitle>Bid and ask over time</CardTitle><CardDescription>Select a point to open its snapshot.</CardDescription></CardHeader><CardContent><ChartOutline shape={data.shape} /></CardContent></Card>
                <Card className="max-md:hidden"><CardHeader><CardTitle>Order book</CardTitle><CardDescription>Every listing, by ticket type.</CardDescription></CardHeader><CardContent className="flex flex-col gap-3">{[0, 1, 2, 3].map((key) => <Skeleton key={key} className="h-8 w-full" />)}</CardContent></Card>
              </div>
              {/* Centered over the blurred area, and kept in view while the page scrolls. The order book stand-in is left out on a phone so the area is short and the card stays on the first screen. */}
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-4">
                <Card className="pointer-events-auto sticky top-24 h-fit w-full max-w-sm text-center shadow-lg">
                  <CardHeader>
                    <div className="mx-auto flex size-10 items-center justify-center rounded-full bg-muted"><LockIcon className="size-5" /></div>
                    <CardTitle className="text-lg">See the full price history</CardTitle>
                    <CardDescription>Bid and ask over time, every listing, and who else is tracking {data.title}.</CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-col gap-2">
                    <Button render={<a href={signIn} />}>{cta}</Button>
                    {data.signupsOpen === false && <p className="text-xs text-muted-foreground">Sign-up is invite only right now.</p>}
                  </CardContent>
                </Card>
              </div>
            </div>
          </div>
        </>}
      </main>
    </SidebarInset>
  </SidebarProvider>;
}
