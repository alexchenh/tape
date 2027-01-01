/** Whether price collection is working, worked out from the record of each try. Admins see it on the Health page, in `get_coverage` and by email. */
export type HealthState = 'ok' | 'behind' | 'failing' | 'stopped' | 'paused';

export interface CollectionHealth {
  state: HealthState;
  /** The tries in the last `hours` hours, and how many of them stored a snapshot. */
  recent: { hours: number; tries: number; succeeded: number };
  lastSuccessAt: string | null;
  /** Events whose latest snapshot is more than two of their intervals old. */
  behind: Array<{ eventId: string; title: string; lastCollectedAt: string | null; everyMinutes: number }>;
  /** The latest tries that stored nothing, newest first. */
  failures: Array<{ eventId: string; title: string; at: string; reason: string }>;
}

const REASONS: Record<string, string> = {
  origin_blocked: 'Blocked by CrowdVolt',
  challenge: 'Stopped by a challenge',
  authentication_required: 'Asked to sign in',
  layout_unrecognized: 'Page not recognized',
  page_loading: 'Page did not finish loading',
  event_mismatch: 'Page doesn’t match the event',
  browser_error: 'Browser failed'
};

/** A try's reason code in words. An unknown code is shown as it is. */
export const failureReason = (code: string) => REASONS[code] ?? code;
