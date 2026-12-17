import type { D1Database } from './platform.ts';

const PURPOSE = 'tape:event-share:v1';
const TOKEN_BYTES = 16;
const TOKEN_LENGTH = TOKEN_BYTES * 2;
const TOKEN_PATTERN = /^[0-9a-f]{32}$/;
const MAX_FIRST_NAME_LENGTH = 40;
const encoder = new TextEncoder();

declare const shareRefBrand: unique symbol;
type ShareRef = string & { readonly [shareRefBrand]: true };

async function keyFor(secret: string) {
  return crypto.subtle.importKey('raw', encoder.encode(PURPOSE + '\0' + secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

async function sign(key: CryptoKey, eventId: string, userId: string): Promise<ShareRef> {
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(JSON.stringify([PURPOSE, eventId, userId]))));
  return Array.from(signature.subarray(0, TOKEN_BYTES), (byte) => byte.toString(16).padStart(2, '0')).join('') as ShareRef;
}

function parseShareRef(value: string): ShareRef | null {
  return TOKEN_PATTERN.test(value) ? value as ShareRef : null;
}

function constantTimeEqual(left: ShareRef, right: ShareRef): boolean {
  let difference = 0;
  for (let index = 0; index < TOKEN_LENGTH; index++) difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
}

/** Issues a purpose-bound 128-bit reference. The caller checks that the user currently tracks the event. */
export async function createShareRef(secret: string, userId: string, eventId: string): Promise<string> {
  return sign(await keyFor(secret), eventId, userId);
}

/** Resolves only current, non-archived trackers and returns the first usable display-name word. */
export async function resolveSharedBy(db: D1Database, secret: string | undefined, eventId: string, rawRef: string): Promise<{ firstName: string } | null> {
  const ref = parseShareRef(rawRef);
  if (!secret || !ref) return null;
  const trackers = await db.prepare(
    `SELECT u.id, u.first_name AS firstName, u.name, u.public_profile AS publicProfile
     FROM user_events ue JOIN users u ON u.id = ue.user_id
     WHERE ue.event_id = ? AND u.archived_at IS NULL`
  ).bind(eventId).all<{ id: string; firstName: string | null; name: string | null; publicProfile: number | null }>();
  const key = await keyFor(secret);
  let resolved: string | null = null;
  for (const tracker of trackers.results) {
    const matches = constantTimeEqual(ref, await sign(key, eventId, tracker.id));
    const displayName = tracker.firstName?.trim() || tracker.name?.trim() || '';
    const firstWord = displayName.split(/\s+/u)[0] ?? '';
    const firstName = Array.from(firstWord).slice(0, MAX_FIRST_NAME_LENGTH).join('');
    if (matches && tracker.publicProfile !== 0 && firstName && resolved === null) resolved = firstName;
  }
  return resolved ? { firstName: resolved } : null;
}
