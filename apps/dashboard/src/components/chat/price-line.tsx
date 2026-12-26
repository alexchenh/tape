import { useQuery } from '@tanstack/react-query';
import { Line, LineChart, ReferenceArea, ReferenceLine, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import { Skeleton } from '@/components/ui/skeleton';
import { money, type AlertDirection, type AlertSide } from '@/lib/alerts';
import { getJson } from '@/lib/api';
import { priceSeries, type HistorySnapshot } from '@/lib/price-series';

const COLOR = { ask: 'var(--chart-1)', bid: 'var(--chart-2)' } as const;

type Props = {
  eventId: string;
  /** Null watches the best price of any ticket type. */
  ticketType: string | null;
  side: AlertSide;
  /** The person's own price, drawn as a dashed line across the chart. */
  targetCents: number;
  /** What the dashed line is, such as "your alert". */
  targetName: string;
  /** The side of the line a price has to reach, shaded. Left out, nothing is shaded. */
  reach?: AlertDirection;
  /** What to say about where the latest price stands against it, or null for nothing. */
  note: (nowCents: number) => string | null;
};

/** One side's best price over time against the person's own price, small enough to sit in a row. */
export function PriceLine({ eventId, ticketType, side, targetCents, targetName, reach, note }: Props) {
  const history = useQuery({
    queryKey: ['event-history', eventId],
    queryFn: () => getJson<{ history: HistorySnapshot[] }>('/api/events/' + encodeURIComponent(eventId) + '/history'),
    staleTime: 60_000
  });
  if (history.isPending) return <Skeleton className="h-19 w-full" aria-hidden />;
  if (history.isError) return <p className="text-sm text-muted-foreground">Couldn’t load the price history.</p>;
  const points = priceSeries(history.data.history, ticketType, side);
  const now = points.at(-1)?.cents;
  if (now === undefined) return <p className="text-sm text-muted-foreground">{side === 'ask' ? 'No asks to chart yet.' : 'No bids to chart yet.'}</p>;
  const values = [...points.map((point) => point.cents), targetCents];
  const low = Math.min(...values), high = Math.max(...values);
  const pad = Math.max(100, Math.round((high - low) * 0.15));
  const config = { cents: { label: side === 'ask' ? 'Best ask' : 'Best bid', color: COLOR[side] } } satisfies ChartConfig;
  const said = note(now);
  return <div className="flex w-full flex-col gap-1">
    <div className="flex items-baseline justify-between gap-2 text-sm tabular-nums">
      <span><span className="text-muted-foreground">{config.cents.label} now </span><span className="font-medium">{money(now)}</span></span>
      {said && <span className="text-right text-muted-foreground">{said}</span>}
    </div>
    <ChartContainer config={config} className="aspect-auto h-12 w-full" role="img" aria-label={`${config.cents.label} over time, now ${money(now)}, against ${targetName} ${reach ? `of ${money(targetCents)} or ${reach}` : `at ${money(targetCents)}`}`}>
      <LineChart data={points} margin={{ top: 4, right: 4, bottom: 4, left: 4 }}>
        <XAxis dataKey="at" type="number" scale="time" domain={['dataMin', 'dataMax']} hide />
        <YAxis domain={[low - pad, high + pad]} hide />
        {reach && <ReferenceArea y1={reach === 'below' ? low - pad : targetCents} y2={reach === 'below' ? targetCents : high + pad} fill="var(--color-cents)" fillOpacity={0.14} stroke="none" />}
        <ReferenceLine y={targetCents} stroke="var(--muted-foreground)" strokeDasharray="4 4" />
        <ChartTooltip cursor={false} content={<ChartTooltipContent
          labelFormatter={(_, items) => { const at = (items?.[0]?.payload as { at?: number } | undefined)?.at; return at ? new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''; }}
          formatter={(value) => <div className="flex w-full items-center justify-between gap-4"><span className="text-muted-foreground">{config.cents.label}</span><span className="font-medium tabular-nums">{money(Number(value))}</span></div>}
        />} />
        <Line dataKey="cents" type="monotone" stroke="var(--color-cents)" strokeWidth={2} isAnimationActive={false}
          dot={(dot: { cx?: number; cy?: number; index?: number }) => dot.index === points.length - 1
            ? <circle key="now" cx={dot.cx} cy={dot.cy} r={3} style={{ fill: 'var(--color-cents)' }} />
            : <g key={dot.index} />} />
      </LineChart>
    </ChartContainer>
  </div>;
}
