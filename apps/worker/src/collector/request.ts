import type { Env } from '../platform.ts';
import type { Viewer } from '../tenancy.ts';
import { consume, LIMITS } from '../limits.ts';
import { claimRefresh, releaseRefresh, type RefreshClaim } from './scheduler.ts';

export type CollectionStart = Exclude<RefreshClaim['outcome'], 'claimed'> | 'started' | 'rate_limited' | 'unavailable';

/**
 * Starts a collection for a person and answers at once: it claims the event and queues the job, which runs in the queue consumer
 * because a request is cancelled when the browser disconnects. Members spend their refresh quota. `requestedBy` is the person who
 * pressed for this snapshot, when there is more to do for them once it is taken.
 */
export async function startCollection(env: Env, viewer: Viewer, eventId: string, { requestedBy }: { requestedBy?: string } = {}): Promise<CollectionStart> {
  if (!env.KERNEL_API_KEY) return 'unavailable';
  if (viewer.role === 'member') {
    const allowed = await consume(env.DB, 'refresh:user:' + viewer.id, LIMITS.refreshPerUser) && await consume(env.DB, 'refresh:global', LIMITS.refreshGlobal);
    if (!allowed) return 'rate_limited';
  }
  const claim = await claimRefresh(env, eventId);
  if (claim.outcome !== 'claimed') return claim.outcome;
  try {
    await env.COLLECTION_QUEUE.send(requestedBy ? { ...claim.job, requestedBy } : claim.job);
  } catch (error) {
    console.error(JSON.stringify({ eventId, outcome: 'unqueued', message: error instanceof Error ? error.message : String(error) }));
    await releaseRefresh(env, claim.job, 'collection_unqueued');
    return 'unavailable';
  }
  return 'started';
}
