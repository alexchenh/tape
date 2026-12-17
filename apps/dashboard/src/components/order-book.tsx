import { useMemo, useState } from 'react';
import pluralize from 'pluralize';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export type QuoteRow = { side: 'ask' | 'bid'; rank: number; ticketType: string; priceCents: number | null; quantityMin: number; quantityMax: number; status: 'available' | 'in_cart' | 'unknown' };

const ALL = '__all__';
/** Rows shown per side before "Show N more". */
const SHOWN = 10;
const money = (cents: number | null) => cents == null ? '—' : '$' + (cents / 100).toFixed(2);
const quantity = (row: QuoteRow) => row.quantityMin === row.quantityMax ? String(row.quantityMin) : row.quantityMin + '–' + row.quantityMax;
const statusLabel = { available: 'Available', in_cart: 'In a cart', unknown: 'Unknown' } as const;

/** Only a row that is not simply for sale says so, so a column of "Available" does not repeat down the page. */
function QuoteStatus({ status }: { status: QuoteRow['status'] }) {
  if (status === 'available') return null;
  return <Badge variant="outline" className={status === 'in_cart' ? 'border-amber-500/60 text-amber-600 dark:text-amber-400' : undefined}>{statusLabel[status] ?? status}</Badge>;
}

function Side({ side, rows, showType, loading }: { side: QuoteRow['side']; rows: QuoteRow[]; showType: boolean; loading: boolean }) {
  const [all, setAll] = useState(false);
  const ask = side === 'ask';
  const visible = all ? rows : rows.slice(0, SHOWN);
  return <section className="flex min-w-0 flex-col gap-2" aria-label={ask ? 'Asks' : 'Bids'}>
    <div className="flex items-center gap-2">
      <Badge variant="outline" className={ask ? 'border-chart-1/40 bg-chart-1/10 text-chart-1' : 'border-chart-2/40 bg-chart-2/10 text-chart-2'}>{ask ? 'Asks' : 'Bids'}</Badge>
      <span className="text-sm text-muted-foreground">{loading ? <Skeleton className="h-4 w-16" /> : (ask ? 'Sellers, lowest first' : 'Buyers, highest first') + ' · ' + pluralize('row', rows.length, true)}</span>
    </div>
    <div className="overflow-hidden rounded-lg border border-border/80">
      <Table>
        <TableHeader className="bg-muted/40">
          <TableRow>
            <TableHead className="w-10">#</TableHead>
            <TableHead>Price</TableHead>
            <TableHead>Qty</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading ? Array.from({ length: 5 }, (_, index) => <TableRow key={index}><TableCell colSpan={3}><Skeleton className="h-4 w-full" /></TableCell></TableRow>)
            : visible.map((row, index) => <TableRow key={row.rank + ':' + row.ticketType}>
              <TableCell className="text-muted-foreground tabular-nums">{index + 1}</TableCell>
              <TableCell className="max-w-0 min-w-24"><div className="tabular-nums">{money(row.priceCents)}</div>{showType && <div className="truncate text-xs text-muted-foreground">{row.ticketType}</div>}</TableCell>
              <TableCell><span className="inline-flex items-center gap-2 tabular-nums">{quantity(row)}<QuoteStatus status={row.status} /></span></TableCell>
            </TableRow>)}
        </TableBody>
      </Table>
      {!loading && rows.length === 0 && <div role="status" className="flex min-h-20 items-center justify-center px-6 text-center text-sm text-muted-foreground">{ask ? 'No asks in this snapshot.' : 'No bids in this snapshot.'}</div>}
    </div>
    {rows.length > SHOWN && <Button variant="ghost" size="sm" className="self-start" onClick={() => { setAll(!all); }}>{all ? 'Show fewer' : 'Show ' + (rows.length - SHOWN) + ' more'}</Button>}
  </section>;
}

/** One snapshot's order book as two lists side by side: asks on the left, bids on the right, narrowed by ticket type. */
export function OrderBook({ rows, loading }: { rows: QuoteRow[]; loading: boolean }) {
  const [type, setType] = useState(ALL);
  const ticketTypes = useMemo(() => [...new Set(rows.map((row) => row.ticketType))].sort(), [rows]);
  const current = type === ALL || ticketTypes.includes(type) ? type : ALL;
  const matching = useMemo(() => rows.filter((row) => current === ALL || row.ticketType === current).sort((a, b) => a.rank - b.rank), [rows, current]);
  const showType = current === ALL && ticketTypes.length > 1;
  return <div className="flex flex-col gap-4">
    {ticketTypes.length > 1 && <Select value={current} onValueChange={(next) => { setType(String(next)); }}>
      <SelectTrigger aria-label="Ticket type" className="min-w-48 self-start"><SelectValue>{current === ALL ? 'All ticket types' : current}</SelectValue></SelectTrigger>
      <SelectContent className="w-auto min-w-(--anchor-width)">
        <SelectItem value={ALL}>All ticket types</SelectItem>
        {ticketTypes.map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}
      </SelectContent>
    </Select>}
    <div className="grid gap-6 md:grid-cols-2">
      <Side key={'ask:' + current} side="ask" rows={matching.filter((row) => row.side === 'ask')} showType={showType} loading={loading} />
      <Side key={'bid:' + current} side="bid" rows={matching.filter((row) => row.side === 'bid')} showType={showType} loading={loading} />
    </div>
  </div>;
}
