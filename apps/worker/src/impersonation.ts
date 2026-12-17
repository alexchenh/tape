const COOKIE = '__Host-tape-impersonation';
export const IMPERSONATION_TTL_SECONDS = 15 * 60;

export type ImpersonationClaims = { adminId: string; targetId: string; issuedAt: number; expiresAt: number };

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function decodeBase64Url(value: string): Uint8Array {
  const base64 = value.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - value.length % 4) % 4);
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function issueImpersonationCookie(secret: string, adminId: string, targetId: string, now = Date.now()): Promise<string> {
  const issuedAt = Math.floor(now / 1000);
  const claims: ImpersonationClaims = { adminId, targetId, issuedAt, expiresAt: issuedAt + IMPERSONATION_TTL_SECONDS };
  const payload = encodeBase64Url(new TextEncoder().encode(JSON.stringify(claims)));
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret), new TextEncoder().encode(payload)));
  return `${COOKIE}=${payload}.${encodeBase64Url(signature)}; Max-Age=${IMPERSONATION_TTL_SECONDS}; Path=/; HttpOnly; Secure; SameSite=Strict`;
}

export function clearImpersonationCookie(): string {
  return `${COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Strict`;
}

export function impersonationCookie(request: Request): string | null {
  const prefix = COOKIE + '=';
  return (request.headers.get('cookie') || '').split(';').map((part) => part.trim()).find((part) => part.startsWith(prefix))?.slice(prefix.length) ?? null;
}

export async function readImpersonationCookie(request: Request, secret: string, now = Date.now()): Promise<ImpersonationClaims | null> {
  const token = impersonationCookie(request);
  if (!token) return null;
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra !== undefined) return null;
  try {
    const signatureBytes = decodeBase64Url(signature);
    const signatureBuffer = new ArrayBuffer(signatureBytes.byteLength);
    new Uint8Array(signatureBuffer).set(signatureBytes);
    const valid = await crypto.subtle.verify('HMAC', await hmacKey(secret), signatureBuffer, new TextEncoder().encode(payload));
    if (!valid) return null;
    const parsed: unknown = JSON.parse(new TextDecoder().decode(decodeBase64Url(payload)));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const value = parsed as Record<string, unknown>;
    const current = Math.floor(now / 1000);
    if (typeof value.adminId !== 'string' || value.adminId.length === 0 || typeof value.targetId !== 'string' || value.targetId.length === 0) return null;
    if (typeof value.issuedAt !== 'number' || !Number.isSafeInteger(value.issuedAt) || typeof value.expiresAt !== 'number' || !Number.isSafeInteger(value.expiresAt)) return null;
    const issuedAt = value.issuedAt as number, expiresAt = value.expiresAt as number;
    if (issuedAt > current + 60 || expiresAt <= current || expiresAt - issuedAt !== IMPERSONATION_TTL_SECONDS) return null;
    return { adminId: value.adminId, targetId: value.targetId, issuedAt, expiresAt };
  } catch {
    return null;
  }
}
