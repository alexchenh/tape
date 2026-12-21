import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { findNonClickableTables } from './row-click.ts';

test('requires a row destination or a reasoned opt-out on DataTable', () => {
  assert.deepEqual(findNonClickableTables('<DataTable columns={columns} />'), [{ line: 1, text: '<DataTable columns={columns} />' }]);
  assert.deepEqual(findNonClickableTables('<DataTable data={data} onRowClick={open} />'), []);
  assert.deepEqual(findNonClickableTables('<DataTable data={data} /> // row-click-ok: rows have no page'), []);
  assert.deepEqual(findNonClickableTables('<DataTable data={data} /> // row-click-ok:'), [{ line: 1, text: '<DataTable data={data} />' }]);
  assert.deepEqual(findNonClickableTables('<DataTable\n data={data}\n />'), [{ line: 1, text: '<DataTable data={data} />' }]);
});

test('all dashboard DataTable uses have a row destination or a reasoned opt-out', () => {
  const files = execFileSync('git', ['ls-files', 'apps/dashboard/src/*.tsx', 'apps/dashboard/src/**/*.tsx'], { encoding: 'utf8' }).split('\n').filter(Boolean);
  const problems = files.flatMap((file) => findNonClickableTables(readFileSync(file, 'utf8')).map((hit) => `${file}:${hit.line} ${hit.text}`));
  assert.deepEqual(problems, [], 'Pass onRowClick, or add // row-click-ok: <reason> to the DataTable element.\n' + problems.join('\n'));
});
