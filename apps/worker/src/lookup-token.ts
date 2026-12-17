const TTL_MS = 15 * 60 * 1000;

export type LookupDetails = { url: string; title: string; venue: string; city: string | null; startsAtLocal: string; timeZone: string };

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function sign(secret: string, payload: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('tape-lookup-v1:' + secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload))));
}

const canonical = (details: LookupDetails, userId: string, expires: number) => JSON.stringify([details.url, details.title, details.venue, details.city, details.startsAtLocal, details.timeZone, userId, expires]);

/**
 * Proves these details came from the server's own read of the event page for this user. Members must present
 * it to add an event, so they cannot register an event with invented titles, times or time zones that other users would then see.
 */
export async function issueLookupToken(secret: string, details: LookupDetails, userId: string, now = Date.now()): Promise<string> {
  const expires = now + TTL_MS;
  return `${expires}.${await sign(secret, canonical(details, userId, expires))}`;
}

export async function verifyLookupToken(secret: string, token: unknown, details: LookupDetails, userId: string, now = Date.now()): Promise<boolean> {
  if (typeof token !== 'string') return false;
  const [expiresText, signature] = token.split('.');
  const expires = Number(expiresText);
  if (!signature || !Number.isFinite(expires) || expires < now) return false;
  const expected = await sign(secret, canonical(details, userId, expires));
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}
