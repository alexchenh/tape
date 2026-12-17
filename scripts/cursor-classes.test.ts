import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// styles.css gives every clickable role a pointer. A `cursor-default` class on the element would beat it (utilities outrank the base layer),
// and shadcn's menu, select and command items ship with one, so a reinstalled component brings it back. On something that is not clickable it does nothing, so there is no use for it.
test('no component sets cursor-default or cursor-auto: the base styles choose the cursor', () => {
  const files = execFileSync('git', ['ls-files', 'apps/dashboard/src/*.tsx'], { encoding: 'utf8' }).split('\n').filter(Boolean);
  const problems = files.flatMap((file) => readFileSync(file, 'utf8').split('\n').flatMap((line, index) => /\bcursor-(default|auto)\b/.test(line) && !line.includes('cursor-ok') ? [`${file}:${index + 1}`] : []));
  assert.deepEqual(problems, [], 'Remove cursor-default. Run pnpm audit:cursors to see what the cursor is. Add "cursor-ok" on the line to opt out.\n' + problems.join('\n'));
});
