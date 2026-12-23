// What an iPhone needs that no desktop browser shows. These run in CI; `pnpm audit:phone` checks the running app.
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readdirSync, readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('iOS reports the safe areas only to a viewport that covers the screen', () => {
  assert.match(read('index.html'), /<meta name="viewport" content="[^"]*viewport-fit=cover/);
});

test('the body is positioned, so a drawer backdrop on iOS covers a scrolled page', () => {
  assert.match(read('src/styles.css'), /\bbody \{[^}]*position: relative;/);
});

test('a bar fixed to the bottom keeps clear of the home indicator', () => {
  const sources = readdirSync(new URL('../src', import.meta.url), { recursive: true, encoding: 'utf8' }).filter((path) => path.endsWith('.tsx') && !path.startsWith('components/ui/'));
  const bars = sources.flatMap((path) => [...read(`src/${path}`).matchAll(/["'`]([^"'`\n]*)["'`]/g)].map(([, classes]) => ({ path, classes: classes!.split(/\s+/) }))).filter(({ classes }) => classes.includes('fixed') && classes.includes('bottom-0'));
  assert.ok(bars.length > 0, 'found no bottom bar, so the search no longer matches how one is written');
  for (const { path, classes } of bars) assert.ok(classes.some((name) => name.includes('safe-area-inset-bottom')), `${path}: a fixed bottom bar needs env(safe-area-inset-bottom)`);
});

test('the phone header stays at the top and is solid, so iOS does not blur it', () => {
  for (const path of ['src/App.tsx', 'src/components/shared-event.tsx']) assert.match(read(path), /<header className=[^\n]*max-md:sticky max-md:top-0 [^\n]*max-md:bg-background/, path);
});

test('every backdrop renders even when React nests its dialog inside another', () => {
  // Base UI leaves the backdrop out of a nested dialog or drawer unless forced, so that sheet opens over a sharp page.
  const tags = readdirSync(new URL('../src/components/ui', import.meta.url)).flatMap((file) => read(`src/components/ui/${file}`).match(/<\w+Primitive\.Backdrop\b[^>]*?\/>/gs) ?? []);
  assert.ok(tags.length >= 4, 'found fewer backdrops than there are kinds of modal');
  for (const tag of tags) assert.match(tag, /\bforceRender\b/, tag);
});
