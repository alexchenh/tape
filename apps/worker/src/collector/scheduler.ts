import {
  cadenceMinutes,
  nextDueAt,
  validateObservation,
  validCadenceChoice,
  type CrowdVoltObservation,
  type EventConfig
} from '../../../../packages/contracts/src/index.ts';
import type { BrowserCollectionInput, BrowserCollectionResult } from './types.ts';
import type { D1Database, Env } from '../platform.ts';
import { changed } from '../audit.ts';
import { evaluateAlerts } from '../alerts.ts';

interface EventRow {
  id: string;
  canonicalUrl: string;
  title: string;
  venue: string;
  startsAt: string;
  timeZone: string;
  collectionCutoffAt: string;
  metadataSource: string;
  active: number;
  paused: number;
}

interface EventStateRow {
  eventId: string;
  nextDueAt: string | null;
  claimedSlot: string | null;
  leaseToken: string | null;
  leaseExpiresAt: string | null;
  attempts: number;
}

interface ExistingRun {
  observedAt: string;
  status: 'complete' | 'partial';
}

/** A claim on one event's slot. `startedAt` is when the browser time began, for the attempt record and the Kernel budget. */
export type Lease = { token: string; dueSlot: string; attempts: number; startedAt: string; source: 'cron' | 'refresh' };
type AttemptOutcome = 'complete' | 'partial' | 'quarantined' | 'blocked' | 'failed' | 'error';

const LEASE_MS = 180000;
const MAX_ATTEMPTS = 5;
// KERNEL's free plan allows 5 browsers at once. Collections get 2, leaving room for an event lookup and the account login and session check.
const MAX_CONCURRENT_COLLECTIONS = 2;

function parseEvent(row: EventRow): EventConfig | null {
  if (
    !row.id || !row.title || !row.venue || !row.timeZone || !row.metadataSource
    || Number.isNaN(Date.parse(row.startsAt))
    || Number.isNaN(Date.parse(row.collectionCutoffAt))
  ) return null;
  try {
    const url = new URL(row.canonicalUrl);
    if (url.origin !== 'https://www.crowdvolt.com' || !url.pathname.startsWith('/event/')) return null;
    new Intl.DateTimeFormat('en-US', { timeZone: row.timeZone });
  } catch {
    return null;
  }
  return {
    id: row.id,
    canonicalUrl: row.canonicalUrl,
    title: row.title,
    venue: row.venue,
    startsAt: row.startsAt,
    timeZone: row.timeZone,
    collectionCutoffAt: row.collectionCutoffAt,
    metadataSource: row.metadataSource,
    active: row.active === 1,
    paused: row.paused === 1
  };
}

function eventState(row: Record<string, unknown>): EventStateRow | null {
  if (typeof row.eventId !== 'string' || typeof row.attempts !== 'number') return null;
  const optionalString = (value: unknown) => typeof value === 'string' ? value : null;
  return {
    eventId: row.eventId,
    nextDueAt: optionalString(row.nextDueAt),
    claimedSlot: optionalString(row.claimedSlot),
    leaseToken: optionalString(row.leaseToken),
    leaseExpiresAt: optionalString(row.leaseExpiresAt),
    attempts: row.attempts
  };
}

async function isPaused(db: D1Database) {
  const state = await db.prepare("SELECT paused FROM collector_state WHERE state_id = 'global'").first<{ paused: number }>();
  return state?.paused === 1;
}

/** `trackedOnly` limits the result to events at least one user tracks and has not paused, which is what the collector runs; an event nobody wants updated is not billed. */
export async function loadEvents(db: D1Database, { trackedOnly = false } = {}) {
  const result = await db.prepare(
    'SELECT id, canonical_url AS canonicalUrl, title, venue, starts_at AS startsAt, time_zone AS timeZone, collection_cutoff_at AS collectionCutoffAt, metadata_source AS metadataSource, active, collection_paused AS paused FROM events WHERE active = 1' + (trackedOnly ? ' AND id IN (SELECT event_id FROM user_events ue WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id = ue.user_id AND u.collection_paused = 1))' : '') + ' ORDER BY starts_at'
  ).all<EventRow>();
  const events = result.results.map(parseEvent).filter((event): event is EventConfig => event !== null);
  const choices = await loadCadenceChoices(db);
  return events.map((event) => ({ ...event, cadenceOverrides: choices.get(event.id) }));
}

/** The fastest cadence anyone tracking each event chose per tier. People who paused their collection do not speed anything up. */
export async function loadCadenceChoices(db: D1Database) {
  const rows = await db.prepare(
    'SELECT ue.event_id AS eventId, ue.cadence AS cadence FROM user_events ue WHERE ue.cadence IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = ue.user_id AND u.collection_paused = 1)'
  ).all<{ eventId: string; cadence: string }>();
  const fastest = new Map<string, (number | null)[]>();
  for (const row of rows.results) {
    let choice: unknown;
    try { choice = JSON.parse(row.cadence); } catch { continue; }
    if (!validCadenceChoice(choice)) continue;
    const merged = fastest.get(row.eventId) ?? choice.map(() => null as number | null);
    choice.forEach((minutes, tier) => { if (minutes !== null && (merged[tier] === null || minutes < merged[tier]!)) merged[tier] = minutes; });
    fastest.set(row.eventId, merged);
  }
  return fastest;
}

async function loadStates(db: D1Database, eventId?: string) {
  const result = await db.prepare(
    `SELECT event_id AS eventId, next_due_at AS nextDueAt, claimed_slot AS claimedSlot, lease_token AS leaseToken, lease_expires_at AS leaseExpiresAt, attempts FROM event_collection_state${eventId ? ' WHERE event_id = ?' : ''}`
  ).bind(...(eventId ? [eventId] : [])).all<Record<string, unknown>>();
  return new Map(result.results.map(eventState).filter((state): state is EventStateRow => state !== null).map((state) => [state.eventId, state]));
}

async function acquireLease(db: D1Database, event: EventConfig, scheduledAt: Date, source: Lease['source']): Promise<Lease | null> {
  const manual = source === 'refresh';
  const token = crypto.randomUUID();
  const now = new Date(Math.max(Date.now(), scheduledAt.getTime()));
  const expiresAt = new Date(now.getTime() + LEASE_MS).toISOString();
  const slot = manual ? 'COALESCE(claimed_slot, ?)' : 'COALESCE(claimed_slot, COALESCE(next_due_at, ?))';
  const due = manual ? '' : ' AND (next_due_at IS NULL OR next_due_at <= ?)';
  const unpaused = manual ? '' : " AND EXISTS (SELECT 1 FROM collector_state WHERE state_id = 'global' AND paused = 0)";
  const eventUnpaused = manual ? '' : ' AND collection_paused = 0';
  const capacity = ' AND (SELECT COUNT(*) FROM event_collection_state WHERE lease_token IS NOT NULL AND lease_expires_at > ?) < ?';
  const result = await db.prepare(
    `UPDATE event_collection_state SET claimed_slot = ${slot}, lease_token = ?, lease_expires_at = ?, attempts = attempts + 1, status = 'collecting', last_error = NULL, updated_at = ? WHERE event_id = ? AND (lease_token IS NULL OR lease_expires_at <= ?)${due} AND EXISTS (SELECT 1 FROM events WHERE id = ? AND active = 1 AND collection_cutoff_at > ?${eventUnpaused})${unpaused}${capacity}`
  ).bind(scheduledAt.toISOString(), token, expiresAt, now.toISOString(), event.id, now.toISOString(), ...(manual ? [] : [scheduledAt.toISOString()]), event.id, now.toISOString(), now.toISOString(), MAX_CONCURRENT_COLLECTIONS).run();
  if (!changed(result)) return null;
  const claimed = await db.prepare('SELECT claimed_slot AS claimedSlot, attempts FROM event_collection_state WHERE event_id = ? AND lease_token = ?').bind(event.id, token).first<{ claimedSlot: string; attempts: number }>();
  if (!claimed) return null;
  return { token, dueSlot: claimed.claimedSlot, attempts: claimed.attempts, startedAt: now.toISOString(), source };
}

async function existingSlot(db: D1Database, eventId: string, dueSlot: string) {
  return db.prepare('SELECT observed_at AS observedAt, status FROM collection_runs WHERE event_id = ? AND due_slot = ?').bind(eventId, dueSlot).first<ExistingRun>();
}

async function reconcileExistingSlot(db: D1Database, event: EventConfig, token: string, run: ExistingRun, now: Date) {
  const next = nextDueAt(event, now.toISOString(), now);
  await db.prepare(
    "UPDATE event_collection_state SET next_due_at = ?, claimed_slot = NULL, lease_token = NULL, lease_expires_at = NULL, attempts = 0, status = ?, last_error = NULL, updated_at = ? WHERE event_id = ? AND lease_token = ?"
  ).bind(next, run.status, now.toISOString(), event.id, token).run();
}

async function baselineRows(db: D1Database, eventId: string) {
  const row = await db.prepare(
    "SELECT COUNT(*) AS count FROM quote_rows WHERE observation_id = (SELECT observation_id FROM snapshots WHERE event_id = ? AND status = 'complete' AND source = 'collector' ORDER BY observed_at DESC LIMIT 1) AND status = 'available' AND price_cents IS NOT NULL"
  ).bind(eventId).first<{ count: number }>();
  return row && row.count > 0 ? row.count : undefined;
}

export async function payloadHash(value: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Who wrote a snapshot. Agent snapshots are visible only to `userId` and never count as the event's collector data. */
export type Provenance = { source: 'collector' } | { source: 'agent'; userId: string; tokenId: string };

/**
 * The statements that store one validated observation: its run, snapshot and quote rows. The collector and the agent endpoint both use
 * them. `guard` is a SQL condition each insert must satisfy (the collector's lease, or the event still being active), so a lost lease inserts nothing.
 */
export function observationStatements(db: D1Database, eventId: string, observation: CrowdVoltObservation, status: 'complete' | 'partial', hash: string, dueSlot: string, provenance: Provenance, guard: { sql: string; binds: unknown[] }, now = new Date().toISOString()) {
  const agent = provenance.source === 'agent' ? provenance : null;
  return [
    db.prepare(
      `INSERT INTO collection_runs(run_id, event_id, observation_id, observed_at, collected_started_at, collected_ended_at, status, collector_version, manifest_version, payload_hash, created_at, due_slot, source) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${guard.sql}`
    ).bind(observation.runId, eventId, observation.observationId, observation.observedAt, observation.collectedStartedAt, observation.collectedEndedAt, status, observation.collectorVersion, observation.manifestVersion, hash, now, dueSlot, provenance.source, ...guard.binds),
    db.prepare(
      `INSERT INTO snapshots(observation_id, run_id, event_id, observed_at, status, currency, price_basis, buy_price_cents, sell_price_cents, metadata_floor_cents, ask_state, bid_state, ask_rows_seen, bid_rows_seen, payload_hash, created_at, source, source_user_id, source_token_id) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${guard.sql}`
    ).bind(observation.observationId, observation.runId, eventId, observation.observedAt, status, observation.currency, observation.priceBasis, observation.headline.buyPriceCents, observation.headline.sellPriceCents, observation.headline.metadataFloorCents, observation.traversal.ask.state, observation.traversal.bid.state, observation.traversal.ask.rowsSeen, observation.traversal.bid.rowsSeen, hash, now, provenance.source, agent?.userId ?? null, agent?.tokenId ?? null, ...guard.binds),
    ...observation.rows.map((row) => db.prepare(
      `INSERT INTO quote_rows(observation_id, side, rank, ticket_type, price_cents, quantity_min, quantity_max, status) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ${guard.sql}`
    ).bind(observation.observationId, row.side, row.rank, row.ticketType, row.priceCents, row.quantityMin, row.quantityMax, row.status, ...guard.binds))
  ];
}

/** The attempt row for a finished claim. It must sit before the statement that clears the lease, because it is guarded by it. */
function attemptStatement(db: D1Database, event: EventConfig, lease: Lease, outcome: AttemptOutcome, reason: string | null, endedAt: string) {
  return db.prepare('INSERT INTO collection_attempts(event_id, due_slot, source, started_at, ended_at, outcome, reason) SELECT ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM event_collection_state WHERE event_id = ? AND lease_token = ?)')
    .bind(event.id, lease.dueSlot, lease.source, lease.startedAt, endedAt, outcome, reason, event.id, lease.token);
}

async function commitObservation(db: D1Database, event: EventConfig, lease: Lease, observation: CrowdVoltObservation, status: 'complete' | 'partial', scheduledAt: Date) {
  const { token, dueSlot } = lease;
  const now = new Date().toISOString();
  const hash = await payloadHash(observation);
  const next = nextDueAt(event, scheduledAt.toISOString(), scheduledAt);
  const guard = { sql: 'EXISTS (SELECT 1 FROM event_collection_state WHERE event_id = ? AND lease_token = ?)', binds: [event.id, token] };
  const statements = [
    ...observationStatements(db, event.id, observation, status, hash, dueSlot, { source: 'collector' }, guard, now),
    db.prepare(
      "INSERT OR IGNORE INTO manifest_versions(version, validated_events, status, created_at) SELECT ?, 1, 'candidate', ? WHERE EXISTS (SELECT 1 FROM event_collection_state WHERE event_id = ? AND lease_token = ?)"
    ).bind(observation.manifestVersion, now, event.id, token),
    attemptStatement(db, event, lease, status, null, now),
    db.prepare(
      "UPDATE event_collection_state SET next_due_at = ?, claimed_slot = NULL, lease_token = NULL, lease_expires_at = NULL, attempts = 0, status = ?, last_error = NULL, updated_at = ? WHERE event_id = ? AND lease_token = ?"
    ).bind(next, status, now, event.id, token)
  ];
  const results = await db.batch(statements);
  if (!results[0] || !changed(results[0])) throw new Error('lease_lost');
}

async function quarantine(db: D1Database, event: EventConfig, lease: Lease, runId: string, codes: string[], reason: string, scheduledAt: Date) {
  const { token } = lease;
  const now = scheduledAt.toISOString();
  const next = nextDueAt(event, now, scheduledAt);
  await db.batch([
    db.prepare('INSERT OR REPLACE INTO quarantined_runs(run_id, event_id, reason_code, created_at) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM event_collection_state WHERE event_id = ? AND lease_token = ?)')
      .bind(runId, event.id, codes.slice(0, 10).join(','), now, event.id, token),
    db.prepare('INSERT INTO coverage_gaps(event_id, observed_at, reason, details_json) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM event_collection_state WHERE event_id = ? AND lease_token = ?)')
      .bind(event.id, now, reason, JSON.stringify({ reasonCodes: codes.slice(0, 10) }), event.id, token),
    attemptStatement(db, event, lease, 'quarantined', codes.slice(0, 10).join(','), new Date().toISOString()),
    db.prepare("UPDATE event_collection_state SET next_due_at = ?, claimed_slot = NULL, lease_token = NULL, lease_expires_at = NULL, attempts = 0, status = 'quarantined', last_error = ?, updated_at = ? WHERE event_id = ? AND lease_token = ?")
      .bind(next, reason, now, event.id, token)
  ]);
}

async function failClaim(db: D1Database, event: EventConfig, lease: Lease, reason: string, scheduledAt: Date, blocked = false) {
  const { token, attempts } = lease;
  const exhausted = attempts >= MAX_ATTEMPTS;
  const retryDelay = Math.min(3600, Math.max(30, 2 ** Math.min(attempts, 8) * 30));
  const next = exhausted
    ? nextDueAt(event, scheduledAt.toISOString(), scheduledAt)
    : new Date(scheduledAt.getTime() + retryDelay * 1000).toISOString();
  const state = blocked ? 'blocked' : exhausted ? 'failed' : 'retry_wait';
  const update = exhausted
    ? db.prepare('UPDATE event_collection_state SET next_due_at = ?, claimed_slot = NULL, lease_token = NULL, lease_expires_at = NULL, attempts = 0, status = ?, last_error = ?, updated_at = ? WHERE event_id = ? AND lease_token = ?')
      .bind(next, state, reason, scheduledAt.toISOString(), event.id, token)
    : db.prepare('UPDATE event_collection_state SET next_due_at = ?, lease_token = NULL, lease_expires_at = NULL, attempts = ?, status = ?, last_error = ?, updated_at = ? WHERE event_id = ? AND lease_token = ?')
      .bind(next, attempts, state, reason, scheduledAt.toISOString(), event.id, token);
  await db.batch([
    ...(blocked || exhausted ? [db.prepare('INSERT INTO coverage_gaps(event_id, observed_at, reason, details_json) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM event_collection_state WHERE event_id = ? AND lease_token = ?)')
      .bind(event.id, scheduledAt.toISOString(), blocked ? reason : 'retries_exhausted', JSON.stringify({ reasonCode: reason, attempts }), event.id, token)] : []),
    attemptStatement(db, event, lease, blocked ? 'blocked' : reason === 'collection_internal_error' ? 'error' : 'failed', reason, new Date().toISOString()),
    update
  ]);
}

type CollectObservation = (input: BrowserCollectionInput) => Promise<BrowserCollectionResult>;

async function processClaim(db: D1Database, env: Env, event: EventConfig, lease: Lease, scheduledAt: Date, collect: CollectObservation) {
  const existing = await existingSlot(db, event.id, lease.dueSlot);
  if (existing) {
    await reconcileExistingSlot(db, event, lease.token, existing, scheduledAt);
    return 'duplicate';
  }
  const result: BrowserCollectionResult = await collect({
    token: env.KERNEL_API_KEY,
    event,
    dueSlot: lease.dueSlot,
    collectorVersion: env.COLLECTOR_VERSION || '0.2.0'
  });
  if (result.kind === 'blocked') {
    await failClaim(db, event, lease, result.reason, scheduledAt, true);
    return 'blocked';
  }
  if (result.kind === 'failed') {
    await failClaim(db, event, lease, result.reason, scheduledAt);
    return 'failed';
  }
  const validation = validateObservation(result.observation, event, await baselineRows(db, event.id));
  if (!validation.accepted || !validation.observation) {
    const codes = validation.errors.map((error) => error.code);
    await quarantine(db, event, lease, result.observation.runId, codes, 'quarantined_observation', scheduledAt);
    return 'quarantined';
  }
  const status: 'complete' | 'partial' = validation.status === 'partial' ? 'partial' : 'complete';
  await commitObservation(db, event, lease, validation.observation, status, scheduledAt);
  // Alerts watch complete snapshots only: a partial one can miss the cheapest listings, so it could look like a price that is not real.
  if (status === 'complete') await evaluateAlerts(env, event, validation.observation.observationId, validation.observation.observedAt);
  return status;
}

/** Runs one claim to a recorded outcome. It never throws: a failure that cannot be recorded is logged, and the lease expiring lets the next run retry. */
async function runClaim(env: Env, event: EventConfig, lease: Lease, scheduledAt: Date, collect: CollectObservation) {
  try {
    return await processClaim(env.DB, env, event, lease, scheduledAt, collect);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(JSON.stringify({ eventId: event.id, outcome: 'failed', reason: 'collection_internal_error', message }));
    try {
      await failClaim(env.DB, event, lease, 'collection_internal_error', scheduledAt);
    } catch (recordError) {
      console.error(JSON.stringify({ eventId: event.id, outcome: 'unrecorded', message: recordError instanceof Error ? recordError.message : String(recordError) }));
    }
    return 'failed' as const;
  }
}

function isDue(event: EventConfig, state: EventStateRow | undefined, scheduledAt: Date) {
  if (event.paused || cadenceMinutes(event, scheduledAt) === null || !state) return false;
  const nextDue = state.nextDueAt ? Date.parse(state.nextDueAt) : scheduledAt.getTime();
  if (Number.isFinite(nextDue) && nextDue > scheduledAt.getTime()) return false;
  return !(state.leaseToken && state.leaseExpiresAt && Date.parse(state.leaseExpiresAt) > Math.max(Date.now(), scheduledAt.getTime()));
}

/** The events the cron tick should collect. It claims nothing: each one is queued, and the consumer claims the lease when it starts. */
export async function findDueEvents(env: Env, scheduledAt: Date): Promise<string[]> {
  if (env.COLLECTOR_ENABLED !== 'true' || await isPaused(env.DB)) return [];
  const events = await loadEvents(env.DB, { trackedOnly: true });
  const states = await loadStates(env.DB);
  return events.filter((event) => isDue(event, states.get(event.id), scheduledAt)).map((event) => event.id);
}

/** A due collection the cron tick queued. The lease is claimed when the consumer runs it, not when it is queued. */
export type DueJob = { kind: 'due'; eventId: string; scheduledAt: string };

/** Collects one due event, or reports why it did not. `capacity` means every browser slot is taken, so the queue should try again shortly. */
export async function runDueJob(env: Env, job: DueJob, collect: CollectObservation): Promise<RefreshOutcome | 'skipped'> {
  const scheduledAt = new Date(job.scheduledAt);
  if (env.COLLECTOR_ENABLED !== 'true' || await isPaused(env.DB)) return 'skipped';
  const event = (await loadEvents(env.DB, { trackedOnly: true })).find((item) => item.id === job.eventId);
  // Collected already, paused, ended or running elsewhere since the tick queued it.
  if (!event || !isDue(event, (await loadStates(env.DB, job.eventId)).get(job.eventId), scheduledAt)) return 'skipped';
  const lease = await acquireLease(env.DB, event, scheduledAt, 'cron');
  if (!lease) return 'capacity';
  return runClaim(env, event, lease, scheduledAt, collect);
}

/** Finds the due events and collects them one after another. Production queues them instead, so they run apart and in parallel. */
export async function runScheduledCollection(env: Env, scheduledAt: Date, collect: CollectObservation) {
  for (const eventId of await findDueEvents(env, scheduledAt)) {
    console.log(JSON.stringify({ eventId, outcome: await runDueJob(env, { kind: 'due', eventId, scheduledAt: scheduledAt.toISOString() }, collect) }));
  }
}

export type RefreshOutcome = Awaited<ReturnType<typeof processClaim>> | 'busy' | 'capacity' | 'ended' | 'not_tracked';

/** A refresh whose lease is held. The request that claimed it queues this, and the queue consumer runs it, so closing the browser cannot cancel the collection. */
export type RefreshJob = { kind: 'refresh'; eventId: string; lease: Lease; requestedBy?: string };
/** What the collection queue carries: a manual refresh or a due collection. */
export type CollectionJob = RefreshJob | DueJob;
export type RefreshClaim = { outcome: 'busy' | 'capacity' | 'ended' | 'not_tracked' } | { outcome: 'claimed'; job: RefreshJob };

export async function claimRefresh(env: Env, eventId: string, now = new Date()): Promise<RefreshClaim> {
  const event = (await loadEvents(env.DB)).find((item) => item.id === eventId);
  if (!event) return { outcome: 'not_tracked' };
  if (cadenceMinutes(event, now) === null) return { outcome: 'ended' };
  const lease = await acquireLease(env.DB, event, now, 'refresh');
  if (lease) return { outcome: 'claimed', job: { kind: 'refresh', eventId, lease } };
  const own = await env.DB.prepare('SELECT 1 AS held FROM event_collection_state WHERE event_id = ? AND lease_token IS NOT NULL AND lease_expires_at > ?').bind(eventId, now.toISOString()).first();
  return { outcome: own ? 'busy' : 'capacity' };
}

/** Gives a claimed refresh back when it could not be queued, so the event is not stuck as collecting until the lease runs out. */
export async function releaseRefresh(env: Env, job: RefreshJob, reason: string) {
  const event = (await loadEvents(env.DB)).find((item) => item.id === job.eventId);
  if (event) await failClaim(env.DB, event, job.lease, reason, new Date());
}

/** Runs a claimed refresh to a recorded outcome. A job whose event is gone is dropped, and its lease expires. */
export async function runRefreshJob(env: Env, job: RefreshJob, collect: CollectObservation): Promise<RefreshOutcome> {
  const event = (await loadEvents(env.DB)).find((item) => item.id === job.eventId);
  if (!event) return 'not_tracked';
  return runClaim(env, event, job.lease, new Date(job.lease.startedAt), collect);
}

/** Claims and runs a refresh in one go. The API splits the two across a queue. */
export async function collectEventNow(env: Env, eventId: string, collect: CollectObservation, now = new Date()): Promise<RefreshOutcome> {
  const claim = await claimRefresh(env, eventId, now);
  return claim.outcome === 'claimed' ? runRefreshJob(env, claim.job, collect) : claim.outcome;
}
