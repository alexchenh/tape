import { changed } from './audit.ts';
import { alertSentence, money, priceAlertEmail } from './alert-email.ts';
import { publicOrigin } from './email-layout.ts';
import { consume, LIMITS } from './limits.ts';
import type { D1Database, Env } from './platform.ts';
import type { Viewer } from './tenancy.ts';

export type AlertSide = 'ask' | 'bid';
export type AlertDirection = 'below' | 'above';
/** What a person sets: the best ask or best bid, for one ticket type or any of them, at or below / at or above a price. */
export type AlertRule = { side: AlertSide; ticketType: string | null; direction: AlertDirection; priceCents: number };
/** `lastSentAt` is when the alert last fired (it wrote a notification, and emailed when it could). */
export type Alert = AlertRule & { id: string; matched: boolean; lastSentAt: string | null };

/** Alerts one person can have on one event. */
export const MAX_ALERTS_PER_EVENT = 10;
const MAX_PRICE_CENTS = 10_000_000;

export function parseAlertRule(body: unknown): AlertRule | null {
  if (typeof body !== 'object' || body === null) return null;
  const { side, ticketType, direction, priceCents } = body as Record<string, unknown>;
  if (side !== 'ask' && side !== 'bid') return null;
  if (direction !== 'below' && direction !== 'above') return null;
  if (!Number.isInteger(priceCents) || (priceCents as number) < 1 || (priceCents as number) > MAX_PRICE_CENTS) return null;
  if (ticketType !== null && ticketType !== undefined && (typeof ticketType !== 'string' || !ticketType.trim() || ticketType.length > 80)) return null;
  return { side, direction, priceCents: priceCents as number, ticketType: typeof ticketType === 'string' ? ticketType.trim() : null };
}

/** The best ask and best bid in one snapshot: per ticket type, and across all of them. */
type SnapshotPrices = { byType: Map<string, { ask: number | null; bid: number | null }>; any: { ask: number | null; bid: number | null } };

async function snapshotPrices(db: D1Database, observationId: string): Promise<SnapshotPrices> {
  const rows = await db.prepare(
    `SELECT ticket_type AS ticketType, MIN(CASE WHEN side = 'ask' THEN price_cents END) AS ask, MAX(CASE WHEN side = 'bid' THEN price_cents END) AS bid
     FROM quote_rows WHERE observation_id = ? AND status = 'available' AND price_cents IS NOT NULL GROUP BY ticket_type`
  ).bind(observationId).all<{ ticketType: string; ask: number | null; bid: number | null }>();
  const any = { ask: null as number | null, bid: null as number | null };
  const byType = new Map<string, { ask: number | null; bid: number | null }>();
  for (const row of rows.results) {
    byType.set(row.ticketType, { ask: row.ask, bid: row.bid });
    if (row.ask !== null) any.ask = any.ask === null ? row.ask : Math.min(any.ask, row.ask);
    if (row.bid !== null) any.bid = any.bid === null ? row.bid : Math.max(any.bid, row.bid);
  }
  return { byType, any };
}

/** The price an alert watches in a snapshot, or null when the snapshot has nothing for it (no listing of that type, or no bids). */
export const watchedPrice = (prices: SnapshotPrices, rule: AlertRule): number | null => (rule.ticketType === null ? prices.any : prices.byType.get(rule.ticketType))?.[rule.side] ?? null;
export const reaches = (rule: AlertRule, value: number) => rule.direction === 'below' ? value <= rule.priceCents : value >= rule.priceCents;

const latestObservation = (db: D1Database, eventId: string) => db.prepare(
  "SELECT observation_id AS observationId FROM snapshots WHERE event_id = ? AND status = 'complete' AND source = 'collector' ORDER BY observed_at DESC, observation_id DESC LIMIT 1"
).bind(eventId).first<{ observationId: string }>();

type AlertRow = { id: string; side: AlertSide; ticketType: string | null; direction: AlertDirection; priceCents: number; matched: number; lastSentAt: string | null };

/** The viewer's own alerts on an event. */
export async function listAlerts(db: D1Database, viewer: Viewer, eventId: string): Promise<Alert[]> {
  const rows = await db.prepare(
    'SELECT id, side, ticket_type AS ticketType, direction, price_cents AS priceCents, matched, last_sent_at AS lastSentAt FROM event_alerts WHERE user_id = ? AND event_id = ? ORDER BY created_at, rowid'
  ).bind(viewer.id, eventId).all<AlertRow>();
  return rows.results.map((row) => ({ ...row, matched: row.matched === 1 }));
}

/** An alert with the event it is on, for the page that lists every alert a person has. `ended` is true once collection for the event has stopped. */
export type AlertWithEvent = Alert & { event: { id: string; title: string; venue: string; startsAt: string; ended: boolean } };

/** The most alerts the all-events list returns. Past it `truncated` is true. A person has at most `MAX_ALERTS_PER_EVENT` on each event they track, so this is a backstop. */
export const MAX_ALERTS_LISTED = 500;

/** Everything the viewer has set, across their events, newest first. Only their own rows are ever read. `match` keeps the events whose name or venue contains it. */
export async function listAllAlerts(db: D1Database, viewer: Viewer, match: string | null = null, now = new Date()): Promise<{ alerts: AlertWithEvent[]; truncated: boolean }> {
  type Row = AlertRow & { eventId: string; title: string; venue: string; startsAt: string; collectionCutoffAt: string };
  const rows = await db.prepare(
    `SELECT a.id, a.side, a.ticket_type AS ticketType, a.direction, a.price_cents AS priceCents, a.matched, a.last_sent_at AS lastSentAt,
      e.id AS eventId, e.title, e.venue, e.starts_at AS startsAt, e.collection_cutoff_at AS collectionCutoffAt
     FROM event_alerts a JOIN events e ON e.id = a.event_id WHERE a.user_id = ?${match ? " AND instr(lower(e.title || ' ' || e.venue), lower(?)) > 0" : ''} ORDER BY a.created_at DESC, a.rowid DESC LIMIT ?`
  ).bind(viewer.id, ...match ? [match] : [], MAX_ALERTS_LISTED + 1).all<Row>();
  const alerts = rows.results.slice(0, MAX_ALERTS_LISTED).map(({ eventId, title, venue, startsAt, collectionCutoffAt, matched, ...alert }): AlertWithEvent => ({
    ...alert, matched: matched === 1, event: { id: eventId, title, venue, startsAt, ended: Date.parse(collectionCutoffAt) <= now.getTime() }
  }));
  return { alerts, truncated: rows.results.length > MAX_ALERTS_LISTED };
}

/** Whether the latest complete snapshot already meets the rule. An alert starts out matched then, so the first email is for the next time the price gets there, not for a price already on screen. */
async function meetsLatest(db: D1Database, eventId: string, rule: AlertRule): Promise<boolean> {
  const latest = await latestObservation(db, eventId);
  const current = latest ? watchedPrice(await snapshotPrices(db, latest.observationId), rule) : null;
  return current !== null && reaches(rule, current);
}

const isDuplicate = (error: unknown) => error instanceof Error && /UNIQUE/i.test(error.message);

export type CreateResult = { status: 'created'; alert: Alert } | { status: 'limit' | 'duplicate' };

/** Adds an alert. */
export async function createAlert(db: D1Database, viewer: Viewer, eventId: string, rule: AlertRule, now = new Date()): Promise<CreateResult> {
  const matched = await meetsLatest(db, eventId, rule);
  const id = crypto.randomUUID();
  try {
    const result = await db.prepare(
      `INSERT INTO event_alerts(id, user_id, event_id, side, ticket_type, direction, price_cents, matched, created_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM event_alerts WHERE user_id = ? AND event_id = ?) < ?`
    ).bind(id, viewer.id, eventId, rule.side, rule.ticketType, rule.direction, rule.priceCents, matched ? 1 : 0, now.toISOString(), viewer.id, eventId, MAX_ALERTS_PER_EVENT).run();
    if (!changed(result)) return { status: 'limit' };
  } catch (error) {
    if (isDuplicate(error)) return { status: 'duplicate' };
    throw error;
  }
  return { status: 'created', alert: { ...rule, id, matched, lastSentAt: null } };
}

/** Changes what an alert watches. It is checked against the latest snapshot like a new one, so an edit never emails about a price already on screen. */
export async function updateAlert(db: D1Database, viewer: Viewer, eventId: string, id: string, rule: AlertRule): Promise<'updated' | 'missing' | 'duplicate'> {
  const matched = await meetsLatest(db, eventId, rule);
  try {
    const result = await db.prepare('UPDATE event_alerts SET side = ?, ticket_type = ?, direction = ?, price_cents = ?, matched = ? WHERE id = ? AND user_id = ? AND event_id = ?')
      .bind(rule.side, rule.ticketType, rule.direction, rule.priceCents, matched ? 1 : 0, id, viewer.id, eventId).run();
    return changed(result) ? 'updated' : 'missing';
  } catch (error) {
    if (isDuplicate(error)) return 'duplicate';
    throw error;
  }
}

export async function deleteAlert(db: D1Database, viewer: Viewer, eventId: string, id: string): Promise<boolean> {
  return changed(await db.prepare('DELETE FROM event_alerts WHERE id = ? AND user_id = ? AND event_id = ?').bind(id, viewer.id, eventId).run());
}

type Watcher = AlertRow & { userId: string; email: string };

/**
 * Notifies the people whose alerts the snapshot just saved now meets. An alert fires when it turns from not met to met, and re-arms when it turns
 * back. Firing is one atomic step that writes the in-app notification and marks the alert matched, so a snapshot evaluated twice notifies once. The
 * email comes after and is best effort: a failed send, a missing email binding or a rate limit costs the email, not the notification.
 * A snapshot that has nothing for an alert (no bids, a ticket type that stopped listing) leaves it as it was. This never throws: the snapshot is already saved.
 */
export async function evaluateAlerts(env: Env, event: { id: string; title: string; timeZone: string }, observationId: string, observedAt: string, now = new Date()) {
  try {
    const watchers = await env.DB.prepare(
      `SELECT a.id, a.user_id AS userId, a.side, a.ticket_type AS ticketType, a.direction, a.price_cents AS priceCents, a.matched, a.last_sent_at AS lastSentAt, u.email
       FROM event_alerts a
       JOIN users u ON u.id = a.user_id AND u.archived_at IS NULL
       JOIN user_events ue ON ue.user_id = a.user_id AND ue.event_id = a.event_id
       WHERE a.event_id = ?`
    ).bind(event.id).all<Watcher>();
    if (!watchers.results.length) return;
    const prices = await snapshotPrices(env.DB, observationId);
    const origin = publicOrigin(env);
    for (const watcher of watchers.results) {
      const value = watchedPrice(prices, watcher);
      if (value === null) continue;
      const met = reaches(watcher, value);
      if (met === (watcher.matched === 1)) continue;
      if (!met) { await env.DB.prepare('UPDATE event_alerts SET matched = 0 WHERE id = ?').bind(watcher.id).run(); continue; }
      const notificationId = crypto.randomUUID();
      const stamp = now.toISOString();
      const [inserted] = await env.DB.batch([
        env.DB.prepare('INSERT INTO notifications(id, user_id, event_id, title, body, created_at) SELECT ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM event_alerts WHERE id = ? AND matched = 0)')
          .bind(notificationId, watcher.userId, event.id, `${event.title}: best ${watcher.side} is ${money(value)}`, `Your alert: ${alertSentence({ ...watcher, targetCents: watcher.priceCents })}.`, stamp, watcher.id),
        env.DB.prepare('UPDATE event_alerts SET matched = 1, last_sent_at = ? WHERE id = ?').bind(stamp, watcher.id)
      ]);
      if (!changed(inserted)) continue;
      if (!env.AUTH_EMAIL || !env.AUTH_EMAIL_FROM) continue;
      if (!await consume(env.DB, 'alert-email:user:' + watcher.userId, LIMITS.alertEmailPerUser) || !await consume(env.DB, 'alert-email:global', LIMITS.alertEmailGlobal)) {
        console.warn(JSON.stringify({ alert: watcher.id, outcome: 'email_rate_limited' }));
        continue;
      }
      try {
        await env.AUTH_EMAIL.send({ from: env.AUTH_EMAIL_FROM, to: watcher.email, ...priceAlertEmail({ eventTitle: event.title, side: watcher.side, ticketType: watcher.ticketType, direction: watcher.direction, targetCents: watcher.priceCents, valueCents: value, observedAt, timeZone: event.timeZone, url: `${origin}/events/${encodeURIComponent(event.id)}`, notificationId }) });
      } catch (error) {
        console.error(JSON.stringify({ alert: watcher.id, outcome: 'email_failed', message: error instanceof Error ? error.message : String(error) }));
      }
    }
  } catch (error) {
    console.error(JSON.stringify({ eventId: event.id, outcome: 'alerts_failed', message: error instanceof Error ? error.message : String(error) }));
  }
}
