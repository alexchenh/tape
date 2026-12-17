import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { detectImageType, serveAvatar, MAX_AVATAR_BYTES } from '../src/avatars.ts';
import type { Env } from '../src/platform.ts';
import { createAuthHarness } from './support.ts';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
const GIF = new TextEncoder().encode('GIF89a....');

/** The slice of an R2 bucket the Worker uses, in memory. */
function memoryBucket() {
  const objects = new Map<string, { bytes: ArrayBuffer; contentType: string }>();
  return {
    objects,
    async put(key: string, value: ArrayBuffer, options: { httpMetadata?: { contentType?: string } }) { objects.set(key, { bytes: value, contentType: options.httpMetadata?.contentType ?? '' }); },
    async get(key: string) { const found = objects.get(key); return found ? { body: new Response(found.bytes).body, httpMetadata: { contentType: found.contentType } } : null; },
    async delete(key: string) { objects.delete(key); }
  } as unknown as R2Bucket & { objects: Map<string, { bytes: ArrayBuffer; contentType: string }> };
}

/** Records what Cloudflare Images was asked to do, and answers with a small fixed WebP. */
function fakeImages() {
  const calls: Array<{ transform: unknown; output: unknown }> = [];
  const binding = {
    input() {
      const call = { transform: undefined as unknown, output: undefined as unknown };
      const transformer = {
        transform(options: unknown) { call.transform = options; return transformer; },
        async output(options: unknown) { call.output = options; calls.push(call); return { contentType: () => 'image/webp', response: () => new Response(new Uint8Array([1, 2, 3])) }; }
      };
      return transformer;
    }
  } as unknown as ImagesBinding;
  return { binding, calls };
}

test('the type is read from the bytes, not from what the client says', () => {
  assert.equal(detectImageType(JPEG), 'image/jpeg');
  assert.equal(detectImageType(PNG), 'image/png');
  assert.equal(detectImageType(WEBP), 'image/webp');
  assert.equal(detectImageType(GIF), null);
  assert.equal(detectImageType(new TextEncoder().encode('<svg onload=alert(1)>')), null);
  assert.equal(detectImageType(new Uint8Array()), null);
});

test('uploading, replacing and removing a profile picture', async () => {
  const bucket = memoryBucket();
  const { sqlite, signIn, api } = createAuthHarness({ AVATARS: bucket });
  const cookie = await signIn('pat@example.test');
  const me = async () => (await (await api(cookie, '/api/me')).json()) as { avatarUrl: string | null };
  const upload = (body: BodyInit, type = 'image/jpeg', c = cookie) => api(c, '/api/me/avatar', { method: 'POST', headers: { 'content-type': type }, body });

  assert.equal((await me()).avatarUrl, null);
  assert.equal((await upload(GIF, 'image/gif')).status, 415, 'GIF is not accepted');
  assert.equal((await upload(new TextEncoder().encode('<svg/>'), 'image/jpeg')).status, 415, 'a lying content type is caught');
  assert.equal((await upload(new Uint8Array(MAX_AVATAR_BYTES + 1).fill(0xff), 'image/jpeg')).status, 413, 'too large');
  assert.equal(bucket.objects.size, 0, 'nothing stored for a rejected upload');

  const first = await upload(JPEG);
  assert.equal(first.status, 200);
  const firstUrl = ((await first.json()) as { avatarUrl: string }).avatarUrl;
  assert.match(firstUrl, /^\/api\/avatars\/[^/]+\/[0-9a-f-]{36}$/);
  assert.equal((await me()).avatarUrl, firstUrl);
  assert.equal(bucket.objects.size, 1);

  const second = await upload(PNG, 'image/png');
  const secondUrl = ((await second.json()) as { avatarUrl: string }).avatarUrl;
  assert.notEqual(secondUrl, firstUrl, 'a new upload gets a new address so nobody sees a cached old picture');
  assert.equal(bucket.objects.size, 1, 'the previous original is deleted');

  assert.equal((await api(cookie, '/api/me/avatar', { method: 'DELETE' })).status, 200);
  assert.equal((await me()).avatarUrl, null);
  assert.equal(bucket.objects.size, 0);
  assert.equal((sqlite.prepare("SELECT avatar_key AS k FROM users WHERE email = 'pat@example.test'").get() as { k: string | null }).k, null);
});

test('pictures are served shrunk to an allowed size and only to signed-in people', async () => {
  const bucket = memoryBucket();
  const images = fakeImages();
  const { signIn, api } = createAuthHarness({ AVATARS: bucket, IMAGES: images.binding });
  const cookie = await signIn('pat@example.test');
  const url = ((await (await api(cookie, '/api/me/avatar', { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: JPEG })).json()) as { avatarUrl: string }).avatarUrl;

  const small = await api(cookie, url + '?size=64');
  assert.equal(small.status, 200);
  assert.equal(small.headers.get('content-type'), 'image/webp');
  assert.match(small.headers.get('cache-control') ?? '', /private.*immutable/, 'private: the picture is only for signed-in people');
  assert.deepEqual(images.calls[0].transform, { width: 64, height: 64, fit: 'cover', gravity: 'auto' });
  assert.deepEqual(images.calls[0].output, { format: 'image/webp', quality: 80 });

  assert.equal((await api(cookie, url + '?size=999')).status, 404, 'only the listed sizes');
  assert.equal((await api(cookie, url)).status, 404, 'a size is required');
  assert.equal((await api(cookie, '/api/avatars/' + 'nobody/00000000-0000-0000-0000-000000000000?size=64')).status, 404);
  assert.equal((await api(cookie, '/api/avatars/../../etc/passwd?size=64')).status, 404);

  const anonymous = await api('', url + '?size=64');
  assert.ok(anonymous.status === 401 || anonymous.status === 403 || anonymous.status === 302, 'signed-out requests do not get the picture, got ' + anonymous.status);
});

test('a picture is transformed once per size when the cache is available, and served as is without Cloudflare Images', async () => {
  const bucket = memoryBucket();
  await bucket.put('u1/00000000-0000-0000-0000-000000000001', JPEG.buffer as ArrayBuffer, { httpMetadata: { contentType: 'image/jpeg' } });
  const images = fakeImages();
  const stored = new Map<string, Response>();
  const cache = { async match(request: Request) { return stored.get(request.url)?.clone(); }, async put(request: Request, response: Response) { stored.set(request.url, response); } } as unknown as Cache;
  const env = { AVATARS: bucket, IMAGES: images.binding } as unknown as Env;
  const key = 'u1/00000000-0000-0000-0000-000000000001';
  assert.equal((await serveAvatar(env, key, 128, cache)).status, 200);
  assert.equal((await serveAvatar(env, key, 128, cache)).status, 200);
  assert.equal(images.calls.length, 1, 'the second view comes from the cache');
  await serveAvatar(env, key, 32, cache);
  assert.equal(images.calls.length, 2, 'another size is its own transformation');

  const plain = await serveAvatar({ AVATARS: bucket } as unknown as Env, key, 64, null);
  assert.equal(plain.headers.get('content-type'), 'image/jpeg');
});

test('viewing as someone cannot change their picture, and uploads are off without the bucket', async () => {
  const bucket = memoryBucket();
  const { sqlite, signIn, api } = createAuthHarness({ AVATARS: bucket });
  const boss = await signIn('boss@example.test');
  await signIn('fresh@example.test');
  const freshId = (sqlite.prepare("SELECT id FROM users WHERE email = 'fresh@example.test'").get() as { id: string }).id;
  const started = await api(boss, '/api/admin/impersonation', { method: 'POST', body: JSON.stringify({ userId: freshId }) });
  const viewing = boss + '; ' + started.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ');
  assert.equal((await api(viewing, '/api/me/avatar', { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: JPEG })).status, 403);
  assert.equal((await api(viewing, '/api/me/avatar', { method: 'DELETE' })).status, 403);
  assert.equal(bucket.objects.size, 0);

  const off = createAuthHarness();
  const cookie = await off.signIn('pat@example.test');
  assert.equal((await off.api(cookie, '/api/me/avatar', { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: JPEG })).status, 503);
});
