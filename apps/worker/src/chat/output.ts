/** Makes an API reply fit for a model: money in dollars so it is never misread as cents, and no reply large enough to swamp a conversation. */

const MAX_CHARS = 14_000;
const HISTORY_ROWS = 40;

function dollars(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(dollars);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => {
    const cents = key.match(/^(.+?)(Cents|_cents)$/);
    if (cents && (typeof item === 'number' || item === null)) return [cents[1] + (cents[2] === 'Cents' ? 'Usd' : '_usd'), item === null ? null : item / 100];
    return [key, dollars(item)];
  }));
}

/** At most `count` items spread evenly, always keeping the first and the last. */
export function spread<T>(items: T[], count: number): T[] {
  if (items.length <= count) return items;
  return Array.from({ length: count }, (_, index) => items[Math.round(index * (items.length - 1) / (count - 1))]);
}

type Row = Record<string, unknown>;
type TypePrice = { ticketType: string; bestAskCents: number | null; bestBidCents: number | null };

/** The lowest and highest of each ticket type over every row, so a sample of the rows cannot hide a peak. */
function ranges(rows: Row[]) {
  const found = new Map<string, { ask: number[]; bid: number[] }>();
  for (const price of rows.flatMap((row) => (row.prices ?? []) as TypePrice[])) {
    const entry = found.get(price.ticketType) ?? { ask: [], bid: [] };
    if (price.bestAskCents !== null) entry.ask.push(price.bestAskCents);
    if (price.bestBidCents !== null) entry.bid.push(price.bestBidCents);
    found.set(price.ticketType, entry);
  }
  const end = (values: number[], pick: (...all: number[]) => number) => values.length ? pick(...values) : null;
  return [...found].map(([ticketType, { ask, bid }]) => ({
    ticketType, lowAskCents: end(ask, Math.min), highAskCents: end(ask, Math.max), lowBidCents: end(bid, Math.min), highBidCents: end(bid, Math.max)
  }));
}

function compact(tool: string, body: unknown): unknown {
  const data = body as { events?: Row[]; history?: Row[] } | null;
  if (tool === 'list_events' && data?.events) {
    // No address: Tape links the names it is shown. Empty values are left out too, so that more events fit.
    const keep = ['id', 'title', 'venue', 'city', 'startsAt', 'tracking', 'ended', 'paused', 'ticketType', 'sellPriceCents', 'buyPriceCents', 'latestObservedAt'];
    // The API names these from a ticket seller's side. A model reads them more reliably as what they are.
    const names: Record<string, string> = { sellPriceCents: 'bestAskCents', buyPriceCents: 'bestBidCents', ticketType: 'defaultTicketType' };
    return {
      note: 'Events are in start-date order, soonest first. Each one\'s prices are for its defaultTicketType only, and it may sell other types too: read get_order_book before saying which types it has.',
      events: data.events.map((event) => Object.fromEntries(keep.filter((key) => key in event && event[key] !== null).map((key) => [names[key] ?? key, event[key]])))
    };
  }
  if (tool === 'get_history' && data?.history) {
    // What an agent submitted is left out, as it is from the event page's chart.
    const rows = data.history.filter((row) => row.source !== 'agent').map((row) => ({ observedAt: row.observedAt, status: row.status, prices: row.prices }));
    return { ...data, ranges: ranges(rows), snapshots: rows.length, note: rows.length > HISTORY_ROWS ? `history is an even sample of ${HISTORY_ROWS} snapshots, newest first. ranges covers all ${rows.length}: take lows and highs from it.` : undefined, history: spread(rows, HISTORY_ROWS) };
  }
  return body;
}

const size = (value: unknown) => (JSON.stringify(value) ?? 'null').length;

/** Whole events only, so what is left can still be read and linked. Ended ones go first, then the furthest away. */
function fewerEvents(list: { note: string; events: Row[] }) {
  const wanted = [...list.events.filter((event) => !event.ended), ...list.events.filter((event) => event.ended).reverse()];
  const kept = new Set<Row>();
  // Room for the sentence that says how many are missing.
  let used = size({ ...list, events: [] }) + 200;
  for (const event of wanted) {
    used += size(event) + 1;
    if (used > MAX_CHARS) break;
    kept.add(event);
  }
  return {
    note: `${list.note} ${list.events.length - kept.size} more events did not fit and are not shown: ended ones are dropped first, then the furthest away.`,
    events: list.events.filter((event) => kept.has(event))
  };
}

export function shapeResult(tool: string, body: unknown): unknown {
  const value = dollars(compact(tool, body));
  const text = JSON.stringify(value) ?? 'null';
  if (text.length > MAX_CHARS && tool === 'list_events' && (value as { events?: Row[] } | null)?.events) return fewerEvents(value as { note: string; events: Row[] });
  return text.length <= MAX_CHARS ? value : { truncated: true, note: 'The reply was too long and is cut off. Ask for something narrower.', partial: text.slice(0, MAX_CHARS) };
}
