import { headlineTicketType } from './headline.ts';
import { consume } from './limits.ts';
import type { Env } from './platform.ts';
import { errorResponse, json } from './http.ts';
import { resolveSharedBy } from './share-ref.ts';
import { buildPriceShape, SHAPE_WINDOW_MS, type PriceShape, type ShapeSample } from './price-shape.ts';
import pluralize from 'pluralize';

/**
 * What a person without an account may see about an event. Facts, a count, the current best ask and bid, and the relative shape of their last 30 days. Not sent: the chart's prices or times, the order book,
 * who tracks it, who started it, the schedule, ticket types. The present is shown and the past is only a blurred outline; its values and the depth stay behind sign-in. It reads D1 only, never a browser, and never the saved CrowdVolt login.
 */
export type EventPreview = {
  id: string; title: string; venue: string; city: string | null; startsAt: string; timeZone: string;
  trackerCount: number; bestAskCents: number | null; bestBidCents: number | null; asOf: string | null; ended: boolean; signupsOpen: boolean;
  /** The relative shape of the last 30 days of the best ask and bid, 0 to 1. Not prices, not times. Null when there is too little or flat history. */
  shape: PriceShape | null;
  sharedBy?: { firstName: string };
};

const PER_IP = { limit: 60, windowSeconds: 60 };

/** `PUBLIC_PREVIEWS=off` turns the public pages off without a deploy of code. */
export const previewsOn = (env: Env) => env.PUBLIC_PREVIEWS !== 'off';

/**
 * The shape of the best ask and bid of the latest snapshot's headline ticket type (so it matches the numbers on the cards), over complete collector snapshots
 * in the 30 days up to the latest one. Only heights leave this function.
 */
async function loadShape(env: Env, eventId: string, latestObservation: string, latestAt: string | null): Promise<PriceShape | null> {
  const latest = latestAt === null ? NaN : Date.parse(latestAt);
  if (Number.isNaN(latest)) return null;
  const { results } = await env.DB.prepare(
    `SELECT s.observed_at AS at,
       MIN(CASE WHEN q.side = 'ask' THEN q.price_cents END) AS ask,
       MAX(CASE WHEN q.side = 'bid' THEN q.price_cents END) AS bid
     FROM snapshots s
     LEFT JOIN quote_rows q ON q.observation_id = s.observation_id AND q.status = 'available' AND q.price_cents IS NOT NULL AND q.ticket_type = ${headlineTicketType('?')}
     WHERE s.event_id = ? AND s.status = 'complete' AND s.source = 'collector' AND s.observed_at <= ?
     GROUP BY s.observation_id ORDER BY s.observed_at DESC LIMIT 5000`
  ).bind(latestObservation, eventId, latestAt).all<{ at: string; ask: number | null; bid: number | null }>();
  const samples: ShapeSample[] = results
    .map((row) => ({ at: Date.parse(row.at), ask: row.ask, bid: row.bid }))
    .filter((sample) => latest - sample.at <= SHAPE_WINDOW_MS && !Number.isNaN(sample.at))
    .sort((a, b) => a.at - b.at);
  return buildPriceShape(samples);
}

export async function loadPreview(env: Env, eventId: string, now = new Date(), ref?: string): Promise<EventPreview | null> {
  const event = await env.DB.prepare(
    `SELECT e.id, e.title, e.venue, e.city, e.starts_at AS startsAt, e.time_zone AS timeZone, e.collection_cutoff_at AS cutoff,
       (SELECT COUNT(*) FROM user_events ue LEFT JOIN users u ON u.id = ue.user_id WHERE ue.event_id = e.id AND (u.id IS NULL OR u.archived_at IS NULL)) AS trackerCount,
       (SELECT observation_id FROM snapshots WHERE event_id = e.id AND status = 'complete' AND source = 'collector' ORDER BY observed_at DESC, observation_id DESC LIMIT 1) AS observationId
     FROM events e WHERE e.id = ?`
  ).bind(eventId).first<{ id: string; title: string; venue: string; city: string | null; startsAt: string; timeZone: string; cutoff: string; trackerCount: number; observationId: string | null }>();
  if (!event) return null;
  // The best ask and best bid of the headline ticket type, as the signed-in events list quotes them.
  const prices = event.observationId ? await env.DB.prepare(
    `SELECT s.observed_at AS asOf,
       (SELECT MIN(price_cents) FROM quote_rows WHERE observation_id = s.observation_id AND ticket_type = ${headlineTicketType('s.observation_id')} AND side = 'ask' AND status = 'available' AND price_cents IS NOT NULL) AS ask,
       (SELECT MAX(price_cents) FROM quote_rows WHERE observation_id = s.observation_id AND ticket_type = ${headlineTicketType('s.observation_id')} AND side = 'bid' AND status = 'available' AND price_cents IS NOT NULL) AS bid
     FROM snapshots s WHERE s.observation_id = ?`
  ).bind(event.observationId).first<{ asOf: string; ask: number | null; bid: number | null }>() : null;
  const shape = event.observationId ? await loadShape(env, event.id, event.observationId, prices?.asOf ?? null) : null;
  const sharedBy = ref === undefined ? null : await resolveSharedBy(env.DB, env.AUTH_SECRET, event.id, ref);
  return {
    id: event.id, title: event.title, venue: event.venue, city: event.city, startsAt: event.startsAt, timeZone: event.timeZone,
    trackerCount: event.trackerCount, bestAskCents: prices?.ask ?? null, bestBidCents: prices?.bid ?? null, asOf: prices?.ask == null && prices?.bid == null ? null : prices.asOf,
    ended: Date.parse(event.cutoff) <= now.getTime(), signupsOpen: env.SIGNUPS === 'open', shape,
    ...(sharedBy ? { sharedBy } : {})
  };
}

const ip = (request: Request) => request.headers.get('cf-connecting-ip') ?? 'unknown';

/** GET /api/public/events/:id, no cookie needed. Unknown ids get the same generic answer, and it is cached for five minutes at the edge. */
export async function previewApi(request: Request, env: Env, eventId: string): Promise<Response> {
  if (!previewsOn(env)) return errorResponse(404, 'not_found');
  if (!await consume(env.DB, 'public:ip:' + ip(request), PER_IP)) return errorResponse(429, 'rate_limited');
  const url = new URL(request.url);
  const hasRef = url.searchParams.has('ref');
  const ref = hasRef ? url.searchParams.get('ref') ?? '' : undefined;
  const preview = await loadPreview(env, eventId, new Date(), ref);
  if (!preview) return errorResponse(404, 'not_found');
  return json(preview, { headers: { 'cache-control': hasRef ? 'no-store' : 'public, max-age=300', 'x-robots-tag': 'noindex' } });
}

const escape = (value: string) => value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);

/** The text a link unfurl shows: the event and how many people track it, never a price history. */
export function unfurl(preview: EventPreview | null): { title: string; description: string } {
  if (!preview) return { title: 'Tape', description: 'Track CrowdVolt ticket prices.' };
  const when = new Date(preview.startsAt).toLocaleDateString('en-US', { timeZone: preview.timeZone, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  return {
    title: `${preview.title} on Tape`,
    description: `${[preview.venue, preview.city].filter(Boolean).join(', ')} · ${when} · ${pluralize('person', preview.trackerCount, true)} tracking its ticket prices. Sign up to see the prices.`
  };
}

/** The app's HTML with preview tags added. Search engines are told not to index it. */
export function withUnfurlTags(html: string, preview: EventPreview | null, url: string): string {
  const { title, description } = unfurl(preview);
  // The shell already carries generic tags, and crawlers read the first one they see, so the ones we replace are removed first.
  const stripped = html.replace(/<meta\s+(?:property="og:(?:title|description|url)"|name="twitter:(?:title|description)")[^>]*>/g, '');
  const tags = `<meta name="robots" content="noindex"><meta property="og:url" content="${escape(url)}"><meta property="og:title" content="${escape(title)}"><meta property="og:description" content="${escape(description)}"><meta name="twitter:title" content="${escape(title)}"><meta name="twitter:description" content="${escape(description)}">`;
  return stripped.replace('</head>', () => tags + '</head>');
}

/** /e/:id for someone not signed in: the app shell, which shows the preview and asks them to sign up. */
export async function sharePage(request: Request, env: Env, eventId: string): Promise<Response> {
  if (!previewsOn(env) || !env.ASSETS) return errorResponse(404, 'not_found');
  if (!await consume(env.DB, 'public:ip:' + ip(request), PER_IP)) return errorResponse(429, 'rate_limited');
  const shell = await env.ASSETS.fetch(new Request(new URL('/index.html', request.url)));
  if (!shell.ok) return errorResponse(404, 'not_found');
  const preview = await loadPreview(env, eventId);
  const html = withUnfurlTags(await shell.text(), preview, new URL(request.url).origin + '/e/' + encodeURIComponent(eventId));
  return new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'x-robots-tag': 'noindex', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
}
