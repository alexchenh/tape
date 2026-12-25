import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

/** Lints one file with only the list rule, and returns the lines it flags. */
function flagged(lines: string[]): number[] {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'list-more-'));
  try {
    writeFileSync(join(dir, 'list.tsx'), lines.join('\n'));
    writeFileSync(join(dir, '.oxlintrc.json'), JSON.stringify({ jsPlugins: [join(root, 'lint/list-more.mjs')], categories: { correctness: 'off' }, rules: { 'lists/use-list-more': 'error' } }));
    let output: string;
    try {
      output = execFileSync(join(root, 'node_modules/.bin/oxlint'), ['-c', '.oxlintrc.json', '--format', 'json', 'list.tsx'], { cwd: dir, encoding: 'utf8' });
    } catch (error) {
      output = (error as { stdout: string }).stdout; // it exits 1 when it flags something
    }
    const report = JSON.parse(output) as { diagnostics: { labels: { span: { line: number } }[] }[] };
    return report.diagnostics.map((found) => found.labels[0]!.span.line).sort((a, b) => a - b);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('the list lint flags a control that shows more of a list by hand', () => {
  const bad = [
    'export const a = <Button onClick={more}>Show more</Button>;',
    'export const b = <Button>Show {hidden} more</Button>;',
    "export const c = <Button>{all ? 'Show fewer' : 'Show ' + rest + ' more'}</Button>;",
    "export const d = <Button>{busy ? 'Loading…' : 'Load more'}</Button>;",
    'export const e = <a href="/alerts">View more</a>;',
    'export const f = <TextButton>See more</TextButton>;',
    'export const g = <button type="button">{count} more</button>;'
  ];
  assert.deepEqual(flagged(bad), bad.map((_, index) => index + 1));
});

test('the list lint passes ListMore, and buttons that do something else', () => {
  assert.deepEqual(flagged([
    'export const a = <ListMore count={3} onClick={more} />;',
    'export const b = <Button>Add more tickets</Button>;',
    'export const c = <Button>Show password</Button>;',
    'export const d = <a href="/alerts">View all alerts</a>;',
    'export const e = <p>Show more care.</p>;'
  ]), []);
});
