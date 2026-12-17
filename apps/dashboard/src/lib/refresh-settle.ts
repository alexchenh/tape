// A collection holds its lease for at most three minutes, so that is the longest it can still be running.
const SETTLE_MS = 190_000;
const SETTLE_POLL_MS = 3_000;

type Listed = { id: string; collecting: boolean; collectionStatus: string | null; latestObservedAt: string | null };

/** How an event stood when its collection ended: the collector's last status and its newest snapshot. */
export type Settled = { status: string | null; latestObservedAt: string | null };

/**
 * Waits for the event's collection to end by asking the server, since the collection runs in a queue and not in the request.
 * 'gone' means the event is no longer listed. 'unknown' means it still looked busy after the longest a collection can take.
 */
export async function waitForCollection(eventId: string, wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); })): Promise<Settled | 'gone' | 'unknown'> {
  for (let waited = 0; waited < SETTLE_MS; waited += SETTLE_POLL_MS) {
    await wait(SETTLE_POLL_MS);
    try {
      const response = await fetch('/api/events?scope=all', { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) continue;
      const { events } = await response.json() as { events: Listed[] };
      const event = events.find((item) => item.id === eventId);
      if (!event) return 'gone';
      if (!event.collecting) return { status: event.collectionStatus, latestObservedAt: event.latestObservedAt };
    } catch { /* still offline: keep waiting */ }
  }
  return 'unknown';
}
