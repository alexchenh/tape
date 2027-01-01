import type { Env } from './platform.ts';
import type { Viewer } from './tenancy.ts';
import type { PrivateChatPolicy } from './chat/policy.ts';

export type PrivateRouteContext = {
  viewer: Viewer;
  agentId: string | null;
  defer?: (work: Promise<unknown>) => void;
};

export const privateAuditTables: string[] = [];

/** Routes a build adds that an API token or agent grant may call, and whether to offer that build's tools to this person. */
export const privateTokenRoutes: Array<[string, RegExp]> = [];

/** How the in-app chat treats that build's tools: which run without a click, and the card for the ones that wait. */
export const privateChatPolicy: PrivateChatPolicy = { read: [], auto: [], dangerous: [], money: [], prepare: async () => null };

export async function privateToolsEnabled(_env: Env, _viewer: Viewer): Promise<boolean> {
  return false;
}

/** Runs a batch from a queue of this build's own. False leaves the batch to the Worker. */
export async function handlePrivateQueue(_batch: MessageBatch<unknown>, _env: Env): Promise<boolean> {
  return false;
}

/** Keeps what else was read off an event's page. */
export async function handlePrivatePage(_env: Env, _eventId: string, _page: Record<string, unknown>, _readAt: string): Promise<void> {}

/** Work of this build's own on the quarter-hour tick. `at` is the tick's scheduled time, and `due` the events it queued a snapshot of. */
export async function handlePrivateTick(_env: Env, _at: Date, _due: string[]): Promise<void> {}

/** Work of this build's own on the six-hour tick. */
export async function handlePrivateMaintenance(_env: Env, _at: Date): Promise<void> {}

/** Work of this build's own after a snapshot a person requested. */
export async function handlePrivateRefresh(_env: Env, _eventId: string, _userId: string): Promise<void> {}

export async function handlePrivateRoute(
  _request: Request,
  _env: Env,
  _context: PrivateRouteContext
): Promise<Response | null> {
  return null;
}
