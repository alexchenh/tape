import { useState } from 'react';
import { columnFilteringFeature, columnVisibilityFeature, createFilteredRowModel, createPaginatedRowModel, createSortedRowModel, filterFn_includesString, rowPaginationFeature, rowSortingFeature, sortFn_alphanumeric, sortFn_basic, sortFn_text, tableFeatures, useTable, type Column, type ColumnDef, type ColumnFiltersState, type PaginationState, type RowData, type SortingState } from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ArrowUpDown, Search } from 'lucide-react';
import { ListRow, RowList, RowSkeletons, type RowProps } from './row-list';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Pagination, PaginationContent, PaginationEllipsis, PaginationItem, PaginationLink, PaginationNext, PaginationPrevious } from './ui/pagination';
import { Skeleton } from './ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';
import pluralize from 'pluralize';

export const tableFeaturesConfig = tableFeatures({
  columnFilteringFeature, columnVisibilityFeature, rowPaginationFeature, rowSortingFeature,
  filteredRowModel: createFilteredRowModel(), paginatedRowModel: createPaginatedRowModel(), sortedRowModel: createSortedRowModel(),
  filterFns: { includesString: filterFn_includesString }, sortFns: { alphanumeric: sortFn_alphanumeric, text: sortFn_text, basic: sortFn_basic }
});
export type TableFeatures = typeof tableFeaturesConfig;

/** Zero-based page indexes to show: first, last and the current page with its neighbours, with gaps between. */
function pageItems(current: number, count: number): (number | 'gap')[] {
  const shown = [...new Set([0, current - 1, current, current + 1, count - 1])].filter((page) => page >= 0 && page < count).sort((a, b) => a - b);
  return shown.flatMap((page, i) => (i && page - shown[i - 1]! > 1 ? ['gap' as const, page] : [page]));
}
const disabled = (off: boolean) => (off ? 'pointer-events-none opacity-50' : undefined);
const go = (action: () => void) => (event: { preventDefault(): void }) => { event.preventDefault(); action(); };

export function SortHeader<T extends RowData>({ column, label, className }: { column: Column<TableFeatures, T, unknown>; label: string; className?: string }) {
  const sorted = column.getIsSorted();
  const Icon = sorted === 'asc' ? ArrowUp : sorted === 'desc' ? ArrowDown : ArrowUpDown;
  // icon-ok: the arrow shows which way the column is sorted.
  return <Button variant="ghost" size="sm" className={cn('-ml-2.5', className)} onClick={column.getToggleSortingHandler()}>{label}<Icon data-icon="inline-end" /></Button>;
}

const ALL = '__all__';
export type TableFilter = { column: string; label: string; options: { value: string; label: string }[] };

/** A table as a list on a phone: what each row says, and the orders to choose from, since there are no headings to press. */
export type Compact<T> = { row: (item: T) => Omit<RowProps, 'href' | 'onOpen'>; sorts: { label: string; sorting: SortingState }[] };

/** The server holds the rows: `data` is one page of them, and searching, sorting and paging ask for another. */
export type ServerTable = {
  rowCount: number; search: string; onSearch: (text: string) => void; sorting: SortingState; onSorting: (sorting: SortingState) => void; pageIndex: number; onPage: (index: number) => void;
};

export function DataTable<T extends RowData>({ columns, data, filterColumn = '', placeholder, empty, loading = false, onRowClick, filters = [], pageSize = 10, initialSorting = [], hidden = [], fold = {}, server, compact, searchable = true, footer = true, tableClassName }: {
  columns: ColumnDef<TableFeatures, T>[]; data: T[];
  /** `false` where a search of the rows on hand would mislead, such as a log that loads a page at a time. */
  searchable?: boolean;
  /** `false` leaves off the count and the page numbers, for a list that loads more itself. Give a `pageSize` that holds it all. */
  footer?: boolean;
  /** For the table itself, such as the width under which a desk table scrolls sideways on a phone. */
  tableClassName?: string;
  /** The column the search box filters. Not used with `server`. */
  filterColumn?: string;
  server?: ServerTable; placeholder?: string; empty: string; loading?: boolean; onRowClick?: (row: T) => void;
  filters?: TableFilter[]; pageSize?: number; initialSorting?: SortingState;
  /** Column ids left off screen, such as on a phone. They still filter and sort. */
  hidden?: string[];
  /** A class by column id that folds the column away when the table is narrow, as in `@max-2xl/table:hidden`. Say what it said somewhere else. */
  fold?: Record<string, string>;
  /** What to draw instead of columns on a phone. Without it the table stays a table and scrolls sideways if it must. */
  compact?: Compact<T>;
}) {
  const [sorting, setSorting] = useState<SortingState>(initialSorting);
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const phone = useIsMobile();
  const list = phone ? compact : undefined;
  // One order, or none, is nothing to choose between.
  const sorts = list?.sorts ?? [];
  const columnVisibility = Object.fromEntries(hidden.map((id) => [id, false]));
  const table = useTable({
    features: tableFeaturesConfig, data, columns, onColumnFiltersChange: setColumnFilters,
    initialState: { pagination: { pageIndex: 0, pageSize } },
    ...(server ? {
      manualFiltering: true, manualPagination: true, manualSorting: true, rowCount: server.rowCount,
      onSortingChange: (next: SortingState | ((old: SortingState) => SortingState)) => server.onSorting(typeof next === 'function' ? next(server.sorting) : next),
      onPaginationChange: (next: PaginationState | ((old: PaginationState) => PaginationState)) => { const current = { pageIndex: server.pageIndex, pageSize }; server.onPage((typeof next === 'function' ? next(current) : next).pageIndex); },
      state: { sorting: server.sorting, columnFilters, columnVisibility, pagination: { pageIndex: server.pageIndex, pageSize } }
    } : { onSortingChange: setSorting, state: { sorting, columnFilters, columnVisibility } })
  });
  const listed = list && !loading ? table.getRowModel().rows.map((row) => ({ id: row.id, item: row.original, says: list.row(row.original) })) : [];
  // One row with a control gives every row its space, so the values line up.
  const acts = listed.some((row) => row.says.action);
  const count = server ? server.rowCount : table.getFilteredRowModel().rows.length;
  return <div className="space-y-4">
    {(searchable || filters.length > 0 || sorts.length > 1) && <div className="flex flex-wrap items-center gap-2.5">
      {searchable && <div className="relative w-full sm:max-w-xs">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input className="pl-8" autoComplete="off" aria-label={placeholder} placeholder={placeholder} value={server ? server.search : (table.getColumn(filterColumn)?.getFilterValue() as string) ?? ''} onChange={(event) => server ? server.onSearch(event.target.value) : table.getColumn(filterColumn)?.setFilterValue(event.target.value)} />
      </div>}
      {filters.map((filter) => {
        const current = (table.getColumn(filter.column)?.getFilterValue() as string) ?? '';
        const label = filter.options.find((option) => option.value === current)?.label;
        return <Select key={filter.column} value={current || ALL} onValueChange={(next) => table.getColumn(filter.column)?.setFilterValue(next === ALL ? undefined : String(next))}>
          <SelectTrigger aria-label={filter.label}><SelectValue>{filter.label}: {label ?? 'all'}</SelectValue></SelectTrigger>
          <SelectContent><SelectItem value={ALL}>{filter.label}: all</SelectItem>{filter.options.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
        </Select>;
      })}
      {sorts.length > 1 && <Select value={JSON.stringify(table.state.sorting)} onValueChange={(next) => table.setSorting(JSON.parse(String(next)) as SortingState)}>
        <SelectTrigger aria-label="Sort"><SelectValue>Sort: {sorts.find((sort) => JSON.stringify(sort.sorting) === JSON.stringify(table.state.sorting))?.label ?? 'custom'}</SelectValue></SelectTrigger>
        <SelectContent>{sorts.map((sort) => <SelectItem key={sort.label} value={JSON.stringify(sort.sorting)}>{sort.label}</SelectItem>)}</SelectContent>
      </Select>}
    </div>}
    {list ? <>
      <RowList>{loading ? <RowSkeletons rows={5} /> : listed.map((row) => <ListRow key={row.id} {...row.says} action={acts ? row.says.action ?? null : undefined} onOpen={onRowClick && (() => onRowClick(row.item))} />)}</RowList>
      {!loading && !table.getRowModel().rows.length && <div role="status" className="flex min-h-32 items-center justify-center px-6 text-center text-sm text-muted-foreground">{empty}</div>}
    </> : <div className="@container/table overflow-hidden rounded-lg border border-border/80">
      <Table className={tableClassName}>
        <TableHeader className="bg-muted/40">{table.getHeaderGroups().map(group => <TableRow key={group.id}>{group.headers.map(header => <TableHead key={header.id} className={fold[header.column.id]} aria-sort={header.column.getIsSorted() === 'asc' ? 'ascending' : header.column.getIsSorted() === 'desc' ? 'descending' : undefined}>{header.isPlaceholder ? null : <table.FlexRender header={header} />}</TableHead>)}</TableRow>)}</TableHeader>
        <TableBody>{loading ? Array.from({ length: 5 }, (_, row) => <TableRow key={row}>{table.getVisibleLeafColumns().map((_, cell) => <TableCell key={cell} className={fold[table.getVisibleLeafColumns()[cell]!.id]}><Skeleton className={cell === 0 ? 'h-9 w-40' : 'h-4 w-16'} /></TableCell>)}</TableRow>) : table.getRowModel().rows.length ? table.getRowModel().rows.map(row => <TableRow key={row.id} className={cn('[--avatar-ring:var(--card)] hover:[--avatar-ring:color-mix(in_oklab,var(--muted)_50%,var(--card))] has-aria-expanded:[--avatar-ring:color-mix(in_oklab,var(--muted)_50%,var(--card))] data-[state=selected]:[--avatar-ring:var(--muted)]', onRowClick && 'cursor-pointer')} onClick={onRowClick ? () => onRowClick(row.original) : undefined}>{row.getVisibleCells().map((cell, index) => <TableCell key={cell.id} className={cn('whitespace-normal', fold[cell.column.id])}>{onRowClick && index === 0 ? <button type="button" className="w-full rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={(event) => { event.stopPropagation(); onRowClick(row.original); }}><table.FlexRender cell={cell} /></button> : <table.FlexRender cell={cell} />}</TableCell>)}</TableRow>) : null}</TableBody>
      </Table>
      {!loading && !table.getRowModel().rows.length && <div role="status" className="flex min-h-32 items-center justify-center px-6 text-center text-sm text-muted-foreground">{empty}</div>}
    </div>}
    {footer && <div className="flex flex-wrap items-center justify-between gap-3">
      <span className="text-xs tabular-nums text-muted-foreground">{!loading && pluralize('result', count, true)}</span>
      {table.getPageCount() > 1 && <Pagination className="mx-0 w-auto">
      <PaginationContent>
        <PaginationItem><PaginationPrevious href="#" aria-disabled={!table.getCanPreviousPage()} className={disabled(!table.getCanPreviousPage())} onClick={go(() => table.previousPage())} /></PaginationItem>
        {pageItems(table.state.pagination.pageIndex, table.getPageCount()).map((item, i) => <PaginationItem key={item === 'gap' ? 'gap' + i : item}>
          {item === 'gap' ? <PaginationEllipsis /> : <PaginationLink href="#" isActive={item === table.state.pagination.pageIndex} onClick={go(() => table.setPageIndex(item))}>{item + 1}</PaginationLink>}
        </PaginationItem>)}
        <PaginationItem><PaginationNext href="#" aria-disabled={!table.getCanNextPage()} className={disabled(!table.getCanNextPage())} onClick={go(() => table.nextPage())} /></PaginationItem>
      </PaginationContent>
      </Pagination>}
    </div>}
  </div>;
}
