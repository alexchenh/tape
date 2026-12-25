export type PricePoint = { id: string; at: number; askCents: number | null; bidCents: number | null; partial: boolean };

type HistoryRow = { observationId: string; observedAt: string; status: string; sellPriceCents: number | null; buyPriceCents: number | null };

export function toPricePoints(history: HistoryRow[]): PricePoint[] {
  return history
    .filter((row) => row.sellPriceCents !== null || row.buyPriceCents !== null)
    .map((row) => ({ id: row.observationId, at: Date.parse(row.observedAt), askCents: row.sellPriceCents, bidCents: row.buyPriceCents, partial: row.status === 'partial' }))
    .sort((a, b) => a.at - b.at);
}

/**
 * Where to mark snapshots along a time axis. Two marks closer than a 220th of the span would touch on screen, so the
 * later one is left out. The newest snapshot is always marked.
 */
export function snapshotTicks(times: number[]): number[] {
  if (times.length < 3) return times;
  const last = times[times.length - 1], gap = (last - times[0]) / 220;
  const kept = [times[0]];
  for (const time of times.slice(1, -1)) if (time - kept[kept.length - 1] >= gap && last - time >= gap) kept.push(time);
  return [...kept, last];
}
