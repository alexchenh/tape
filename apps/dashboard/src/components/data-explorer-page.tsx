import { useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ColumnDef, SortingState } from '@tanstack/react-table';
import { RefreshCw } from 'lucide-react';
import pluralize from 'pluralize';
import { DataTable, SortHeader, type TableFeatures } from '@/components/data-table';
import { Email } from '@/components/email';
import { Alert, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CodeBlock, CodeBlockActions, CodeBlockContent, CodeBlockCopyButton } from '@/components/ui/code-block';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Item, ItemContent, ItemGroup, ItemTitle } from '@/components/ui/item';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { getJson } from '@/lib/api';
import { navigate, settingsHref } from '@/lib/router';
import { DATA_PAGE_SIZE, HIDDEN_VALUE, type DataColumn, type DataPage, type DataRow, type DataTable as TableSummary } from '../../../../packages/contracts/src/index.ts';

const open = (table: string) => { navigate(settingsHref('data') + '?table=' + encodeURIComponent(table)); };
const count = (rows: number) => rows.toLocaleString();
/** Only the users table hides addresses, as on the Users page. */
const isAccountEmail = (table: string, column: string) => table === 'users' && column === 'email';
const isJson = (value: string) => /^\s*[[{]/.test(value);

function pretty(value: string) {
  try { return JSON.stringify(JSON.parse(value), null, 2); } catch { return null; }
}

function Cell({ table, column, value }: { table: string; column: string; value: DataRow[string] }) {
  if (value === null) return <span className="text-muted-foreground">null</span>;
  if (value === HIDDEN_VALUE) return <Badge variant="outline">Hidden</Badge>;
  if (typeof value === 'number') return <span className="tabular-nums">{value}</span>;
  if (isAccountEmail(table, column)) return <Email value={value} />;
  return <span className={isJson(value) ? 'block max-w-64 truncate font-mono text-xs text-muted-foreground' : 'block max-w-64 truncate'}>{value}</span>;
}

/** One field of the opened row, in full. */
function Value({ table, column, value }: { table: string; column: string; value: DataRow[string] }) {
  if (value === null || typeof value === 'number' || value === HIDDEN_VALUE || isAccountEmail(table, column)) return <Cell table={table} column={column} value={value} />;
  const json = isJson(value) ? pretty(value) : null;
  if (json === null) return <p className="whitespace-pre-wrap break-words">{value}</p>;
  return <CodeBlock size="sm">
    <CodeBlockActions><CodeBlockCopyButton value={json} /></CodeBlockActions>
    <CodeBlockContent wrap className="max-h-80">{json}</CodeBlockContent>
  </CodeBlock>;
}

function tableColumns(table: string, columns: DataColumn[]): ColumnDef<TableFeatures, DataRow>[] {
  return columns.map((column) => ({
    id: column.name,
    accessorFn: (row: DataRow) => row[column.name],
    enableSorting: column.searchable,
    header: ({ column: header }) => column.searchable
      ? <SortHeader column={header} label={column.name} className="font-mono text-xs" />
      : <span className="font-mono text-xs">{column.name}</span>,
    cell: ({ row }) => <Cell table={table} column={column.name} value={row.original[column.name] ?? null} />
  }));
}

/** Stands in until the first page says what the columns are. */
const LOADING_COLUMNS: ColumnDef<TableFeatures, DataRow>[] = Array.from({ length: 4 }, (_, index) => ({ id: 'loading' + index, header: () => <Skeleton className="h-4 w-20" />, cell: () => null }));

/** One table: its rows a page at a time, and the opened row. Keyed by the table, so another one starts clean. */
function TableView({ name, rows, ready }: { name: string; rows: number | undefined; ready: boolean }) {
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [sorting, setSorting] = useState<SortingState>([]);
  const [pageIndex, setPageIndex] = useState(0);
  const [selected, setSelected] = useState<DataRow | null>(null);
  const wait = useRef<number | undefined>(undefined);
  const sort = sorting[0];
  const query = useQuery({
    queryKey: ['data', name, search, sort?.id, sort?.desc, pageIndex],
    enabled: ready,
    placeholderData: keepPreviousData,
    queryFn: () => getJson<DataPage>('/api/admin/data/' + encodeURIComponent(name) + '?' + new URLSearchParams({
      ...(search && { q: search }), ...(sort && { sort: sort.id, direction: sort.desc ? 'desc' : 'asc' }), offset: String(pageIndex * DATA_PAGE_SIZE), limit: String(DATA_PAGE_SIZE)
    }))
  });
  const page = query.data;
  const onSearch = (text: string) => {
    setTyped(text);
    window.clearTimeout(wait.current);
    wait.current = window.setTimeout(() => { setSearch(text.trim()); setPageIndex(0); }, 250);
  };

  return <div className="flex min-w-0 flex-col gap-4">
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        {/* On a phone the table picker above already shows the name. */}
        {/* oxlint-disable-next-line react/forbid-elements -- names the open table beside its picker */}
        <h2 className="sr-only truncate font-mono text-base font-medium lg:not-sr-only">{name}</h2>
        {page ? <p className="text-sm text-muted-foreground">{pluralize('row', rows ?? page.total, true)} · {pluralize('column', page.columns.length, true)}</p> : <Skeleton className="h-5 w-32" />}
      </div>
      <Button variant="outline" size="sm" disabled={query.isFetching} onClick={() => void query.refetch()}>
        {query.isFetching ? <Spinner data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />}Refresh
      </Button>
    </div>
    {query.isError ? <Alert variant="destructive"><AlertTitle>Couldn’t load this table. Try again.</AlertTitle></Alert>
      : <DataTable columns={page ? tableColumns(name, page.columns) : LOADING_COLUMNS} data={page?.rows ?? []} loading={!page} placeholder="Search rows…" empty={search ? 'No rows match.' : 'This table is empty.'} pageSize={DATA_PAGE_SIZE} onRowClick={setSelected}
        server={{ rowCount: page?.total ?? 0, search: typed, onSearch, sorting, onSorting: (next) => { setSorting(next); setPageIndex(0); }, pageIndex, onPage: setPageIndex }} />}
    <Sheet open={selected !== null} onOpenChange={(next) => { if (!next) setSelected(null); }}>
      <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        {selected && page && <>
          <SheetHeader>
            <SheetTitle>Row in {name}</SheetTitle>
            <SheetDescription className="sr-only">Every field of this row.</SheetDescription>
          </SheetHeader>
          <ItemGroup className="min-h-0 overflow-y-auto px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            {page.columns.map((column) => <Item key={column.name} role="listitem" size="xs" className="px-0">
              <ItemContent className="min-w-0">
                <ItemTitle className="font-mono text-muted-foreground">{column.name}{column.primaryKey && ' · key'}</ItemTitle>
                <div className="min-w-0 break-words"><Value table={name} column={column.name} value={selected[column.name] ?? null} /></div>
              </ItemContent>
            </Item>)}
          </ItemGroup>
        </>}
      </SheetContent>
    </Sheet>
  </div>;
}

/** Every table in the database, read only. `ready` is false until you are known to be an admin. */
export function DataExplorerPage({ ready, table }: { ready: boolean; table?: string }) {
  const tables = useQuery({ queryKey: ['data-tables'], enabled: ready, queryFn: () => getJson<{ tables: TableSummary[] }>('/api/admin/data') });
  const list = tables.data?.tables;
  const name = table ?? 'users';

  return <div className="flex flex-col gap-4">
    <p className="text-sm text-muted-foreground">Read only. Sign-in tokens, keys and live browser links are always hidden.</p>
    {tables.isError && <Alert variant="destructive"><AlertTitle>Couldn’t load the tables. Try again.</AlertTitle></Alert>}
    <div className="grid items-start gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
      <Command defaultValue={name} label="Tables" className="hidden h-auto border lg:flex">
        <CommandInput placeholder="Find a table…" aria-label="Find a table" autoComplete="off" />
        <CommandList className="max-h-[36rem]">
          {!list && !tables.isError && <div className="flex flex-col gap-2 p-2">{Array.from({ length: 12 }, (_, index) => <Skeleton key={index} className="h-6 w-full" />)}</div>}
          {list && <CommandEmpty>No table matches.</CommandEmpty>}
          {list && <CommandGroup>{list.map((item) => <CommandItem key={item.name} value={item.name} data-checked={item.name === name} aria-current={item.name === name ? 'page' : undefined} className="cursor-pointer" onSelect={() => open(item.name)}>
            <span className="flex min-w-0 flex-1 items-center justify-between gap-2">
              <span className="truncate font-mono text-xs">{item.name}</span>
              <span className="text-xs tabular-nums text-muted-foreground">{count(item.rows)}</span>
            </span>
          </CommandItem>)}</CommandGroup>}
        </CommandList>
      </Command>
      <div className="lg:hidden">
        <Select value={name} onValueChange={(next) => open(String(next))}>
          <SelectTrigger aria-label="Table" className="w-full"><SelectValue>{name}</SelectValue></SelectTrigger>
          <SelectContent>{(list ?? []).map((item) => <SelectItem key={item.name} value={item.name}>{item.name} · {count(item.rows)}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <TableView key={name} name={name} rows={list?.find((item) => item.name === name)?.rows} ready={ready} />
    </div>
  </div>;
}
