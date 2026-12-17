import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { everyLabel } from '../src/lib/cadence.ts';

test('everyLabel reads naturally for every cadence in the schedule', () => {
  const labels = [60, 240, 480, 720, 1440, 10080].map(everyLabel);
  assert.deepEqual(labels, ['Every hour', 'Every 4 hours', 'Every 8 hours', 'Every 12 hours', 'Daily at 9 AM', 'Weekly at 9 AM']);
});
