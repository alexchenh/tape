import { zonedLocalToIso } from '../events.ts';

export type EventDetails = { title: string; venue: string; city: string | null; startsAtLocal: string; timeZone: string | null };

/** An event found by searching, before Tape knows whether it already has it. `slug` is the last part of its page address. */
export type FoundEvent = { slug: string; title: string; venue: string; city: string | null; startsAt: string; timeZone: string | null; /** The names on the bill, kept for searching. */ performers?: string[] };

export type LookupResult =
  | { kind: 'details'; details: EventDetails }
  | { kind: 'unavailable' }
  | { kind: 'blocked' }
  | { kind: 'failed'; reason: 'event_mismatch' | 'layout_unrecognized' | 'browser_error' };

const ZONE_STATES: Record<string, string[]> = {
  'America/New_York': ['CT', 'DC', 'DE', 'FL', 'GA', 'IN', 'KY', 'MA', 'MD', 'ME', 'MI', 'NC', 'NH', 'NJ', 'NY', 'OH', 'PA', 'RI', 'SC', 'VA', 'VT', 'WV'],
  'America/Chicago': ['AL', 'AR', 'IA', 'IL', 'KS', 'LA', 'MN', 'MO', 'MS', 'ND', 'NE', 'OK', 'SD', 'TN', 'TX', 'WI'],
  'America/Denver': ['CO', 'ID', 'MT', 'NM', 'UT', 'WY'],
  'America/Phoenix': ['AZ'],
  'America/Los_Angeles': ['CA', 'NV', 'OR', 'WA'],
  'America/Anchorage': ['AK'],
  'Pacific/Honolulu': ['HI']
};
const STATE_ZONE = new Map(Object.entries(ZONE_STATES).flatMap(([zone, states]) => states.map((state) => [state, zone] as const)));

function confirmedZone(region: unknown, country: unknown, startsAtLocal: string, offset: string | null) {
  if (typeof region !== 'string' || (country !== undefined && country !== 'US')) return null;
  const zone = STATE_ZONE.get(region.trim().toUpperCase()) ?? null;
  if (!zone || !offset) return zone;
  return zonedLocalToIso(startsAtLocal, zone)?.endsWith(offset) ? zone : null;
}

const NYC_BOROUGHS = new Set(['brooklyn', 'queens', 'the bronx', 'bronx', 'manhattan', 'staten island']);

/** The market, as "City, ST". The five boroughs count as New York so one filter covers them. */
function cityOf(locality: string | null, region: string | null) {
  if (!locality) return null;
  const state = region && /^[A-Za-z]{2}$/.test(region) ? region.toUpperCase() : null;
  if (state === 'NY' && NYC_BOROUGHS.has(locality.toLowerCase())) return 'New York, NY';
  return state ? `${locality}, ${state}` : locality;
}

export function parseEventPage(raw: unknown): EventDetails | null {
  if (!raw || typeof raw !== 'object') return null;
  const page = raw as Record<string, unknown>;
  const text = (value: unknown) => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 200 ? value.trim() : null;
  const title = text(page.name), venue = text(page.venue);
  const start = typeof page.startDate === 'string' ? page.startDate.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/) : null;
  if (!title || !venue || !start) return null;
  const offset = start[2] === 'Z' ? '+00:00' : start[2] ?? null;
  const city = cityOf(text(page.locality), text(page.region));
  return { title, venue, city, startsAtLocal: start[1], timeZone: confirmedZone(page.region, page.country, start[1], offset) };
}
