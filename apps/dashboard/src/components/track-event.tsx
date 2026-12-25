import { useRef, useState, type ClipboardEvent, type FormEvent } from 'react';
import { TextButton } from '@/components/text-link';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ExternalLink, Search } from 'lucide-react';
import { TOO_MANY_EVENTS } from '@/components/people';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '@/components/ui/item';
import { Spinner } from '@/components/ui/spinner';

export const MESSAGES: Record<string, string> = {
  invalid_url: 'Use a CrowdVolt event link, like https://www.crowdvolt.com/event/your-event, or a share link from the app.',
  invalid_time_zone: 'Unknown time zone. Use a name like America/New_York.',
  invalid_start: 'Enter a valid start date and time.',
  event_in_past: 'That event has already ended.',
  invalid_event: 'The page’s details were incomplete, so the event can’t be added.',
  already_tracked: 'You’re already tracking this event.',
  too_many_events: TOO_MANY_EVENTS,
  tape_full: 'Tape is at its event limit. Try again later.',
  rate_limited: 'Daily lookup limit reached. Try again tomorrow.',
  lookup_required: 'Look up the event first.',
  lookup_incomplete: 'The page was missing details, so it can’t be added.',
  lookup_blocked: 'CrowdVolt blocked the page read. Try again later.',
  lookup_failed: 'Couldn’t read that page. Try again later.',
  lookup_unavailable: 'Lookup is unavailable right now.',
  viewer_auth_required: 'Your session expired. Reload to sign in.',
  invalid_origin: 'Request blocked. Reload and try again.'
};

/** Anything that reads as an address is taken as a link, and everything else is searched for. */
const isAddress = (value: string) => /^\s*(https?:\/\/|(www\.|link\.)?crowdvolt\.com\/)/i.test(value);

const looksLikeEventLink = (value: string) => /^https:\/\/(www\.crowdvolt\.com\/event\/[a-z0-9-]+|link\.crowdvolt\.com\/v\/[\w-]+)/i.test(value.trim());

/** Why a pasted link cannot be an event link, or null when it can. The server still has the final say. */
function linkProblem(value: string): string | null {
  const text = value.trim();
  if (!text) return 'Paste a CrowdVolt event link.';
  let url: URL | null = null;
  try { url = new URL(text); } catch { /* handled below */ }
  if (!url || url.protocol !== 'https:') return MESSAGES.invalid_url;
  const eventPage = /^(www\.)?crowdvolt\.com$/i.test(url.hostname) && /^\/event\/[^/]+/i.test(url.pathname);
  const appLink = /^link\.crowdvolt\.com$/i.test(url.hostname) && /^\/v\/[^/]+/i.test(url.pathname);
  return eventPage || appLink ? null : MESSAGES.invalid_url;
}

async function send(path: string, body: unknown, timeoutMs: number) {
  const response = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  const data = await response.json().catch(() => ({})) as Record<string, unknown>;
  return { ok: response.ok, status: response.status, data };
}

type Match = { url: string; title: string; venue: string; city: string | null; startsAt: string; timeZone: string | null; eventId: string | null; tracking: boolean };

const SEARCH_PROBLEMS: Record<string, string> = {
  rate_limited: 'Search limit reached. Try again in an hour.',
  search_limit: 'You’ve reached today’s search limit.',
  viewer_auth_required: MESSAGES.viewer_auth_required
};

/** `live` asks CrowdVolt itself. Otherwise Tape answers from its own list when it can, and says so with `cached`. */
async function search(query: string, live: boolean, signal: AbortSignal): Promise<{ events: Match[]; cached: boolean }> {
  const response = await fetch('/api/events/search?' + new URLSearchParams({ q: query, ...(live && { live: 'true' }) }), { signal });
  const data = await response.json().catch(() => ({})) as { events?: Match[]; cached?: boolean; error?: string };
  if (!response.ok || !data.events) throw new Error(SEARCH_PROBLEMS[data.error ?? ''] ?? 'Search isn’t answering.');
  return { events: data.events, cached: !!data.cached };
}

/** The event's date where it happens. */
const when = ({ startsAt, timeZone }: Match) => new Date(startsAt).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', ...(timeZone && { timeZone }) });

type Found = { url: string; title: string; venue: string; city?: string | null; startsAtLocal: string; timeZone: string | null; lookupToken?: string };

/** Search by name, artist or venue and pick the event, or paste its link. Tape reads the details itself, and they are never edited by hand. */
export function TrackEventForm({ onTracked, onOpenEvent, onCancel, cancelLabel = 'Cancel' }: { onTracked: (id: string) => void; onOpenEvent: (id: string) => void; onCancel?: () => void; cancelLabel?: string }) {
  const [link, setLink] = useState('');
  // What is searched for. It follows the box after a pause in typing.
  const [query, setQuery] = useState('');
  // The words last asked of CrowdVolt itself. Typing anything else goes back to Tape's list.
  const [askedLive, setAskedLive] = useState('');
  const pause = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [busy, setBusy] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const working = useRef(false);

  async function track(raw: string) {
    if (working.current) return;
    working.current = true;
    setBusy(true); setLinkError(null); setOpenId(null);
    const stop = (message: string, existingId?: unknown) => { setLinkError(message); setOpenId(typeof existingId === 'string' && existingId ? existingId : null); setBusy(false); };
    try {
      const looked = await send('/api/events/lookup', { url: raw.trim() }, 60000);
      // Someone already tracks it: it joined this list with no page read.
      if (looked.ok && looked.data.joined) { onTracked(String(looked.data.eventId ?? '')); return; }
      if (!looked.ok) { stop(MESSAGES[String(looked.data.error ?? '')] ?? 'Couldn’t look up the event (' + looked.status + ').', looked.data.error === 'already_tracked' ? looked.data.eventId : undefined); return; }
      const found = looked.data as Found;
      if (!found.timeZone) { stop('The page didn’t say which time zone the event is in, so it can’t be added.'); return; }
      const created = await send('/api/events', { url: found.url, title: found.title, venue: found.venue, city: found.city ?? undefined, startsAtLocal: found.startsAtLocal, timeZone: found.timeZone, ...(found.lookupToken ? { lookupToken: found.lookupToken } : {}) }, 30000);
      if (!created.ok) { stop(MESSAGES[String(created.data.error ?? '')] ?? 'Couldn’t add the event (' + created.status + ').'); return; }
      onTracked((created.data.event as { id?: string } | undefined)?.id ?? '');
    } catch (reason) {
      stop(reason instanceof DOMException && reason.name === 'TimeoutError' ? 'That took too long. Try again.' : 'Couldn’t reach the server. Check your connection.');
    } finally {
      working.current = false;
    }
  }

  const address = isAddress(link);
  const searching = !address && link.trim().length >= 2;
  const live = query === askedLive;
  const results = useQuery({
    queryKey: ['events', 'search', query, live], queryFn: ({ signal }) => search(query, live, signal),
    enabled: query.length >= 2, staleTime: 60_000, placeholderData: keepPreviousData
  });

  function onType(value: string) {
    setLink(value); setLinkError(null); setOpenId(null);
    clearTimeout(pause.current);
    if (!isAddress(value)) pause.current = setTimeout(() => setQuery(value.trim().slice(0, 100)), 800);
  }

  function choose(match: Match) {
    if (match.tracking && match.eventId) onOpenEvent(match.eventId);
    else void track(match.url);
  }

  function onPaste(event: ClipboardEvent<HTMLInputElement>) {
    const pasted = event.clipboardData.getData('text');
    if (!looksLikeEventLink(pasted)) return;
    event.preventDefault();
    setLink(pasted.trim()); setLinkError(null); setOpenId(null);
    void track(pasted);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Enter on words searches now, without waiting out the pause.
    if (!address) {
      clearTimeout(pause.current);
      if (searching) setQuery(link.trim().slice(0, 100));
      return;
    }
    const problem = linkProblem(link);
    setLinkError(problem);
    if (!problem) await track(link);
  }

  const waiting = searching && (link.trim().slice(0, 100) !== query || results.isFetching);
  const matches = searching ? results.data?.events ?? [] : [];
  const nothing = searching && !waiting && (results.isError || matches.length === 0);

  return <Card>
    <CardHeader>
      <CardTitle>Add an event</CardTitle>
    </CardHeader>
    <CardContent>
      <form onSubmit={submit} noValidate className="flex flex-col gap-3">
        <Field data-invalid={!!linkError}>
          <FieldLabel htmlFor="event-search">Artist, event or venue</FieldLabel>
          <InputGroup>
            <InputGroupInput id="event-search" name="event-search" autoComplete="off" value={link} onChange={(event) => onType(event.target.value)} onPaste={onPaste} autoFocus disabled={busy} aria-invalid={!!linkError} aria-describedby={linkError ? 'event-search-error' : undefined} placeholder="Search, or paste a link" />
            <InputGroupAddon>{waiting ? <Spinner /> : <Search />}</InputGroupAddon>
          </InputGroup>
          {linkError && <FieldError id="event-search-error">{linkError}{openId && <> <TextButton onClick={() => { onOpenEvent(openId); }}>Open event</TextButton></>}</FieldError>}
        </Field>
        {matches.length > 0 && <ItemGroup className="max-h-96 gap-1 overflow-y-auto">
          {matches.map((match) => <Item key={match.url} variant="outline" size="sm" className="cursor-pointer text-left hover:bg-muted disabled:pointer-events-none disabled:opacity-50" render={<button type="button" disabled={busy} onClick={() => choose(match)} />}>
            <ItemContent>
              <ItemTitle>{match.title}</ItemTitle>
              <ItemDescription>{[match.venue, match.city, when(match)].filter(Boolean).join(' · ')}</ItemDescription>
            </ItemContent>
            {match.tracking && <ItemActions><Badge variant="outline">Tracking</Badge></ItemActions>}
          </Item>)}
        </ItemGroup>}
        {matches.length > 0 && !waiting && results.data?.cached && <Button type="button" variant="ghost" size="sm" className="self-start" onClick={() => { setAskedLive(query); }}>Not here? Search CrowdVolt</Button>}
        {nothing && <p role="status" className="text-sm text-muted-foreground">{results.isError ? results.error.message : 'Nothing found.'} You can paste a CrowdVolt link instead.</p>}
        {busy && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner />Adding the event…</p>}
        <div className="flex flex-wrap gap-2">
          {address && <Button type="submit" disabled={busy}>Add event</Button>}
          {onCancel && <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>{cancelLabel}</Button>}
          {nothing && <Button variant="outline" className="ml-auto" render={<a href="https://www.crowdvolt.com" target="_blank" rel="noreferrer" />}>Open CrowdVolt<ExternalLink data-icon="inline-end" /></Button>}
        </div>
      </form>
    </CardContent>
  </Card>;
}
