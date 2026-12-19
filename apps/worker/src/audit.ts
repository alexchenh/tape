import type { D1Database, D1PreparedStatement, D1Result } from './platform.ts';
import type { Viewer } from './tenancy.ts';
import { privateAuditTables } from './private-routes.ts';

/** Tables the audit triggers cover (see migration 0015). Only writes to these pay for the extra statements. */
export const AUDITED_TABLES = ['events', 'user_events', 'users', 'api_tokens', 'account_connection', ...privateAuditTables];
const AUDITED_WRITE = new RegExp(`^\\s*(INSERT(\\s+OR\\s+\\w+)?\\s+INTO|UPDATE(\\s+OR\\s+\\w+)?|DELETE\\s+FROM|REPLACE\\s+INTO)\\s+"?(${AUDITED_TABLES.join('|')})\\b`, 'i');
const IDLE = 'unattributed';

/**
 * Audited statements this module made, mapped to the real statement they run. A marker property on the statement is not safe:
 * Cloudflare's own D1PreparedStatement has a raw() method, so a `.raw` check took every plain statement for a wrapped one and
 * put the method into the batch, which D1 refuses as malformed input.
 */
const wrapped = new WeakMap<object, D1PreparedStatement>();

/** Who is acting: a person in the browser, or an API token or connected app acting for them. */
export function actorOf(viewer: Viewer, agentId: string | null): string {
  if (viewer.impersonatedBy) return `user:${viewer.impersonatedBy.id} (impersonating user:${viewer.id})`;
  return agentId ? `agent:${agentId} (user:${viewer.id})` : `user:${viewer.id}`;
}

/**
 * Wraps a database so every write runs as `set actor, the write, clear actor` in one batch. The audit triggers read the actor
 * from `audit_context`; clearing it afterwards means a later write that skips this wrapper shows as unattributed rather than
 * inheriting someone else's name. Reads and writes to other tables pass through untouched. An audited write must use run().
 */
export function auditedDb(db: D1Database, actor: string, requestId: string = crypto.randomUUID()): D1Database {
  const set = () => db.prepare('UPDATE audit_context SET actor = ?, request_id = ? WHERE id = 1').bind(actor, requestId);
  const clear = () => db.prepare('UPDATE audit_context SET actor = ?, request_id = NULL WHERE id = 1').bind(IDLE);
  const unwrap = (statement: D1PreparedStatement) => wrapped.get(statement) ?? statement;
  return {
    prepare(query: string) {
      const statement = db.prepare(query);
      if (!AUDITED_WRITE.test(query)) return statement;
      let bound = statement;
      const audited = {
        bind(...values: unknown[]) { bound = statement.bind(...values); wrapped.set(audited, bound); return audited; },
        first() { throw new Error('Audited writes must use run()'); },
        all() { throw new Error('Audited writes must use run()'); },
        async run() { return (await db.batch([set(), bound, clear()]))[1]; }
      } as unknown as D1PreparedStatement;
      wrapped.set(audited, statement);
      return audited;
    },
    async batch(statements: D1PreparedStatement[]): Promise<D1Result[]> {
      if (!statements.some((statement) => wrapped.has(statement))) return db.batch(statements);
      const results = await db.batch([set(), ...statements.map(unwrap), clear()]);
      return results.slice(1, -1);
    },
    exec: (query: string) => db.exec(query)
  };
}

/**
 * Whether a write changed a row. D1 counts rows written by triggers in `meta.changes`, so an audited write that changes one row reports 2
 * (the row and its audit entry) and `changes === 1` is never true. A trigger only fires when the statement itself changed a row,
 * so any positive count means it did. This is the only place `changes` is read: `D1Result.meta` is typed opaque so nothing else can.
 */
export const changed = (result: D1Result) => ((result.meta as { changes?: number } | undefined)?.changes ?? 0) > 0;

export type AuditEntry = { id: number; at: string; actor: string; requestId: string | null; table: string; rowId: string; op: 'insert' | 'update' | 'delete'; before: unknown; after: unknown };

const PAGE = 100;

/** Newest first. `before` is the id of the last entry already seen. */
export async function listAudit(db: D1Database, filters: { table?: string; rowId?: string; actor?: string; before?: number; limit?: number }): Promise<{ entries: AuditEntry[]; next: number | null }> {
  const where: string[] = []; const binds: unknown[] = [];
  if (filters.table) { where.push('table_name = ?'); binds.push(filters.table); }
  if (filters.rowId) { where.push('row_id = ?'); binds.push(filters.rowId); }
  if (filters.actor) { where.push('actor = ?'); binds.push(filters.actor); }
  if (filters.before) { where.push('id < ?'); binds.push(filters.before); }
  const limit = Math.min(Math.max(filters.limit ?? PAGE, 1), PAGE);
  const rows = (await db.prepare(`SELECT id, at, actor, request_id AS requestId, table_name AS tableName, row_id AS rowId, op, old_json AS oldJson, new_json AS newJson FROM audit_log${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`).bind(...binds, limit + 1).all<{ id: number; at: string; actor: string; requestId: string | null; tableName: string; rowId: string; op: AuditEntry['op']; oldJson: string | null; newJson: string | null }>()).results;
  const page = rows.slice(0, limit);
  return {
    entries: page.map((row) => ({ id: row.id, at: row.at, actor: row.actor, requestId: row.requestId, table: row.tableName, rowId: row.rowId, op: row.op, before: row.oldJson ? JSON.parse(row.oldJson) : null, after: row.newJson ? JSON.parse(row.newJson) : null })),
    next: rows.length > limit ? page[page.length - 1].id : null
  };
}
