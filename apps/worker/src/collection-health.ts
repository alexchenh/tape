// Price collection handles its own failures, so nothing crashes when it stops working. This reads the record of each try to
// say whether it is working, and emails the owner when it is not.
import { cadenceMinutes } from '../../../packages/contracts/src/index.ts';
import { failureReason, type CollectionHealth, type HealthState } from '../../../packages/contracts/src/health.ts';
import { loadEvents } from './collector/scheduler.ts';
import { publicOrigin, renderEmail } from './email-layout.ts';
import { consume } from './limits.ts';
import type { D1Database, Env } from './platform.ts';

const HOUR_MS = 3_600_000;
const RECENT_HOURS = 2;
/** Fewer tries than this say too little to call collection failing. */
const MIN_TRIES = 4;
/** The least time without a snapshot before an event counts as behind, so a fast schedule does not flap. */
const MIN_BEHIND_MS = 2 * HOUR_MS;
/** One email for each stretch this long that collection stays broken. */
const EMAIL_EVERY = { limit: 1, windowSeconds: 12 * 3600 };

export async function collectionHealth(db: D1Database, now = new Date()): Promise<CollectionHealth> {
  const since = new Date(now.getTime() - RECENT_HOURS * HOUR_MS).toISOString();
  const [events, recent, latest, states, firstTries, failures, global] = await Promise.all([
    loadEvents(db, { trackedOnly: true }),
    db.prepare("SELECT COUNT(*) AS tries, COALESCE(SUM(outcome IN ('complete', 'partial')), 0) AS succeeded FROM collection_attempts WHERE started_at > ?").bind(since).first<{ tries: number; succeeded: number }>(),
    db.prepare("SELECT event_id AS eventId, MAX(observed_at) AS at FROM snapshots WHERE source = 'collector' GROUP BY event_id").all<{ eventId: string; at: string }>(),
    db.prepare('SELECT event_id AS eventId, next_due_at AS nextDueAt FROM event_collection_state').all<{ eventId: string; nextDueAt: string | null }>(),
    db.prepare('SELECT event_id AS eventId, MIN(started_at) AS at FROM collection_attempts GROUP BY event_id').all<{ eventId: string; at: string }>(),
    db.prepare("SELECT a.event_id AS eventId, e.title, a.ended_at AS at, COALESCE(a.reason, a.outcome) AS reason FROM collection_attempts a JOIN events e ON e.id = a.event_id WHERE a.outcome NOT IN ('complete', 'partial') ORDER BY a.ended_at DESC LIMIT 10").all<CollectionHealth['failures'][number]>(),
    db.prepare("SELECT paused FROM collector_state WHERE state_id = 'global'").first<{ paused: number }>()
  ]);
  const lastByEvent = new Map(latest.results.map((row) => [row.eventId, row.at]));
  const dueByEvent = new Map(states.results.map((row) => [row.eventId, row.nextDueAt]));
  const firstTryByEvent = new Map(firstTries.results.map((row) => [row.eventId, row.at]));
  const collected = events.filter((event) => !event.paused && Date.parse(event.collectionCutoffAt) > now.getTime());
  const behind = collected.flatMap((event): CollectionHealth['behind'] => {
    const everyMinutes = cadenceMinutes(event, now);
    const lastCollectedAt = lastByEvent.get(event.id) ?? null;
    // An event with no snapshot yet has nothing to be stale, and its next try keeps moving on as tries fail, so it counts from its
    // first try whatever its schedule. One never tried counts once its first collection is overdue.
    const firstTry = lastCollectedAt ? undefined : firstTryByEvent.get(event.id);
    const from = lastCollectedAt ?? firstTry ?? dueByEvent.get(event.id);
    const allowed = firstTry ? MIN_BEHIND_MS : Math.max(2 * (everyMinutes ?? 0) * 60_000, MIN_BEHIND_MS);
    if (everyMinutes === null || !from || now.getTime() - Date.parse(from) <= allowed) return [];
    return [{ eventId: event.id, title: event.title, lastCollectedAt, everyMinutes }];
  });
  // Due for an hour and not even tried: the tick or the queue is not doing its work.
  const untried = collected.some((event) => { const due = dueByEvent.get(event.id); return !!due && now.getTime() - Date.parse(due) > HOUR_MS; });
  const tries = recent?.tries ?? 0, succeeded = recent?.succeeded ?? 0;
  const state: HealthState = global?.paused === 1 ? 'paused'
    : tries >= MIN_TRIES && succeeded * 2 < tries ? 'failing'
    : tries === 0 && untried ? 'stopped'
    : behind.length ? 'behind' : 'ok';
  const lastSuccessAt = latest.results.reduce<string | null>((newest, row) => !newest || row.at > newest ? row.at : newest, null);
  return { state, recent: { hours: RECENT_HOURS, tries, succeeded }, lastSuccessAt, behind, failures: failures.results };
}

/** Emails the owner while most tries are failing, or none are being made. Never throws, so the tick that calls it finishes. */
export async function alertOnUnhealthy(env: Env, now: Date): Promise<void> {
  if (!env.ALERT_EMAIL || !env.ALERT_EMAIL_FROM || !env.ALERT_EMAIL_TO || env.COLLECTOR_ENABLED !== 'true') return;
  try {
    const health = await collectionHealth(env.DB, now);
    if (health.state !== 'failing' && health.state !== 'stopped') return;
    if (!await consume(env.DB, 'health:email', EMAIL_EVERY, now.getTime())) return;
    const title = health.state === 'failing' ? 'Most price collections are failing' : 'Price collection has stopped';
    const { tries, succeeded, hours } = health.recent;
    const latest = health.failures[0];
    const details: Array<[string, string]> = [
      [`Last ${hours} hours`, `${succeeded} of ${tries} tries stored a snapshot`],
      ['Events behind', String(health.behind.length)],
      ...(latest ? [['Latest failure', `${failureReason(latest.reason)}: ${latest.title}`] as [string, string]] : [])
    ];
    const origin = publicOrigin(env), page = origin + '/settings/health';
    const lead = 'Prices are not updating as they should. You get this at most twice a day while it lasts.';
    await env.ALERT_EMAIL.send({
      from: env.ALERT_EMAIL_FROM, to: env.ALERT_EMAIL_TO, subject: 'Tape: ' + title,
      text: [lead, details.map(([name, value]) => `${name}: ${value}`).join('\n'), page].join('\n\n'),
      html: renderEmail({ origin, preheader: title, title, lead, details, button: { label: 'Open health', url: page }, footer: 'You get this because you run Tape.' })
    });
  } catch (error) { console.error(JSON.stringify({ outcome: 'health_alert_not_sent', message: error instanceof Error ? error.message : String(error) })); }
}
