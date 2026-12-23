import { useState, type MouseEvent, type KeyboardEvent } from 'react';
import { splitEmails, maskEmail } from '@/lib/email';
import { cn } from '@/lib/utils';

const HIDDEN = 'select-none blur-[5px]';
const stop = (event: MouseEvent | KeyboardEvent) => { event.stopPropagation(); };

/**
 * An email address, hidden until someone clicks it, so a shared screen does not show it. Every address the dashboard prints goes
 * through this (a test fails on one that does not). Hidden, the page holds only dots, blurred, so it is unreadable however far a
 * row truncates it and there is nothing to select or copy. Click or Enter or Space shows it, and again hides it. It starts hidden on
 * every load and nothing remembers the choice. Hover and selection do not show it. The click stays here, so a row's own action does not run.
 * `locked` is for a place inside another button or link, where this cannot be a button: it stays hidden.
 */
export function Email({ value, locked = false, className }: { value: string; locked?: boolean; className?: string }) {
  const [shown, setShown] = useState(false);
  if (locked) return <span role="img" aria-label="Email address, hidden" className={cn('inline-block max-w-full truncate align-bottom', HIDDEN, className)}>{maskEmail(value)}</span>;
  return <button type="button" aria-label={shown ? undefined : 'Email address, hidden. Press to show.'} className={cn('inline-block max-w-full cursor-pointer truncate rounded-sm text-left align-bottom outline-none focus-visible:ring-2 focus-visible:ring-ring', className)}
    onClick={(event) => { stop(event); setShown(!shown); }} onKeyDown={stop}>
    {shown ? <>{value}<span className="sr-only">. Press to hide.</span></> : <span aria-hidden className={HIDDEN}>{maskEmail(value)}</span>}
  </button>;
}

/** Text that may hold addresses: the text itself, each address hidden. */
export function EmailsIn({ text, locked = false }: { text: string; locked?: boolean }) {
  return <>{splitEmails(text).map((part, index) => part.address ? <Email key={index} value={part.text} locked={locked} /> : part.text)}</>;
}
