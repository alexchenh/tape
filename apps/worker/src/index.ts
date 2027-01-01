import { devViewer, handleAuth, handleDevSignin, isLocalDevRequest, resolveViewer } from './auth.ts';
import { consume, LIMITS } from './limits.ts';
import { issueLookupToken, verifyLookupToken } from './lookup-token.ts';
import { canReadEvent, hasRoomFor, joinEvent, loadTracking, mineScope, snapshotScope, tracksEvent, trackedBySelect, unwatchEvent, watchEvent, withTrackedBy, type Viewer } from './tenancy.ts';
import { claimRefresh, findDueEvents, loadCadenceChoices, releaseRefresh, runDueJob, runRefreshJob, type CollectionJob, type RefreshClaim } from './collector/scheduler.ts';
import { headlineTicketType } from './headline.ts';
import { collectBrowserObservation } from './collector/browser.ts';
import { searchEvents } from './collector/event-search.ts';
import type { FoundEvent } from './collector/event-page.ts';
import { refreshCatalog, saveFound, searchCatalog } from './event-catalog.ts';
import { startCollection } from './collector/request.ts';
import { lookupEvent } from './collector/event-lookup.ts';
import { isShortLink, parseEventUrl, parseNewEvent, resolveShortLink, trackEvent } from './events.ts';
import type { Env } from './platform.ts';
import { errorResponse, json, parseBody } from './http.ts';
import { consentDetailsApi, decideConsentApi, listGrantsApi, revokeGrantApi } from './oauth.ts';
import { actorOf, auditedDb, listAudit } from './audit.ts';
import { adminUsersApi, archiveUser, restoreUser, impersonationTarget, recordImpersonation } from './admin-users.ts';
import { listDataTables, readDataTable } from './data-explorer.ts';
import { clearImpersonationCookie, issueImpersonationCookie } from './impersonation.ts';
import { authenticateToken, bearerSecret, createToken, listTokens, revokeToken, tokenMayCall } from './tokens.ts';
import { describeError } from '../../../packages/contracts/src/agent.ts';
import { cadenceMinutes, type EventConfig, type Side } from '../../../packages/contracts/src/index.ts';
import { previewApi, sharePage } from './public-events.ts';
import { createShareRef } from './share-ref.ts';
import { avatarPath, detectImageType, MAX_AVATAR_BYTES, removeAvatar, saveAvatar, serveAvatar } from './avatars.ts';
import { nameState, parseProfile, saveProfile, setVisibility } from './profile.ts';
import { publicOrigin } from './email-layout.ts';
import { feedbackEmail } from './owner-emails.ts';
import { listFeedback, markFeedback } from './chat/store.ts';
import { createAlert, deleteAlert, listAllAlerts, listAlerts, parseAlertRule, updateAlert } from './alerts.ts';
import { listNotifications, markRead, openNotification } from './notifications.ts';
import { getSchedule, parseSchedulePatch, updateCadence, updateSchedule } from './schedule.ts';
import { alertOnUnhealthy, collectionHealth } from './collection-health.ts';
import { handlePrivateQueue, handlePrivateRoute, handlePrivatePage, handlePrivateRefresh, handlePrivateMaintenance, handlePrivateTick } from './private-routes.ts';
import { handleChat } from './chat/routes.ts';

export function hostAllowed(request: Request, env: Env) {
  if (!env.PUBLIC_HOSTNAME || env.PUBLIC_HOSTNAME.startsWith('REPLACE_')) return isLocalDevRequest(request, env);
  return new URL(request.url).hostname === env.PUBLIC_HOSTNAME || isLocalDevRequest(request, env);
}

/** `scope=mine` (the default, so tokens and old tabs keep their meaning) lists the viewer's own events. `scope=all` lists every event, including past ones and ones nobody tracks now (`active` is false). */
async function eventsApi(url: URL, env: Env, viewer: Viewer) {
  const all = url.searchParams.get('scope') === 'all';
  const scope = all ? { sql: '', binds: [] as unknown[] } : mineScope(viewer, 'e.id');
  const result = await env.DB.prepare(
    `WITH latest AS (
      SELECT e.id, e.active AS active, e.canonical_url AS canonicalUrl, e.title, e.venue, e.city, e.starts_at AS startsAt, e.time_zone AS timeZone, e.collection_cutoff_at AS collectionCutoffAt, e.collection_paused AS paused,
        (SELECT observation_id FROM snapshots WHERE event_id = e.id AND status = 'complete' AND source = 'collector' ORDER BY observed_at DESC, observation_id DESC LIMIT 1) AS observationId,
        COALESCE((SELECT 1 FROM event_collection_state c WHERE c.event_id = e.id AND c.lease_token IS NOT NULL AND c.lease_expires_at > ?), 0) AS collecting,
        (SELECT c.status FROM event_collection_state c WHERE c.event_id = e.id) AS collectionStatus,
        EXISTS(SELECT 1 FROM user_events u WHERE u.user_id = ? AND u.event_id = e.id) AS tracking${trackedBySelect(viewer, 'e.id')}
      FROM events e WHERE ${all ? '1 = 1' : 'e.active = 1'}${scope.sql}
    ), selected AS (
      SELECT latest.*, ${headlineTicketType('latest.observationId')} AS ticketType FROM latest
    )
    SELECT selected.*, s.observed_at AS latestObservedAt, s.status AS latestStatus,
      (SELECT MAX(price_cents) FROM quote_rows WHERE observation_id = selected.observationId AND ticket_type = selected.ticketType AND side = 'bid' AND status = 'available') AS buyPriceCents,
      (SELECT MIN(price_cents) FROM quote_rows WHERE observation_id = selected.observationId AND ticket_type = selected.ticketType AND side = 'ask' AND status = 'available') AS sellPriceCents
    FROM selected LEFT JOIN snapshots s ON s.observation_id = selected.observationId ORDER BY startsAt`
  ).bind(new Date().toISOString(), viewer.id, ...scope.binds).all<EventListRow>();
  const now = new Date();
  const choices = await loadCadenceChoices(env.DB);
  const people = await loadTracking(env.DB, viewer, result.results.map((row) => row.id), avatarPath);
  const events = result.results.map(({ paused, collecting, tracking, active, ...row }) => ({
    ...withTrackedBy(row),
    active: active === 1,
    ended: Date.parse(row.collectionCutoffAt) <= now.getTime(),
    ...people.get(row.id),
    tracking: tracking === 1,
    paused: paused === 1,
    collecting: collecting === 1,
    cadenceMinutes: cadenceMinutes({ startsAt: row.startsAt, collectionCutoffAt: row.collectionCutoffAt, active: active === 1, cadenceOverrides: choices.get(row.id) } as EventConfig, now)
  }));
  return json({ events });
}

async function sendFeedbackApi(request: Request, env: Env, viewer: Viewer) {
  let body: unknown;
  try {
    body = await parseBody(request, 8 * 1024);
  } catch {
    return errorResponse(400, 'invalid_feedback');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).join() !== 'message') return errorResponse(400, 'invalid_feedback');
  const message = (body as { message: unknown }).message;
  if (typeof message !== 'string' || !message.trim() || message.trim().length > 2000) return errorResponse(400, 'invalid_feedback');
  if (!await consume(env.DB, 'feedback:user:' + viewer.id, LIMITS.feedbackPerUser)) return errorResponse(429, 'feedback_rate_limited');
  // D1 is where feedback lives. The email only tells the owner it arrived, so a failed or missing email never loses it or fails the send.
  try {
    await env.DB.prepare('INSERT INTO feedback(id, user_id, email, message, created_at) VALUES (?, ?, ?, ?, ?)').bind(crypto.randomUUID(), viewer.id, viewer.email, message.trim(), new Date().toISOString()).run();
  } catch {
    return errorResponse(503, 'feedback_unavailable');
  }
  if (env.ALERT_EMAIL && env.ALERT_EMAIL_FROM && env.ALERT_EMAIL_TO) {
    try {
      await env.ALERT_EMAIL.send({ from: env.ALERT_EMAIL_FROM, to: env.ALERT_EMAIL_TO, ...feedbackEmail({ origin: publicOrigin(env), from: viewer.email, userId: viewer.id, message: message.trim() }) });
    } catch (error) {
      console.error(JSON.stringify({ outcome: 'feedback_email_failed', message: error instanceof Error ? error.message : String(error) }));
    }
  }
  return json({ sent: true });
}

type EventListRow = { id: string; active: number; startsAt: string; collectionCutoffAt: string; paused: number; collecting: number; tracking: number; [key: string]: unknown };

async function updateScheduleApi(request: Request, eventId: string, env: Env, viewer: Viewer) {
  let body: unknown;
  try {
    body = await parseBody(request);
  } catch {
    return errorResponse(400, 'invalid_json');
  }
  const parsed = parseSchedulePatch(body);
  if (!parsed.ok) return errorResponse(400, 'invalid_schedule');
  // Changing the schedule is for admins only (a paid tier may open speed-ups to members later). Pausing is the admin's switch for the whole
  // event and works on any event. A speed-up is stored on the admin's own tracking row, so they must track the event.
  if (viewer.role !== 'admin') return errorResponse(403, 'admin_required');
  if (!('paused' in parsed.patch) && !await tracksEvent(env.DB, viewer, eventId)) return errorResponse(409, 'not_tracking');
  const result = 'cadence' in parsed.patch ? await updateCadence(env.DB, eventId, viewer.id, parsed.patch.cadence) : await updateSchedule(env.DB, eventId, viewer.id, parsed.patch);
  return json(result.body, { status: result.status });
}

type AddCollection = 'started' | 'queued_for_cron';

/** Claims one first collection without spending a manual refresh quota. The lease itself enforces the browser slot limit. */
async function queueFirstCollection(env: Env, eventId: string): Promise<AddCollection> {
  if (!env.KERNEL_API_KEY || typeof env.COLLECTION_QUEUE?.send !== 'function') return 'queued_for_cron';
  let claim: RefreshClaim;
  try {
    claim = await claimRefresh(env, eventId);
  } catch (error) {
    console.error(JSON.stringify({ eventId, outcome: 'initial_claim_failed', message: error instanceof Error ? error.message : String(error) }));
    return 'queued_for_cron';
  }
  if (claim.outcome === 'busy') return 'started';
  if (claim.outcome !== 'claimed') return 'queued_for_cron';
  try {
    await env.COLLECTION_QUEUE.send(claim.job);
    return 'started';
  } catch (error) {
    console.error(JSON.stringify({ eventId, outcome: 'initial_unqueued', message: error instanceof Error ? error.message : String(error) }));
    try {
      await releaseRefresh(env, claim.job, 'collection_unqueued');
    } catch (releaseError) {
      console.error(JSON.stringify({ eventId, outcome: 'initial_release_failed', message: releaseError instanceof Error ? releaseError.message : String(releaseError) }));
    }
    return 'queued_for_cron';
  }
}

async function createEvent(request: Request, env: Env, viewer: Viewer) {
  let body: unknown;
  try {
    body = await parseBody(request);
  } catch {
    return errorResponse(400, 'invalid_json');
  }
  // Members can only add an event from details the server read itself (see lookupEventApi); admins may enter details by hand.
  let input = body;
  if (viewer.role === 'member') {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return errorResponse(400, 'invalid_event');
    const { lookupToken, ...details } = body as Record<string, unknown>;
    const d = details as Record<string, string>;
    const proven = env.AUTH_SECRET && typeof d.url === 'string' && await verifyLookupToken(env.AUTH_SECRET, lookupToken, { url: d.url, title: d.title, venue: d.venue, city: d.city ?? null, startsAtLocal: d.startsAtLocal, timeZone: d.timeZone }, viewer.id);
    if (!proven) return errorResponse(400, 'lookup_required');
    input = details;
  } else if (body && typeof body === 'object' && !Array.isArray(body)) {
    const { lookupToken: _ignored, ...details } = body as Record<string, unknown>;
    input = details;
  }
  const parsed = parseNewEvent(input);
  if (!parsed.ok) return errorResponse(400, parsed.code);
  if (!await hasRoomFor(env.DB, viewer, parsed.event.id)) return errorResponse(409, 'too_many_events');
  const result = await trackEvent(env.DB, parsed.event, viewer.id);
  if (result.status !== 200 && result.status !== 201) return json(result.body, { status: result.status });
  if (await watchEvent(env.DB, viewer, parsed.event.id) === 'full') return errorResponse(409, 'too_many_events');
  if (result.status === 201) {
    const collection = await queueFirstCollection(env, parsed.event.id);
    return json({ ...(result.body as Record<string, unknown>), collection }, { status: result.status });
  }
  return json(result.body, { status: result.status });
}

/** Events on the marketplace that match a name, artist or venue, marked with what Tape already has. */
async function searchEventsApi(url: URL, env: Env, viewer: Viewer) {
  if (viewer.impersonatedBy) return errorResponse(403, 'impersonating');
  const query = url.searchParams.get('q')?.trim() ?? '';
  if (query.length < 2 || query.length > 100) return errorResponse(400, 'invalid_query');
  if (!(await consume(env.DB, 'search:user:' + viewer.id, LIMITS.searchPerUser) && await consume(env.DB, 'search:global', LIMITS.searchGlobal))) return errorResponse(429, 'rate_limited');
  // Tape's own list answers first: it is at once and free. `live` asks the marketplace, for an event listed since the list was read.
  if (url.searchParams.get('live') !== 'true') {
    const cached = await searchCatalog(env.DB, query);
    if (cached.length) return searchReply(env, viewer, cached, true);
  }
  // A browser costs money, so it has its own limit and is only asked for when a plain request fails.
  let spent = false;
  const found = await searchEvents(query, async () => {
    if (!env.KERNEL_API_KEY) return null;
    spent = !(await consume(env.DB, 'search-browser:user:' + viewer.id, LIMITS.searchBrowserPerUser) && await consume(env.DB, 'search-browser:global', LIMITS.searchBrowserGlobal));
    return spent ? null : env.KERNEL_API_KEY;
  });
  if (!found) return spent ? errorResponse(429, 'search_limit') : errorResponse(502, 'search_failed');
  await saveFound(env.DB, found);
  return searchReply(env, viewer, found, false);
}

/** `cached` says the events came from Tape's list, so the caller can offer to ask the marketplace as well. */
async function searchReply(env: Env, viewer: Viewer, found: FoundEvent[], cached: boolean) {
  const rows = await env.DB.prepare('SELECT e.id, EXISTS(SELECT 1 FROM user_events u WHERE u.user_id = ? AND u.event_id = e.id) AS tracking FROM events e WHERE e.active = 1 AND e.id IN (SELECT value FROM json_each(?))')
    .bind(viewer.id, JSON.stringify(found.map((event) => event.slug))).all<{ id: string; tracking: number }>();
  const onTape = new Map(rows.results.map((row) => [row.id, row.tracking === 1]));
  return json({ cached, events: found.map(({ slug, performers: _performers, ...event }) => ({ ...event, url: 'https://www.crowdvolt.com/event/' + slug, eventId: onTape.has(slug) ? slug : null, tracking: onTape.get(slug) ?? false })) }, { headers: { 'cache-control': 'no-store' } });
}

async function lookupEventApi(request: Request, env: Env, viewer: Viewer) {
  let body: unknown;
  try {
    body = await parseBody(request);
  } catch {
    return errorResponse(400, 'invalid_json');
  }
  const raw = body && typeof body === 'object' && !Array.isArray(body) && Object.keys(body).join() === 'url' ? (body as { url: unknown }).url : null;
  const link = typeof raw === 'string' ? raw.trim() : '';
  const eventUrl = isShortLink(link) ? await resolveShortLink(link) : parseEventUrl(link);
  if (!eventUrl) return errorResponse(400, 'invalid_url');
  const tracked = await env.DB.prepare('SELECT id FROM events WHERE (id = ? OR canonical_url = ?) AND active = 1').bind(eventUrl.id, eventUrl.canonicalUrl).first<{ id: string }>();
  if (tracked) {
    // Someone already tracks it, so no browser is needed: add it to this viewer's list.
    const watched = await watchEvent(env.DB, viewer, tracked.id);
    if (watched === 'full') return errorResponse(409, 'too_many_events');
    if (watched === 'already') return json({ error: 'already_tracked', eventId: tracked.id }, { status: 409 });
    return json({ joined: true, eventId: tracked.id });
  }
  // A full list is answered before a browser is spent on the page.
  if (!await hasRoomFor(env.DB, viewer, eventUrl.id)) return errorResponse(409, 'too_many_events');
  if (viewer.role === 'member') {
    const allowed = await consume(env.DB, 'lookup:user:' + viewer.id, LIMITS.lookupPerUser) && await consume(env.DB, 'lookup:global', LIMITS.lookupGlobal);
    if (!allowed) return errorResponse(429, 'rate_limited');
  }
  const result = await lookupEvent(env.KERNEL_API_KEY, eventUrl.canonicalUrl);
  if (result.kind === 'unavailable') return errorResponse(503, 'lookup_unavailable');
  if (result.kind !== 'details') return errorResponse(502, result.kind === 'blocked' ? 'lookup_blocked' : 'lookup_failed');
  const details = { url: eventUrl.canonicalUrl, ...result.details };
  // A member cannot fill gaps by hand, so an incomplete read is a failed lookup for them.
  if (viewer.role === 'member' && (!details.timeZone || !details.title || !details.venue || !details.startsAtLocal)) return errorResponse(502, 'lookup_incomplete');
  const lookupToken = viewer.role === 'member' && env.AUTH_SECRET && details.timeZone
    ? await issueLookupToken(env.AUTH_SECRET, { url: details.url, title: details.title, venue: details.venue, city: details.city, startsAtLocal: details.startsAtLocal, timeZone: details.timeZone }, viewer.id)
    : undefined;
  return json({ ...details, lookupToken });
}

/** Joining an event someone else already tracks. It reads D1 only, so it never starts a browser. */
async function joinEventApi(eventId: string, env: Env, viewer: Viewer) {
  const joined = await joinEvent(env.DB, viewer, eventId);
  if (joined === 'unavailable') return errorResponse(404, 'not_found');
  if (joined === 'already') return errorResponse(409, 'already_tracked');
  if (joined === 'full') return errorResponse(409, 'too_many_events');
  return json({ joined: true, eventId });
}

async function stopTrackingApi(eventId: string, env: Env, viewer: Viewer) {
  const removed = await unwatchEvent(env.DB, viewer, eventId);
  return removed ? json({ accepted: true }) : errorResponse(404, 'not_found');
}

// Queues take 100 messages in one batch.
const QUEUE_BATCH_LIMIT = 100;
const DUE_RETRY_SECONDS = 60;
const REFRESH_STATUS = { claimed: 202, busy: 409, capacity: 429, ended: 409, not_tracked: 404 } as const satisfies Record<RefreshClaim['outcome'], number>;

/** The viewer's price alerts on an event: list them, add one, remove one. Only their own are ever visible. Changing them needs tracking, which the route checks. */
async function alertsApi(request: Request, eventId: string, action: string, env: Env, viewer: Viewer) {
  const alertId = action.startsWith('alerts/') ? decodeURIComponent(action.slice('alerts/'.length)) : null;
  if (request.method === 'GET' && !alertId) return json({ alerts: await listAlerts(env.DB, viewer, eventId) }, { headers: { 'cache-control': 'no-store' } });
  if (request.method === 'DELETE' && alertId) return await deleteAlert(env.DB, viewer, eventId, alertId) ? new Response(null, { status: 204 }) : errorResponse(404, 'not_found');
  if (request.method === 'POST' && !alertId) {
    const rule = parseAlertRule(await request.json().catch(() => null));
    if (!rule) return errorResponse(400, 'invalid_alert');
    const result = await createAlert(env.DB, viewer, eventId, rule);
    if (result.status === 'created') return json({ alert: result.alert }, { status: 201 });
    return errorResponse(409, result.status === 'limit' ? 'too_many_alerts' : 'duplicate_alert');
  }
  if (request.method === 'PATCH' && alertId) {
    const rule = parseAlertRule(await request.json().catch(() => null));
    if (!rule) return errorResponse(400, 'invalid_alert');
    const result = await updateAlert(env.DB, viewer, eventId, alertId, rule);
    return result === 'updated' ? json({ updated: true }) : errorResponse(result === 'missing' ? 404 : 409, result === 'missing' ? 'not_found' : 'duplicate_alert');
  }
  return errorResponse(405, 'method_not_allowed');
}

/** Starts a collection and answers at once. Callers follow `collecting` on the event to see it finish. */
async function refreshEventApi(eventId: string, env: Env, viewer: Viewer) {
  const outcome = await startCollection(env, viewer, eventId, { requestedBy: viewer.id });
  if (outcome === 'unavailable') return errorResponse(503, 'collection_unavailable');
  if (outcome === 'rate_limited') return errorResponse(429, 'rate_limited');
  return json({ outcome }, { status: REFRESH_STATUS[outcome === 'started' ? 'claimed' : outcome] });
}

type TicketPrice = { ticketType: string; bestAskCents: number | null; bestBidCents: number | null };
function compareTicketPrices(a: TicketPrice, b: TicketPrice) {
  return (a.bestAskCents ?? Infinity) - (b.bestAskCents ?? Infinity) || (a.ticketType < b.ticketType ? -1 : a.ticketType > b.ticketType ? 1 : 0);
}

const OVERVIEW_DAYS = 90;
type OverviewPoint = { observationId: string; at: string; askCents: number | null; bidCents: number | null; ticketType: string | null };

/** The overview is always the viewer's own events, admins included. */
async function overviewApi(url: URL, env: Env, viewer: Viewer) {
  const scope = mineScope(viewer, 'e.id');
  const wanted = url.searchParams.get('ticketType');
  const since = new Date(Date.now() - OVERVIEW_DAYS * 86400e3).toISOString();
  const events = await env.DB.prepare(
    `SELECT e.id, e.title, e.venue, e.city, e.starts_at AS startsAt${trackedBySelect(viewer, 'e.id')} FROM events e WHERE e.active = 1${scope.sql} ORDER BY e.starts_at`
  ).bind(...scope.binds).all<{ id: string; title: string; venue: string; city: string | null; startsAt: string; trackedBy?: string }>();
  const rows = await env.DB.prepare(`SELECT s.event_id AS eventId, s.observation_id AS observationId, s.observed_at AS observedAt, q.ticket_type AS ticketType,
      MIN(CASE WHEN q.side = 'ask' THEN q.price_cents END) AS bestAskCents,
      MAX(CASE WHEN q.side = 'bid' THEN q.price_cents END) AS bestBidCents
    FROM snapshots s JOIN quote_rows q ON q.observation_id = s.observation_id
    JOIN events e ON e.id = s.event_id AND e.active = 1${scope.sql}
    WHERE s.observed_at >= ? AND s.source = 'collector' AND s.status IN ('complete', 'partial') AND q.status = 'available' AND q.price_cents IS NOT NULL
    GROUP BY s.observation_id, q.ticket_type ORDER BY s.observed_at`).bind(...scope.binds, since).all<TicketPrice & { eventId: string; observationId: string; observedAt: string }>();
  const types = new Set<string>();
  const bySnapshot = new Map<string, { eventId: string; observedAt: string; prices: TicketPrice[] }>();
  for (const { eventId, observationId, observedAt, ...price } of rows.results) {
    types.add(price.ticketType);
    const entry = bySnapshot.get(observationId) ?? { eventId, observedAt, prices: [] };
    entry.prices.push(price); bySnapshot.set(observationId, entry);
  }
  const series = new Map<string, OverviewPoint[]>();
  for (const [observationId, { eventId, observedAt, prices }] of bySnapshot) {
    const pool = wanted ? prices.filter((price) => price.ticketType === wanted) : prices;
    const selected = [...pool].sort(compareTicketPrices)[0];
    if (!selected) continue;
    const list = series.get(eventId) ?? [];
    list.push({ observationId, at: observedAt, askCents: selected.bestAskCents, bidCents: selected.bestBidCents, ticketType: selected.ticketType });
    series.set(eventId, list);
  }
  return json({
    ticketTypes: [...types].sort(),
    events: events.results.map((event) => ({ ...withTrackedBy(event), points: series.get(event.id) ?? [] }))
  });
}

async function historyApi(eventId: string, env: Env, viewer: Viewer) {
  const scope = snapshotScope(viewer, 'snapshots');
  const recent = `SELECT observation_id FROM snapshots WHERE event_id = ?${scope.sql} ORDER BY observed_at DESC, observation_id DESC LIMIT 500`;
  const result = await env.DB.prepare(
    `SELECT observation_id AS observationId, observed_at AS observedAt, status, source, ask_state AS askState, bid_state AS bidState, ask_rows_seen AS askRowsSeen, bid_rows_seen AS bidRowsSeen FROM snapshots WHERE event_id = ?${scope.sql} ORDER BY observed_at DESC, observation_id DESC LIMIT 500`
  ).bind(eventId, ...scope.binds).all<{ observationId: string }>();
  const prices = await env.DB.prepare(`SELECT q.observation_id AS observationId, q.ticket_type AS ticketType,
      MIN(CASE WHEN q.side = 'ask' THEN q.price_cents END) AS bestAskCents,
      MAX(CASE WHEN q.side = 'bid' THEN q.price_cents END) AS bestBidCents
    FROM quote_rows q JOIN (${recent}) s ON s.observation_id = q.observation_id
    WHERE q.status = 'available' AND q.price_cents IS NOT NULL GROUP BY q.observation_id, q.ticket_type ORDER BY q.ticket_type`).bind(eventId, ...scope.binds).all<TicketPrice & { observationId: string }>();
  const bySnapshot = new Map<string, TicketPrice[]>();
  for (const { observationId, ...price } of prices.results) {
    const entries = bySnapshot.get(observationId) ?? [];
    entries.push(price); bySnapshot.set(observationId, entries);
  }
  return json({ eventId, history: result.results.map(row => {
    const entries = bySnapshot.get(row.observationId) ?? [];
    const selected = [...entries].sort(compareTicketPrices)[0];
    return { ...row, prices: entries, ticketType: selected?.ticketType ?? null, sellPriceCents: selected?.bestAskCents ?? null, buyPriceCents: selected?.bestBidCents ?? null };
  }) });
}

async function orderBookApi(eventId: string, env: Env, viewer: Viewer, observationId?: string) {
  const scope = snapshotScope(viewer, 'snapshots');
  const columns = 'SELECT observation_id AS observationId, observed_at AS observedAt, status, source, ask_rows_seen AS askRowsSeen, bid_rows_seen AS bidRowsSeen FROM snapshots WHERE event_id = ?';
  // "Latest" is always collector data. A specific snapshot may also be one of the viewer's own agent snapshots.
  const statement = env.DB.prepare(observationId ? columns + ' AND observation_id = ?' + scope.sql + ' LIMIT 1' : columns + " AND status = 'complete' AND source = 'collector' ORDER BY observed_at DESC, observation_id DESC LIMIT 1");
  const snapshot = await (observationId ? statement.bind(eventId, observationId, ...scope.binds) : statement.bind(eventId)).first<{ observationId: string; observedAt: string; status: string; source: string; askRowsSeen: number; bidRowsSeen: number }>();
  if (!snapshot) return json({ eventId, snapshot: null, prices: [], defaultTicketType: null, bestAskCents: null, bestBidCents: null, spreadCents: null, rows: [] });
  const result = await env.DB.prepare(
    'SELECT side, rank, ticket_type AS ticketType, price_cents AS priceCents, quantity_min AS quantityMin, quantity_max AS quantityMax, status FROM quote_rows WHERE observation_id = ? ORDER BY side, rank'
  ).bind(snapshot.observationId).all();
  const rows = result.results as Array<{ ticketType: string; side: Side; priceCents: number | null; status: string }>;
  const byType = new Map<string, TicketPrice>();
  for (const row of rows) {
    if (row.status !== 'available' || row.priceCents === null) continue;
    const price = byType.get(row.ticketType) ?? { ticketType: row.ticketType, bestAskCents: null, bestBidCents: null };
    if (row.side === 'ask') price.bestAskCents = price.bestAskCents === null ? row.priceCents : Math.min(price.bestAskCents, row.priceCents);
    else price.bestBidCents = price.bestBidCents === null ? row.priceCents : Math.max(price.bestBidCents, row.priceCents);
    byType.set(row.ticketType, price);
  }
  const prices = [...byType.values()].sort(compareTicketPrices);
  const selected = prices[0];
  const bestAsk = selected?.bestAskCents ?? null, bestBid = selected?.bestBidCents ?? null;
  return json({ eventId, snapshot, prices, defaultTicketType: selected?.ticketType ?? null, bestAskCents: bestAsk, bestBidCents: bestBid, spreadCents: bestAsk !== null && bestBid !== null ? bestAsk - bestBid : null, rows });
}

async function coverageApi(env: Env) {
  const result = await env.DB.prepare(
    "SELECT e.id AS eventId, e.title, MAX(s.observed_at) AS latestObservedAt, SUM(CASE WHEN s.status = 'partial' THEN 1 ELSE 0 END) AS partialSnapshots FROM events e LEFT JOIN snapshots s ON s.event_id = e.id AND s.source = 'collector' GROUP BY e.id ORDER BY e.starts_at"
  ).all();
  const gaps = await env.DB.prepare('SELECT event_id AS eventId, observed_at AS observedAt, reason, details_json AS details FROM coverage_gaps ORDER BY observed_at DESC LIMIT 200').all();
  return json({ health: await collectionHealth(env.DB), events: result.results, gaps: gaps.results }, { headers: { 'cache-control': 'no-store' } });
}

async function statusApi(env: Env, viewer: Viewer) {
  const state = await env.DB.prepare("SELECT paused, reason, updated_at AS updatedAt FROM collector_state WHERE state_id = 'global'").first();
  const mine = { paused: (await env.DB.prepare('SELECT collection_paused AS paused FROM users WHERE id = ?').bind(viewer.id).first<{ paused: number }>())?.paused === 1 };
  if (viewer.role !== 'admin') return json({ collector: state ? { paused: (state as { paused: number }).paused } : null, mine, enabled: env.COLLECTOR_ENABLED === 'true' });
  const quarantined = await env.DB.prepare('SELECT COUNT(*) AS count FROM quarantined_runs').first();
  const latest = await env.DB.prepare('SELECT run_id AS runId, event_id AS eventId, observed_at AS observedAt, status, manifest_version AS manifestVersion FROM collection_runs WHERE source = \'collector\' ORDER BY observed_at DESC LIMIT 1').first();
  const manifest = await env.DB.prepare('SELECT version, validated_events AS validatedEvents, status, created_at AS createdAt, promoted_at AS promotedAt FROM manifest_versions ORDER BY created_at DESC LIMIT 1').first();
  const schedule = await env.DB.prepare('SELECT event_id AS eventId, next_due_at AS nextDueAt, status, attempts, last_error AS lastError FROM event_collection_state ORDER BY event_id').all();
  return json({ collector: state, mine, quarantinedRuns: quarantined, latestRun: latest, manifest, schedule: schedule.results, enabled: env.COLLECTOR_ENABLED === 'true' });
}

/** Any signed-in user pauses or resumes collection for the events they track. Events someone else tracks keep updating. */
async function updateMyCollection(request: Request, env: Env, viewer: Viewer) {
  let body: unknown;
  try { body = await parseBody(request); } catch { return errorResponse(400, 'invalid_json'); }
  const value = body as { paused?: unknown } | null;
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 1 || typeof value.paused !== 'boolean') return errorResponse(400, 'invalid_collection');
  await env.DB.prepare('UPDATE users SET collection_paused = ? WHERE id = ?').bind(value.paused ? 1 : 0, viewer.id).run();
  return json({ paused: value.paused });
}

async function updateCollectorState(request: Request, env: Env) {
  let body: unknown;
  try {
    body = await parseBody(request);
  } catch {
    return errorResponse(400, 'invalid_json');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return errorResponse(400, 'invalid_collector_state');
  const value = body as Record<string, unknown>;
  if (Object.keys(value).some((key) => !['paused', 'reason'].includes(key)) || typeof value.paused !== 'boolean') {
    return errorResponse(400, 'invalid_collector_state');
  }
  if (value.reason !== null && typeof value.reason !== 'string') return errorResponse(400, 'invalid_collector_state');
  const reason = value.paused ? String(value.reason || 'manual_review').slice(0, 120) : null;
  await env.DB.prepare(
    "UPDATE collector_state SET paused = ?, reason = ?, updated_at = ? WHERE state_id = 'global'"
  ).bind(value.paused ? 1 : 0, reason, new Date().toISOString()).run();
  return json({ accepted: true, paused: value.paused, reason });
}

/** Adds an event from its URL in one call: the same lookup, quota and limit checks as the dashboard's two steps, with the same error codes. */
async function trackEventUrlApi(request: Request, env: Env, viewer: Viewer) {
  let body: unknown;
  try { body = await parseBody(request); } catch { return errorResponse(400, 'invalid_json'); }
  const post = (path: string, value: unknown) => new Request(new URL(path, request.url), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });
  const lookup = await lookupEventApi(post('/api/events/lookup', body), env, viewer);
  if (!lookup.ok) return lookup;
  const details = await lookup.json() as { joined?: boolean; timeZone?: string | null; lookupToken?: string; [key: string]: unknown };
  if (details.joined) return json(details);
  // An agent cannot fill gaps by hand, for admins as for members.
  if (!details.timeZone) return errorResponse(502, 'lookup_incomplete');
  return createEvent(post('/api/events', details), env, viewer);
}

async function markFeedbackApi(request: Request, env: Env, viewer: Viewer, id: string) {
  let body: unknown;
  try { body = await parseBody(request); } catch { return errorResponse(400, 'invalid_json'); }
  const { done, note } = (body ?? {}) as { done?: unknown; note?: unknown };
  if ((done === undefined && note === undefined) || (done !== undefined && typeof done !== 'boolean') || (note !== undefined && (typeof note !== 'string' || note.length > 2000))) return errorResponse(400, 'invalid_feedback');
  const marked = await markFeedback(env.DB, viewer.id, id, { done: done as boolean | undefined, note: (note as string | undefined)?.trim() }, new Date().toISOString());
  return marked ? json(marked, { headers: { 'cache-control': 'no-store' } }) : errorResponse(404, 'not_found');
}

async function createTokenApi(request: Request, env: Env, viewer: Viewer) {
  let body: unknown;
  try { body = await parseBody(request); } catch { return errorResponse(400, 'invalid_json'); }
  const name = (body as { name?: unknown } | null)?.name;
  if (typeof name !== 'string' || name.trim() === '' || name.trim().length > 60) return errorResponse(400, 'invalid_name');
  const created = await createToken(env.DB, viewer.id, name.trim());
  if (created === 'limit') return errorResponse(409, 'token_limit');
  // The secret is in this response and nowhere else. Only its hash is stored.
  return json(created, { status: 201, headers: { 'cache-control': 'no-store' } });
}

/** Only expired rate limit counters are cleared. Collected prices and their run records are kept: the history cannot be collected again. */
async function cleanup(env: Env) {
  await env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(Math.floor(Date.now() / 1000) - 2 * 86400).run();
}

/** `agentId` is set when an API token or OAuth grant made the request, and is that caller's id. Cookie sessions pass null. */
export async function route(request: Request, rawEnv: Env, viewer: Viewer, agentId: string | null, defer?: (work: Promise<unknown>) => void): Promise<Response> {
  // Every write below is recorded in the audit log under this actor.
  const env: Env = { ...rawEnv, DB: auditedDb(rawEnv.DB, actorOf(viewer, agentId)) };
  const notFound = () => errorResponse(404, 'not_found');
  const adminOnly = () => errorResponse(403, 'admin_required');
  const url = new URL(request.url);
  const admin = viewer.role === 'admin';
  // A token reaches only the routes the agent tools use, whatever its owner's role.
  if (agentId && !tokenMayCall(request.method, url.pathname)) return errorResponse(403, 'token_forbidden');
  // Viewing as someone is for looking. Nothing is changed or issued in their name, so nothing outlasts the view. Ending the view is the one write left.
  if (viewer.impersonatedBy && request.method !== 'GET' && request.method !== 'HEAD' && url.pathname !== '/api/admin/impersonation/stop') return errorResponse(403, 'impersonating');
  // The in-app chat. Its tools come back through this router as the same person acting through an agent called `chat`, which holds them to the token allowlist, so the chat can never reach its own confirm route.
  const chatMatch = url.pathname.match(/^\/api\/chat\/(.+)$/);
  if (chatMatch && !agentId) return handleChat(request, env, viewer, { dispatch: (inner) => route(inner, rawEnv, viewer, 'chat', defer), defer });
  const privateResponse = await handlePrivateRoute(request, env, { viewer, agentId, defer });
  if (privateResponse) return privateResponse;
  if (url.pathname === '/api/me' && request.method === 'GET') {
    // Someone viewing as a user is never asked for that user's name.
    const names = viewer.impersonatedBy ? { firstName: null, lastName: null, avatarUrl: null, needsName: false, profileChoice: 'shown' } : await nameState(env.DB, viewer.id);
    return json({ email: viewer.email, role: viewer.role, ...names, ...(viewer.impersonatedBy ? { impersonatedBy: { email: viewer.impersonatedBy.email } } : {}) }, { headers: { 'cache-control': 'no-store' } });
  }
  if (url.pathname === '/api/me/profile' && request.method === 'POST') {
    let body: unknown;
    try { body = await parseBody(request); } catch { return errorResponse(400, 'invalid_json'); }
    const parsed = parseProfile(body);
    if (!parsed.ok) return errorResponse(400, 'invalid_name');
    return await saveProfile(env.DB, viewer.id, parsed.profile) ? json({ saved: true }) : errorResponse(404, 'not_found');
  }
  if (url.pathname === '/api/me/visibility' && request.method === 'POST') {
    let body: unknown;
    try { body = await parseBody(request); } catch { return errorResponse(400, 'invalid_json'); }
    const shown = body && typeof body === 'object' && !Array.isArray(body) && Object.keys(body).join() === 'shown' ? (body as { shown: unknown }).shown : null;
    if (typeof shown !== 'boolean') return errorResponse(400, 'invalid_visibility');
    return await setVisibility(env.DB, viewer.id, shown) ? json({ shown }) : errorResponse(404, 'not_found');
  }
  if (url.pathname === '/api/me/avatar' && (request.method === 'POST' || request.method === 'DELETE')) {
    if (request.method === 'DELETE') return await removeAvatar(env, viewer.id) ? json({ removed: true }) : errorResponse(404, 'not_found');
    if (!env.AVATARS) return errorResponse(503, 'avatars_unavailable');
    if (Number(request.headers.get('content-length') ?? 0) > MAX_AVATAR_BYTES) return errorResponse(413, 'avatar_too_large');
    if (!await consume(env.DB, 'avatar:user:' + viewer.id, LIMITS.avatarPerUser)) return errorResponse(429, 'rate_limited');
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > MAX_AVATAR_BYTES) return errorResponse(413, 'avatar_too_large');
    const type = detectImageType(new Uint8Array(bytes));
    if (!type) return errorResponse(415, 'avatar_type');
    const key = await saveAvatar(env, viewer.id, bytes, type);
    return key ? json({ avatarUrl: avatarPath(key) }) : errorResponse(404, 'not_found');
  }
  const avatarMatch = url.pathname.match(/^\/api\/avatars\/(.+)$/);
  if (avatarMatch && request.method === 'GET') return serveAvatar(env, decodeURIComponent(avatarMatch[1]), Number(url.searchParams.get('size')));
  if (url.pathname === '/api/alerts' && request.method === 'GET') return json(await listAllAlerts(env.DB, viewer, url.searchParams.get('event')?.trim() || null), { headers: { 'cache-control': 'no-store' } });
  if (url.pathname === '/api/notifications' && request.method === 'GET') return json(await listNotifications(env.DB, viewer), { headers: { 'cache-control': 'no-store' } });
  if (url.pathname === '/api/notifications/read' && request.method === 'POST') {
    const body = await request.json().catch(() => ({})) as { id?: unknown } | null;
    const id = body?.id ?? null;
    if (id !== null && typeof id !== 'string') return errorResponse(400, 'invalid_notification');
    return json({ read: await markRead(env.DB, viewer, id) });
  }
  if (url.pathname === '/api/feedback' && request.method === 'POST') return sendFeedbackApi(request, env, viewer);
  if (url.pathname === '/api/admin/impersonation/stop' && request.method === 'POST') {
    if (!viewer.impersonatedBy && !admin) return adminOnly();
    if (viewer.impersonatedBy) await recordImpersonation(rawEnv.DB, { id: viewer.impersonatedBy.id }, viewer.id, 'delete');
    return new Response(null, { status: 204, headers: { 'cache-control': 'no-store', 'set-cookie': clearImpersonationCookie() } });
  }
  if (url.pathname === '/api/admin/users' && request.method === 'GET') return admin ? adminUsersApi(env.DB, rawEnv) : adminOnly();
  const archiveMatch = url.pathname.match(/^\/api\/admin\/users\/([^/]+)\/archive$/);
  if (archiveMatch && request.method === 'POST') {
    if (!admin) return adminOnly();
    const userId = decodeURIComponent(archiveMatch[1]);
    if (userId === viewer.id) return errorResponse(409, 'cannot_archive_self');
    const result = await archiveUser(env.DB, rawEnv, userId);
    if (result === 'not_found') return errorResponse(404, 'user_unavailable');
    if (result === 'admin') return errorResponse(409, 'cannot_archive_admin');
    return json({ archived: true, alreadyArchived: result === 'already_archived' }, { headers: { 'cache-control': 'no-store' } });
  }
  const nameMatch = url.pathname.match(/^\/api\/admin\/users\/([^/]+)\/name$/);
  if (nameMatch && request.method === 'POST') {
    if (!admin) return adminOnly();
    let body: unknown;
    try { body = await parseBody(request); } catch { return errorResponse(400, 'invalid_json'); }
    const parsed = parseProfile(body);
    if (!parsed.ok) return errorResponse(400, 'invalid_name');
    return await saveProfile(env.DB, decodeURIComponent(nameMatch[1]), parsed.profile) ? json({ saved: true }, { headers: { 'cache-control': 'no-store' } }) : errorResponse(404, 'user_unavailable');
  }
  const restoreMatch = url.pathname.match(/^\/api\/admin\/users\/([^/]+)\/restore$/);
  if (restoreMatch && request.method === 'POST') {
    if (!admin) return adminOnly();
    const result = await restoreUser(env.DB, decodeURIComponent(restoreMatch[1]));
    if (result === 'not_found') return errorResponse(404, 'user_unavailable');
    return json({ restored: true, alreadyActive: result === 'not_archived' }, { headers: { 'cache-control': 'no-store' } });
  }
  if (url.pathname === '/api/admin/impersonation' && request.method === 'POST') {
    if (!admin || agentId) return adminOnly();
    if (!rawEnv.AUTH_SECRET) return errorResponse(503, 'impersonation_unavailable');
    let body: unknown;
    try { body = await parseBody(request); } catch { return errorResponse(400, 'invalid_json'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return errorResponse(400, 'invalid_user');
    const fields = Object.keys(body);
    const userId = (body as Record<string, unknown>).userId;
    if (fields.length !== 1 || fields[0] !== 'userId' || typeof userId !== 'string' || !userId.trim() || userId.length > 128) return errorResponse(400, 'invalid_user');
    const target = await impersonationTarget(rawEnv.DB, rawEnv, userId.trim());
    if (!target) return errorResponse(404, 'user_unavailable');
    try {
      const cookie = await issueImpersonationCookie(rawEnv.AUTH_SECRET, viewer.id, target.id);
      await recordImpersonation(rawEnv.DB, viewer, target.id, 'insert');
      return json({ impersonating: target.email }, { headers: { 'cache-control': 'no-store', 'set-cookie': cookie } });
    } catch {
      return errorResponse(503, 'impersonation_unavailable');
    }
  }
  if (url.pathname === '/api/overview' && request.method === 'GET') return overviewApi(url, env, viewer);
  if (url.pathname === '/api/events' && request.method === 'GET') return eventsApi(url, env, viewer);
  if (url.pathname === '/api/events' && request.method === 'POST') return createEvent(request, env, viewer);
  if (url.pathname === '/api/events/search' && request.method === 'GET') return searchEventsApi(url, env, viewer);
  if (url.pathname === '/api/events/lookup' && request.method === 'POST') return lookupEventApi(request, env, viewer);
  if (url.pathname === '/api/events/track' && request.method === 'POST') return trackEventUrlApi(request, env, viewer);
  // Token management is for a signed-in browser session only (tokenMayCall keeps tokens out), so a leaked token cannot mint another.
  if (url.pathname === '/api/tokens' && request.method === 'GET') return json({ tokens: await listTokens(env.DB, viewer.id) }, { headers: { 'cache-control': 'no-store' } });
  if (url.pathname === '/api/tokens' && request.method === 'POST') return createTokenApi(request, env, viewer);
  const tokenMatch = url.pathname.match(/^\/api\/tokens\/([^/]+)$/);
  if (tokenMatch && request.method === 'DELETE') return await revokeToken(env.DB, viewer.id, decodeURIComponent(tokenMatch[1])) ? json({ revoked: true }) : notFound();
  // Connecting apps over OAuth: the consent step and the user's list of connected apps. Cookie sessions only, like token management.
  if (url.pathname === '/api/oauth/consent' && request.method === 'GET') return consentDetailsApi(request, env, viewer);
  if (url.pathname === '/api/oauth/consent' && request.method === 'POST') return decideConsentApi(request, env, viewer);
  if (url.pathname === '/api/oauth/grants' && request.method === 'GET') return listGrantsApi(env, viewer);
  const grantMatch = url.pathname.match(/^\/api\/oauth\/grants\/([^/]+)$/);
  if (grantMatch && request.method === 'DELETE') return revokeGrantApi(env, viewer, decodeURIComponent(grantMatch[1]));
  if (url.pathname === '/api/audit' && request.method === 'GET') {
    if (!admin) return adminOnly();
    const number = (name: string) => { const value = Number(url.searchParams.get(name)); return Number.isInteger(value) && value > 0 ? value : undefined; };
    return json(await listAudit(env.DB, { table: url.searchParams.get('table') || undefined, rowId: url.searchParams.get('row') || undefined, actor: url.searchParams.get('actor') || undefined, before: number('before'), limit: number('limit') }), { headers: { 'cache-control': 'no-store' } });
  }
  if (url.pathname === '/api/admin/data' && request.method === 'GET') {
    return admin ? json({ tables: await listDataTables(env.DB) }, { headers: { 'cache-control': 'no-store' } }) : adminOnly();
  }
  const dataMatch = url.pathname.match(/^\/api\/admin\/data\/([^/]+)$/);
  if (dataMatch && request.method === 'GET') {
    if (!admin) return adminOnly();
    const number = (name: string) => Number(url.searchParams.get(name)) || undefined;
    const page = await readDataTable(env.DB, decodeURIComponent(dataMatch[1]), { search: url.searchParams.get('q') ?? undefined, sort: url.searchParams.get('sort') ?? undefined, direction: url.searchParams.get('direction') ?? undefined, offset: number('offset'), limit: number('limit') });
    return page ? json(page, { headers: { 'cache-control': 'no-store' } }) : notFound();
  }
  if (url.pathname === '/api/coverage' && request.method === 'GET') return admin ? coverageApi(env) : adminOnly();
  if (url.pathname === '/api/admin/chat-feedback' && request.method === 'GET') return admin ? json({ feedback: await listFeedback(env.DB, viewer.id, url.searchParams.get('open') === 'true') }, { headers: { 'cache-control': 'no-store' } }) : adminOnly();
  const feedbackMatch = url.pathname.match(/^\/api\/admin\/chat-feedback\/([^/]+)$/);
  if (feedbackMatch && request.method === 'PATCH') return admin ? markFeedbackApi(request, env, viewer, decodeURIComponent(feedbackMatch[1])) : adminOnly();
  if (url.pathname === '/api/collector-status' && request.method === 'GET') return statusApi(env, viewer);
  if (url.pathname === '/api/me/collection' && request.method === 'POST') return updateMyCollection(request, env, viewer);
  if (url.pathname === '/api/collector-state' && request.method === 'POST') return admin ? updateCollectorState(request, env) : adminOnly();
  // Everything below is scoped to one event. A member who does not track it gets the same 404 as an unknown id.
  const eventMatch = url.pathname.match(/^\/api\/events\/([^/]+)\/(refresh|schedule|history|tracking|share-ref|alerts(?:\/[^/]+)?|order-book\/.+)$/);
  if (eventMatch) {
    const eventId = decodeURIComponent(eventMatch[1]);
    const action = eventMatch[2];
    if (action === 'share-ref') {
      if (request.method !== 'GET') return notFound();
      const ref = !viewer.impersonatedBy && env.AUTH_SECRET && await tracksEvent(env.DB, viewer, eventId)
        ? await createShareRef(env.AUTH_SECRET, viewer.id, eventId)
        : null;
      return json({ ref }, { headers: { 'cache-control': 'no-store' } });
    }
    if (action === 'tracking') {
      if (request.method === 'DELETE') return stopTrackingApi(eventId, env, viewer);
      return request.method === 'POST' ? joinEventApi(eventId, env, viewer) : notFound();
    }
    if (!await canReadEvent(env.DB, eventId)) return notFound();
    // Reading is open to everyone signed in. Changing anything about an event needs tracking it, except that an admin may refresh or pause any event.
    const needsTracking = request.method !== 'GET' && action !== 'schedule' && !(admin && action === 'refresh');
    if (needsTracking && !await tracksEvent(env.DB, viewer, eventId)) return errorResponse(409, 'not_tracking');
    if (action === 'refresh' && request.method === 'POST') return refreshEventApi(eventId, env, viewer);
    if (action === 'schedule' && request.method === 'GET') {
      const result = await getSchedule(env.DB, eventId, viewer.id);
      return json(result.body, { status: result.status });
    }
    if (action === 'schedule' && request.method === 'POST') return updateScheduleApi(request, eventId, env, viewer);
    if (action === 'alerts' || action.startsWith('alerts/')) return alertsApi(request, eventId, action, env, viewer);
    if (action === 'history' && request.method === 'GET') return historyApi(eventId, env, viewer);
    if (action === 'order-book/latest' && request.method === 'GET') return orderBookApi(eventId, env, viewer);
    if (action.startsWith('order-book/') && request.method === 'GET') return orderBookApi(eventId, env, viewer, decodeURIComponent(action.slice('order-book/'.length)));
    // Agents add snapshots of their own and can remove those; collector data is never writable. Submitting needs a token, which carries the write budget and the audit id.
  }
  return errorResponse(404, 'not_found');
}

/** Reads an event's page, and passes on what else the adapter found on it. */
const collect = (env: Env): typeof collectBrowserObservation => async (input) => {
  const result = await collectBrowserObservation(input);
  if (result.kind === 'observation' && result.page) await handlePrivatePage(env, input.event.id, result.page, result.observation.observedAt);
  return result;
};

export default {
  async fetch(request: Request, env: Env, ctx?: { waitUntil(work: Promise<unknown>): void }): Promise<Response> {
    const defer = ctx ? (work: Promise<unknown>) => ctx.waitUntil(work) : undefined;
    const url = new URL(request.url);
    if (!hostAllowed(request, env)) return errorResponse(403, 'host_not_allowed');
    if (request.method === 'OPTIONS') return new Response(null, { status: 204 });
    if (url.pathname === '/api/dev/signin' || url.pathname === '/api/dev/signout') return handleDevSignin(request, env);
    if (url.pathname === '/api/auth/session' && request.method === 'GET') {
      const viewer = devViewer(request, env);
      if (viewer) return json({ user: viewer.user }, { headers: { 'cache-control': 'no-store' } });
    }
    // The beta access request pages are gone; anyone who signs in with their email now gets an account.
    if (url.pathname.startsWith('/api/access/')) return Response.redirect(new URL('/api/auth/signin', url), 302);
    if (url.pathname === '/api/auth' || url.pathname.startsWith('/api/auth/')) return handleAuth(request, env);
    // The only routes anyone can open without an account: a small preview of one event, and the share link that shows it. Read only.
    const publicPreview = url.pathname.match(/^\/api\/public\/events\/([^/]+)$/);
    if (publicPreview) return request.method === 'GET' || request.method === 'HEAD' ? previewApi(request, env, decodeURIComponent(publicPreview[1])) : errorResponse(405, 'method_not_allowed');
    // The link in an alert email. The id is a random UUID, so holding it is the proof: it marks that notification read and goes to the event, with or without a session.
    const opened = url.pathname.match(/^\/api\/notifications\/([^/]+)\/open$/);
    if (opened && (request.method === 'GET' || request.method === 'HEAD')) {
      const eventId = await openNotification(env.DB, decodeURIComponent(opened[1]));
      return new Response(null, { status: 302, headers: { location: eventId ? '/events/' + encodeURIComponent(eventId) : '/', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
    }
    const share = url.pathname.match(/^\/e\/([^/]+)\/?$/);
    if (share && (request.method === 'GET' || request.method === 'HEAD')) {
      // Someone already signed in goes straight to the event. Everyone else gets the preview.
      if (await resolveViewer(request, env)) return new Response(null, { status: 302, headers: { location: new URL('/events/' + share[1], url).toString(), 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
      return sharePage(request, env, decodeURIComponent(share[1]));
    }
    if (url.pathname.startsWith('/api/')) {
      // A bearer token is the whole identity. Cookies are ignored, and so are the browser-only origin checks below, which stay for cookie requests.
      const secret = bearerSecret(request);
      if (secret !== null) {
        const auth = await authenticateToken(secret, request, env);
        if (!auth.ok) return json({ error: auth.code, message: describeError(auth.code, auth.status) }, { status: auth.status, headers: auth.status === 401 ? { 'www-authenticate': 'Bearer realm="tape"' } : {} });
        return route(request, env, auth.viewer, auth.tokenId, defer);
      }
      const viewer = await resolveViewer(request, env);
      if (!viewer) return errorResponse(403, 'viewer_auth_required');
      if (request.method !== 'GET' && request.headers.get('origin') !== url.origin) return errorResponse(403, 'invalid_origin');
      return route(request, env, viewer, null, defer);
    }
    // Terms and privacy are read before there is an account. They are drawn by the sign-in bundle, not the app.
    if ((url.pathname === '/terms' || url.pathname === '/privacy') && env.ASSETS) return env.ASSETS.fetch(new Request(new URL('/signin.html', url)));
    // App routes (/, /events, /events/:id, /account, ...) are the SPA shell: sign in first. Files with an extension are static assets.
    const isAppRoute = !url.pathname.split('/').pop()!.includes('.') || url.pathname === '/index.html';
    if (isAppRoute && !await resolveViewer(request, env)) {
      // An OAuth client sent the browser here: after sign-in it must come back to the consent page.
      const signin = new URL('/api/auth/signin', url);
      if (url.pathname === '/authorize') signin.searchParams.set('callbackUrl', url.pathname + url.search);
      return Response.redirect(signin, 302);
    }
    if (env.ASSETS) {
      const response = await env.ASSETS.fetch(request);
      // A build file that a deploy replaced is gone. The SPA fallback answers it with the HTML shell, which a stylesheet or script cannot use and a cache could keep under that name, so say 404.
      if (url.pathname.startsWith('/assets/') && response.headers.get('content-type')?.startsWith('text/html')) {
        return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
      }
      if (url.pathname !== '/authorize') return response;
      // The consent page must not be framed (clickjacking an Allow button).
      const headers = new Headers(response.headers);
      headers.set('x-frame-options', 'DENY');
      headers.set('content-security-policy', "frame-ancestors 'none'");
      headers.set('cache-control', 'no-store');
      return new Response(response.body, { status: response.status, headers });
    }
    return errorResponse(404, 'not_found');
  },
  /** Runs the collections that were queued: a refresh the API claimed, or a due event the cron tick found. One message is one collection, and the consumer is not tied to any browser. */
  async queue(batch: MessageBatch<CollectionJob>, env: Env) {
    if (await handlePrivateQueue(batch, env)) return;
    const system = { ...env, DB: auditedDb(env.DB, 'system:collector') };
    for (const message of batch.messages) {
      const job = message.body;
      if (job.kind === 'refresh') await runRefreshJob(system, job, collect(system));
      else if (job.kind === 'due') {
        const outcome = await runDueJob(system, job, collect(system));
        console.log(JSON.stringify({ eventId: job.eventId, outcome }));
        // Every browser slot is busy. Try again shortly. If the retries run out, the next cron tick queues it again.
        if (outcome === 'capacity') { message.retry({ delaySeconds: DUE_RETRY_SECONDS }); continue; }
      }
      message.ack();
      // After the ack, so a slow or failed follow-up never runs the collection again.
      if (job.kind === 'refresh' && job.requestedBy) await handlePrivateRefresh(env, job.eventId, job.requestedBy);
    }
  },
  /** The every-15-minute tick only finds what is due and queues one message each, so collections run apart instead of one after another in a single invocation. */
  async scheduled(controller: ScheduledController, env: Env) {
    if (controller.cron === '*/15 * * * *') {
      const scheduledAt = new Date(controller.scheduledTime).toISOString();
      const due = await findDueEvents({ ...env, DB: auditedDb(env.DB, 'system:collector') }, new Date(scheduledAt));
      for (let start = 0; start < due.length; start += QUEUE_BATCH_LIMIT) {
        await env.COLLECTION_QUEUE.sendBatch(due.slice(start, start + QUEUE_BATCH_LIMIT).map((eventId) => ({ body: { kind: 'due' as const, eventId, scheduledAt } })));
      }
      console.log(JSON.stringify({ tick: scheduledAt, queued: due.length }));
      // Last, so a failure here cannot hold back a collection.
      await handlePrivateTick(env, new Date(controller.scheduledTime), due);
      await alertOnUnhealthy(env, new Date(controller.scheduledTime));
      return;
    }
    if (controller.cron === '0 */6 * * *') {
      const system = { ...env, DB: auditedDb(env.DB, 'system:maintenance') };
      await cleanup(system);
      await handlePrivateMaintenance(env, new Date(controller.scheduledTime));
      await refreshCatalog(system);
    }
  }
};
