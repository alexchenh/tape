import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { findManualPlurals } from './manual-plurals.ts';

test('catches hand-written pluralization', () => {
  for (const line of [
    "{count === 1 ? 'result' : 'results'}",
    "`${n} ${n === 1 ? 'user' : 'users'} in total`",
    "points.length + ' snapshot' + (points.length === 1 ? '' : 's')",
    "argument${spec.positional === 1 ? '' : 's'}",
    "items.length > 1 ? 'items' : 'item'",
    "'Delete event(s)'"
  ]) assert.equal(findManualPlurals(line).length, 1, line);
});

test('leaves ordinary code and opted-out lines alone', () => {
  for (const line of [
    "pluralize('result', n, true)",
    "const sign = offsetMinutes < 0 ? '-' : '+';",
    "minutes === 60 ? 'Every hour' : 'x'.length",
    "// n === 1 ? 'row' : 'rows'",
    "n === 1 ? 'row' : 'rows' // pluralize-ok"
  ]) assert.deepEqual(findManualPlurals(line), [], line);
});

test('the source has no hand-written pluralization: use pluralize', () => {
  const files = execFileSync('git', ['ls-files', 'apps/*.ts', 'apps/*.tsx', 'packages/*.ts', 'scripts/*.ts'], { encoding: 'utf8' }).split('\n')
    .filter((file) => file && !/\/(ui|test|\.cloudflare)\//.test(file) && !file.endsWith('.d.ts') && !file.startsWith('scripts/manual-plurals'));
  const problems = files.flatMap((file) => findManualPlurals(readFileSync(file, 'utf8')).map((hit) => `${file}:${hit.line} ${hit.rule}: ${hit.text}`));
  assert.deepEqual(problems, [], "Use pluralize('word', count, true) instead of choosing the plural by hand.\n" + problems.join('\n'));
});
