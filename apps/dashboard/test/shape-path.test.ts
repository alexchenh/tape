import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { shapePath, SHAPE_VIEW } from '../src/lib/shape-path.ts';

test('the path starts at the left edge, ends at the right edge and puts 1 above 0', () => {
  const path = shapePath([1, 0.5, 0]);
  assert.match(path, /^M0 16 C/, 'a value of 1 sits at the top padding');
  assert.match(path, new RegExp(` ${SHAPE_VIEW.width} ${SHAPE_VIEW.height - SHAPE_VIEW.pad}$`), 'a value of 0 sits at the bottom padding, at the right edge');
});

test('the curve stays inside the drawing area and never overshoots a peak', () => {
  const path = shapePath([0, 1, 0, 1, 0, 0, 1]);
  const ys = path.split(/[MC ]+/).filter(Boolean).filter((_, i) => i % 2 === 1).map(Number);
  assert.ok(ys.length > 10);
  for (const y of ys) assert.ok(y >= SHAPE_VIEW.pad - 0.1 && y <= SHAPE_VIEW.height - SHAPE_VIEW.pad + 0.1, 'y ' + y + ' stays within the padding');
});

test('fewer than two values draw nothing', () => {
  assert.equal(shapePath([]), '');
  assert.equal(shapePath([0.5]), '');
});
