import type { D1Database } from './platform.ts';
import { changed } from './audit.ts';
import { MAX_ACTIVE_EVENTS, MAX_EVENTS_PER_PERSON } from './events.ts';

export type Role = 'admin' | 'member';
export type Viewer = { id: string; email: string; role: Role; impersonatedBy?: { id: string; email: string } };

/**
 * Restricts an events query to the viewer's own list, admins included. Reading is not scoped any more: any signed-in person may read any
 * active event (see `canReadEvent`), and this is what "my events" means. `column` is the event id column in the query.
 */
export function mineScope(viewer: Viewer, column: string): { sql: string; binds: unknown[] } {
  return { sql: ` AND ${column} IN (SELECT event_id FROM user_events WHERE user_id = ?)`, binds: [viewer.id] };
}

/** True when some tracker is collecting: someone who tracks the event and has not paused their own collection. The scheduler uses the same rule. */
export const COLLECTING_TRACKER_SQL = 'EXISTS (SELECT 1 FROM user_events ue WHERE ue.event_id = {event} AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = ue.user_id AND u.collection_paused = 1))';

/**
 * Who tracks each event, earliest first, so the first one is who added it. Only admins get the column, since a member must never learn other
 * members' emails. `column` is the event id column in the query. Members get no extra SQL, so the field is absent from their rows.
 */
export function trackedBySelect(viewer: Viewer, column: string): string {
  return viewer.role === 'admin'
    ? `, (SELECT json_group_array(email) FROM (SELECT u.email AS email FROM user_events ue JOIN users u ON u.id = ue.user_id WHERE ue.event_id = ${column} ORDER BY ue.created_at, ue.user_id)) AS trackedBy`
    : '';
}

/** Turns the JSON text `trackedBySelect` produces into a list. Rows without it (members) pass through untouched. */
export function withTrackedBy<T extends object>(row: T): T extends { trackedBy?: unknown } ? Omit<T, 'trackedBy'> & { trackedBy?: string[] } : T & { trackedBy?: string[] } {
  const raw = (row as { trackedBy?: unknown }).trackedBy;
  return (typeof raw === 'string' ? { ...row, trackedBy: JSON.parse(raw) as string[] } : row) as never;
}

/** True when the event exists, tracked now or not, past or upcoming. Anyone signed in may read it, and its history stays. Callers answer 404 otherwise, never 403. */
export async function canReadEvent(db: D1Database, eventId: string): Promise<boolean> {
  return !!await db.prepare('SELECT 1 AS ok FROM events WHERE id = ?').bind(eventId).first();
}

/** True when the viewer tracks the event. Writes (refresh, schedule, snapshots) need this, except where an admin is allowed in. */
export async function tracksEvent(db: D1Database, viewer: Viewer, eventId: string): Promise<boolean> {
  return !!await db.prepare('SELECT 1 AS ok FROM user_events WHERE user_id = ? AND event_id = ?').bind(viewer.id, eventId).first();
}

export type WatchResult = 'added' | 'already' | 'full';

/** The condition on every insert into a watchlist: the person has a place free. Events that have ended don't take one. Binds the person, now and the limit. */
const HAS_ROOM = '(SELECT COUNT(*) FROM user_events ue JOIN events held ON held.id = ue.event_id WHERE ue.user_id = ? AND held.active = 1 AND datetime(held.collection_cutoff_at) > datetime(?)) < ?';

/** Whether the viewer can have this event on their list: it is there already, or they have a place free. Ask before adding an event to Tape for them. */
export async function hasRoomFor(db: D1Database, viewer: Viewer, eventId: string, now = new Date()): Promise<boolean> {
  if (await tracksEvent(db, viewer, eventId)) return true;
  return !!await db.prepare(`SELECT 1 AS ok WHERE ${HAS_ROOM}`).bind(viewer.id, now.toISOString(), MAX_EVENTS_PER_PERSON).first();
}

/** Adds the event to the viewer's watchlist. */
export async function watchEvent(db: D1Database, viewer: Viewer, eventId: string, now = new Date()): Promise<WatchResult> {
  const stamp = now.toISOString();
  const result = await db.prepare(`INSERT OR IGNORE INTO user_events(user_id, event_id, created_at) SELECT ?, ?, ? WHERE ${HAS_ROOM}`)
    .bind(viewer.id, eventId, stamp, viewer.id, stamp, MAX_EVENTS_PER_PERSON).run();
  if (changed(result)) return 'added';
  return await tracksEvent(db, viewer, eventId) ? 'already' : 'full';
}

/** Drops the event from the viewer's list. When nobody watches it any more it is deactivated, so it stops counting toward the global event cap. */
export type JoinResult = 'joined' | 'already' | 'full' | 'unavailable';

/**
 * Joins an event. An upcoming event nobody tracks is brought back first (and the joiner becomes who added it again), as long as the event cap
 * has room. An ended event cannot be joined, since nothing would be collected. The insert only happens while the event is active, so a join
 * cannot land on an event that was just deactivated.
 */
export async function joinEvent(db: D1Database, viewer: Viewer, eventId: string, now = new Date()): Promise<JoinResult> {
  const stamp = now.toISOString();
  // Before reviving anything, so a full list never leaves an event on Tape that nobody tracks.
  if (!await hasRoomFor(db, viewer, eventId, now)) return 'full';
  const revived = await db.prepare(
    `UPDATE events SET active = 1, added_by = ?, updated_at = ? WHERE id = ? AND active = 0 AND datetime(collection_cutoff_at) > datetime(?) AND (SELECT COUNT(*) FROM events WHERE active = 1 AND datetime(collection_cutoff_at) > datetime(?)) < ?`
  ).bind(viewer.id, stamp, eventId, stamp, stamp, MAX_ACTIVE_EVENTS).run();
  if (changed(revived)) await db.prepare("UPDATE event_collection_state SET next_due_at = NULL, claimed_slot = NULL, attempts = 0, status = 'new', last_error = NULL, updated_at = ? WHERE event_id = ? AND lease_token IS NULL").bind(stamp, eventId).run();
  const result = await db.prepare(`INSERT OR IGNORE INTO user_events(user_id, event_id, created_at) SELECT ?, id, ? FROM events WHERE id = ? AND active = 1 AND ${HAS_ROOM}`)
    .bind(viewer.id, stamp, eventId, viewer.id, stamp, MAX_EVENTS_PER_PERSON).run();
  if (changed(result)) return 'joined';
  return await tracksEvent(db, viewer, eventId) ? 'already' : 'unavailable';
}

export async function unwatchEvent(db: D1Database, viewer: Viewer, eventId: string, now = new Date()): Promise<boolean> {
  const result = await db.prepare('DELETE FROM user_events WHERE user_id = ? AND event_id = ?').bind(viewer.id, eventId).run();
  if (!changed(result)) return false;
  // Alerts follow tracking: stop tracking and they go, so tracking again does not bring back old ones.
  await db.prepare('DELETE FROM event_alerts WHERE user_id = ? AND event_id = ?').bind(viewer.id, eventId).run();
  await db.prepare('UPDATE events SET active = 0, updated_at = ? WHERE id = ? AND active = 1 AND NOT EXISTS (SELECT 1 FROM user_events WHERE event_id = ?)').bind(now.toISOString(), eventId, eventId).run();
  return true;
}

/**
 * Which snapshots a viewer may read: every collector snapshot, plus the agent snapshots they wrote themselves. Nobody sees another
 * user's agent data, admins included. `alias` is the snapshots table or alias in the query.
 */
export function snapshotScope(viewer: Viewer, alias: string): { sql: string; binds: unknown[] } {
  return { sql: ` AND (${alias}.source = 'collector' OR ${alias}.source_user_id = ?)`, binds: [viewer.id] };
}

export type Person = { name: string; avatarUrl: string | null; you: boolean };

/** First name and last initial ("Alex C."). Without a first name, the first word of the display name. Never derived from an email. */
export function displayName(row: { firstName: string | null; lastName: string | null; name: string | null }): string {
  const first = row.firstName?.trim() || row.name?.trim().split(/\s+/)[0] || '';
  if (!first) return 'Tape member';
  const last = row.lastName?.trim() || (row.firstName ? '' : row.name?.trim().split(/\s+/).slice(1).join(' ') ?? '');
  return last ? `${first} ${last[0].toUpperCase()}.` : first;
}

export type Tracking = { trackerCount: number; trackers: Person[]; addedBy: Person | null; idle: boolean };

const MAX_TRACKERS = 10;

/**
 * Who tracks each event, for the list. Names only, never emails or ids. Everyone counts toward `trackerCount`. People are listed unless they chose to hide their name and photo (NULL, never
 * asked, counts as shown; the viewer always sees themselves). Archived and blocked people are left out. Rows without a `users` row (local dev)
 * still count. `avatar` turns a stored key into a URL.
 */
export async function loadTracking(db: D1Database, viewer: Viewer, eventIds: string[], avatar: (key: string | null) => string | null): Promise<Map<string, Tracking>> {
  const out = new Map<string, Tracking>();
  if (eventIds.length === 0) return out;
  // One JSON value, not a value per event: D1 refuses a query with more than 100.
  const ids = JSON.stringify(eventIds);
  const listed = 'IN (SELECT value FROM json_each(?))';
  const rows = (await db.prepare(
    `SELECT ue.event_id AS eventId, ue.user_id AS userId, u.first_name AS firstName, u.last_name AS lastName, u.name AS name, u.avatar_key AS avatarKey, u.public_profile AS shown
     FROM user_events ue LEFT JOIN users u ON u.id = ue.user_id
     WHERE ue.event_id ${listed} AND (u.id IS NULL OR (u.archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM blocked_emails b WHERE lower(b.email) = lower(u.email))))
     ORDER BY ue.created_at, ue.user_id`
  ).bind(ids).all<{ eventId: string; userId: string; firstName: string | null; lastName: string | null; name: string | null; avatarKey: string | null; shown: number | null }>()).results;
  const adders = (await db.prepare(
    `SELECT e.id AS eventId, e.added_by AS userId, u.first_name AS firstName, u.last_name AS lastName, u.name AS name, u.avatar_key AS avatarKey, u.public_profile AS shown
     FROM events e JOIN users u ON u.id = e.added_by
     WHERE e.id ${listed} AND u.archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM blocked_emails b WHERE lower(b.email) = lower(u.email))`
  ).bind(ids).all<{ eventId: string; userId: string; firstName: string | null; lastName: string | null; name: string | null; avatarKey: string | null; shown: number | null }>()).results;
  const idle = new Set((await db.prepare(`SELECT e.id AS id FROM events e WHERE e.id ${listed} AND NOT ${COLLECTING_TRACKER_SQL.replace('{event}', 'e.id')}`).bind(ids).all<{ id: string }>()).results.map((row) => row.id));
  const person = (row: { userId: string; firstName: string | null; lastName: string | null; name: string | null; avatarKey: string | null; shown: number | null }): Person | null => {
    const you = row.userId === viewer.id;
    if (!you && row.shown === 0) return null;
    return { name: displayName(row), avatarUrl: avatar(row.avatarKey), you };
  };
  for (const id of eventIds) out.set(id, { trackerCount: 0, trackers: [], addedBy: null, idle: idle.has(id) });
  const mine: Array<[string, Person]> = [];
  for (const row of rows) {
    const entry = out.get(row.eventId)!;
    entry.trackerCount += 1;
    const listed = person(row);
    if (!listed) continue;
    if (listed.you) mine.push([row.eventId, listed]);
    else if (entry.trackers.length < MAX_TRACKERS) entry.trackers.push(listed);
  }
  for (const [eventId, you] of mine) out.get(eventId)!.trackers.unshift(you);
  for (const entry of out.values()) entry.trackers = entry.trackers.slice(0, MAX_TRACKERS);
  for (const row of adders) out.get(row.eventId)!.addedBy = person(row);
  return out;
}
