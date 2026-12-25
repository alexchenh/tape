import { useMemo, useState } from 'react';
import pluralize from 'pluralize';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ListMore } from '@/components/list-more';

export type QuoteRow = { side: 'ask' | 'bid'; rank: number; ticketType: string; priceCents: number | null; quantityMin: number; quantityMax: number; status: 'available' | 'in_cart' | 'unknown' };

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

type Mark = (row: QuoteRow) => string | null;

function Side({ side, rows, loading, mark }: { side: QuoteRow['side']; rows: QuoteRow[]; loading: boolean; mark?: Mark }) {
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
              <TableCell><span className="inline-flex items-center gap-2 tabular-nums">{money(row.priceCents)}{mark?.(row) && <Badge variant="outline">{mark(row)}</Badge>}</span></TableCell>
              <TableCell><span className="inline-flex items-center gap-2 tabular-nums">{quantity(row)}<QuoteStatus status={row.status} /></span></TableCell>
            </TableRow>)}
        </TableBody>
      </Table>
      {!loading && rows.length === 0 && <div role="status" className="flex min-h-20 items-center justify-center px-6 text-center text-sm text-muted-foreground">{ask ? 'No asks in this snapshot.' : 'No bids in this snapshot.'}</div>}
    </div>
    {rows.length > SHOWN && <ListMore count={all ? 'fewer' : rows.length - SHOWN} onClick={() => { setAll(!all); }} />}
  </section>;
}

/** One snapshot's order book as two lists side by side: asks on the left, bids on the right, for the page's ticket type. */
export function OrderBook({ rows, ticketType, loading, mark }: { rows: QuoteRow[]; ticketType: string | null; loading: boolean; mark?: Mark }) {
  const matching = useMemo(() => rows.filter((row) => ticketType === null || row.ticketType === ticketType).sort((a, b) => a.rank - b.rank), [rows, ticketType]);
  return <div className="grid gap-6 md:grid-cols-2">
    <Side side="ask" rows={matching.filter((row) => row.side === 'ask')} loading={loading} mark={mark} />
    <Side side="bid" rows={matching.filter((row) => row.side === 'bid')} loading={loading} mark={mark} />
  </div>;
}
