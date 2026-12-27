import { createMCPClient, type MCPClient } from '@ai-sdk/mcp';
import type { Env } from '../platform.ts';
import type { McpServerRow } from './store.ts';

/** Tool servers a person added: checking the address, keeping the token unreadable in the database, and connecting. */

const encoder = new TextEncoder();
const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const bytes = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

async function tokenKey(secret: string, userId: string): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', encoder.encode(secret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: encoder.encode('tape-chat-mcp'), info: encoder.encode(userId) }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function sealToken(env: Env, userId: string, token: string): Promise<string | null> {
  if (!env.AUTH_SECRET) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await tokenKey(env.AUTH_SECRET, userId), encoder.encode(token)));
  return base64(iv) + '.' + base64(sealed);
}

async function openToken(env: Env, userId: string, sealed: string): Promise<string> {
  const [iv, data] = sealed.split('.');
  const open = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(iv) }, await tokenKey(env.AUTH_SECRET ?? '', userId), bytes(data));
  return new TextDecoder().decode(open);
}

/** Without the dot a name may end in, which would otherwise read as another host. */
const canonical = (host: string) => host.replace(/\.+$/, '');
/** A name on the public internet: not an IP address, a bare host or a private suffix. */
const publicName = (host: string) => host.includes('.') && !host.startsWith('[') && !/^[\d.]+$/.test(host) && !/\.(localhost|local|internal|home\.arpa)$/.test(host);

/** A public https address that is not this app, so an added server cannot be a way back into Tape's own tools. */
export function allowedServerUrl(env: Env, origin: string, value: string): URL | null {
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  const local = env.ENVIRONMENT === 'development' && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.username || url.password || (url.protocol !== 'https:' && !local)) return null;
  if (local) return url.host === new URL(origin).host ? null : url;
  const host = canonical(url.hostname);
  if (!publicName(host) || host === canonical(env.PUBLIC_HOSTNAME ?? '') || host === canonical(new URL(origin).hostname)) return null;
  return url;
}

export async function connectServer(env: Env, userId: string, server: McpServerRow): Promise<MCPClient> {
  const token = server.tokenEncrypted ? await openToken(env, userId, server.tokenEncrypted) : null;
  return createMCPClient({
    clientName: 'tape-chat',
    // `manual` and not `error`: Workers' fetch has no `error` mode. A redirect then fails the request, so the token is never sent on.
    transport: { type: 'http', url: server.url, redirect: 'manual' as 'error', ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}) }
  });
}

/** The name a server's tool has inside the chat: unique across servers and within what a model accepts. */
export const mcpToolName = (server: string, tool: string) => `mcp__${server}__${tool}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
