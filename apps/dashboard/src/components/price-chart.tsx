import { Area, AreaChart, CartesianGrid, usePlotArea, useXAxisScale, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import { snapshotTicks, type PricePoint } from '../lib/chart-math';
import { Skeleton } from '@/components/ui/skeleton';
import pluralize from 'pluralize';
import { PriceMarks } from '@/components/price-marks';
import type { PriceMark } from '@/lib/price-marks';
import { EmptyState } from '@/components/empty-state';

export type { PricePoint };

const money = (cents: number) => '$' + (cents / 100).toFixed(2);
const config = { askCents: { label: 'Ask', color: 'var(--chart-1)' }, bidCents: { label: 'Bid', color: 'var(--chart-2)' } } satisfies ChartConfig;

/** One short mark for each snapshot, between the plot and the dates. */
function SnapshotTicks({ times }: { times: number[] }) {
  const area = usePlotArea(), scale = useXAxisScale();
  if (!area || !scale) return null;
  const top = area.y + area.height + 2;
  return <g aria-hidden="true" data-slot="snapshot-ticks" stroke="var(--muted-foreground)" strokeOpacity={0.6}>
    {times.map((time) => {
      // Before the chart has its size the axis answers NaN, which an SVG line refuses.
      const x = Number(scale(time));
      return Number.isFinite(x) ? <line key={time} x1={x} x2={x} y1={top} y2={top + 6} /> : null;
    })}
  </g>;
}

/** The chart is `h-64`, so the loading and empty states are too: the card does not change height when the history arrives. */
export function PriceChart({ points, loading = false, onSelect, marks = [] }: { points: PricePoint[]; loading?: boolean; onSelect?: (id: string) => void; /** Your own prices, drawn faintly across the chart. */ marks?: PriceMark[] }) {
  if (loading) return <Skeleton className="h-64 w-full" aria-label="Loading price history" />;
  if (!points.length) return <EmptyState kind="nothing-yet" className="h-64 flex-none p-0" description="No snapshots with a bid or an ask to chart yet." />;
  const spanDays = (points[points.length - 1].at - points[0].at) / 86400e3;
  const fmtX = (t: number) => new Date(t).toLocaleString([], spanDays > 1 ? { month: 'short', day: 'numeric' } : { hour: 'numeric', minute: '2-digit' });
  const ticks = snapshotTicks(points.map((point) => point.at));
  // The ticks under the chart say when Tape looked, so the lines carry no dots. A hollow point still marks a partial
  // snapshot, and a series with a single price has no line to show it.
  const alone = (key: 'askCents' | 'bidCents') => points.filter((point) => point[key] != null).length === 1;
  const dot = (key: 'askCents' | 'bidCents', color: string) => (props: { cx?: number; cy?: number; index?: number; payload?: PricePoint }) =>
    props.cx === undefined || props.cy === undefined || props.payload?.[key] == null || (!props.payload.partial && !alone(key))
      ? <g key={props.index} />
      : <circle key={props.index} cx={props.cx} cy={props.cy} r={3.5} strokeWidth={2} style={{ stroke: color, fill: props.payload.partial ? 'var(--background)' : color }} />;

  return <div className="space-y-3">
    <ChartContainer config={config} className="aspect-auto h-64 w-full" role="img" aria-label={'Best ask and best bid over time, ' + pluralize('snapshot', points.length, true) + marks.map((mark) => mark.onPoint ? '' : ', ' + mark.name).join('')}>
      <AreaChart data={points} margin={{ left: 4, right: 12, top: 8 }} style={onSelect ? { cursor: 'pointer' } : undefined}
        onClick={(state) => { const point = points[Number(state?.activeTooltipIndex)]; if (point) onSelect?.(point.id); }}>
        <defs>{(['askCents', 'bidCents'] as const).map((key) => <linearGradient key={key} id={'fill-' + key} x1="0" y1="0" x2="0" y2="1">
          <stop offset="5%" stopColor={'var(--color-' + key + ')'} stopOpacity={0.35} /><stop offset="95%" stopColor={'var(--color-' + key + ')'} stopOpacity={0.03} />
        </linearGradient>)}</defs>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="at" type="number" scale="time" domain={['dataMin', 'dataMax']} tick={{ fill: 'var(--muted-foreground)' }} tickLine={false} axisLine={false} tickMargin={14} minTickGap={48} tickFormatter={fmtX} />
        <SnapshotTicks times={ticks} />
        <YAxis width={56} tick={{ fill: 'var(--muted-foreground)' }} tickLine={false} axisLine={false} tickMargin={4} domain={['auto', 'auto']} tickFormatter={(value: number) => '$' + Math.round(value / 100).toLocaleString()} />
        <ChartTooltip cursor={false} content={<ChartTooltipContent
          indicator="dot"
          labelFormatter={(_, items) => {
            const point = items?.[0]?.payload as PricePoint | undefined;
            if (!point) return '';
            return <><span>{new Date(point.at).toLocaleString()}</span>{point.partial && <span className="block font-normal text-amber-600 dark:text-amber-400">Partial snapshot</span>}</>;
          }}
          formatter={(value, name) => <div className="flex w-full items-center justify-between gap-4"><span className="text-muted-foreground">{config[name as keyof typeof config]?.label}</span><span className="font-medium tabular-nums">{money(Number(value))}</span></div>}
        />} />
        <Area dataKey="bidCents" type="monotone" connectNulls fill="url(#fill-bidCents)" stroke="var(--color-bidCents)" strokeWidth={2} dot={dot('bidCents', 'var(--color-bidCents)')} activeDot={{ r: 5 }} />
        <Area dataKey="askCents" type="monotone" connectNulls fill="url(#fill-askCents)" stroke="var(--color-askCents)" strokeWidth={2} dot={dot('askCents', 'var(--color-askCents)')} activeDot={{ r: 5 }} />
        <PriceMarks marks={marks} />
        <ChartLegend content={<ChartLegendContent />} />
      </AreaChart>
    </ChartContainer>
  </div>;
}
