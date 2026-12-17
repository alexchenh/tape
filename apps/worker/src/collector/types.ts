import type { CrowdVoltObservation, EventConfig } from '../../../../packages/contracts/src/index.ts';

export type BrowserCollectionResult =
  | { kind: 'observation'; observation: CrowdVoltObservation }
  | { kind: 'blocked'; reason: 'challenge' | 'authentication_required' | 'origin_blocked' }
  | { kind: 'failed'; reason: 'event_mismatch' | 'layout_unrecognized' | 'page_loading' | 'browser_error' | 'provider_not_configured' };

export interface BrowserCollectionInput {
  token?: string;
  event: EventConfig;
  dueSlot: string;
  collectorVersion: string;
}
