import { autoCadenceTiers, cadenceMinutes, dueAfter, validCadenceChoice, type EventConfig } from '../../../packages/contracts/src/index.ts';
import { loadEvents } from './collector/scheduler.ts';
import { changed } from './audit.ts';
import type { D1Database } from './platform.ts';

const TICK_MS = 15 * 60 * 1000;

export type SchedulePatch = { paused: boolean } | { cadence: (number | null)[] };

/** `{ paused }` is the admin's per-event switch. `{ cadence }` is one entry per tier, null for the default, and is the caller's own choice. */
export function parseSchedulePatch(body: unknown): { ok: true; patch: SchedulePatch } | { ok: false } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false };
  const value = body as Record<string, unknown>;
  if (Object.keys(value).length !== 1) return { ok: false };
  if (typeof value.paused === 'boolean') return { ok: true, patch: { paused: value.paused } };
  if (validCadenceChoice(value.cadence)) return { ok: true, patch: { cadence: value.cadence } };
  return { ok: false };
}

function nextTick(from: number) {
  return Math.ceil(from / TICK_MS) * TICK_MS;
}

async function scheduleView(db: D1Database, event: EventConfig, now: Date, viewerId: string) {
  const mine = await db.prepare('SELECT cadence FROM user_events WHERE user_id = ? AND event_id = ?').bind(viewerId, event.id).first<{ cadence: string | null }>();
  const chosen = mine?.cadence ? JSON.parse(mine.cadence) : null;
  const state = await db.prepare('SELECT next_due_at AS nextDueAt, status, last_error AS lastError FROM event_collection_state WHERE event_id = ?').bind(event.id).first<{ nextDueAt: string | null; status: string; lastError: string | null }>();
  const minutes = cadenceMinutes(event, now);
  const due = state?.nextDueAt ? Date.parse(state.nextDueAt) : now.getTime();
  const next = nextTick(Math.max(now.getTime(), Number.isFinite(due) ? due : now.getTime()));
  const running = minutes !== null && !event.paused && next < Date.parse(event.collectionCutoffAt);
  return {
    paused: event.paused === true,
    /** Whether the viewer tracks the event, which is what lets them speed it up. */
    tracking: mine !== null,
    /** The viewer's own pick per tier, null where they kept the default. */
    mine: validCadenceChoice(chosen) ? chosen : null,
    minutes,
    timeZone: event.timeZone,
    nextRunAt: running ? new Date(next).toISOString() : null,
    status: state?.status ?? 'new',
    lastError: state?.lastError ?? null,
    tiers: autoCadenceTiers(event).map((tier) => ({ ...tier, state: now.getTime() >= Date.parse(tier.until) ? 'past' : tier.from === null || now.getTime() >= Date.parse(tier.from) ? 'current' : 'upcoming' }))
  };
}

export async function getSchedule(db: D1Database, eventId: string, viewerId: string, now = new Date()) {
  const event = (await loadEvents(db)).find((item) => item.id === eventId);
  if (!event) return { status: 404, body: { error: 'not_tracked' } };
  return { status: 200, body: { schedule: await scheduleView(db, event, now, viewerId) } };
}

export async function updateSchedule(db: D1Database, eventId: string, viewerId: string, patch: { paused: boolean }, now = new Date()) {
  const event = (await loadEvents(db)).find((item) => item.id === eventId);
  if (!event) return { status: 404, body: { error: 'not_tracked' } };
  const wasPaused = event.paused === true;
  await db.prepare('UPDATE events SET collection_paused = ?, updated_at = ? WHERE id = ? AND active = 1').bind(patch.paused ? 1 : 0, now.toISOString(), eventId).run();
  const updated = { ...event, paused: patch.paused };
  if (wasPaused && !patch.paused) await reschedule(db, updated, now);
  return { status: 200, body: { schedule: await scheduleView(db, updated, now, viewerId) } };
}

/** Saves the viewer's own cadence for an event they track, then re-times the next run so a faster pick takes effect without waiting out the old gap. */
export async function updateCadence(db: D1Database, eventId: string, viewerId: string, cadence: (number | null)[], now = new Date()) {
  const stored = cadence.every((entry) => entry === null) ? null : JSON.stringify(cadence);
  const result = await db.prepare('UPDATE user_events SET cadence = ? WHERE user_id = ? AND event_id = ?').bind(stored, viewerId, eventId).run();
  if (!changed(result)) return { status: 409, body: { error: 'not_tracking' } };
  const event = (await loadEvents(db)).find((item) => item.id === eventId);
  if (!event) return { status: 404, body: { error: 'not_tracked' } };
  await reschedule(db, event, now);
  return { status: 200, body: { schedule: await scheduleView(db, event, now, viewerId) } };
}

async function reschedule(db: D1Database, event: EventConfig, now: Date) {
  const last = await db.prepare('SELECT MAX(observed_at) AS observedAt FROM snapshots WHERE event_id = ? AND source = \'collector\'').bind(event.id).first<{ observedAt: string | null }>();
  const minutes = cadenceMinutes(event, now);
  const lastMs = last?.observedAt ? Date.parse(last.observedAt) : NaN;
  const dueAt = minutes !== null && Number.isFinite(lastMs) ? dueAfter(event, lastMs, minutes) : null;
  await db.prepare('UPDATE event_collection_state SET next_due_at = ?, updated_at = ? WHERE event_id = ? AND lease_token IS NULL').bind(dueAt, now.toISOString(), event.id).run();
}
