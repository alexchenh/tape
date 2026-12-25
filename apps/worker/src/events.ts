import { zoneOffsetMs } from '../../../packages/contracts/src/index.ts';
import type { D1Database } from './platform.ts';
import { changed } from './audit.ts';

/** The most upcoming events one person can track. Ended ones stay on their list and don't count. */
export const MAX_EVENTS_PER_PERSON = 100;
/** The most upcoming events Tape follows for everyone together. Anyone can sign up and each event costs browser time, so this bounds the bill. */
export const MAX_ACTIVE_EVENTS = 500;
const CUTOFF_AFTER_START_MS = 7 * 60 * 60 * 1000;
const ORIGIN = 'https://www.crowdvolt.com';

export type NewEvent = {
  id: string;
  canonicalUrl: string;
  title: string;
  venue: string;
  city: string | null;
  startsAt: string;
  timeZone: string;
  collectionCutoffAt: string;
};

export type ParseResult = { ok: true; event: NewEvent } | { ok: false; code: string };

/** Turns a wall-clock time in an IANA zone ("2026-09-18T23:00") into an ISO string with its UTC offset. */
export function zonedLocalToIso(local: string, timeZone: string): string | null {
  const match = local.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const check = new Date(guess);
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day || check.getUTCHours() !== hour) return null;
  let instant = guess - zoneOffsetMs(guess, timeZone);
  const second = zoneOffsetMs(instant, timeZone);
  if (second !== guess - instant) instant = guess - second;
  const offsetMinutes = Math.round((guess - instant) / 60000);
  const sign = offsetMinutes < 0 ? '-' : '+';
  const abs = Math.abs(offsetMinutes);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:00${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

export function parseEventUrl(raw: string): { id: string; canonicalUrl: string } | null {
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  const slug = url.pathname.match(/^\/event\/([a-z0-9][a-z0-9-]{0,198})\/?$/)?.[1];
  return url.origin === ORIGIN && slug ? { id: slug, canonicalUrl: `${ORIGIN}/event/${slug}` } : null;
}

const SHORT_LINK = /^https:\/\/link\.crowdvolt\.com\/v\/[A-Za-z0-9_-]{1,32}\/?$/;

/** Whether the link is a CrowdVolt app share link (link.crowdvolt.com/v/<code>), which redirects to the event page. */
export function isShortLink(raw: string): boolean {
  return SHORT_LINK.test(raw);
}

/**
 * Follows a share link's single redirect to the event page and returns the canonical event, or null.
 * Only the exact share-link shape is ever fetched, and the redirect is not followed: its target must itself parse as an event URL.
 * The target's query string (share tracking, the sharer's id) is dropped by parseEventUrl.
 */
export async function resolveShortLink(raw: string, fetcher: typeof fetch = fetch): Promise<{ id: string; canonicalUrl: string } | null> {
  if (!isShortLink(raw)) return null;
  try {
    const response = await fetcher(raw, { redirect: 'manual', signal: AbortSignal.timeout(8000) });
    const location = response.headers.get('location');
    return response.status >= 300 && response.status < 400 && location ? parseEventUrl(new URL(location, raw).href) : null;
  } catch { return null; }
}

export function parseNewEvent(body: unknown, now = new Date()): ParseResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, code: 'invalid_event' };
  const value = body as Record<string, unknown>;
  const allowed = ['url', 'title', 'venue', 'city', 'startsAtLocal', 'timeZone'];
  if (Object.keys(value).some((key) => !allowed.includes(key))) return { ok: false, code: 'invalid_event' };
  const text = (field: unknown, max: number) => typeof field === 'string' && field.trim().length > 0 && field.trim().length <= max ? field.trim() : null;
  const title = text(value.title, 200);
  const venue = text(value.venue, 200);
  const city = value.city === undefined || value.city === null ? null : text(value.city, 100);
  if (value.city !== undefined && value.city !== null && !city) return { ok: false, code: 'invalid_event' };
  const timeZone = text(value.timeZone, 80);
  const startsAtLocal = text(value.startsAtLocal, 16);
  const rawUrl = text(value.url, 500);
  if (!title || !venue || !timeZone || !startsAtLocal || !rawUrl) return { ok: false, code: 'invalid_event' };

  const eventUrl = parseEventUrl(rawUrl);
  if (!eventUrl) return { ok: false, code: 'invalid_url' };

  try { new Intl.DateTimeFormat('en-US', { timeZone }); } catch { return { ok: false, code: 'invalid_time_zone' }; }
  const startsAt = zonedLocalToIso(startsAtLocal, timeZone);
  if (!startsAt) return { ok: false, code: 'invalid_start' };
  // Collection stops 7 hours after start, the same rule the seeded events use.
  const cutoffInstant = Date.parse(startsAt) + CUTOFF_AFTER_START_MS;
  if (cutoffInstant <= now.getTime()) return { ok: false, code: 'event_in_past' };
  return {
    ok: true,
    event: { id: eventUrl.id, canonicalUrl: eventUrl.canonicalUrl, title, venue, city, startsAt, timeZone, collectionCutoffAt: isoInZone(cutoffInstant, timeZone) }
  };
}

function isoInZone(instant: number, timeZone: string) {
  const offset = zoneOffsetMs(instant, timeZone);
  const local = new Date(instant + offset).toISOString().slice(0, 16);
  return zonedLocalToIso(local, timeZone) as string;
}

type StoredEvent = { id: string; canonicalUrl: string; title: string; venue: string; city: string | null; startsAt: string; timeZone: string; collectionCutoffAt: string; active: number };

/** `addedBy` is the user who adds it. It is recorded on insert and again when an inactive event is brought back. */
export async function trackEvent(db: D1Database, event: NewEvent, addedBy: string | null = null, now = new Date()): Promise<{ status: number; body: unknown }> {
  const stamp = now.toISOString();
  const inserted = await db.prepare(
    "INSERT INTO events(id, canonical_url, title, venue, city, starts_at, time_zone, collection_cutoff_at, active, metadata_source, added_by, created_at, updated_at) SELECT ?, ?, ?, ?, ?, ?, ?, ?, 1, 'dashboard:manual', ?, ?, ? WHERE (SELECT COUNT(*) FROM events WHERE active = 1 AND datetime(collection_cutoff_at) > datetime(?)) < ? AND NOT EXISTS (SELECT 1 FROM events WHERE id = ? OR canonical_url = ?)"
  ).bind(event.id, event.canonicalUrl, event.title, event.venue, event.city, event.startsAt, event.timeZone, event.collectionCutoffAt, addedBy, stamp, stamp, stamp, MAX_ACTIVE_EVENTS, event.id, event.canonicalUrl).run();
  if (changed(inserted)) return { status: 201, body: { accepted: true, event } };
  const existing = await db.prepare('SELECT id, canonical_url AS canonicalUrl, title, venue, city, starts_at AS startsAt, time_zone AS timeZone, collection_cutoff_at AS collectionCutoffAt, active FROM events WHERE id = ? OR canonical_url = ?').bind(event.id, event.canonicalUrl).first<StoredEvent>();
  if (!existing) return { status: 409, body: { error: 'tape_full' } };
  if (existing.id !== event.id) return { status: 409, body: { error: 'already_tracked' } };
  if (existing.active === 1) {
    const { active: _active, ...stored } = existing;
    return { status: 200, body: { accepted: true, alreadyTracked: true, event: stored } };
  }
  // The event row exists but is inactive (a seeded event). Track it again with the details just entered.
  const revived = await db.prepare(
    "UPDATE events SET title = ?, venue = ?, city = ?, starts_at = ?, time_zone = ?, collection_cutoff_at = ?, active = 1, metadata_source = 'dashboard:manual', added_by = ?, updated_at = ? WHERE id = ? AND active = 0 AND (SELECT COUNT(*) FROM events WHERE active = 1 AND datetime(collection_cutoff_at) > datetime(?)) < ?"
  ).bind(event.title, event.venue, event.city, event.startsAt, event.timeZone, event.collectionCutoffAt, addedBy, stamp, event.id, stamp, MAX_ACTIVE_EVENTS).run();
  if (!changed(revived)) return { status: 409, body: { error: 'tape_full' } };
  await db.prepare("UPDATE event_collection_state SET next_due_at = NULL, claimed_slot = NULL, attempts = 0, status = 'new', last_error = NULL, updated_at = ? WHERE event_id = ? AND lease_token IS NULL").bind(stamp, event.id).run();
  return { status: 201, body: { accepted: true, event } };
}
