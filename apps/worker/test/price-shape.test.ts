import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildPriceShape, SHAPE_POINTS, type ShapeSample } from '../src/price-shape.ts';

const DAY = 24 * 60 * 60 * 1000;
const samples = (rows: [number | null, number | null][]): ShapeSample[] => rows.map(([ask, bid], i) => ({ at: i * DAY, ask, bid }));

test('the shape has a fixed length and keeps both lines on one scale', () => {
  const shape = buildPriceShape(samples([[9000, 7000], [10000, 7500], [8000, 6000], [9500, 6500], [8500, 7000]]))!;
  assert.equal(shape.ask!.length, SHAPE_POINTS);
  assert.equal(shape.bid!.length, SHAPE_POINTS);
  const all = [...shape.ask!, ...shape.bid!];
  assert.ok(all.every((v) => v >= 0 && v <= 1));
  assert.equal(Math.max(...all), 1, 'the highest point of either line is 1');
  assert.equal(Math.min(...all), 0, 'the lowest point of either line is 0');
  assert.equal(Math.max(...shape.ask!), 1);
  assert.equal(Math.min(...shape.bid!), 0);
  assert.ok(Math.min(...shape.ask!) > 0, 'the ask is not stretched to its own range');
});

test('too little or flat history gives no shape, and a line without data is null', () => {
  assert.equal(buildPriceShape(samples([[100, 90], [110, 95], [120, 99]])), null, 'three snapshots');
  assert.equal(buildPriceShape(samples([[100, 100], [100, 100], [100, 100], [100, 100]])), null, 'flat');
  assert.equal(buildPriceShape(samples([[100, null], [100, null], [100, null], [100, null]])), null);
  assert.equal(buildPriceShape(samples([[null, null], [null, null], [null, null], [null, null]])), null);
  const noBid = buildPriceShape(samples([[100, null], [120, null], [110, null], [130, null]]))!;
  assert.equal(noBid.bid, null);
  assert.equal(noBid.ask!.length, SHAPE_POINTS);
  assert.equal(buildPriceShape([{ at: 5, ask: 1, bid: 2 }, { at: 5, ask: 3, bid: 1 }, { at: 5, ask: 4, bid: 1 }, { at: 5, ask: 5, bid: 1 }]), null, 'no time passes');
});

test('values are rounded to two decimals', () => {
  const shape = buildPriceShape(samples([[3, 1], [7, 1], [5, 2], [4, 1]]))!;
  for (const v of [...shape.ask!, ...shape.bid!]) assert.equal(v, Math.round(v * 100) / 100);
});
