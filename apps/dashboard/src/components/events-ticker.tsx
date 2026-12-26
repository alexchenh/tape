import { useQuery } from '@tanstack/react-query';
import { PriceChange } from '@/components/price-change';
import { tickerQuotes, type Series } from '@/lib/overview';
import { overviewQuery } from '@/lib/overview-query';
import { eventHref } from '@/lib/router';
import { useTapeSwipe } from '@/lib/tape-swipe';

/** How long each event takes to pass, and the shortest full turn, in seconds. */
const SECONDS_EACH = 8;
const SHORTEST_TURN = 40;

/** One copy of the tape. Two follow each other so the loop has no seam; the second is for the eye only. */
function Reel({ quotes, echo = false }: { quotes: Series[]; echo?: boolean }) {
  return <ul aria-hidden={echo || undefined} style={{ animationDuration: Math.max(quotes.length * SECONDS_EACH, SHORTEST_TURN) + 's' }}
    className={'flex min-w-full shrink-0 animate-ticker tape-holes py-[9px] group-hover:[animation-play-state:paused] group-active:[animation-play-state:paused] group-data-held:[animation-play-state:paused] group-has-focus-visible:animate-none motion-reduce:animate-none' + (echo ? ' group-has-focus-visible:hidden motion-reduce:hidden' : '')}>
    {quotes.map((quote) => <li key={quote.id} className="flex shrink-0 grow justify-center border-r border-dashed">
      {/* link-ok: the whole quote is the link */}
      <a href={eventHref(quote.id)} tabIndex={echo ? -1 : undefined} className="flex items-center gap-2 px-5 whitespace-nowrap outline-none hover:bg-muted focus-visible:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset">
        <span className="max-w-64 truncate text-muted-foreground uppercase">{quote.title}</span>
        <span className="font-medium">{quote.latest === null ? 'No price yet' : '$' + (quote.latest / 100).toFixed(2)}</span>
        {quote.changeCents !== null && <PriceChange cents={quote.changeCents} />}
      </a>
    </li>)}
  </ul>;
}

/**
 * A strip of paper ticker tape of the events the person tracks, under the header of the Events page. It moves slowly, stops under a pointer
 * or keyboard focus, can be swiped either way by a finger,
 * and holds still (to be scrolled) for reduced motion. Its height is kept while it loads.
 */
export function EventsTicker({ events, loading }: { events: { id: string; tracking: boolean; ended: boolean }[]; loading: boolean }) {
  const overview = useQuery(overviewQuery(''));
  const swipe = useTapeSwipe();
  if (!loading && (overview.isError || !events.some((event) => event.tracking && !event.ended))) return null;
  const quotes = tickerQuotes(events, overview.data?.events ?? []);
  // A tracked event that is no longer collected has no history here, and an empty bar says nothing.
  if (!loading && overview.data && quotes.length === 0) return null;
  return <section aria-label="Your events: best ask, and its change over 30 days" {...swipe}
    // The browser leaves a half-shown quote where it is. Only for the keyboard: a tape that jumps under a pointer loses the click.
    onFocus={(event) => { if (event.target.matches(':focus-visible')) event.target.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }}
    onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.scrollLeft = 0; }}
    className="group flex h-11 shrink-0 touch-pan-y select-none overflow-hidden border-b bg-card font-mono text-xs tabular-nums has-focus-visible:overflow-x-auto motion-reduce:touch-auto motion-reduce:overflow-x-auto">
    {quotes.length > 0 ? <><Reel quotes={quotes} /><Reel quotes={quotes} echo /></> : <div className="tape-holes w-full" />}
  </section>;
}
