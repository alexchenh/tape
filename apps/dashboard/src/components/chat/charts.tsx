import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts';
import { TextLink } from '@/components/text-link';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import { OrderBook, type QuoteRow } from '@/components/order-book';
import { PriceChart } from '@/components/price-chart';
import { eventHref } from '@/lib/router';

export type PriceChartData = { kind: 'price'; eventId: string; title: string; ticketType: string; points: Array<{ t: string; ask: number | null; bid: number | null; partial?: boolean }> };
export type DataChartData = { kind: 'data'; title: string; type: 'bar' | 'line' | 'area'; unit?: 'usd' | 'count' | 'percent'; labels: string[]; series: Array<{ name: string; values: Array<number | null> }> };

/** The same chart as the event page, drawn from the numbers the server read. */
export function ChatPriceChart({ chart }: { chart: PriceChartData }) {
  const cents = (value: number | null) => value === null ? null : Math.round(value * 100);
  const points = chart.points.map((point) => ({ id: point.t, at: Date.parse(point.t), askCents: cents(point.ask), bidCents: cents(point.bid), partial: point.partial ?? false }));
  return <Card size="sm" className="w-full">
    <CardHeader>
      <CardTitle><TextLink variant="title" href={eventHref(chart.eventId, undefined, chart.ticketType)}>{chart.title}</TextLink></CardTitle>
      <CardDescription>{chart.ticketType} best ask and best bid</CardDescription>
    </CardHeader>
    <CardContent><PriceChart points={points} /></CardContent>
  </Card>;
}

export type OrderBookData = { eventId: string; eventTitle: string; ticketType: string; observedAt: string; status: string; rows: QuoteRow[] };

/** The same two lists as the event page, drawn from the rows the server read. */
export function ChatOrderBook({ book }: { book: OrderBookData }) {
  const at = new Date(book.observedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return <Card size="sm" className="w-full">
    <CardHeader>
      <CardTitle><TextLink variant="title" href={eventHref(book.eventId, undefined, book.ticketType)}>{book.eventTitle}</TextLink></CardTitle>
      <CardDescription>{book.ticketType} order book, {at}{book.status === 'partial' && ' (partial)'}</CardDescription>
    </CardHeader>
    <CardContent><OrderBook rows={book.rows} ticketType={book.ticketType} loading={false} /></CardContent>
  </Card>;
}

const COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)'];
/** Recharts 3.8 draws tick labels outside the element ChartContainer colors, so they are colored here. */
const TICK = { fill: 'var(--muted-foreground)' };

export function ChatDataChart({ chart }: { chart: DataChartData }) {
  const config = Object.fromEntries(chart.series.map((series, index) => ['s' + index, { label: series.name, color: COLORS[index] }])) satisfies ChartConfig;
  const data = chart.labels.map((label, row) => ({ label, ...Object.fromEntries(chart.series.map((series, index) => ['s' + index, series.values[row]])) }));
  const format = (value: number) => chart.unit === 'usd' ? '$' + value.toLocaleString() : chart.unit === 'percent' ? value + '%' : value.toLocaleString();
  const tooltip = <ChartTooltip content={<ChartTooltipContent formatter={(value, name) => <>
    <span className="text-muted-foreground">{config[String(name)]?.label}</span>
    <span className="ml-auto pl-3 font-medium tabular-nums">{format(Number(value))}</span>
  </>} />} />;
  const legend = chart.series.length > 1 && <ChartLegend content={<ChartLegendContent />} />;
  const axes = <>
    <CartesianGrid vertical={false} />
    <XAxis dataKey="label" tick={TICK} tickLine={false} axisLine={false} tickMargin={8} minTickGap={16} />
    <YAxis width={56} tick={TICK} tickLine={false} axisLine={false} tickFormatter={format} />
    {tooltip}
    {legend}
  </>;
  const keys = chart.series.map((_, index) => 's' + index);
  return <Card size="sm" className="w-full">
    <CardHeader><CardTitle>{chart.title}</CardTitle></CardHeader>
    <CardContent>
      {/* Bars run sideways, so each long name has its own line and none is dropped on a narrow screen. */}
      <ChartContainer config={config} className="aspect-auto h-64 w-full" style={chart.type === 'bar' ? { height: Math.max(160, chart.labels.length * (24 + chart.series.length * 20) + 56) } : undefined} role="img" aria-label={chart.title}>
        {chart.type === 'bar' ? <BarChart data={data} layout="vertical">
          <CartesianGrid horizontal={false} />
          <YAxis dataKey="label" type="category" width={112} tick={TICK} tickLine={false} axisLine={false} />
          <XAxis type="number" tick={TICK} tickLine={false} axisLine={false} tickMargin={8} tickFormatter={format} />
          {tooltip}{legend}
          {keys.map((key) => <Bar key={key} dataKey={key} fill={`var(--color-${key})`} radius={4} />)}
        </BarChart>
          : chart.type === 'line' ? <LineChart data={data}>{axes}{keys.map((key) => <Line key={key} dataKey={key} stroke={`var(--color-${key})`} strokeWidth={2} />)}</LineChart>
            : <AreaChart data={data}>{axes}{keys.map((key) => <Area key={key} dataKey={key} stroke={`var(--color-${key})`} fill={`var(--color-${key})`} fillOpacity={0.2} strokeWidth={2} />)}</AreaChart>}
      </ChartContainer>
    </CardContent>
  </Card>;
}
