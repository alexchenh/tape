import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider';
import { errorResponse, json, parseBody } from './http.ts';
import type { Env } from './platform.ts';
import type { Viewer } from './tenancy.ts';

/**
 * OAuth for MCP clients, on top of @cloudflare/workers-oauth-provider (see entry.ts for how it is mounted). The library owns discovery,
 * dynamic client registration, PKCE, the token endpoint and token storage. This file is the part that is ours: the consent step.
 *
 * Flow: the MCP client sends the browser to /authorize. The dashboard's consent page (apps/dashboard) asks for sign-in first when
 * there is no session, then calls the two cookie-only endpoints below, which wrap the library's consent helpers (they bind the
 * approval to this browser, work once, and forbid framing). A grant is for the signed-in user and nothing else: its tokens resolve
 * to that user's viewer on /mcp, with the same route allowlist, limits and agent-only data rules as an API token.
 * The role is read on every request, so an admin's apps get the admin tools and lose them when the person stops being an admin.
 */

/** What a grant stores and what /mcp receives as ctx.props. The user is the only identity; the client's name is never an authority. */
export type OAuthProps = { userId: string };

/**
 * Scopes are not implemented yet: every grant carries the same access as the user's API tokens (the agent routes, admin ones for an
 * admin). To add them, advertise `scopesSupported` in entry.ts, let the consent page show and narrow them,
 * return the approved list here, and check `ctx.auth.scope` in the /mcp handler before running a tool.
 */
export const grantedScopes = (_requested: string[]): string[] => [];

const noStore = { 'cache-control': 'no-store' };
const isAuthorizationError = (error: unknown): error is Error & { description?: string; code?: string } => error instanceof Error && error.name === 'AuthorizationError';
const clip = (value: string, length: number) => value.length > length ? value.slice(0, length - 1) + '…' : value;

function helpers(env: Env): OAuthHelpers | null {
  return (env as Env & { OAUTH_PROVIDER?: OAuthHelpers }).OAUTH_PROVIDER ?? null;
}

/** The request the library validates: it must arrive at its authorize endpoint, so the dashboard's query is replayed there. */
const authorizeRequest = (url: URL) => new Request(new URL('/authorize' + url.search, url.origin));

/**
 * GET /api/oauth/consent?<the /authorize query>: validates the client's request and returns what the consent page must show
 * (client name, where tokens go) plus the one-use handle, with the cookies that bind it to this browser.
 */
export async function consentDetailsApi(request: Request, env: Env, viewer: Viewer): Promise<Response> {
  const oauth = helpers(env);
  if (!oauth) return errorResponse(503, 'oauth_unavailable');
  try {
    const authRequest = await oauth.parseAuthRequest(authorizeRequest(new URL(request.url)));
    const details = await oauth.describeConsent(authRequest);
    const consent = await oauth.beginConsent(authRequest);
    const headers = new Headers(consent.headers);
    headers.set('content-type', 'application/json; charset=utf-8');
    headers.set('cache-control', 'no-store');
    return new Response(JSON.stringify({
      handle: consent.handle, clientName: details.clientName, clientDomain: details.clientDomain ?? null, redirectHost: details.redirectHost,
      redirectIsLoopback: details.redirectIsLoopback, scope: details.scope, account: viewer.email, admin: viewer.role === 'admin'
    }), { headers });
  } catch (error) {
    // The client or its redirect URI is not trusted, so this is shown here and never redirected to the client.
    if (isAuthorizationError(error)) return errorResponse(400, 'invalid_authorization_request', { description: error.description ?? 'The request is not valid.' });
    throw error;
  }
}

/** POST /api/oauth/consent {handle, decision}: spends the handle, then returns where the browser goes next (the client's redirect URI). */
export async function decideConsentApi(request: Request, env: Env, viewer: Viewer): Promise<Response> {
  const oauth = helpers(env);
  if (!oauth) return errorResponse(503, 'oauth_unavailable');
  let body: unknown;
  try { body = await parseBody(request); } catch { return errorResponse(400, 'invalid_json'); }
  const { handle, decision } = (body && typeof body === 'object' ? body : {}) as { handle?: unknown; decision?: unknown };
  if (typeof handle !== 'string' || handle === '' || handle.length > 200 || (decision !== 'approve' && decision !== 'deny')) return errorResponse(400, 'invalid_consent');
  try {
    if (decision === 'deny') {
      const denied = await oauth.denyConsent(request, handle);
      return respond({ redirectTo: denied.redirectTo }, denied.headers);
    }
    const approved = await oauth.approveConsent(request, handle);
    const details = await oauth.describeConsent(approved.request);
    const { redirectTo } = await oauth.completeAuthorization({
      request: approved.request, userId: viewer.id, scope: grantedScopes(approved.request.scope),
      // Listed back to the user in Agent access under Settings. Unencrypted in storage, so nothing secret goes here.
      metadata: { clientName: clip(details.clientName, 80), redirectHost: clip(details.redirectHost, 120) },
      props: { userId: viewer.id } satisfies OAuthProps,
      // Two devices can share one registered client; a new sign-in must not sign the other out. Users revoke from the Agent access page.
      revokeExistingGrants: false
    });
    return respond({ redirectTo }, approved.headers);
  } catch (error) {
    // The page expired, was already used, or was opened in another browser.
    if (isAuthorizationError(error)) return errorResponse(400, 'consent_expired', { description: error.description ?? 'This request has expired.' });
    throw error;
  }
}

function respond(body: unknown, source: Headers) {
  const headers = new Headers(source);
  headers.delete('location');
  headers.set('content-type', 'application/json; charset=utf-8');
  headers.set('cache-control', 'no-store');
  return new Response(JSON.stringify(body), { headers });
}

export type ConnectedApp = { id: string; name: string; redirectHost: string | null; connectedAt: string };

/** GET /api/oauth/grants: the apps the signed-in user has connected. */
export async function listGrantsApi(env: Env, viewer: Viewer): Promise<Response> {
  const oauth = helpers(env);
  if (!oauth) return json({ apps: [], available: false }, { headers: noStore });
  const { items } = await oauth.listUserGrants(viewer.id, { limit: 100 });
  const apps: ConnectedApp[] = items.map((grant) => ({
    id: grant.id,
    name: typeof grant.metadata?.clientName === 'string' ? grant.metadata.clientName : grant.clientId,
    redirectHost: typeof grant.metadata?.redirectHost === 'string' ? grant.metadata.redirectHost : null,
    connectedAt: new Date(grant.createdAt * 1000).toISOString()
  })).sort((a, b) => b.connectedAt.localeCompare(a.connectedAt));
  return json({ apps, available: true }, { headers: noStore });
}

/** DELETE /api/oauth/grants/:id: revokes the grant and every token issued under it. Only the user's own grants are visible to it. */
export async function revokeGrantApi(env: Env, viewer: Viewer, grantId: string): Promise<Response> {
  const oauth = helpers(env);
  if (!oauth) return errorResponse(503, 'oauth_unavailable');
  const { items } = await oauth.listUserGrants(viewer.id, { limit: 100 });
  if (!items.some((grant) => grant.id === grantId)) return errorResponse(404, 'not_found');
  await oauth.revokeGrant(grantId, viewer.id);
  return json({ revoked: true });
}
