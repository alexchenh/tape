import { useRef, useState, type ClipboardEvent, type FormEvent } from 'react';
import { ExternalLink, LoaderCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

export const MESSAGES: Record<string, string> = {
  invalid_url: 'Use a CrowdVolt event link, like https://www.crowdvolt.com/event/your-event, or a share link from the app.',
  invalid_time_zone: 'Unknown time zone. Use a name like America/New_York.',
  invalid_start: 'Enter a valid start date and time.',
  event_in_past: 'That event has already ended.',
  invalid_event: 'The page’s details were incomplete, so the event can’t be added.',
  already_tracked: 'You’re already tracking this event.',
  too_many_events: 'Tape is at its event limit. Try again later.',
  rate_limited: 'Daily lookup limit reached. Try again tomorrow.',
  lookup_required: 'Look up the event first.',
  lookup_incomplete: 'The page was missing details, so it can’t be added.',
  lookup_blocked: 'CrowdVolt blocked the page read. Try again later.',
  lookup_failed: 'Couldn’t read that page. Try again later.',
  lookup_unavailable: 'Lookup is unavailable right now.',
  viewer_auth_required: 'Your session expired. Reload to sign in.',
  invalid_origin: 'Request blocked. Reload and try again.'
};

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

type Found = { url: string; title: string; venue: string; city?: string | null; startsAtLocal: string; timeZone: string | null; lookupToken?: string };

/** Paste a link and the event is added: Tape reads the page and tracks what it finds. The details are never edited by hand. */
export function TrackEventForm({ onTracked, onOpenEvent, onCancel, cancelLabel = 'Cancel' }: { onTracked: (id: string) => void; onOpenEvent: (id: string) => void; onCancel?: () => void; cancelLabel?: string }) {
  const [link, setLink] = useState('');
  const [phase, setPhase] = useState<'idle' | 'reading' | 'adding'>('idle');
  const [linkError, setLinkError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const working = useRef(false);

  async function track(raw: string) {
    if (working.current) return;
    working.current = true;
    setPhase('reading'); setLinkError(null); setOpenId(null);
    const stop = (message: string, existingId?: unknown) => { setLinkError(message); setOpenId(typeof existingId === 'string' && existingId ? existingId : null); setPhase('idle'); };
    try {
      const looked = await send('/api/events/lookup', { url: raw.trim() }, 60000);
      // Someone already tracks it: it joined this list with no page read.
      if (looked.ok && looked.data.joined) { onTracked(String(looked.data.eventId ?? '')); return; }
      if (!looked.ok) { stop(MESSAGES[String(looked.data.error ?? '')] ?? 'Couldn’t look up the event (' + looked.status + ').', looked.data.error === 'already_tracked' ? looked.data.eventId : undefined); return; }
      const found = looked.data as Found;
      if (!found.timeZone) { stop('The page didn’t say which time zone the event is in, so it can’t be added.'); return; }
      setPhase('adding');
      const created = await send('/api/events', { url: found.url, title: found.title, venue: found.venue, city: found.city ?? undefined, startsAtLocal: found.startsAtLocal, timeZone: found.timeZone, ...(found.lookupToken ? { lookupToken: found.lookupToken } : {}) }, 30000);
      if (!created.ok) { stop(MESSAGES[String(created.data.error ?? '')] ?? 'Couldn’t add the event (' + created.status + ').'); return; }
      onTracked((created.data.event as { id?: string } | undefined)?.id ?? '');
    } catch (reason) {
      stop(reason instanceof DOMException && reason.name === 'TimeoutError' ? 'That took too long. Try again.' : 'Couldn’t reach the server. Check your connection.');
    } finally {
      working.current = false;
    }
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
    const problem = linkProblem(link);
    setLinkError(problem);
    if (!problem) await track(link);
  }

  const busy = phase !== 'idle';

  return <Card>
    <CardHeader>
      <CardTitle>Add an event</CardTitle>
      <CardDescription>Open an event on CrowdVolt and paste its link. Tape reads the details and starts tracking it.</CardDescription>
    </CardHeader>
    <CardContent>
      <form onSubmit={submit} noValidate className="grid gap-3">
        <Field data-invalid={!!linkError}>
          <FieldLabel htmlFor="event-link">CrowdVolt event link</FieldLabel>
          <Input id="event-link" autoComplete="off" value={link} onChange={(event) => { setLink(event.target.value); setLinkError(null); setOpenId(null); }} onPaste={onPaste} autoFocus disabled={busy} aria-invalid={!!linkError} aria-describedby={linkError ? 'event-link-error' : undefined} placeholder="https://www.crowdvolt.com/event/…" />
          {linkError && <FieldError id="event-link-error">{linkError}{openId && <> <button type="button" className="underline underline-offset-2" onClick={() => { onOpenEvent(openId); }}>Open event</button></>}</FieldError>}
        </Field>
        {busy && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="size-4 animate-spin" />{phase === 'reading' ? 'Reading the page. About 10 seconds.' : 'Adding the event…'}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy}>Add event</Button>
          {onCancel && <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>{cancelLabel}</Button>}
          <Button variant="outline" className="ml-auto" render={<a href="https://www.crowdvolt.com" target="_blank" rel="noreferrer" />}>Open CrowdVolt <ExternalLink /></Button>
        </div>
      </form>
    </CardContent>
  </Card>;
}
