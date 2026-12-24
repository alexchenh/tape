import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { EventPicker, type PickableEvent } from '@/components/event-picker';
import { TrackEventForm } from '@/components/track-event';
import { Button, buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Questionnaire, QuestionnaireActions, QuestionnaireChoice, QuestionnaireChoiceDescription, QuestionnaireChoices, QuestionnaireDescription, QuestionnaireItem, QuestionnaireProgress, QuestionnaireSubmit, QuestionnaireTitle } from '@/components/ui/questionnaire';
import { HEADING_CLASS, STEP_CLASS, stepLabel, WelcomeFrame } from '@/components/welcome-frame';
import { pickableEvents } from '@/lib/pick-events';
import { navigate, welcomeHref } from '@/lib/router';
import type { WelcomeStep } from '@/private-slots';

type Props = {
  step: 'events' | 'setup';
  events: PickableEvent[];
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  /** A build's own last step. Null while pending, and when there is none. */
  extra: { pending: boolean; step: WelcomeStep | null };
  /** An admin walking through it on their own account. Nothing is tracked, and their events are offered as to someone new. */
  preview?: boolean;
};

/** The questionnaire's progress, counted across the welcome: each screen is its own questionnaire, so the built-in count would read 1 of 1. */
function Progress({ step, steps }: { step: number; steps: number | null }) {
  return <QuestionnaireProgress className={STEP_CLASS} render={(props) => <div {...props} aria-valuenow={step} aria-valuemax={steps ?? step} aria-valuetext={stepLabel(step, steps)}>{stepLabel(step, steps)}</div>} />;
}

/** For a question's title that is also the screen's heading. */
// oxlint-disable-next-line react/forbid-elements -- a welcome screen, not a page
const heading = { render: <h1 />, className: HEADING_CLASS };

function Heading({ children }: { children: string }) {
  /* oxlint-disable-next-line react/forbid-elements -- a welcome screen, not a page */
  return <h1 className={HEADING_CLASS}>{children}</h1>;
}

/** The build's last step: its choices, each going somewhere. */
function LastStep({ step, steps, extra }: { step: number; steps: number | null; extra: WelcomeStep }) {
  const [value, setValue] = useState(extra.defaultValue);
  const chosen = extra.choices.find((choice) => choice.value === value) ?? extra.choices[0];
  return <Questionnaire onSubmit={(submit) => { submit.preventDefault(); navigate(chosen.href); }}>
    <Progress step={step} steps={steps} />
    <QuestionnaireItem name="welcome-next" required aria-labelledby="welcome-next-title">
      <QuestionnaireTitle id="welcome-next-title" {...heading}>{extra.title}</QuestionnaireTitle>
      <QuestionnaireDescription>{extra.description}</QuestionnaireDescription>
      {extra.details}
      <QuestionnaireChoices>
        {extra.choices.map((choice) => <QuestionnaireChoice key={choice.value} value={choice.value} checked={choice.value === value} onChange={() => { setValue(choice.value); }}>
          <span className="font-medium">{choice.label}</span>
          <QuestionnaireChoiceDescription>{choice.description}</QuestionnaireChoiceDescription>
        </QuestionnaireChoice>)}
      </QuestionnaireChoices>
    </QuestionnaireItem>
    <QuestionnaireActions>
      <QuestionnaireSubmit>{chosen.submit}</QuestionnaireSubmit>
    </QuestionnaireActions>
  </Questionnaire>;
}

/** What a new person sees after their name: events to track, then whatever a build adds. Each step can be skipped. */
export function Welcome({ step, events: all, loading, failed, onRetry, extra, preview }: Props) {
  const queryClient = useQueryClient();
  // Search opens in place, so looking for one show does not end the welcome.
  const [searching, setSearching] = useState(false);
  const steps = extra.pending ? null : extra.step ? 3 : 2;
  const next = extra.pending || extra.step ? welcomeHref('setup', preview) : '/';
  const events = preview ? all.map((event) => ({ ...event, tracking: false })) : all;

  if (step === 'setup') {
    return <WelcomeFrame preview={preview}>
      {extra.step ? <LastStep step={3} steps={steps} extra={extra.step} />
        : extra.pending ? <Skeleton className="h-64 w-full" aria-hidden />
        : <><Heading>You’re set</Heading><p className="text-sm text-muted-foreground">Your events are on the Overview.</p><a href="/" className={buttonVariants()}>Open Overview</a></>}
    </WelcomeFrame>;
  }

  const offered = pickableEvents(events).length;
  const tracking = events.some((event) => event.tracking);
  const skipLabel = tracking ? 'Continue' : 'Skip for now';
  const skip = <Button variant="ghost" onClick={() => { navigate(next); }}>{skipLabel}</Button>;
  const search = () => { setSearching(true); };
  const found = () => {
    void queryClient.invalidateQueries({ queryKey: ['events'] });
    void queryClient.invalidateQueries({ queryKey: ['overview'] });
    setSearching(false);
  };
  const count = <p className={STEP_CLASS}>{stepLabel(2, steps)}</p>;
  return <WelcomeFrame preview={preview}>
    {searching && <><Heading>Pick events to track</Heading><TrackEventForm onTracked={found} onOpenEvent={() => { setSearching(false); }} onCancel={() => { setSearching(false); }} cancelLabel="Back" /></>}
    {/* Hidden, not removed, while searching: what was ticked stays ticked. A search box cannot sit inside the questionnaire, which is itself a form. */}
    <div hidden={searching} className="flex flex-col gap-4">
      {offered && !loading && !failed
        ? <EventPicker events={events} preview={preview} onDone={() => { navigate(next); }} progress={<Progress step={2} steps={steps} />} heading={heading} skipLabel={skipLabel} onSearch={search} />
        : <>
          {count}
          <Heading>Pick events to track</Heading>
          {loading ? <div className="flex flex-col gap-2" aria-hidden>{[0, 1, 2].map((row) => <Skeleton key={row} className="h-20 w-full" />)}</div>
            : failed ? <div className="flex flex-col gap-2"><p role="alert" className="text-sm text-destructive">Couldn’t load events.</p><Button onClick={onRetry}>Try again</Button>{skip}</div>
            : <div className="flex flex-col gap-2"><p className="text-sm text-muted-foreground">{tracking ? 'You’re tracking every event others follow.' : 'Nobody else is tracking a live event right now.'}</p><Button onClick={search}>Search for an event</Button>{skip}</div>}
        </>}
    </div>
  </WelcomeFrame>;
}
