import { useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { useExternalEffect } from '@/lib/effects';
import { waitForCollection } from '@/lib/refresh-settle';

export type RefreshResult = { ok: boolean; text: string };
type RefreshState = { running: boolean; result: RefreshResult | null };

const REFRESH_TIMEOUT_MS = 15_000;
export const refreshMessages: Record<string, RefreshResult> = {
  complete: { ok: true, text: 'Snapshot saved.' },
  partial: { ok: true, text: 'Saved a partial snapshot. Some rows weren’t reached.' },
  duplicate: { ok: true, text: 'This snapshot was already recorded.' },
  busy: { ok: false, text: 'Already collecting this event. Try again in a minute.' },
  ended: { ok: false, text: 'This event has started, so collection has ended.' },
  not_tracked: { ok: false, text: 'This event is no longer tracked.' },
  quarantined: { ok: false, text: 'The page looked unexpected, so the result was held for review.' },
  blocked: { ok: false, text: 'CrowdVolt blocked the browser. Try again later.' },
  capacity: { ok: false, text: 'Tape is collecting other events right now. Try again in a minute.' },
  failed: { ok: false, text: 'Collection failed. Try again.' },
  unknown: { ok: false, text: 'Still no answer. Reload the page to check.' }
};

// Refreshes live outside React components so an in-flight collection keeps its status when the user navigates away.
const IDLE: RefreshState = { running: false, result: null };
const states = new Map<string, RefreshState>();
const listeners = new Set<() => void>();
const savedListeners = new Set<(eventId: string) => void>();
const busyListeners = new Set<(eventId: string) => void>();

function set(eventId: string, state: RefreshState) { states.set(eventId, state); listeners.forEach((listener) => listener()); }
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function onRefreshSaved(callback: (eventId: string) => void) { savedListeners.add(callback); return () => { savedListeners.delete(callback); }; }

/** The server says this event is already being collected (for example by the schedule), so callers should reload to show that state. */
export function onRefreshBusy(callback: (eventId: string) => void) { busyListeners.add(callback); return () => { busyListeners.delete(callback); }; }

/**
 * Follows a collection to its end. After a refresh the server accepted, the collector's last status says how it went. After a request
 * that was lost on the way, nobody knows whether it started, so the result is whether the event has a newer snapshot than before.
 */
async function follow(eventId: string, started: true | { observedBefore: string | null }): Promise<RefreshResult> {
  const settled = await waitForCollection(eventId);
  if (settled === 'unknown') return refreshMessages.unknown;
  if (settled === 'gone') return refreshMessages.not_tracked;
  if (started !== true) return settled.latestObservedAt !== started.observedBefore ? refreshMessages.complete : refreshMessages.failed;
  return (settled.status && ['complete', 'partial', 'blocked', 'quarantined'].includes(settled.status) ? refreshMessages[settled.status] : undefined) ?? refreshMessages.failed;
}

export async function startRefresh(eventId: string, observedBefore: string | null) {
  if (states.get(eventId)?.running) return;
  set(eventId, { running: true, result: null });
  let result: RefreshResult;
  try {
    const response = await fetch('/api/events/' + encodeURIComponent(eventId) + '/refresh', { method: 'POST', signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS) });
    const data = await response.json().catch(() => ({})) as { outcome?: string; error?: string };
    if (data.outcome === 'busy') { set(eventId, IDLE); busyListeners.forEach((callback) => callback(eventId)); return; }
    if (data.outcome === 'started') result = await follow(eventId, true);
    else result = (data.outcome ? refreshMessages[data.outcome] : undefined)
      ?? (data.error === 'collection_unavailable' ? { ok: false, text: 'Collection isn’t set up.' } : data.error === 'rate_limited' ? { ok: false, text: 'Daily refresh limit reached. Try again tomorrow.' } : await follow(eventId, { observedBefore }));
  } catch {
    result = await follow(eventId, { observedBefore });
  }
  set(eventId, { running: false, result });
  if (result.ok) {
    (result === refreshMessages.partial ? toast.warning : toast.success)(result.text);
    savedListeners.forEach((callback) => callback(eventId));
  }
}

/**
 * Follows a collection the server started on its own, such as for a preview: the same spinner and reload as a refresh, without a
 * message, since nobody asked for a snapshot.
 */
export async function followCollection(eventId: string) {
  const owns = !states.get(eventId)?.running;
  if (owns) set(eventId, { running: true, result: null });
  try {
    await waitForCollection(eventId);
  } finally {
    if (owns) set(eventId, IDLE);
  }
  savedListeners.forEach((callback) => callback(eventId));
}

/**
 * Refresh status for one event. `serverCollecting` is the server's view (a collection holds a live lease), so the
 * spinner also survives a page reload or a refresh started elsewhere. `onSaved` fires once when a collection finishes.
 */
export function useRefresh(eventId: string, serverCollecting: boolean, observedBefore: string | null, onSaved: () => void) {
  const state = useSyncExternalStore(subscribe, () => states.get(eventId) ?? IDLE);
  useExternalEffect(() => onRefreshSaved((id) => { if (id === eventId) onSaved(); }), [eventId, onSaved], 'reload when a snapshot of this event is saved');
  return { running: state.running || serverCollecting, result: state.result, refresh: () => startRefresh(eventId, observedBefore) };
}
