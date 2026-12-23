/**
 * What is typed and not yet safe on the server, kept per conversation so a reload or a closed tab does not lose it. `draft` is
 * what is in the box; `pending` is a message that was sent and not yet accepted.
 */
type Kind = 'draft' | 'pending';

const key = (kind: Kind, conversation: string) => `tape.chat.${kind}.${conversation}`;

export function readDraft(kind: Kind, conversation: string): string {
  try { return window.localStorage.getItem(key(kind, conversation)) ?? ''; } catch { return ''; }
}

export function writeDraft(kind: Kind, conversation: string, text: string) {
  try {
    if (text) window.localStorage.setItem(key(kind, conversation), text);
    else window.localStorage.removeItem(key(kind, conversation));
  } catch { /* storage is off, so the text lives only as long as the page */ }
}

/** A message still to be sent: what was typed, the pictures with it and any passage it answers. */
export type Outgoing = { text: string; images: string[]; quote?: string };
export type Queued = Outgoing & { id: string };

const queueKey = (conversation: string) => `tape.chat.queue.${conversation}`;

/** Messages waiting for the answer in progress to end. */
export function readQueue(conversation: string): Queued[] {
  try { return JSON.parse(window.localStorage.getItem(queueKey(conversation)) ?? '[]') as Queued[]; } catch { return []; }
}

export function writeQueue(conversation: string, queue: Queued[]) {
  try {
    if (queue.length) window.localStorage.setItem(queueKey(conversation), JSON.stringify(queue));
    else window.localStorage.removeItem(queueKey(conversation));
  } catch { /* storage is off or full, so the queue lives only as long as the page */ }
}

export function forgetDrafts(conversation: string) {
  writeQueue(conversation, []);
  writeDraft('draft', conversation, '');
  writeDraft('pending', conversation, '');
}
