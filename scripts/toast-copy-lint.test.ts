import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

/** Lints one file with only the toast rule, and returns the lines it flags. */
function flagged(lines: string[]): number[] {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'toast-copy-'));
  try {
    writeFileSync(join(dir, 'messages.ts'), lines.join('\n'));
    writeFileSync(join(dir, '.oxlintrc.json'), JSON.stringify({ jsPlugins: [join(root, 'lint/toast-copy.mjs')], categories: { correctness: 'off' }, rules: { 'tape/toast-copy': 'error' } }));
    let output: string;
    try {
      output = execFileSync(join(root, 'node_modules/.bin/oxlint'), ['-c', '.oxlintrc.json', '--format', 'json', 'messages.ts'], { cwd: dir, encoding: 'utf8' });
    } catch (error) {
      output = (error as { stdout: string }).stdout; // it exits 1 when it flags something
    }
    const report = JSON.parse(output) as { diagnostics: { labels: { span: { line: number } }[] }[] };
    return report.diagnostics.map((found) => found.labels[0]!.span.line).sort((a, b) => a - b);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('the toast lint flags words that are not a sentence', () => {
  const bad = [
    "toast.success('Saved');",
    "toast.error('couldn’t copy.');",
    "toast('Saved!');",
    "toast.success('Link Copied.');",
    "toast.success('Done: ' + title);",
    "toast.success(ok ? 'Saved.' : 'Not saved');",
    "toast.error(reason ?? `Couldn’t save ${name}`);",
    "function useChange(done: string) { return () => toast.success(done); } useChange('Tickets added');"
  ];
  assert.deepEqual(flagged(bad), bad.map((_, index) => index + 1));
});

test('the toast lint passes sentences, and what it cannot read', () => {
  assert.deepEqual(flagged([
    "toast.success('Link copied.');",
    "toast.warning('Synced, but CrowdVolt didn’t answer. Try again?');",
    "toast('Refreshing…');",
    "toast.success('Now tracking ' + title + '.');",
    "toast.success(`${noun} cancelled.`);",
    "toast.error(error.message);",
    "toast.success(`Copied. Paste it into ${client}.`);",
    "toast.success('Connected to Claude and ChatGPT as PNG.');"
  ]), []);
});
