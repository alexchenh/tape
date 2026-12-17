import { useEffect, type DependencyList, type EffectCallback } from 'react';

/**
 * The only place `useEffect` is allowed (the lint bans importing it anywhere else). An effect is for syncing React with something outside
 * it: the page title, a window listener, a subscription. Loading data belongs in a query, and anything that follows from an event
 * belongs in that event's handler. The third argument says why this one has to be an effect.
 */
export function useExternalEffect(effect: EffectCallback, deps: DependencyList, _why: string) {
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- the callers' dependency lists are checked through additionalHooks
  useEffect(effect, deps);
}
