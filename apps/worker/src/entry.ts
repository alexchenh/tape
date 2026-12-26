import { OAuthProvider } from '@cloudflare/workers-oauth-provider';
import app, { hostAllowed, route } from './index.ts';
import { errorResponse } from './http.ts';
import { consume, LIMITS } from './limits.ts';
import { handleMcp } from './mcp.ts';
import type { OAuthProps } from './oauth.ts';
import type { Env } from './platform.ts';
import { lookupToken, type Principal } from './tokens.ts';

/**
 * The Worker's entry point. OAuthProvider sits in front of everything: it answers discovery (RFC 8414 and RFC 9728 metadata),
 * dynamic client registration (RFC 7591), the token endpoint (authorization code with PKCE, refresh, revocation) and guards /mcp.
 * Every other request, /authorize included, goes to the existing Worker unchanged (index.ts).
 *
 * /mcp accepts two kinds of bearer: an OAuth access token the provider issued, or a `tape_` API token (for scripts, the CLI and
 * clients without OAuth), which the provider hands to resolveExternalToken. Both end up as the same user's viewer.
 */

type McpProps = OAuthProps & { tokenId?: string };

const providers = new Map<string, OAuthProvider<Env>>();

function providerFor(origin: string): OAuthProvider<Env> {
  const cached = providers.get(origin);
  if (cached) return cached;
  // The canonical resource every token is bound to. It is derived from the origin the request arrived on, so local dev and production both work.
  const resource = origin + '/mcp';
  const provider = new OAuthProvider<Env>({
    apiRoute: '/mcp',
    apiHandler: {
      async fetch(request, env, ctx) {
        const props = ctx.props as McpProps;
        const principal: Principal = props.tokenId
          ? { userId: props.userId, agentId: props.tokenId, kind: 'token' }
          // One budget per user and app, so one noisy client cannot starve the user's other apps.
          : { userId: props.userId, agentId: props.userId + ':' + ((ctx as { auth?: { clientId?: string } }).auth?.clientId ?? 'app'), kind: 'oauth' };
        return handleMcp(request, env, principal, (apiRequest, viewer, agentId) => route(apiRequest, env, viewer, agentId, (work) => ctx.waitUntil(work)));
      }
    },
    // The context goes with it: without `waitUntil`, work meant to outlive the caller is dropped when the caller leaves.
    defaultHandler: { fetch: (request, env, ctx) => app.fetch(request, env, ctx) },
    authorizeEndpoint: '/authorize',
    tokenEndpoint: '/oauth/token',
    clientRegistrationEndpoint: REGISTER_PATH,
    resourceMetadata: { resource },
    // Short-lived access tokens; the refresh token keeps an app connected while it is used, and lapses after 30 idle days.
    accessTokenTTL: 3600,
    refreshTokenTTL: 90 * 86400,
    refreshTokenIdleTTL: 30 * 86400,
    // Scopes are not implemented yet (see grantedScopes in oauth.ts). Set `scopesSupported` and `requiredScopes` here when they are.
    async resolveExternalToken({ token, env }) {
      const principal = await lookupToken(token, env);
      return principal ? { props: { userId: principal.userId, tokenId: principal.agentId } satisfies McpProps, audience: resource } : null;
    }
  });
  providers.set(origin, provider);
  return provider;
}

const REGISTER_PATH = '/oauth/register';
/** A real registration is a name and a few addresses, far under this. */
const MAX_REGISTRATION_BYTES = 16 * 1024;

/** Anyone can register an app and each one is stored, so both how often and how much are bounded. Returns the request to pass on, or the refusal. */
async function registration(request: Request, env: Env): Promise<Request | Response> {
  const refuse = (status: number, error: string, description: string) => Response.json({ error, error_description: description }, { status, headers: { 'access-control-allow-origin': '*', 'cache-control': 'no-store' } });
  const tooLarge = () => refuse(413, 'invalid_client_metadata', 'Registration is too large.');
  if (Number(request.headers.get('content-length') ?? 0) > MAX_REGISTRATION_BYTES) return tooLarge();
  const allowed = await consume(env.DB, 'oauth-register:ip:' + (request.headers.get('cf-connecting-ip') || 'unknown'), LIMITS.oauthRegisterPerIp)
    && await consume(env.DB, 'oauth-register:global', LIMITS.oauthRegisterGlobal);
  if (!allowed) return refuse(429, 'temporarily_unavailable', 'Too many registrations. Try again later.');
  const body = await request.arrayBuffer();
  return body.byteLength > MAX_REGISTRATION_BYTES ? tooLarge() : new Request(request, { body });
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (!hostAllowed(request, env)) return errorResponse(403, 'host_not_allowed');
    // Without the KV binding there is no OAuth storage, so the dashboard and REST API run as before and /mcp is off.
    if (!env.OAUTH_KV) return new URL(request.url).pathname === '/mcp' ? errorResponse(404, 'not_found') : app.fetch(request, env, ctx);
    const url = new URL(request.url);
    const passed = request.method === 'POST' && url.pathname === REGISTER_PATH ? await registration(request, env) : request;
    return passed instanceof Response ? passed : providerFor(url.origin).fetch(passed, env, ctx);
  },
  scheduled: app.scheduled,
  queue: app.queue
};
