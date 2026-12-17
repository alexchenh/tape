import type { BrowserCollectionInput, BrowserCollectionResult } from './types.ts';

/**
 * The seam where a price source plugs in. The public build ships no adapter, so every collection reports that no provider is
 * configured. Return `{ kind: 'observation', observation }` (see `CrowdVoltObservation` in `packages/contracts`) to feed the scheduler.
 */
export async function collectBrowserObservation(_input: BrowserCollectionInput): Promise<BrowserCollectionResult> {
  return { kind: 'failed', reason: 'provider_not_configured' };
}
