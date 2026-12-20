import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import type { Env } from '../src/platform.ts';
import { createDb, loadEntry } from './support.ts';

const entry = await loadEntry();
const context = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;

/** The asset binding as Cloudflare's single-page-application fallback behaves: a file that exists is served, anything else is the HTML shell. */
function setup() {
  const files = new Map([['/assets/styles-NEW.css', { type: 'text/css', body: 'body{}' }], ['/favicon.svg', { type: 'image/svg+xml', body: '<svg/>' }], ['/favicon.ico', { type: 'image/x-icon', body: 'ico' }], ['/apple-touch-icon.png', { type: 'image/png', body: 'png' }]]);
  const assets = {
    async fetch(request: Request) {
      const file = files.get(new URL(request.url).pathname);
      return file ? new Response(file.body, { headers: { 'content-type': file.type } }) : new Response('<!doctype html><title>Tape</title>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
    },
  };
  const { db } = createDb();
  const env = { DB: db, ASSETS: assets, ENVIRONMENT: 'development', AUTH_SECRET: 's'.repeat(64) } as unknown as Env;
  return (path: string) => entry.fetch(new Request('http://localhost' + path), env, context);
}

test('a build file that a deploy replaced is a 404, not the HTML shell', async () => {
  const get = setup();
  const missing = await get('/assets/styles-OLD.css');
  assert.equal(missing.status, 404);
  assert.match(missing.headers.get('content-type') ?? '', /^text\/plain/);
  assert.equal(missing.headers.get('cache-control'), 'no-store');
  assert.equal((await get('/assets/main-OLD.js')).status, 404);
});

test('a build file that exists is served as it is', async () => {
  const get = setup();
  const css = await get('/assets/styles-NEW.css');
  assert.equal(css.status, 200);
  assert.equal(css.headers.get('content-type'), 'text/css');
  assert.equal(await css.text(), 'body{}');
  assert.equal((await get('/favicon.svg')).status, 200);
});

test('the icon files fetchers ask for are served as images, not the HTML shell', async () => {
  const get = setup();
  const ico = await get('/favicon.ico');
  assert.equal(ico.status, 200);
  assert.match(ico.headers.get('content-type') ?? '', /^image\/(x-icon|vnd\.microsoft\.icon)$/);
  const touch = await get('/apple-touch-icon.png');
  assert.equal(touch.status, 200);
  assert.equal(touch.headers.get('content-type'), 'image/png');
});

test('the shipped icon files exist, with a valid ICO header and a 180px touch icon', async () => {
  const { readFileSync } = await import('node:fs');
  const dir = new URL('../../dashboard/public/', import.meta.url);
  const ico = readFileSync(new URL('favicon.ico', dir));
  assert.deepEqual([ico.readUInt16LE(0), ico.readUInt16LE(2)], [0, 1]);
  const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => ico[6 + i * 16]);
  assert.deepEqual(sizes, [16, 32, 48]);
  const touch = readFileSync(new URL('apple-touch-icon.png', dir));
  assert.equal(touch.subarray(1, 4).toString(), 'PNG');
  assert.deepEqual([touch.readUInt32BE(16), touch.readUInt32BE(20)], [180, 180]);
});
