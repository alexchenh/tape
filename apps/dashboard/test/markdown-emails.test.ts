import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { build } from 'vite';

/** The real Markdown component, built the way the app builds it and rendered to HTML, so the test sees what a reader gets. */
const dir = fileURLToPath(new URL('../node_modules/.cache/markdown-emails/', import.meta.url));
mkdirSync(dir, { recursive: true });
const entry = dir + 'entry.tsx';
writeFileSync(entry, `import { renderToStaticMarkup } from 'react-dom/server';\nimport { Markdown } from '@/components/chat/markdown';\nexport const render = (text: string) => renderToStaticMarkup(<Markdown text={text} />);\n`);
await build({ configFile: false, logLevel: 'silent', resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } }, esbuild: { jsx: 'automatic' },
  build: { ssr: entry, outDir: dir + 'out', emptyOutDir: true, write: true, rollupOptions: { output: { entryFileNames: 'entry.mjs', format: 'es' } } } });
const { render } = await import(pathToFileURL(dir + 'out/entry.mjs').href) as { render: (text: string) => string };

const ADDRESS = 'bob@example.com';
/** What the page shows while nothing is clicked: no address anywhere in the HTML, and the buttons are the hidden ones. */
const hiddenButtons = (html: string) => (html.match(/aria-label="Email address, hidden\. Press to show\."/g) ?? []).length;

test('an address in a sentence is one hidden button, and no link', () => {
  const html = render(`Write to ${ADDRESS} today.`);
  assert.equal(hiddenButtons(html), 1);
  assert.ok(!html.includes('example.com') && !html.includes('<a '), html);
  assert.ok(html.includes('Write to ') && html.includes(' today.'));
});

test('an address in angle brackets is hidden the same way', () => {
  const html = render(`<${ADDRESS}>`);
  assert.equal(hiddenButtons(html), 1);
  assert.ok(!html.includes('example.com') && !html.includes('[object'), html);
});

test('a mailto link with a name keeps its name, and the address behind it is not shown', () => {
  const html = render(`[Email Bob](mailto:${ADDRESS})`);
  assert.ok(html.includes('Email Bob'), html);
  assert.equal(hiddenButtons(html), 0);
  assert.ok(!html.includes('example.com') && !html.includes('<a '), html);
});

test('a mailto link labelled with the address hides the label', () => {
  const html = render(`[${ADDRESS}](mailto:${ADDRESS})`);
  assert.equal(hiddenButtons(html), 1);
  assert.ok(!html.includes('example.com'), html);
});

test('an address in the text of another link is locked: no button inside the anchor', () => {
  for (const text of [`[https://example.org/?email=${ADDRESS}](https://example.org/?email=${ADDRESS})`, `https://example.org/?email=${ADDRESS}`]) {
    const html = render(text);
    const anchor = html.match(/<a [^>]*>.*?<\/a>/s)?.[0] ?? '';
    assert.ok(anchor.includes('Email address, hidden') && !anchor.includes('<button'), html);
    assert.ok(!anchor.replace(/href="[^"]*"/, '').includes('example.com'), anchor);
  }
});

test('code holds dots, not the address', () => {
  assert.ok(!render('Use `' + ADDRESS + '` here.').includes('example.com'));
  assert.ok(!render('```\n' + ADDRESS + '\n```').includes('example.com'));
});
