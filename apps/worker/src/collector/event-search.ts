import type { FoundEvent } from './event-page.ts';

/** The seam where a marketplace is searched for events. The public build ships no adapter. Return the events found to enable it, or null when there is no answer. */
export async function searchEvents(_query: string, _browserToken: () => Promise<string | null>): Promise<FoundEvent[] | null> {
  return null;
}

/** The seam where every upcoming event is listed, once a week. Return them, or null when there is no answer. */
export async function listEvents(_seenCities: string[], _browserToken: () => Promise<string | null>): Promise<FoundEvent[] | null> {
  return null;
}
