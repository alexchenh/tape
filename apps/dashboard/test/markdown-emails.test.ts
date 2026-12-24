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

test('an address in chat is shown as written, and is not a link', () => {
  for (const text of [`Write to ${ADDRESS} today.`, `<${ADDRESS}>`, `[${ADDRESS}](mailto:${ADDRESS})`, 'Use `' + ADDRESS + '` here.', '```\n' + ADDRESS + '\n```']) {
    const html = render(text);
    assert.ok(html.includes(ADDRESS) && !html.includes('<a ') && !html.includes('Email address, hidden'), html);
  }
});

test('a mailto link with a name keeps its name and links nowhere', () => {
  const html = render(`[Email Bob](mailto:${ADDRESS}?subject=hello)`);
  assert.ok(html.includes('Email Bob') && !html.includes('<a ') && !html.includes('example.com'), html);
});
