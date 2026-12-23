import type { LookupResult } from './event-page.ts';

/** The seam where an event page is read to fill in a new event's details. The public build ships no adapter. Return `{ kind: 'details', details }` to enable it. */
export async function lookupEvent(_token: string | undefined, _canonicalUrl: string): Promise<LookupResult> {
  return { kind: 'failed', reason: 'browser_error' };
}
