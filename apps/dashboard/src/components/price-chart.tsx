import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import { type PricePoint } from '../lib/chart-math';
import { Skeleton } from '@/components/ui/skeleton';
import pluralize from 'pluralize';

export type { PricePoint };

const money = (cents: number) => '$' + (cents / 100).toFixed(2);
const config = { askCents: { label: 'Ask', color: 'var(--chart-1)' }, bidCents: { label: 'Bid', color: 'var(--chart-2)' } } satisfies ChartConfig;

/** The chart is `h-64`, so the loading and empty states are too: the card does not change height when the history arrives. */
export function PriceChart({ points, loading = false, onSelect }: { points: PricePoint[]; loading?: boolean; onSelect?: (id: string) => void }) {
  if (loading) return <Skeleton className="h-64 w-full" aria-label="Loading price history" />;
  if (!points.length) return <p className="flex h-64 items-center justify-center text-center text-sm text-muted-foreground">No snapshots with a bid or an ask to chart yet.</p>;
  const spanDays = (points[points.length - 1].at - points[0].at) / 86400e3;
  const fmtX = (t: number) => new Date(t).toLocaleString([], spanDays > 1 ? { month: 'short', day: 'numeric' } : { hour: 'numeric', minute: '2-digit' });
  const dot = (key: 'askCents' | 'bidCents', color: string) => (props: { cx?: number; cy?: number; index?: number; payload?: PricePoint }) =>
    props.cx === undefined || props.cy === undefined || props.payload?.[key] == null
      ? <g key={props.index} />
      : <circle key={props.index} cx={props.cx} cy={props.cy} r={3.5} strokeWidth={2} style={{ stroke: color, fill: props.payload.partial ? 'var(--background)' : color }} />;

  return <div className="space-y-3">
    <ChartContainer config={config} className="aspect-auto h-64 w-full" role="img" aria-label={'Best ask and best bid over time, ' + pluralize('snapshot', points.length, true)}>
      <AreaChart data={points} margin={{ left: 4, right: 12, top: 8 }} style={onSelect ? { cursor: 'pointer' } : undefined}
        onClick={(state) => { const point = points[Number(state?.activeTooltipIndex)]; if (point) onSelect?.(point.id); }}>
        <defs>{(['askCents', 'bidCents'] as const).map((key) => <linearGradient key={key} id={'fill-' + key} x1="0" y1="0" x2="0" y2="1">
          <stop offset="5%" stopColor={'var(--color-' + key + ')'} stopOpacity={0.35} /><stop offset="95%" stopColor={'var(--color-' + key + ')'} stopOpacity={0.03} />
        </linearGradient>)}</defs>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="at" type="number" scale="time" domain={['dataMin', 'dataMax']} tick={{ fill: 'var(--muted-foreground)' }} tickLine={false} axisLine={false} tickMargin={8} minTickGap={48} tickFormatter={fmtX} />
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
        <ChartLegend content={<ChartLegendContent />} />
      </AreaChart>
    </ChartContainer>
  </div>;
}
