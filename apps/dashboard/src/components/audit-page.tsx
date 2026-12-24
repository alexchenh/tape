import { useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { getJson } from '@/lib/api';
import { cn } from '@/lib/utils';
import pluralize from 'pluralize';

type Entry = { id: number; at: string; actor: string; table: string; rowId: string; op: 'insert' | 'update' | 'delete'; before: Record<string, unknown> | null; after: Record<string, unknown> | null };
type Page = { entries: Entry[]; next: number | null };

const TABLES = ['account_connection', 'api_tokens', 'events', 'impersonations', 'user_events', 'users'];
const ALL = '__all__';
const OP_LABEL = { insert: 'Added', update: 'Changed', delete: 'Removed' } as const;
const when = (at: string) => new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const show = (value: unknown) => value === null || value === undefined ? 'none' : String(value);

type FieldChange = { key: string; before?: string; after?: string };

/** What changed, one row per field: the fields that differ for an update, the recorded fields otherwise. */
function changes(entry: Entry): FieldChange[] {
  const before = entry.before ?? {}, after = entry.after ?? {};
  if (entry.op === 'update') return Object.keys(after).filter((key) => before[key] !== after[key]).map((key) => ({ key, before: show(before[key]), after: show(after[key]) }));
  const recorded = entry.op === 'insert' ? after : before;
  return Object.entries(recorded).filter(([key]) => key !== 'id').map(([key, value]) => entry.op === 'insert' ? { key, after: show(value) } : { key, before: show(value) });
}

const REMOVED = 'border-destructive/40 bg-destructive/10 text-destructive line-through';
const ADDED = 'border-chart-3/40 bg-chart-3/10';

/** The row's one-line summary: how many fields and which. The values open in the detail sheet. */
function Summary({ entry }: { entry: Entry }) {
  const keys = changes(entry).map(({ key }) => key);
  if (keys.length === 0) return <span className="text-muted-foreground">No fields changed</span>;
  return <span className="line-clamp-2 wrap-anywhere"><span>{pluralize('field', keys.length, true)}</span> <span className="font-mono text-xs text-muted-foreground">{keys.join(', ')}</span></span>;
}

function FieldDiff({ entry }: { entry: Entry }) {
  const rows = changes(entry);
  if (rows.length === 0) return <p className="text-muted-foreground">No fields changed.</p>;
  return <ul className="flex flex-col gap-3">
    {rows.map(({ key, before, after }) => <li key={key} className="flex flex-wrap items-center gap-1.5">
      <span className="font-mono text-xs text-muted-foreground">{key}</span>
      {before !== undefined && <Badge variant="outline" className={cn('h-auto max-w-full whitespace-normal break-all py-0.5 font-mono', REMOVED)}>{before}</Badge>}
      {before !== undefined && after !== undefined && <span aria-label="to" className="text-muted-foreground">→</span>}
      {after !== undefined && <Badge variant="outline" className={cn('h-auto max-w-full whitespace-normal break-all py-0.5 font-mono', ADDED)}>{after}</Badge>}
    </li>)}
  </ul>;
}

/** `ready` is false until you are known to be an admin. Until then this shows its own loading state and asks for nothing. */
export function AuditPage({ ready }: { ready: boolean }) {
  const [table, setTable] = useState('');
  const [selected, setSelected] = useState<Entry | null>(null);
  const audit = useInfiniteQuery({
    queryKey: ['audit', table],
    enabled: ready,
    queryFn: ({ pageParam }) => getJson<Page>('/api/audit?' + new URLSearchParams({ ...(table ? { table } : {}), ...(pageParam ? { before: String(pageParam) } : {}) })),
    initialPageParam: 0,
    getNextPageParam: (last) => last.next ?? undefined
  });
  const entries = audit.data?.pages.flatMap((page) => page.entries) ?? [];
  return <div className="space-y-6">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <p className="text-sm text-muted-foreground">Collected prices are not listed.</p>
      </div>
      <Select value={table || ALL} onValueChange={(next) => setTable(next === ALL ? '' : String(next))}>
        <SelectTrigger aria-label="Table"><SelectValue>{table || 'All tables'}</SelectValue></SelectTrigger>
        <SelectContent><SelectItem value={ALL}>All tables</SelectItem>{TABLES.map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}</SelectContent>
      </Select>
    </div>
    {audit.isError ? <p role="alert" className="text-sm text-destructive">Couldn’t load the audit log. Try again.</p> : <>
      <div className="@container/table"><Table>
        <TableHeader><TableRow><TableHead>When</TableHead><TableHead className="@max-2xl/table:hidden">Who</TableHead><TableHead>What</TableHead><TableHead className="@max-xl/table:hidden">Change</TableHead></TableRow></TableHeader>
        <TableBody>
          {audit.isPending && Array.from({ length: 5 }, (_, index) => <TableRow key={index}><TableCell colSpan={4}><Skeleton className="h-5 w-full" /></TableCell></TableRow>)}
          {entries.map((entry) => <TableRow key={entry.id} className="cursor-pointer" onClick={() => setSelected(entry)}>
            <TableCell className="whitespace-normal text-muted-foreground"><button type="button" className="rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`Show changes: ${OP_LABEL[entry.op]} ${entry.table} ${entry.rowId}`} onClick={(event) => { event.stopPropagation(); setSelected(entry); }}>{when(entry.at)}</button></TableCell>
            <TableCell className="max-w-56 whitespace-normal text-xs wrap-anywhere @max-2xl/table:hidden">{entry.actor}</TableCell>
            <TableCell className="whitespace-normal wrap-anywhere"><Badge variant="outline">{OP_LABEL[entry.op]}</Badge> {entry.table} <span className="text-muted-foreground">{entry.rowId}</span></TableCell>
            <TableCell className="max-w-72 whitespace-normal @max-xl/table:hidden"><Summary entry={entry} /></TableCell>
          </TableRow>)}
          {!audit.isPending && entries.length === 0 && <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground">No changes recorded yet.</TableCell></TableRow>}
        </TableBody>
      </Table></div>
      <Sheet open={selected !== null} onOpenChange={(open) => { if (!open) setSelected(null); }}>
        <SheetContent>
          {selected && <>
            <SheetHeader>
              <SheetTitle>{OP_LABEL[selected.op]} {selected.table}</SheetTitle>
              <SheetDescription>{selected.rowId} · {when(selected.at)} · {selected.actor}</SheetDescription>
            </SheetHeader>
            <div className="overflow-y-auto px-4 pb-4"><FieldDiff entry={selected} /></div>
          </>}
        </SheetContent>
      </Sheet>
      {audit.hasNextPage && <Button variant="outline" disabled={audit.isFetchingNextPage} onClick={() => void audit.fetchNextPage()}>{audit.isFetchingNextPage ? 'Loading…' : 'Load more'}</Button>}
    </>}
  </div>;
}
