import { useState } from 'react';
import pluralize from 'pluralize';
import { PriceLine } from '@/components/chat/price-line';
import { ListMore } from '@/components/list-more';
import { TextLink } from '@/components/text-link';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Item, ItemActions, ItemContent, ItemDescription, ItemFooter, ItemGroup, ItemTitle } from '@/components/ui/item';
import { alertSentence, alertStatus, money, type AlertDirection, type AlertSide } from '@/lib/alerts';
import type { NamedEvent } from '@/lib/event-links';
import { centsToGo } from '@/lib/price-series';
import { eventHref } from '@/lib/router';

/** An alert as the chat's tools return it, with money in dollars. The list for one event leaves `event` out. */
export type ChatAlert = {
  id: string; side: AlertSide; direction: AlertDirection; ticketType: string | null; priceUsd: number; matched: boolean;
  event?: { id: string; title: string; startsAt: string; ended: boolean };
};

const SHOWN = 4;

function AlertItem({ alert, eventId, title }: { alert: ChatAlert; eventId: string; title: string | null }) {
  const rule = { side: alert.side, direction: alert.direction, ticketType: alert.ticketType, priceCents: Math.round(alert.priceUsd * 100) };
  const ended = alert.event?.ended ?? false;
  return <Item variant="outline" size="sm">
    <ItemContent className="min-w-0">
      {title && <ItemTitle><TextLink variant="title" href={eventHref(eventId, undefined, alert.ticketType)}>{title}</TextLink></ItemTitle>}
      <ItemDescription className="line-clamp-none">{alertSentence(rule)} · {alert.ticketType ?? 'Any ticket type'}</ItemDescription>
    </ItemContent>
    <ItemActions><Badge variant={!ended && alert.matched ? 'secondary' : 'outline'}>{ended ? 'Ended' : alertStatus(alert)}</Badge></ItemActions>
    {!ended && <ItemFooter>
      <PriceLine eventId={eventId} ticketType={alert.ticketType} side={alert.side} targetCents={rule.priceCents} targetName="your alert" reach={alert.direction}
        note={(now) => { const gap = centsToGo(rule, now); return alert.matched || !gap ? null : money(gap) + ' to go'; }} />
    </ItemFooter>}
  </Item>;
}

/** The alerts a chat answer read, each with its price history and the amount it is waiting for. */
export function ChatAlerts({ alerts, eventId, events }: { alerts: ChatAlert[]; eventId?: string; events: NamedEvent[] }) {
  const [all, setAll] = useState(false);
  if (!alerts.length) return null;
  const scoped = eventId ? events.find((event) => event.href === eventHref(eventId))?.title ?? 'This event' : null;
  // Live events first, soonest first: an alert on an ended event can no longer fire.
  const sorted = [...alerts].sort((a, b) => Number(a.event?.ended ?? false) - Number(b.event?.ended ?? false) || (a.event?.startsAt ?? '').localeCompare(b.event?.startsAt ?? ''));
  const reached = alerts.filter((alert) => alert.matched && !alert.event?.ended).length;
  const waiting = alerts.filter((alert) => !alert.matched && !alert.event?.ended).length;
  return <Card size="sm" className="w-full">
    <CardHeader>
      <CardTitle><TextLink variant="title" href="/alerts">Alerts</TextLink></CardTitle>
      <CardDescription>{[pluralize('alert', alerts.length, true), waiting && waiting + ' waiting', reached && reached + ' reached'].filter(Boolean).join(' · ')}</CardDescription>
    </CardHeader>
    <CardContent className="flex flex-col gap-3">
      <ItemGroup className="gap-2">
        {(all ? sorted : sorted.slice(0, SHOWN)).map((alert) => {
          const id = alert.event?.id ?? eventId;
          return id ? <AlertItem key={alert.id} alert={alert} eventId={id} title={alert.event?.title ?? scoped} /> : null;
        })}
      </ItemGroup>
      {sorted.length > SHOWN && <ListMore count={all ? 'fewer' : sorted.length - SHOWN} onClick={() => { setAll(!all); }} />}
    </CardContent>
  </Card>;
}
