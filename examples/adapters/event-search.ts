// Event search over a JSON feed you are permitted to use. It serves the searchEvents and listEvents seam, and checks robots.txt before
// every read. It reads no environment, so the Worker can import it as it is.
import { DEFAULT_FETCH_TIMEOUT_MS, ROBOTS_USER_AGENT, fetchWithTimeout, isRecord, requireSuccessfulResponse, robotsAllows } from './shared.ts';

// Mirrors FoundEvent in event-page.ts, for the same reason as the result shapes in shared.ts.
export type FoundEvent = { slug: string; title: string; venue: string; city: string | null; startsAt: string; timeZone: string | null; performers?: string[] };

const SLUG = /^[a-z0-9][a-z0-9-]{0,198}$/;
const HAS_OFFSET = /(Z|[+-]\d{2}:\d{2})$/;
const RUNS_FOR_MS = 8 * 3_600_000;
const SEARCH_RESULTS = 20;

const text = (value: unknown) => typeof value === 'string' && value.trim() && value.trim().length <= 200 ? value.trim() : null;

/** The dashboard formats dates in this zone, so a name that Intl does not know is dropped. */
function timeZoneName(value: unknown): string | null {
  const name = text(value);
  if (!name) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name });
    return name;
  } catch {
    return null;
  }
}

/** Reads `{ "events": [...] }`, leaving out events that are incomplete or over. Null when the reply is not that shape. */
export function parseFeed(reply: unknown, now = Date.now()): FoundEvent[] | null {
  if (!isRecord(reply) || !Array.isArray(reply.events)) return null;
  return reply.events.flatMap((event: unknown): FoundEvent[] => {
    if (!isRecord(event)) return [];
    const slug = typeof event.slug === 'string' && SLUG.test(event.slug) ? event.slug : null;
    const title = text(event.title);
    const venue = text(event.venue);
    const startsAt = typeof event.startsAt === 'string' && HAS_OFFSET.test(event.startsAt) ? Date.parse(event.startsAt) : NaN;
    if (!slug || !title || !venue || !(startsAt + RUNS_FOR_MS > now)) return [];
    const performers = Array.isArray(event.performers) ? event.performers.flatMap((name: unknown) => text(name) ?? []).slice(0, 30) : [];
    return [{ slug, title, venue, city: text(event.city), startsAt: new Date(startsAt).toISOString(), timeZone: timeZoneName(event.timeZone), performers }];
  });
}

/**
 * @param feedUrl `GET feedUrl?q=words` answers with the matching events, and `GET feedUrl` with every upcoming one.
 * @param options Headers to send with each read, such as the feed's API key.
 * @returns The two seam functions. Each answers null when the feed cannot be read.
 */
export function createEventSearch(feedUrl: string, options: { headers?: Record<string, string>; timeoutMs?: number } = {}) {
  const feed = new URL(feedUrl);
  const timeoutMs = options.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;

  async function read(url: URL): Promise<FoundEvent[] | null> {
    try {
      if (!(await robotsAllows(url.href, timeoutMs))) return null;
      // A redirect is not followed: it would skip the robots.txt check and carry the headers elsewhere.
      return await fetchWithTimeout(
        url,
        { redirect: 'manual', headers: { 'User-Agent': ROBOTS_USER_AGENT, ...options.headers } },
        async (response) => {
          requireSuccessfulResponse(response);
          return parseFeed(await response.json());
        },
        timeoutMs
      );
    } catch {
      return null;
    }
  }

  return {
    async searchEvents(query: string, _browserToken?: () => Promise<string | null>): Promise<FoundEvent[] | null> {
      const url = new URL(feed);
      url.searchParams.set('q', query);
      return (await read(url))?.slice(0, SEARCH_RESULTS) ?? null;
    },
    async listEvents(_seenCities?: string[], _browserToken?: () => Promise<string | null>): Promise<FoundEvent[] | null> {
      return read(feed);
    }
  };
}
