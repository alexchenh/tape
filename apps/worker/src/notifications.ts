import { changed } from './audit.ts';
import type { D1Database } from './platform.ts';
import type { Viewer } from './tenancy.ts';

export type Notification = { id: string; eventId: string; title: string; body: string; createdAt: string; readAt: string | null };

/** How many a person sees. Older ones stay in the table; the feed is for what just happened. */
export const FEED_SIZE = 50;

export async function listNotifications(db: D1Database, viewer: Viewer): Promise<{ unread: number; notifications: Notification[] }> {
  const rows = await db.prepare(
    'SELECT id, event_id AS eventId, title, body, created_at AS createdAt, read_at AS readAt FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?'
  ).bind(viewer.id, FEED_SIZE).all<Notification>();
  const count = await db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL').bind(viewer.id).first<{ n: number }>();
  return { unread: count?.n ?? 0, notifications: rows.results };
}

/** Marks one of the viewer's notifications read, or all of them when no id is given. Returns whether any was unread. */
export async function markRead(db: D1Database, viewer: Viewer, id: string | null, now = new Date()): Promise<boolean> {
  const result = id === null
    ? await db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL').bind(now.toISOString(), viewer.id).run()
    : await db.prepare('UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL').bind(now.toISOString(), id, viewer.id).run();
  return changed(result);
}

/**
 * Marks a notification read by its id alone, for the link in the email that carries it: the person follows it from a mail client, often without a session.
 * The id is a random UUID, so holding it is the proof. Returns the event it is about, or null when there is no such notification.
 */
export async function openNotification(db: D1Database, id: string, now = new Date()): Promise<string | null> {
  const row = await db.prepare('SELECT event_id AS eventId FROM notifications WHERE id = ?').bind(id).first<{ eventId: string }>();
  if (!row) return null;
  await db.prepare('UPDATE notifications SET read_at = ? WHERE id = ? AND read_at IS NULL').bind(now.toISOString(), id).run();
  return row.eventId;
}
