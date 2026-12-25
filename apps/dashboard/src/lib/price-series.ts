import type { AlertDirection, AlertSide } from './alerts.ts';

export type HistorySnapshot = { source?: string; status: string; observedAt: string; prices: Array<{ ticketType: string; bestAskCents: number | null; bestBidCents: number | null }> };
export type SeriesPoint = { at: number; cents: number };

/**
 * One side's best price over time, oldest first, read the way alerts read it: complete snapshots Tape took itself,
 * for one ticket type or the best across all of them. `history` is newest first, as the history route returns it.
 */
export function priceSeries(history: readonly HistorySnapshot[], ticketType: string | null, side: AlertSide): SeriesPoint[] {
  return history.filter((row) => row.source !== 'agent' && row.status === 'complete').flatMap((row) => {
    const values = row.prices.filter((price) => ticketType === null || price.ticketType === ticketType)
      .flatMap((price) => (side === 'ask' ? price.bestAskCents : price.bestBidCents) ?? []);
    return values.length ? [{ at: Date.parse(row.observedAt), cents: side === 'ask' ? Math.min(...values) : Math.max(...values) }] : [];
  }).reverse();
}

/** How far the price still has to move before an alert fires. Zero once it is there. */
export const centsToGo = (rule: { direction: AlertDirection; priceCents: number }, nowCents: number) =>
  Math.max(0, rule.direction === 'below' ? nowCents - rule.priceCents : rule.priceCents - nowCents);
