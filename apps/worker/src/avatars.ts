import type { D1Database, Env } from './platform.ts';

/** The sizes the dashboard asks for, in CSS pixels at 2x density or less. Anything else is refused so the number of variants stays small. */
export const AVATAR_SIZES = [32, 64, 128, 256] as const;
export const MAX_AVATAR_BYTES = 8 * 1024 * 1024;

export type AvatarType = 'image/jpeg' | 'image/png' | 'image/webp';

/** What the bytes are, read from the file itself. The Content-Type a client sends is not trusted. */
export function detectImageType(bytes: Uint8Array): AvatarType | null {
  const at = (offset: number, ...values: number[]) => values.every((value, index) => bytes[offset + index] === value);
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return null;
}

const KEY = /^[A-Za-z0-9_.@-]{1,128}\/[0-9a-f-]{36}$/;
export const avatarPath = (key: string | null) => key ? '/api/avatars/' + key : null;

/** Stores a new picture for the user, points the account at it and deletes the old object. */
export async function saveAvatar(env: Env, userId: string, bytes: ArrayBuffer, type: AvatarType) {
  const bucket = env.AVATARS;
  if (!bucket) return null;
  const key = userId + '/' + crypto.randomUUID();
  await bucket.put(key, bytes, { httpMetadata: { contentType: type } });
  const previous = await env.DB.prepare('SELECT avatar_key AS key FROM users WHERE id = ?').bind(userId).first<{ key: string | null }>();
  if (!previous) { await bucket.delete(key); return null; }
  await env.DB.prepare('UPDATE users SET avatar_key = ? WHERE id = ?').bind(key, userId).run();
  if (previous.key) await bucket.delete(previous.key);
  return key;
}

export async function removeAvatar(env: Env, userId: string) {
  const previous = await env.DB.prepare('SELECT avatar_key AS key FROM users WHERE id = ?').bind(userId).first<{ key: string | null }>();
  if (!previous) return false;
  await env.DB.prepare('UPDATE users SET avatar_key = NULL WHERE id = ?').bind(userId).run();
  if (previous.key && env.AVATARS) await env.AVATARS.delete(previous.key);
  return true;
}

export async function avatarKeyOf(db: D1Database, userId: string) {
  return (await db.prepare('SELECT avatar_key AS key FROM users WHERE id = ?').bind(userId).first<{ key: string | null }>())?.key ?? null;
}

const FOREVER = 'private, max-age=31536000, immutable';

/**
 * The picture at one square size, as WebP. The original stays in R2; Cloudflare Images shrinks it on the way out, and the result is kept
 * in the data center's cache so a picture is transformed once per size, not once per page view. Without the Images binding (local
 * tests) the original is served as is.
 */
export async function serveAvatar(env: Env, key: string, size: number, cache: Cache | null = typeof caches === 'undefined' ? null : (caches as unknown as { default: Cache }).default): Promise<Response> {
  if (!env.AVATARS || !KEY.test(key) || !(AVATAR_SIZES as readonly number[]).includes(size)) return new Response('Not found', { status: 404 });
  const cacheKey = new Request('https://avatars.invalid/' + key + '?size=' + size);
  const hit = await cache?.match(cacheKey);
  if (hit) return new Response(hit.body, { headers: { 'content-type': hit.headers.get('content-type') ?? 'image/webp', 'cache-control': FOREVER } });
  const object = await env.AVATARS.get(key);
  if (!object) return new Response('Not found', { status: 404 });
  if (!env.IMAGES) return new Response(object.body, { headers: { 'content-type': object.httpMetadata?.contentType ?? 'application/octet-stream', 'cache-control': FOREVER } });
  const result = await env.IMAGES.input(object.body).transform({ width: size, height: size, fit: 'cover', gravity: 'auto' }).output({ format: 'image/webp', quality: 80 });
  const bytes = await result.response().arrayBuffer();
  const type = result.contentType();
  if (cache) await cache.put(cacheKey, new Response(bytes, { headers: { 'content-type': type, 'cache-control': 'public, max-age=31536000, immutable' } }));
  return new Response(bytes, { headers: { 'content-type': type, 'cache-control': FOREVER } });
}
