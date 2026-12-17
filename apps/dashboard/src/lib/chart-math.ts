export type PricePoint = { id: string; at: number; askCents: number | null; bidCents: number | null; partial: boolean };

type HistoryRow = { observationId: string; observedAt: string; status: string; sellPriceCents: number | null; buyPriceCents: number | null };

export function toPricePoints(history: HistoryRow[]): PricePoint[] {
  return history
    .filter((row) => row.sellPriceCents !== null || row.buyPriceCents !== null)
    .map((row) => ({ id: row.observationId, at: Date.parse(row.observedAt), askCents: row.sellPriceCents, bidCents: row.buyPriceCents, partial: row.status === 'partial' }))
    .sort((a, b) => a.at - b.at);
}
