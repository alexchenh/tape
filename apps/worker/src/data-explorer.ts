// The admin's read-only view of the database: the tables there are, and one page of a table's rows. Anything that would let a reader act
// as someone else is masked here, on the server, so it never reaches the dashboard, an agent or a shared screen.
import { DATA_PAGE_MAX, DATA_PAGE_SIZE, HIDDEN_VALUE, type DataColumn, type DataPage, type DataRow, type DataTable } from '../../../packages/contracts/src/index.ts';
import type { D1Database } from './platform.ts';

/** A column, JSON key or URL parameter that holds a credential: a token or its hash, a password, a cookie, or a live browser's address. */
const SECRET = /token(?!s$|[-_.]?id$|[-_.]?type$)|secret|password|passwd|cookie|authorization|credential|session[-_.]?(id|token|state)|cdp|live[-_.]?view|(api|auth|access|private)[-_.]?key/i;
/** Addresses that members type in and that often carry a key in the path. Only where one points is shown, and it is not searched. */
const PLACE_ONLY = new Set(['chat_mcp_servers.url']);
/** Long values are cut, so one huge row cannot make a page too big to send. */
const MAX_CHARS = 20_000;

/** A name from the schema, quoted for SQL. Only names read from the database reach this. */
const quoted = (name: string) => '"' + name.replaceAll('"', '""') + '"';

/** Every table of the app, without SQLite's and D1's own. */
async function schema(db: D1Database): Promise<Array<{ name: string; sql: string }>> {
  const tables = await db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' ORDER BY name").all<{ name: string; sql: string }>();
  return tables.results.filter((table) => !table.name.startsWith('sqlite_') && !table.name.startsWith('_cf_'));
}

export async function listDataTables(db: D1Database): Promise<DataTable[]> {
  const tables = await schema(db);
  const counts = await db.batch(tables.map((table) => db.prepare(`SELECT count(*) AS n FROM ${quoted(table.name)}`)));
  // D1 answers a batch with `results`; the rows of each statement are read the same way in tests.
  return tables.map((table, index) => ({ name: table.name, rows: Number((counts[index] as unknown as { results: Array<{ n: number }> }).results[0]?.n ?? 0) }));
}

function maskJson(value: unknown): { value: unknown; masked: boolean } {
  if (Array.isArray(value)) {
    const items = value.map(maskJson);
    return { value: items.map((item) => item.value), masked: items.some((item) => item.masked) };
  }
  if (!value || typeof value !== 'object') return { value: typeof value === 'string' ? maskUrl(value) : value, masked: typeof value === 'string' && maskUrl(value) !== value };
  let masked = false;
  const entries = Object.entries(value).map(([key, item]) => {
    if (SECRET.test(key) && item !== null && typeof item !== 'number' && typeof item !== 'boolean') { masked = true; return [key, HIDDEN_VALUE]; }
    const inner = maskJson(item);
    masked ||= inner.masked;
    return [key, inner.value];
  });
  return { value: Object.fromEntries(entries), masked };
}

/**
 * Credentials also travel inside URLs: a key in a query, such as an MCP server's `?apiKey=`, and a browser's websocket address,
 * which is one whole. Both are masked wherever they sit in a text, such as an error message.
 */
function maskUrl(text: string): string {
  if (!text.includes('://')) return text;
  return text
    .replace(/wss?:\/\/[^\s"'\\]+/gi, HIDDEN_VALUE)
    .replace(/(:\/\/)[^/?#@\s"'\\]+@/g, `$1${HIDDEN_VALUE}@`)
    .replace(/([?&#])([^=&#\s"']*(?:key|token|secret|auth|sig|jwt|session|code|password)[^=&#\s"']*)=[^&#\s"'\\]*/gi, `$1$2=${HIDDEN_VALUE}`);
}

/**
 * The part of a column that search and sort may read. Matching what the mask keeps back would let someone spell it out letter by
 * letter. The mask only changes JSON and text holding an address, so this reads nothing of JSON and stops before an address's `://`.
 */
function searchText(column: string): string {
  const text = `CAST(${quoted(column)} AS TEXT)`;
  return `CASE WHEN substr(ltrim(${text}, ' ' || char(9, 10, 13)), 1, 1) IN ('{', '[') AND json_valid(${text}) THEN ''
    WHEN instr(${text}, '://') > 0 THEN substr(${text}, 1, instr(${text}, '://') - 1)
    ELSE ${text} END`;
}

function placeOnly(value: unknown): string {
  try {
    const url = new URL(String(value));
    return url.origin + (url.pathname === '/' && !url.search && !url.hash ? '' : '/' + HIDDEN_VALUE);
  } catch { return HIDDEN_VALUE; }
}

function shown(value: unknown): DataRow[string] {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') return `[binary, ${(value as ArrayLike<unknown>).length} bytes]`;
  let text = maskUrl(value);
  if (/^\s*[[{]/.test(value)) {
    try {
      const json = maskJson(JSON.parse(value));
      if (json.masked) text = JSON.stringify(json.value);
    } catch { /* text that only looks like JSON is shown as it is */ }
  }
  return text.length > MAX_CHARS ? text.slice(0, MAX_CHARS) + '… (cut)' : text;
}

export type DataQuery = { search?: string; sort?: string; direction?: string; offset?: number; limit?: number };

/** One page of a table, newest first unless a column is named. Null when there is no such table. */
export async function readDataTable(db: D1Database, name: string, query: DataQuery): Promise<DataPage | null> {
  const table = (await schema(db)).find((item) => item.name === name);
  if (!table) return null;
  const info = (await db.prepare(`PRAGMA table_info(${quoted(table.name)})`).all<{ name: string; type: string; pk: number }>()).results;
  const columns: DataColumn[] = info.map((column) => ({
    name: column.name,
    type: column.type,
    primaryKey: column.pk > 0,
    hidden: SECRET.test(column.name),
    // Search and sort stay off hidden columns and JSON, or matching could spell out what the mask keeps back.
    searchable: !SECRET.test(column.name) && !/(_json|Json)$/.test(column.name) && !PLACE_ONLY.has(table.name + '.' + column.name)
  }));

  const searchable = columns.filter((column) => column.searchable);
  const term = query.search?.trim().slice(0, 200) ?? '';
  // instr, not LIKE: D1 caps a LIKE pattern at 50 bytes.
  const where = term && searchable.length ? ` WHERE ${searchable.map((column) => `instr(lower(${searchText(column.name)}), lower(?1)) > 0`).join(' OR ')}` : '';
  const found = where ? [term] : [];

  const sort = searchable.find((column) => column.name === query.sort)?.name ?? null;
  const direction = query.direction === 'asc' ? 'asc' : 'desc';
  const newest = /WITHOUT\s+ROWID/i.test(table.sql) ? info.filter((column) => column.pk > 0).sort((a, b) => a.pk - b.pk).map((column) => quoted(column.name) + ' DESC').join(', ') : 'rowid DESC';
  // Text sorts by what search may read, so the order of the rows says no more than the rows do. Numbers sort as numbers.
  const order = sort ? `CASE WHEN typeof(${quoted(sort)}) = 'text' THEN ${searchText(sort)} ELSE ${quoted(sort)} END ${direction === 'asc' ? 'ASC' : 'DESC'}, ${newest}` : newest;

  const limit = Math.min(Math.max(Math.trunc(query.limit || DATA_PAGE_SIZE), 1), DATA_PAGE_MAX);
  const offset = Math.max(Math.trunc(query.offset || 0), 0);
  const total = await db.prepare(`SELECT count(*) AS n FROM ${quoted(table.name)}${where}`).bind(...found).first<{ n: number }>();
  const rows = await db.prepare(`SELECT * FROM ${quoted(table.name)}${where} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`).bind(...found).all<Record<string, unknown>>();

  return {
    table: table.name,
    columns,
    rows: rows.results.map((row) => Object.fromEntries(columns.map((column) => [column.name, row[column.name] === null ? null : column.hidden ? HIDDEN_VALUE : PLACE_ONLY.has(table.name + '.' + column.name) ? placeOnly(row[column.name]) : shown(row[column.name])]))),
    total: Number(total?.n ?? 0),
    offset,
    limit,
    sort,
    direction
  };
}
