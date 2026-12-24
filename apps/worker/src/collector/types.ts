import type { CrowdVoltObservation, EventConfig } from '../../../../packages/contracts/src/index.ts';

export type BrowserCollectionResult =
  /** `page` is anything else the adapter read off the page, for a build's own use. */
  | { kind: 'observation'; observation: CrowdVoltObservation; page?: Record<string, unknown> }
  | { kind: 'blocked'; reason: 'challenge' | 'authentication_required' | 'origin_blocked' }
  | { kind: 'failed'; reason: 'event_mismatch' | 'layout_unrecognized' | 'page_loading' | 'browser_error' | 'provider_not_configured' };

export interface BrowserCollectionInput {
  token?: string;
  event: EventConfig;
  dueSlot: string;
  collectorVersion: string;
}
