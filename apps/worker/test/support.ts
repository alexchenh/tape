import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import worker from '../src/index.ts';
import type { D1Database, Env } from '../src/platform.ts';

/** Every migration in the folder, in order, so a new one is applied by every test database without anyone remembering to list it. */
export const MIGRATIONS = readdirSync(new URL('../migrations/', import.meta.url)).filter((name) => name.endsWith('.sql')).sort();

/** An in-memory D1 over node:sqlite with the repo's migrations applied. */
export function createDb() {
  const sqlite = new DatabaseSync(':memory:');
  for (const migration of MIGRATIONS) sqlite.exec(readFileSync(new URL('../migrations/' + migration, import.meta.url), 'utf8'));
  sqlite.exec('PRAGMA foreign_keys = OFF');
  const db = {
    prepare(query: string) {
      const statement = sqlite.prepare(query); let values: unknown[] = [];
      return {
        bind(...args: unknown[]) {
          // As D1 does, though SQLite itself allows far more. A list goes in as one JSON value (json_each).
          if (args.length > 100) throw new Error('D1_ERROR: too many SQL variables');
          values = args; return this;
        },
        async first() { return statement.get(...values as never[]) ?? null; },
        async all() { return { results: statement.all(...values as never[]) }; },
        // Cloudflare's D1PreparedStatement has raw() too; code that tells its own statements apart by that name misreads every plain one.
        async raw() { return statement.all(...values as never[]).map((row) => Object.values(row as object)); },
        async run() {
          // D1 hands a read's rows back from run() too, which is how a batch of reads returns them.
          if (/^\s*(SELECT|PRAGMA)\b/i.test(query)) return { success: true, results: statement.all(...values as never[]), meta: { changes: 0 } };
          const total = () => Number((sqlite.prepare('SELECT total_changes() AS n').get() as { n: number }).n); const before = total(); statement.run(...values as never[]); return { success: true, meta: { changes: total() - before } };
        }
      };
    },
    async batch(statements: Array<{ run(): Promise<unknown> }>) {
      sqlite.exec('BEGIN');
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
    async exec(sql: string) { sqlite.exec(sql); }
  } as unknown as D1Database;
  return { sqlite, db };
}

/** The slice of Workers KV the OAuth provider uses, in memory. Entries expire by the clock `now`. */
export function memoryKv(now: () => number = Date.now) {
  const store = new Map<string, { value: string; expiresAt: number | null; metadata: unknown }>();
  const live = (key: string) => { const entry = store.get(key); if (entry && entry.expiresAt !== null && entry.expiresAt <= now()) { store.delete(key); return undefined; } return entry; };
  const read = (value: string, type?: string) => type === 'json' ? JSON.parse(value) : value;
  const typeOf = (options: unknown) => typeof options === 'string' ? options : (options as { type?: string } | undefined)?.type;
  return {
    store,
    async get(key: string, options?: unknown) { const entry = live(key); return entry ? read(entry.value, typeOf(options)) : null; },
    async getWithMetadata(key: string, options?: unknown) { const entry = live(key); return { value: entry ? read(entry.value, typeOf(options)) : null, metadata: entry?.metadata ?? null }; },
    async put(key: string, value: string, options: { expirationTtl?: number; expiration?: number; metadata?: unknown } = {}) {
      const expiresAt = options.expirationTtl ? now() + options.expirationTtl * 1000 : options.expiration ? options.expiration * 1000 : null;
      store.set(key, { value, expiresAt, metadata: options.metadata ?? null });
    },
    async delete(key: string) { store.delete(key); },
    async list(options: { prefix?: string; limit?: number; cursor?: string } = {}) {
      const names = [...store.keys()].filter((key) => live(key) && key.startsWith(options.prefix ?? '')).sort();
      const start = options.cursor ? names.findIndex((name) => name > options.cursor!) : 0;
      const page = start < 0 ? [] : names.slice(start, start + (options.limit ?? 1000));
      const complete = start < 0 || start + page.length >= names.length;
      return { keys: page.map((name) => ({ name, metadata: store.get(name)!.metadata ?? undefined })), list_complete: complete, cursor: complete ? undefined : page[page.length - 1] };
    }
  } as unknown as KVNamespace & { store: typeof store };
}

/**
 * Loads the Worker's real entry point, with the OAuth provider in front, under Node. The provider imports `cloudflare:workers`, which only
 * exists in workerd, so that one module is answered with a stub class (the provider uses it only to recognise WorkerEntrypoint handlers).
 * Call before anything imports src/entry.ts, and import it dynamically: static imports resolve before this hook is installed.
 */
export async function loadEntry() {
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier === 'cloudflare:workers') return { url: 'data:text/javascript,export class WorkerEntrypoint {}', shortCircuit: true };
      return next(specifier, context);
    }
  });
  return (await import('../src/entry.ts')).default;
}

/** An in-memory app with open sign-up, plus `signIn(email)` that runs the real magic-link flow and returns the session cookie. */
export function createAuthHarness(extraEnv: Record<string, unknown> = {}) {
  const { sqlite, db } = createDb();
  let message = '';
  const env = { DB: db, ENVIRONMENT: 'production', PUBLIC_HOSTNAME: 'tape.example', SIGNUPS: 'open', AUTH_SECRET: 'a'.repeat(64), AUTH_EMAIL_FROM: 'login@tape.example', ADMIN_EMAILS: 'boss@example.test', ...extraEnv, AUTH_EMAIL: { async send(email: { text: string }) { message = email.text; } } } as unknown as Env;
  const call = (path: string, init: RequestInit = {}) => worker.fetch(new Request('https://tape.example' + path, init), env);
  async function signIn(email: string) {
    const page = await call('/api/auth/signin');
    const csrfToken = (await page.text()).match(/name="csrfToken" value="([^"]+)"/)![1];
    const cookie = page.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
    message = '';
    const sent = await call('/api/auth/signin/email', { method: 'POST', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ csrfToken, email, callbackUrl: 'https://tape.example/' }) });
    const kept = [cookie, ...sent.headers.getSetCookie().map((value) => value.split(';')[0])].join('; ');
    const callback = await worker.fetch(new Request(message.match(/https:\/\/\S+/)![0], { headers: { cookie: kept } }), env);
    return callback.headers.getSetCookie().map((value) => value.split(';')[0]).filter((value) => value.includes('session-token=')).join('; ');
  }
  const api = (cookie: string, path: string, init: RequestInit = {}) => call(path, { ...init, headers: { cookie, origin: 'https://tape.example', ...(init.headers || {}) } });
  return { sqlite, env, signIn, api };
}

