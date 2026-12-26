import { TOKEN_PREFIX } from '../../../packages/contracts/src/agent.ts';
import { viewerForUserId } from './auth.ts';
import { consume, LIMITS, MAX_TOKENS_PER_USER, sha256Hex } from './limits.ts';
import type { D1Database, Env } from './platform.ts';
import type { Viewer } from './tenancy.ts';
import { changed } from './audit.ts';
import { privateTokenRoutes } from './private-routes.ts';

export type ApiToken = { id: string; name: string; createdAt: string; lastUsedAt: string | null };

/** The bearer secret on a request (empty when the scheme is Bearer with nothing after it), or null for any other scheme. A request that says Bearer is a token request and never falls back to a cookie. */
export function bearerSecret(request: Request): string | null {
  const match = (request.headers.get('authorization') || '').match(/^Bearer(?:\s+(\S+))?\s*$/i);
  return match ? match[1] ?? '' : null;
}

/** 32 random bytes, base64url, behind the recognisable prefix. Only its SHA-256 is stored. */
export function newTokenSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return TOKEN_PREFIX + btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Who is calling the agent surface: an API token or an OAuth grant. Both resolve to the owner's viewer and share every limit and route rule. */
export type Principal = { userId: string; agentId: string; kind: 'token' | 'oauth' };
export type Admission = { ok: true; viewer: Viewer } | { ok: false; status: 401 | 429; code: 'invalid_token' | 'rate_limited' };

/** Finds the API token behind a secret by its hash, or null. Spends nothing and checks nothing about the owner. */
export async function lookupToken(secret: string, env: Env): Promise<Principal | null> {
  if (!secret.startsWith(TOKEN_PREFIX) || secret.length > 200) return null;
  const row = await env.DB.prepare('SELECT id, user_id AS userId FROM api_tokens WHERE token_hash = ?').bind(await sha256Hex(secret)).first<{ id: string; userId: string }>();
  return row ? { userId: row.userId, agentId: row.id, kind: 'token' } : null;
}

/**
 * Admits a request from a principal: re-derives its owner's viewer exactly as for a cookie session (a removed user, a blocked address or
 * a closed sign-up stops it at once), spends its request budget, and records an API token's last use at most once a minute.
 */
export async function admit(principal: Principal, request: Request, env: Env, now = new Date()): Promise<Admission> {
  const viewer = await viewerForUserId(principal.userId, request, env);
  if (!viewer) return { ok: false, status: 401, code: 'invalid_token' };
  if (!await consume(env.DB, (principal.kind === 'token' ? 'token:' : 'oauth:') + principal.agentId, LIMITS.tokenRequests)) return { ok: false, status: 429, code: 'rate_limited' };
  if (principal.kind === 'token') {
    await env.DB.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ? AND (last_used_at IS NULL OR last_used_at < ?)').bind(now.toISOString(), principal.agentId, new Date(now.getTime() - 60000).toISOString()).run();
  }
  return { ok: true, viewer };
}

export type TokenAuth = { ok: true; viewer: Viewer; tokenId: string } | { ok: false; status: 401 | 429; code: 'invalid_token' | 'rate_limited' };

/** Resolves a bearer secret to its owner's viewer. */
export async function authenticateToken(secret: string, request: Request, env: Env, now = new Date()): Promise<TokenAuth> {
  const principal = await lookupToken(secret, env);
  if (!principal) return { ok: false, status: 401, code: 'invalid_token' };
  const admitted = await admit(principal, request, env, now);
  return admitted.ok ? { ok: true, viewer: admitted.viewer, tokenId: principal.agentId } : admitted;
}

/**
 * A token only reaches the routes the agent tools use. The admin ones are listed too: the route checks the owner's role, so they work only for
 * an admin. Everything else, token management and app connections included, is closed whoever owns it.
 */
const TOKEN_ROUTES: Array<[string, RegExp]> = [
  ['GET', /^\/api\/me$/],
  ['POST', /^\/api\/me\/collection$/],
  ['GET', /^\/api\/events$/],
  ['GET', /^\/api\/events\/search$/],
  ['GET', /^\/api\/alerts$/],
  ['GET', /^\/api\/notifications$/],
  ['POST', /^\/api\/notifications\/read$/],
  ['POST', /^\/api\/events\/track$/],
  ['POST', /^\/api\/events\/[^/]+\/refresh$/],
  ['GET', /^\/api\/events\/[^/]+\/(history|schedule|alerts|order-book\/.+)$/],
  ['POST', /^\/api\/events\/[^/]+\/alerts$/],
  ['PATCH', /^\/api\/events\/[^/]+\/alerts\/[^/]+$/],
  ['POST', /^\/api\/events\/[^/]+\/tracking$/],
  ['DELETE', /^\/api\/events\/[^/]+\/(tracking|alerts\/[^/]+)$/],
  // Admin only.
  ['GET', /^\/api\/admin\/users$/],
  ['GET', /^\/api\/admin\/chat-feedback$/],
  ['PATCH', /^\/api\/admin\/chat-feedback\/[^/]+$/],
  ['GET', /^\/api\/admin\/data(\/[^/]+)?$/],
  ['POST', /^\/api\/admin\/users\/[^/]+\/(archive|restore|name)$/],
  ['GET', /^\/api\/(audit|coverage)$/],
  ['POST', /^\/api\/collector-state$/],
  ['POST', /^\/api\/events\/[^/]+\/schedule$/]
];
export const tokenMayCall = (method: string, pathname: string) => [...TOKEN_ROUTES, ...privateTokenRoutes].some(([m, pattern]) => m === method && pattern.test(pathname));

export async function listTokens(db: D1Database, userId: string): Promise<ApiToken[]> {
  const result = await db.prepare('SELECT id, name, created_at AS createdAt, last_used_at AS lastUsedAt FROM api_tokens WHERE user_id = ? ORDER BY created_at DESC').bind(userId).all<ApiToken>();
  return result.results;
}

/** Creates a token unless the user already holds the maximum. The secret is returned once and never stored. */
export async function createToken(db: D1Database, userId: string, name: string, now = new Date()): Promise<(ApiToken & { token: string }) | 'limit'> {
  const token = newTokenSecret();
  const id = crypto.randomUUID();
  const result = await db.prepare(
    'INSERT INTO api_tokens(id, user_id, name, token_hash, created_at) SELECT ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM api_tokens WHERE user_id = ?) < ?'
  ).bind(id, userId, name, await sha256Hex(token), now.toISOString(), userId, MAX_TOKENS_PER_USER).run();
  if (!changed(result)) return 'limit';
  return { id, name, createdAt: now.toISOString(), lastUsedAt: null, token };
}

export async function revokeToken(db: D1Database, userId: string, tokenId: string): Promise<boolean> {
  const result = await db.prepare('DELETE FROM api_tokens WHERE id = ? AND user_id = ?').bind(tokenId, userId).run();
  return changed(result);
}
