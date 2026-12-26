import { notifySignup } from './signup-notice.ts';
import { Auth, type AuthConfig } from '@auth/core';
import { D1Adapter } from '@auth/d1-adapter';
import Google from '@auth/core/providers/google';
import type { Env } from './platform.ts';
import { authPage } from './auth-page.ts';
import { signInEmail } from './auth-email.ts';
import { consume, LIMITS, sha256Hex } from './limits.ts';
import type { Viewer } from './tenancy.ts';
import { auditedDb } from './audit.ts';
import { clearImpersonationCookie, readImpersonationCookie } from './impersonation.ts';

const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export function isValidEmail(email: unknown): email is string {
  return typeof email === 'string' && email.length <= 254 && EMAIL_PATTERN.test(email.trim());
}

/** True for an address on the ADMIN_EMAILS list (comma-separated, case-insensitive). */
export function isAdminEmail(email: unknown, env: Env): boolean {
  return typeof email === 'string' && email.trim() !== '' && (env.ADMIN_EMAILS || '').split(',').some(value => value.trim() !== '' && value.trim().toLowerCase() === email.trim().toLowerCase());
}

/**
 * Who may hold a session. Admins always can. Anyone else can only while SIGNUPS is 'open' (set it to 'closed' to stop new
 * accounts and sign everyone but admins out), and never when their address is on the block list.
 */
export async function signupAllowed(email: unknown, env: Env): Promise<boolean> {
  if (!isValidEmail(email)) return false;
  if (isAdminEmail(email, env)) return true;
  if (env.SIGNUPS !== 'open') return false;
  const blocked = await env.DB.prepare('SELECT 1 AS blocked FROM blocked_emails WHERE email = ?').bind(email.trim().toLowerCase()).first();
  return !blocked;
}

/**
 * Google sign-in, offered once both secrets are set on the Worker (`GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`; the redirect URI to
 * register with Google is `https://<host>/api/auth/callback/google`). They are not declared in cloudflare.config.ts, because a declared
 * secret blocks every deploy until it is set.
 */
function google(env: Env) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return [];
  return [Google({
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    // Someone who first signed in by email link keeps their account. Safe because an unverified Google address is turned away below.
    allowDangerousEmailAccountLinking: true,
    // Only the name and address are kept: no photo, and none of Google's tokens, since Tape never calls Google on a person's behalf.
    profile: (claims) => ({ id: claims.sub, name: claims.name, email: claims.email.toLowerCase(), image: null }),
    account: () => ({})
  })];
}

function config(env: Env): AuthConfig {
  const adapter = D1Adapter(env.DB as unknown as Parameters<typeof D1Adapter>[0]);
  adapter.useVerificationToken = async ({ identifier, token }) => {
    const row = await env.DB.prepare('DELETE FROM verification_tokens WHERE identifier = ? AND token = ? RETURNING identifier, token, expires').bind(identifier, token).first<{ identifier: string; token: string; expires: string }>();
    return row ? { ...row, expires: new Date(row.expires) } : null;
  };
  return {
    basePath: '/api/auth',
    trustHost: true,
    secret: env.AUTH_SECRET,
    adapter,
    session: { strategy: 'jwt', maxAge: 30 * 24 * 60 * 60 },
    providers: [...google(env), {
      id: 'email', name: 'Email', type: 'email', from: env.AUTH_EMAIL_FROM,
      maxAge: 15 * 60,
      sendVerificationRequest({ identifier, url }) {
        const sent = (async () => {
          if (!await signupAllowed(identifier, env) || !env.AUTH_EMAIL || !env.AUTH_EMAIL_FROM) throw new Error('Email sign-in unavailable');
          // Only a mail that is really about to be sent spends the per-address and shared budgets.
          const address = identifier.trim().toLowerCase();
          const admin = isAdminEmail(address, env);
          if (!await consume(env.DB, 'signin:email:' + await sha256Hex(address), admin ? LIMITS.signinPerAdmin : LIMITS.signinPerEmail)) throw new Error('Sign-in rate limited');
          if (!admin) {
            const member = await env.DB.prepare('SELECT 1 AS member FROM users WHERE email = ?').bind(address).first();
            // A spent shared budget sends nothing and answers like a sent link. An error here would tell members from strangers.
            if (!await consume(env.DB, member ? 'signin:global:member' : 'signin:global:new', member ? LIMITS.signinGlobalMember : LIMITS.signinGlobalNew)) {
              console.warn('Sign-in mail not sent: the shared hourly budget is spent', member ? 'for members' : 'for new addresses');
              return;
            }
          }
          await env.AUTH_EMAIL.send({ from: env.AUTH_EMAIL_FROM, to: identifier, subject: 'Your Tape sign-in link', ...signInEmail(url) });
        })();
        // @auth/core creates this promise, then awaits a hash before it attaches its handlers. A fast rejection (rate limited, signup closed)
        // would be reported as unhandled in that gap. Mark it handled here; @auth/core still receives the same promise and its rejection.
        sent.catch(() => {});
        return sent;
      }
    }],
    events: {
      // An archived user who signs in is active again. Their old session and tokens stopped working while archived; the new sign-in restores access.
      signIn: async ({ user }) => { if (user.id) await auditedDb(env.DB, 'auth:sign-in').prepare('UPDATE users SET archived_at = NULL WHERE id = ? AND archived_at IS NOT NULL').bind(user.id).run(); },
      createUser: async ({ user }) => { if (!isAdminEmail(user.email, env)) await notifySignup(env, user.email); }
    },
    callbacks: {
      signIn: async ({ user, account, profile }) => {
        if (account?.provider === 'google' && profile?.email_verified !== true) return false;
        return signupAllowed(user.email, env);
      }
    }
  };
}

/** Remembers which address this browser asked a sign-in link for, so opening that link here needs no second step. */
const SIGNIN_COOKIE = '__Host-tape-signin';

async function signinCookie(email: string): Promise<string> {
  return `${SIGNIN_COOKIE}=${await sha256Hex(email.trim().toLowerCase())}; Max-Age=900; Path=/; HttpOnly; Secure; SameSite=Lax`;
}

/** The part of the path Auth.js routes on. It drops empty segments, so `callback//email/` is the same route as `callback/email`. */
function authRoute(url: URL): string {
  return url.pathname.slice('/api/auth'.length).split('/').filter(Boolean).join('/');
}

/** True when the link's address is the one this browser asked for. Auth.js reads the last `email`, so more than one is refused. */
async function askedHere(request: Request, url: URL): Promise<boolean> {
  const emails = url.searchParams.getAll('email');
  if (emails.length !== 1) return false;
  const expected = (await signinCookie(emails[0])).split(';')[0];
  return (request.headers.get('cookie') || '').split(';').some((part) => part.trim() === expected);
}

/** A browser says where a form was sent from. Anything that says neither is not a browser on another site. */
function fromAnotherSite(request: Request, url: URL): boolean {
  const origin = request.headers.get('origin');
  return ['cross-site', 'same-site'].includes(request.headers.get('sec-fetch-site') || '') || (!!origin && origin !== 'null' && origin !== url.origin);
}

/** The dashboard's sign-in bundle, which draws a different card for each of these paths. */
async function signInShell(env: Env & { ASSETS: NonNullable<Env['ASSETS']> }, url: URL): Promise<Response> {
  const response = await env.ASSETS.fetch(new Request(new URL('/signin.html', url)));
  const headers = new Headers(response.headers);
  headers.set('cache-control', 'no-store');
  // The address of the confirm step holds the link's token. It goes to no other site.
  headers.set('referrer-policy', 'same-origin');
  return new Response(response.body, { status: response.status, headers });
}

/** The button on the confirm step: someone on this site chose to sign in with a link this browser did not ask for. */
async function confirmSignIn(request: Request, url: URL): Promise<Response> {
  if (request.headers.get('sec-fetch-site') !== 'same-origin' && request.headers.get('origin') !== url.origin) return new Response('Forbidden', { status: 403 });
  const form = await request.formData().catch(() => null);
  const [email, token, callbackUrl] = ['email', 'token', 'callbackUrl'].map((name) => String(form?.get(name) ?? ''));
  if (!email || !token) return new Response('Bad request', { status: 400 });
  return new Response(null, { status: 303, headers: {
    location: '/api/auth/callback/email?' + new URLSearchParams({ callbackUrl, token, email }),
    'set-cookie': await signinCookie(email), 'cache-control': 'no-store'
  } });
}

export async function handleAuth(request: Request, env: Env): Promise<Response> {
  if (!env.AUTH_SECRET || !env.AUTH_EMAIL_FROM || !env.AUTH_EMAIL) return new Response('Sign-in is not configured', { status: 503 });
  const url = new URL(request.url);
  const route = authRoute(url);
  // A sign-in link signs in whoever opens it, so someone could send another person a link to their own account. A browser
  // that did not ask for the link is shown whose account it opens and has to press the button. Every method stops here:
  // Auth.js also takes a POST on this route, without a CSRF check.
  if (route === 'callback/email' && !await askedHere(request, url)) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Forbidden', { status: 403 });
    if (env.ASSETS) return signInShell({ ...env, ASSETS: env.ASSETS }, url);
    return new Response(authPage('confirm', '', '', url.searchParams), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'same-origin' } });
  }
  if (route === 'confirm' && request.method === 'POST') return confirmSignIn(request, url);
  if (request.method === 'GET' && ['/api/auth/signin', '/api/auth/verify-request', '/api/auth/error'].includes(url.pathname) && env.ASSETS) {
    return signInShell({ ...env, ASSETS: env.ASSETS }, url);
  }
  if (request.method === 'GET' && ['/api/auth/signin', '/api/auth/verify-request', '/api/auth/error'].includes(url.pathname)) {
    const headers = new Headers({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
    const page = url.pathname === '/api/auth/signin' ? 'signin' : url.pathname === '/api/auth/verify-request' ? 'verify' : 'error';
    let token = '';
    if (page === 'signin') {
      const response = await Auth(new Request(new URL('/api/auth/csrf', url), { headers: { cookie: request.headers.get('cookie') || '' } }), config(env));
      if (!response.ok) return new Response('Sign-in is temporarily unavailable', { status: 503 });
      token = ((await response.json()) as { csrfToken: string }).csrfToken;
      for (const cookie of response.headers.getSetCookie()) headers.append('set-cookie', cookie);
    }
    return new Response(authPage(page, token, url.searchParams.get('error') || ''), { headers });
  }
  const sending = request.method === 'POST' && route === 'signin/email';
  // Refused before anything is counted, or a form on another site could use up a visitor's hourly allowance.
  if (sending && fromAnotherSite(request, url)) return new Response('Forbidden', { status: 403 });
  if (sending && await signinThrottled(request, env)) {
    return new Response(null, { status: 303, headers: { location: '/api/auth/signin?error=RateLimit', 'cache-control': 'no-store' } });
  }
  const asked = sending ? String((await request.clone().formData().catch(() => null))?.get('email') ?? '') : '';
  const response = await Auth(request, config(env));
  const cookie = asked && response.headers.get('location')?.includes('/api/auth/verify-request') ? await signinCookie(asked)
    : request.method === 'POST' && route === 'signout' ? clearImpersonationCookie() : null;
  if (!cookie) return response;
  const headers = new Headers(response.headers);
  headers.append('set-cookie', cookie);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/**
 * Cheap pre-check: a client may only submit so many sign-in forms an hour. Per-address and overall budgets are spent in
 * sendVerificationRequest instead, so junk or forged posts cannot use them up and lock real users out.
 */
async function signinThrottled(request: Request, env: Env): Promise<boolean> {
  return !await consume(env.DB, 'signin:ip:' + (request.headers.get('cf-connecting-ip') || 'unknown'), LIMITS.signinPerIp);
}

const DEV_COOKIE = 'tape_dev_agent';
export const DEV_AGENT_EMAIL = 'agent@localhost';

/**
 * True only for a request that reaches a locally running dev server. Every condition must hold:
 * the ENVIRONMENT binding is exactly 'development' (production sets 'production'), the request
 * URL host is a loopback address, and the request did not come through Cloudflare's edge
 * (which always adds cf-ray and a non-loopback cf-connecting-ip). A misconfigured binding alone cannot open a
 * deployed Worker, because deployed requests carry a real hostname and edge headers.
 */
export function isLocalDevRequest(request: Request, env: Env): boolean {
  if (env.ENVIRONMENT !== 'development') return false;
  if (request.headers.has('cf-ray')) return false;
  // `cf dev` sets cf-connecting-ip to the loopback address. The edge sets a real client address, so any other value is refused.
  const clientIp = request.headers.get('cf-connecting-ip');
  if (clientIp !== null && !['127.0.0.1', '::1'].includes(clientIp)) return false;
  const host = new URL(request.url).hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

/** Local dev identities: `1` is the admin agent, `member` a plain member, and `member:<name>` a distinct member (header only), so isolation can be tested with two users. */
function devIdentity(request: Request): { role: 'admin' | 'member'; name: string } | null {
  const parse = (value: string | null | undefined) => {
    if (value === '1') return { role: 'admin' as const, name: '' };
    const match = value?.match(/^member(?::([a-z0-9]{1,20}))?$/);
    return match ? { role: 'member' as const, name: match[1] ?? '' } : null;
  };
  const fromHeader = parse(request.headers.get('x-crowdvolt-dev-auth'));
  if (fromHeader) return fromHeader;
  const cookie = (request.headers.get('cookie') || '').split(';').map((part) => part.trim()).find((part) => part.startsWith(DEV_COOKIE + '='));
  const value = cookie?.slice(DEV_COOKIE.length + 1);
  return value === '1' || value === 'member' ? parse(value) : null;
}

/** Dev-only agent sign-in: GET /api/dev/signin sets a session cookie (add ?as=member for a non-admin), GET /api/dev/signout clears it. */
export function handleDevSignin(request: Request, env: Env): Response {
  if (!isLocalDevRequest(request, env)) return new Response('Not found', { status: 404 });
  const url = new URL(request.url);
  if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 });
  const out = url.pathname === '/api/dev/signout';
  const next = url.searchParams.get('next') || '/';
  const target = /^\/(?![/\\])/.test(next) ? next : '/';
  const value = url.searchParams.get('as') === 'member' ? 'member' : '1';
  const headers = new Headers({ location: out ? '/api/auth/signin' : target, 'cache-control': 'no-store' });
  headers.append('set-cookie', DEV_COOKIE + '=' + (out ? '; Max-Age=0' : value + '; Max-Age=86400') + '; Path=/; HttpOnly; SameSite=Strict');
  if (out) headers.append('set-cookie', clearImpersonationCookie());
  return new Response(null, { status: 302, headers });
}

export function devViewer(request: Request, env: Env): (Viewer & { user: { email: string } }) | null {
  if (!isLocalDevRequest(request, env)) return null;
  const identity = devIdentity(request);
  if (!identity) return null;
  const email = identity.role === 'admin' ? DEV_AGENT_EMAIL : `${identity.name || 'member'}@localhost`;
  return { id: identity.role === 'admin' ? 'dev-agent' : `dev-${identity.name || 'member'}`, email, role: identity.role, user: { email } };
}

/** Resolves the signed-in user for a request, or null. The role is re-derived on every request, so removing an admin or blocking an address takes effect at once. */
export async function resolveViewer(request: Request, env: Env): Promise<Viewer | null> {
  const dev = devViewer(request, env);
  if (dev) return resolveImpersonatedViewer(request, env, { id: dev.id, email: dev.email, role: dev.role });
  if (!env.AUTH_SECRET) return null;
  try {
    const sessionUrl = new URL('/api/auth/session', request.url);
    const response = await Auth(new Request(sessionUrl, { headers: { cookie: request.headers.get('cookie') || '' } }), config(env));
    if (!response.ok) return null;
    const session = await response.json() as { user?: { email?: unknown } } | null;
    const email = session?.user?.email;
    if (typeof email !== 'string' || !await signupAllowed(email, env)) return null;
    const normalized = email.trim().toLowerCase();
    const user = await env.DB.prepare('SELECT id FROM users WHERE email = ? AND archived_at IS NULL').bind(normalized).first<{ id: string }>();
    const viewer = user ? { id: user.id, email: normalized, role: isAdminEmail(normalized, env) ? 'admin' as const : 'member' as const } : null;
    return viewer ? resolveImpersonatedViewer(request, env, viewer) : null;
  } catch { return null; }
}

async function resolveImpersonatedViewer(request: Request, env: Env, admin: Viewer): Promise<Viewer> {
  if (admin.role !== 'admin' || !env.AUTH_SECRET) return admin;
  try {
    const claims = await readImpersonationCookie(request, env.AUTH_SECRET);
    if (!claims || claims.adminId !== admin.id) return admin;
    const target = await env.DB.prepare('SELECT id, email FROM users WHERE id = ? AND archived_at IS NULL').bind(claims.targetId).first<{ id: string; email: string | null }>();
    if (!target?.email || !await signupAllowed(target.email, env)) return admin;
    return { id: target.id, email: target.email.trim().toLowerCase(), role: 'member', impersonatedBy: { id: admin.id, email: admin.email } };
  } catch {
    return admin;
  }
}

/**
 * The viewer behind an API token's owner, re-derived on every request exactly as for a cookie session: a removed or archived user, a blocked
 * address or a closed sign-up (non-admins) stops the token at once. Local dev identities (`dev-…`) only resolve on a local dev request.
 */
export async function viewerForUserId(userId: string, request: Request, env: Env): Promise<Viewer | null> {
  if (userId.startsWith('dev-')) {
    if (!isLocalDevRequest(request, env)) return null;
    return userId === 'dev-agent' ? { id: userId, email: DEV_AGENT_EMAIL, role: 'admin' } : { id: userId, email: `${userId.slice(4)}@localhost`, role: 'member' };
  }
  const user = await env.DB.prepare('SELECT id, email FROM users WHERE id = ? AND archived_at IS NULL').bind(userId).first<{ id: string; email: string | null }>();
  if (!user?.email || !await signupAllowed(user.email, env)) return null;
  const email = user.email.trim().toLowerCase();
  return { id: user.id, email, role: isAdminEmail(email, env) ? 'admin' : 'member' };
}
