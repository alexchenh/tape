import { useState, type MouseEvent, type KeyboardEvent } from 'react';

const stop = (event: MouseEvent | KeyboardEvent) => { event.stopPropagation(); };
/** The same for every address, so the dots do not give away its length. */
const HIDDEN = '•'.repeat(12);

/**
 * A user's address in the admin Users table and its dialogs, hidden until someone clicks it, so a shared screen does not show the
 * list. Everywhere else an address is plain text. Hidden, the page holds only dots, so there is nothing to read, select or copy.
 * Click or Enter or Space shows it, and again hides it. It starts hidden on
 * every load and nothing remembers the choice. The click stays here, so a row's own action does not run.
 */
export function Email({ value }: { value: string }) {
  const [shown, setShown] = useState(false);
  return <button type="button" aria-label={shown ? undefined : 'Email address, hidden. Press to show.'} className="group inline-block max-w-full cursor-pointer truncate rounded-sm text-left align-bottom outline-none focus-visible:ring-2 focus-visible:ring-ring"
    onClick={(event) => { stop(event); setShown(!shown); }} onKeyDown={stop}>
    {shown ? <>{value}<span className="sr-only">. Press to hide.</span></> : <span aria-hidden className="select-none tracking-widest text-muted-foreground group-hover:text-foreground">{HIDDEN}</span>}
  </button>;
}
