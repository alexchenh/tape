/** How many points each line of the public price shape has. */
export const SHAPE_POINTS = 24;
/** Fewer complete snapshots than this is too little to draw a shape from. */
export const SHAPE_MIN_SNAPSHOTS = 4;
/** The shape covers the last 30 days before the latest complete snapshot. */
export const SHAPE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/** One complete snapshot: when it was taken (ms) and the headline ticket type's best ask and best bid, in cents. */
export type ShapeSample = { at: number; ask: number | null; bid: number | null };

/** Relative heights only, 0 (lowest point of either line) to 1 (highest). No prices, no times. */
export type PriceShape = { ask: number[] | null; bid: number[] | null };

/** The value a series holds at `time`: its latest sample at or before it, or its first sample when `time` is earlier than all of them. */
function resample(series: { at: number; value: number }[], from: number, to: number): number[] {
  const out: number[] = [];
  let index = 0;
  for (let step = 0; step < SHAPE_POINTS; step++) {
    const time = from + (to - from) * step / (SHAPE_POINTS - 1);
    while (index + 1 < series.length && series[index + 1]!.at <= time) index++;
    out.push(series[index]!.value);
  }
  return out;
}

/**
 * Turns snapshot history into a shape that can be shown to anyone with the link. Both lines are resampled to equal time steps and normalised together on ONE scale
 * (the lowest and highest values across ask and bid), so the gap between them is kept; scaling each line on its own would stretch a quiet bid to the full height.
 * Returns null with fewer than four snapshots or when every value is the same, and null for a line that has no data. Samples must be sorted by time.
 */
export function buildPriceShape(samples: ShapeSample[]): PriceShape | null {
  if (samples.length < SHAPE_MIN_SNAPSHOTS) return null;
  const from = samples[0]!.at, to = samples[samples.length - 1]!.at;
  if (!(to > from)) return null;
  const pick = (key: 'ask' | 'bid') => samples.flatMap((sample) => sample[key] == null ? [] : [{ at: sample.at, value: sample[key] }]) as { at: number; value: number }[];
  const asks = pick('ask').length ? resample(pick('ask'), from, to) : null;
  const bids = pick('bid').length ? resample(pick('bid'), from, to) : null;
  const all = [...asks ?? [], ...bids ?? []];
  if (!all.length) return null;
  const min = Math.min(...all), max = Math.max(...all);
  if (min === max) return null;
  const scale = (line: number[] | null) => line && line.map((value) => Math.round((value - min) / (max - min) * 100) / 100);
  return { ask: scale(asks), bid: scale(bids) };
}
