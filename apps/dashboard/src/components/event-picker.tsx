import { useState, type ComponentProps, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle } from 'lucide-react';
import pluralize from 'pluralize';
import { trackEvent, type Person } from '@/components/people';
import { TextButton, TextLink } from '@/components/text-link';
import { Button } from '@/components/ui/button';
import { Questionnaire, QuestionnaireActions, QuestionnaireChoice, QuestionnaireChoiceDescription, QuestionnaireChoices, QuestionnaireDescription, QuestionnaireError, QuestionnaireItem, QuestionnaireSkip, QuestionnaireSubmit, QuestionnaireTitle } from '@/components/ui/questionnaire';
import { pickableEvents } from '@/lib/pick-events';
import { TRACK_EVENT_HREF } from '@/lib/router';

export type PickableEvent = { id: string; title: string; venue: string; startsAt: string; sellPriceCents: number | null; active: boolean; ended: boolean; tracking: boolean; trackerCount: number; trackers: Person[] };

const SHOWN = 6;
const list = new Intl.ListFormat('en', { type: 'conjunction' });

/** "Tracked by Sam R. and 2 others". People who hid their profile are counted, not named. */
function trackedBy({ trackers, trackerCount }: PickableEvent) {
  const names = trackers.slice(0, 2).map((person) => person.name);
  if (!names.length) return `${pluralize('person', trackerCount, true)} tracking`;
  const others = trackerCount - names.length;
  return 'Tracked by ' + list.format(others > 0 ? [...names, pluralize('other', others, true)] : names);
}

const day = (iso: string) => new Date(iso).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });

/** Pick several events others already track and start tracking them in one go. */
export function EventPicker({ events, onDone, progress, heading, skipLabel, onSearch, preview }: {
  events: PickableEvent[];
  onDone: () => void;
  /** The questionnaire's progress line, where there are other steps. */
  progress?: ReactNode;
  /** Makes the question's title the screen's heading. */
  heading?: Pick<ComponentProps<typeof QuestionnaireTitle>, 'render' | 'className'>;
  /** Offers to go on without picking. Without it, this has to be answered. */
  skipLabel?: string;
  /** Opens search where the picker is. Without it, the link goes to the Events page. */
  onSearch?: () => void;
  /** Goes on without tracking anything. */
  preview?: boolean;
}) {
  const queryClient = useQueryClient();
  const [picked, setPicked] = useState<string[]>([]);
  const [showAll, setShowAll] = useState(false);
  const options = pickableEvents(events);
  const track = useMutation({
    mutationFn: async (ids: string[]) => {
      const results = await Promise.allSettled(ids.map((id) => trackEvent(id)));
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['events'] }), queryClient.invalidateQueries({ queryKey: ['overview'] })]);
      const failed = ids.filter((_, index) => results[index].status === 'rejected');
      if (failed.length) {
        setPicked(failed);
        throw new Error(`Couldn’t track ${pluralize('event', failed.length, true)}. Try again.`);
      }
    },
    onSuccess: onDone
  });
  const shown = showAll ? options : options.slice(0, SHOWN);
  return <div className="flex flex-col gap-4">
    <Questionnaire onSubmit={(submit) => {
      submit.preventDefault();
      // Skipping leaves the answer out of the form, so there is nothing to track.
      const ids = new FormData(submit.currentTarget).getAll('events').map(String);
      if (ids.length && !preview) track.mutate(ids); else onDone();
    }}>
      {progress}
      <QuestionnaireItem name="events" multiple required={!skipLabel} aria-labelledby="pick-events-title">
        <QuestionnaireTitle id="pick-events-title" {...heading}>Pick events to track</QuestionnaireTitle>
        <QuestionnaireDescription>Other people on Tape already follow these, so their price history is ready now.</QuestionnaireDescription>
        <QuestionnaireChoices>
          {shown.map((event) => <QuestionnaireChoice key={event.id} value={event.id} checked={picked.includes(event.id)} onChange={(change) => { const on = change.target.checked; setPicked((current) => on ? [...current, event.id] : current.filter((id) => id !== event.id)); }}>
            <span className="flex justify-between gap-3">
              <span className="min-w-0 font-medium">{event.title}</span>
              {event.sellPriceCents !== null && <span className="shrink-0 font-medium tabular-nums">${(event.sellPriceCents / 100).toFixed(2)}</span>}
            </span>
            <QuestionnaireChoiceDescription className="flex justify-between gap-3">
              <span className="min-w-0">{event.venue} · {day(event.startsAt)}</span>
              {event.sellPriceCents !== null && <span className="shrink-0 text-xs">Best ask</span>}
            </QuestionnaireChoiceDescription>
            <QuestionnaireChoiceDescription className="text-xs">{trackedBy(event)}</QuestionnaireChoiceDescription>
          </QuestionnaireChoice>)}
        </QuestionnaireChoices>
        {options.length > shown.length && <Button type="button" variant="ghost" size="sm" className="self-center" onClick={() => { setShowAll(true); }}>Show {options.length - shown.length} more</Button>}
        <QuestionnaireError>{skipLabel ? 'Pick at least one event, or skip.' : 'Pick at least one event.'}</QuestionnaireError>
      </QuestionnaireItem>
      {track.isError && <p role="alert" className="text-sm text-destructive">{track.error.message}</p>}
      <QuestionnaireActions>
        {skipLabel && <QuestionnaireSkip variant="ghost" disabled={track.isPending}>{skipLabel}</QuestionnaireSkip>}
        <QuestionnaireSubmit disabled={track.isPending}>{track.isPending && <LoaderCircle className="animate-spin" data-icon="inline-start" />}{picked.length === 0 ? 'Track events' : `Track ${pluralize('event', picked.length, true)}`}</QuestionnaireSubmit>
      </QuestionnaireActions>
    </Questionnaire>
    <p className="text-center text-sm text-muted-foreground">Looking for another show? {onSearch ? <TextButton onClick={onSearch}>Search for it</TextButton> : <TextLink href={TRACK_EVENT_HREF}>Search for it</TextLink>}</p>
  </div>;
}
