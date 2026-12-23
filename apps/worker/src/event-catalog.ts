// Events found on the marketplace, kept so a search can be answered at once and without a browser. The whole list is read once a week,
// and whatever a live search finds in between is added to it.
import { changed } from './audit.ts';
import type { FoundEvent } from './collector/event-page.ts';
import { listEvents } from './collector/event-search.ts';
import type { D1Database, Env } from './platform.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const RESULTS = 20;
/** How long after its start an event is still offered. */
const RUNS_FOR = 8 * HOUR;
/** An event that three weekly reads in a row did not see was cancelled or hidden. */
const FORGET_AFTER = 22 * DAY;

const iso = (time: number) => new Date(time).toISOString();
const words = (value: string) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}&]+/u).filter(Boolean);

/** The events still to come in which every word of the query starts a word, soonest first. */
export async function searchCatalog(db: D1Database, query: string, now = Date.now()): Promise<FoundEvent[]> {
  const terms = words(query).slice(0, 10);
  if (!terms.length) return [];
  const rows = await db.prepare(`SELECT slug, title, venue, city, starts_at AS startsAt, time_zone AS timeZone FROM event_catalog WHERE starts_at > ? ${'AND instr(search_text, ?) > 0 '.repeat(terms.length)}ORDER BY starts_at, slug LIMIT ?`)
    .bind(iso(now - RUNS_FOR), ...terms.map((term) => ' ' + term), RESULTS).all<FoundEvent>();
  return rows.results;
}

export async function saveFound(db: D1Database, events: FoundEvent[], now = Date.now()) {
  if (!events.length) return;
  const rows = events.map((event) => ({ ...event, text: words([event.title, ...event.performers ?? [], event.venue, event.city ?? ''].join(' ')).map((word) => ' ' + word).join('') }));
  await db.prepare(`INSERT INTO event_catalog(slug, title, venue, city, starts_at, time_zone, search_text, seen_at)
    SELECT json_extract(value, '$.slug'), json_extract(value, '$.title'), json_extract(value, '$.venue'), json_extract(value, '$.city'), json_extract(value, '$.startsAt'), json_extract(value, '$.timeZone'), json_extract(value, '$.text'), ?
    FROM json_each(?) WHERE true
    ON CONFLICT(slug) DO UPDATE SET title = excluded.title, venue = excluded.venue, city = excluded.city, starts_at = excluded.starts_at, time_zone = excluded.time_zone, search_text = excluded.search_text, seen_at = excluded.seen_at`)
    .bind(iso(now), JSON.stringify(rows)).run();
}

/** Reads the whole list when the last read is a week old. Runs from the six-hourly tick, so a read that fails is tried again the next day. */
export async function refreshCatalog(env: Env, now = Date.now()) {
  if (!env.KERNEL_API_KEY) return;
  await env.DB.prepare('INSERT OR IGNORE INTO event_catalog_state(id) VALUES (1)').run();
  // An hour's slack, so a tick that arrives a moment early is not put off to the next one.
  const claim = await env.DB.prepare('UPDATE event_catalog_state SET attempted_at = ? WHERE id = 1 AND (refreshed_at IS NULL OR refreshed_at <= ?) AND (attempted_at IS NULL OR attempted_at <= ?)')
    .bind(iso(now), iso(now - 7 * DAY + HOUR), iso(now - DAY + HOUR)).run();
  if (!changed(claim)) return;
  const known = await env.DB.prepare('SELECT DISTINCT city FROM event_catalog WHERE city IS NOT NULL').all<{ city: string }>();
  const found = await listEvents(known.results.map((row) => row.city), async () => env.KERNEL_API_KEY ?? null);
  if (!found?.length) { console.log(JSON.stringify({ outcome: 'catalog_refresh_failed' })); return; }
  await saveFound(env.DB, found, now);
  await env.DB.prepare('DELETE FROM event_catalog WHERE starts_at <= ? OR seen_at <= ?').bind(iso(now - RUNS_FOR), iso(now - FORGET_AFTER)).run();
  await env.DB.prepare('UPDATE event_catalog_state SET refreshed_at = ? WHERE id = 1').bind(iso(now)).run();
  console.log(JSON.stringify({ outcome: 'catalog_refreshed', events: found.length }));
}
