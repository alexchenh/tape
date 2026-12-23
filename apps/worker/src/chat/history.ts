import type { UIMessage } from 'ai';
import type { Action, StoredMessage } from './store.ts';

/** Older messages stay on screen but are no longer sent to the model. */
const HISTORY_MESSAGES = 30;
/** Pictures cost tokens on every turn, so only the newest ones are sent again. */
const PICTURE_MESSAGES = 2;

/** Kept on an answer the owner stopped. */
export const STOPPED_PART = { type: 'data-stopped', data: {} };
/** Without this the model sees a request nobody answered, and carries it out on the next turn. */
const STOPPED_NOTE = '[The owner stopped this answer. Do not carry on with that request unless they ask again.]';

type Part = { type: string; text?: string; output?: { actionId?: string }; state?: string };

/** A tool part that proposed something is rewritten to what became of it, so the model knows next turn. */
export function withOutcomes(parts: unknown[], actions: Map<string, Action>): unknown[] {
  return parts.map((part) => {
    const output = (part as Part).output;
    const action = output?.actionId ? actions.get(output.actionId) : undefined;
    if (!action || action.state === 'pending') return part;
    return { ...part as object, output: { actionId: action.id, status: action.state, result: action.result } };
  });
}

/** Whether a message says anything. */
const says = (parts: Part[]) => parts.some((part) => (part.type === 'text' && !!part.text) || part.type === 'file' || part.type.startsWith('tool-') || part.type === 'dynamic-tool');

/** What the model is sent of a conversation: the newest messages, without its earlier thinking. */
export function modelHistory(messages: StoredMessage[], actions: Map<string, Action>, vision: boolean): UIMessage[] {
  const recent = messages.slice(-HISTORY_MESSAGES);
  const pictured = new Set(vision ? recent.filter((message) => (message.parts as Part[]).some((part) => part.type === 'file')).slice(-PICTURE_MESSAGES).map((message) => message.id) : []);
  const history = recent.flatMap((message) => {
    const parts = (withOutcomes(message.parts, actions) as Part[]).flatMap((part) => {
      if (part.type === 'reasoning') return [];
      if (part.type === STOPPED_PART.type) return [{ type: 'text', text: STOPPED_NOTE }];
      if (part.type === 'file' && !pictured.has(message.id)) return [{ type: 'text', text: '[A picture that is no longer attached.]' }];
      return [part];
    });
    return says(parts) ? [{ id: message.id, role: message.role, parts } as UIMessage] : [];
  });
  return history.slice(history.findIndex((message) => message.role === 'user'));
}
