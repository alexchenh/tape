import { useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { DataTable, type TableFeatures } from '@/components/data-table';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { getJson } from '@/lib/api';
import { cn } from '@/lib/utils';
import pluralize from 'pluralize';
import { ListMore } from '@/components/list-more';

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

const COLUMNS: ColumnDef<TableFeatures, Entry>[] = [
  { id: 'when', header: 'When', cell: ({ row }) => { const entry = row.original; return <span className="whitespace-nowrap text-muted-foreground">{when(entry.at)}<span className="sr-only">, show changes: {OP_LABEL[entry.op]} {entry.table} {entry.rowId}</span></span>; } },
  { id: 'who', header: 'Who', cell: ({ row }) => <span className="block min-w-32 max-w-56 text-xs wrap-anywhere">{row.original.actor}</span> },
  { id: 'what', header: 'What', cell: ({ row }) => <span className="block min-w-48 wrap-anywhere"><Badge variant="outline">{OP_LABEL[row.original.op]}</Badge> {row.original.table} <span className="text-muted-foreground">{row.original.rowId}</span></span> },
  { id: 'change', header: 'Change', cell: ({ row }) => <div className="min-w-40 max-w-72"><Summary entry={row.original} /></div> }
];
/** A narrow desk window keeps when and what; the rest opens with the row. A phone keeps all four and scrolls. */
const FOLD = { who: 'md:@max-2xl/table:hidden', change: 'md:@max-xl/table:hidden' };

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
      {/* Four columns of detail, read at a desk: a phone scrolls them sideways and drops none (DESIGN.md, Tables on a phone). */}
      <DataTable columns={COLUMNS} data={entries} loading={audit.isPending} empty="No changes recorded yet." onRowClick={setSelected}
        searchable={false} footer={false} pageSize={Math.max(entries.length, 1)} tableClassName="max-md:min-w-2xl" fold={FOLD} />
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
      {audit.hasNextPage && <ListMore loading={audit.isFetchingNextPage} onClick={() => void audit.fetchNextPage()} />}
    </>}
  </div>;
}
