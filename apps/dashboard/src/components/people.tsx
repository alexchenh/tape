import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Ellipsis } from 'lucide-react';
import pluralize from 'pluralize';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { alertsQuery } from '@/components/alerts';
import { AvatarGroup } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { UserAvatar } from '@/components/user-avatar';
import { shareHref } from '@/lib/router';
import { Spinner } from '@/components/ui/spinner';

/** A person as the API shows them to other people: first name and last initial, a photo if they have one. Never an email. */
export type Person = { name: string; avatarUrl: string | null; you: boolean };

const label = (person: Person) => person.you ? 'You' : person.name;

/** Who started tracking an event. Blank when unknown or when they hid their profile. */
export function AddedBy({ person }: { person: Person | null }) {
  if (!person) return <span className="text-muted-foreground">—</span>;
  return <span className="flex items-center gap-2"><UserAvatar url={person.avatarUrl} name={person.name} size="sm" /><span className="truncate">{label(person)}</span></span>;
}

/** Everyone tracking an event: a few faces and the count, and the full list on tap or hover. People who hid their profile count but are not named. */
export function Trackers({ trackers, count }: { trackers: Person[]; count: number }) {
  if (count === 0) return <span className="text-muted-foreground">Nobody</span>;
  const hidden = Math.max(0, count - trackers.length);
  const faces = trackers.slice(0, 3);
  const more = count - faces.length;
  const summary = <span className="flex items-center gap-2">
    {faces.length > 0 ? <><AvatarGroup className="*:data-[slot=avatar]:ring-(--avatar-ring,var(--background))">{faces.map((person, index) => <UserAvatar key={index} url={person.avatarUrl} name={person.name} size="sm" />)}</AvatarGroup>{more > 0 && <span className="text-xs tabular-nums text-muted-foreground">+{more}</span>}</> : <span className="tabular-nums">{pluralize('person', count, true)}</span>}
  </span>;
  if (trackers.length === 0) return summary;
  return <Popover>
    <PopoverTrigger openOnHover className="rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50" aria-label={'Everyone tracking this event, ' + pluralize('person', count, true)} onClick={(event) => { event.stopPropagation(); }}>{summary}</PopoverTrigger>
    <PopoverContent className="w-auto max-w-72 gap-1 p-3">
      <p className="text-xs text-muted-foreground">Tracking this event</p>
      <ul className="flex flex-col gap-1.5 text-sm">
        {trackers.map((person, index) => <li key={index} className="flex items-center gap-2"><UserAvatar url={person.avatarUrl} name={person.name} size="sm" />{label(person)}</li>)}
        {hidden > 0 && <li className="text-muted-foreground">{pluralize('other', hidden, true)}</li>}
      </ul>
    </PopoverContent>
  </Popover>;
}

export const TOO_MANY_EVENTS = 'You’re at the limit of 100 upcoming events. Stop tracking one to add another.';

/** Starts the viewer's tracking of an event. Already tracking is fine. */
export async function trackEvent(eventId: string) {
  const response = await fetch('/api/events/' + encodeURIComponent(eventId) + '/tracking', { method: 'POST', signal: AbortSignal.timeout(15000) });
  if (response.ok) return;
  const code = response.status === 409 ? (await response.json().catch(() => null) as { error?: string } | null)?.error : null;
  if (code === 'already_tracked') return;
  throw new Error(code === 'too_many_events' ? TOO_MANY_EVENTS : response.status === 403 ? 'Not available while viewing as someone.' : 'Couldn’t track this event. Try again.');
}

/** Ends the viewer's tracking of an event. */
export async function stopTrackingEvent(eventId: string) {
  const response = await fetch('/api/events/' + encodeURIComponent(eventId) + '/tracking', { method: 'DELETE', signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(response.status === 403 ? 'Not available while viewing as someone.' : 'Couldn’t stop tracking. Try again.');
}

export function TrackButton({ eventId, onTracked, size = 'sm' }: { eventId: string; onTracked: () => void; size?: 'sm' | 'default' }) {
  const join = useMutation({ mutationFn: () => trackEvent(eventId), onSuccess: onTracked });
  return <span className="inline-flex flex-col items-end gap-1">
    <Button size={size} disabled={join.isPending} onClick={(event) => { event.stopPropagation(); join.mutate(); }}>{join.isPending && <Spinner data-icon="inline-start" />}Track</Button>
    {join.isError && <span role="alert" className="max-w-44 text-right text-xs text-pretty text-destructive">{join.error.message}</span>}
  </span>;
}

/** Confirms, then ends the viewer's tracking of an event. Collection stops only when nobody else tracks it, and the history stays either way. */
export function StopTrackingDialog({ eventId, soleTracker, open, onOpenChange, onStopped, onError }: { eventId: string; soleTracker: boolean; open: boolean; onOpenChange: (open: boolean) => void; onStopped: () => void; onError: (message: string) => void }) {
  const alerts = useQuery({ ...alertsQuery(eventId), enabled: open });
  const alertCount = alerts.data?.length ?? 0;
  const stop = useMutation({
    mutationFn: () => stopTrackingEvent(eventId),
    onSuccess: onStopped,
    onError: (error) => { onError(error.message); }
  });
  return <AlertDialog open={open} onOpenChange={onOpenChange}>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>Stop tracking this event?</AlertDialogTitle>
        <AlertDialogDescription>{soleTracker ? 'You are the only one tracking it, so collection stops. ' : 'It leaves your list. '}Its price history stays on Tape, and anyone can track it again until it ends.{alertCount > 0 && ` Your ${pluralize('alert', alertCount, true)} on it will be deleted.`}</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <AlertDialogAction variant="destructive" onClick={() => { stop.mutate(); }}>Stop tracking</AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}

/** The action cell for an event the viewer tracks: a Tracking badge and a menu to stop. Clicks here must not open the row. */
export function TrackedRowActions({ eventId, title, trackerCount, onStopped, onError, compact = false }: { eventId: string; title: string; trackerCount: number; onStopped: () => void; onError: (message: string) => void;
  /** A phone's compact row: the menu alone, with room for a finger. The row says "Tracking" in words. */
  compact?: boolean }) {
  const [stopOpen, setStopOpen] = useState(false);
  // The menu and dialog render in portals, but their clicks still bubble through React to the table row.
  return <div className="flex items-center justify-end gap-1" onClick={(event) => { event.stopPropagation(); }}>
    {!compact && <Badge variant="secondary">Tracking</Badge>}
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size={compact ? 'icon' : 'icon-sm'} className={compact ? 'relative after:absolute after:-inset-1.5' : undefined} aria-label={'More actions for ' + title} />}><Ellipsis /></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-40 pointer-coarse:min-w-48">
        <DropdownMenuGroup>
          <DropdownMenuItem className="pointer-coarse:py-3" variant="destructive" onClick={() => { setStopOpen(true); }}>Stop tracking</DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
    <StopTrackingDialog eventId={eventId} soleTracker={trackerCount <= 1} open={stopOpen} onOpenChange={setStopOpen} onStopped={onStopped} onError={onError} />
  </div>;
}

/** Copies the link to this event's public preview. People without an account see a small preview there and are asked to sign up. */
export async function copyShareLink(eventId: string) {
  try {
    const response = await fetch('/api/events/' + encodeURIComponent(eventId) + '/share-ref', { signal: AbortSignal.timeout(15000) });
    if (!response.ok) return false;
    const payload = await response.json() as { ref?: unknown };
    const ref = typeof payload.ref === 'string' && /^[0-9a-f]{32}$/.test(payload.ref) ? payload.ref : null;
    await navigator.clipboard.writeText(window.location.origin + shareHref(eventId, ref));
    return true;
  } catch { return false; }
}

export function ShareButton({ eventId }: { eventId: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    if (!await copyShareLink(eventId)) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }
  return <Button variant="outline" onClick={() => void copy()}>{copied ? 'Link copied' : 'Share'}</Button>;
}
