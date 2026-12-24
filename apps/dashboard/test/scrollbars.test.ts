import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

/** A class or style that asks for a scrollbar, its gutter or its colors. `scrollbar-none` and `no-scrollbar` agree with the rule. */
const BRINGS_BACK = /scrollbar-(?:thin|auto|width|gutter|color|thumb|track)|scrollbarWidth|scrollbarGutter|scrollbarColor|-webkit-scrollbar/;

export const scrollbarStyles = (source: string): string[] => source.split('\n').flatMap((line, index) => BRINGS_BACK.test(line) ? [`line ${index + 1}: ${line.trim().slice(0, 80)}`] : []);

const src = new URL('../src/', import.meta.url);

test('the app hides every scrollbar, above whatever a component asks for', () => {
  const css = readFileSync(new URL('styles.css', src), 'utf8');
  // Unlayered and important, so no utility or component style outranks it.
  assert.match(css, /^\*, ::before, ::after \{ scrollbar-width: none !important; \}$/m);
  assert.match(css, /^::-webkit-scrollbar \{ display: none !important; \}$/m);
});

test('no file of ours styles a scrollbar', () => {
  // components/ui is shadcn's own; the rule above covers what it asks for.
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((name) => /\.tsx?$/.test(name) && !name.startsWith('components/ui/'));
  assert.ok(files.length > 20);
  const found = files.flatMap((name) => scrollbarStyles(readFileSync(new URL(name, src), 'utf8')).map((why) => `${name}: ${why}`));
  assert.deepEqual(found, [], 'Scrollbars are hidden everywhere (DESIGN.md, Scrolling).');
});

test('the guard flags a scrollbar style and passes the ones that hide it', () => {
  for (const code of ['<div className="scrollbar-thin" />', '<div style={{ scrollbarWidth: "auto" }} />', '<div className="[scrollbar-gutter:stable]" />', '<div className="[&::-webkit-scrollbar]:block" />']) assert.notDeepEqual(scrollbarStyles(code), [], code);
  for (const code of ['<div className="no-scrollbar overflow-auto" />', '<div className="scrollbar-none" />']) assert.deepEqual(scrollbarStyles(code), [], code);
});
