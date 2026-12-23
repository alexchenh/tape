import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// A select trigger is as wide as its value and the open list is as wide as the trigger, so a `min-w-*` on the trigger makes both wider than any option needs
// (`min-w-44` made a two-option list 176px wide). Use `w-full` where a field should fill its row, and `max-w-full` to keep a long value inside it.
test('no select trigger sets a minimum width', () => {
  const files = execFileSync('git', ['ls-files', 'apps/dashboard/src/**/*.tsx'], { encoding: 'utf8' }).split('\n').filter((file) => file && !file.endsWith('components/ui/select.tsx'));
  const problems = files.flatMap((file) => readFileSync(file, 'utf8').split('\n').flatMap((line, index) => /<SelectTrigger\b[^>]*\bmin-w-/.test(line) ? [`${file}:${index + 1}`] : []));
  assert.deepEqual(problems, [], 'Remove min-w-* from the SelectTrigger. The trigger and its list size to their content.\n' + problems.join('\n'));
});
