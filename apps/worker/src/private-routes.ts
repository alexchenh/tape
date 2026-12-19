import type { Env } from './platform.ts';
import type { Viewer } from './tenancy.ts';

export type PrivateRouteContext = {
  viewer: Viewer;
  agentId: string | null;
  defer?: (work: Promise<unknown>) => void;
};

export const privateAuditTables: string[] = [];

export async function handlePrivateRoute(
  _request: Request,
  _env: Env,
  _context: PrivateRouteContext
): Promise<Response | null> {
  return null;
}
