import { eventHref } from './router.ts';

/** Links the events an answer names to their pages. What is linked comes from tool results, never from the model's own addresses. */

export type NamedEvent = { title: string; href: string };

/** Some titles carry characters nobody can see, which a model leaves out when it writes the name. */
const plain = (text: string) => text.replace(/[\u200B\u2060\uFEFF]/g, '');

/** The events on Tape that a conversation's tool results name. A title that two events share is left out, as it could be either. */
export function namedEvents(parts: unknown[]): NamedEvent[] {
  const found = new Map<string, Set<string>>();
  const visit = (value: unknown, depth: number) => {
    if (!value || typeof value !== 'object' || depth > 6) return;
    if (Array.isArray(value)) { value.forEach((item) => visit(item, depth + 1)); return; }
    const item = value as Record<string, unknown>;
    // An event has a start time or is a price chart. Other things with a title, such as a card or a notification, are not events.
    const isEvent = typeof item.startsAt === 'string' || item.kind === 'price';
    const named = typeof item.eventTitle === 'string' ? item.eventTitle : isEvent ? item.title : null;
    const title = typeof named === 'string' ? plain(named).trim() : null;
    const id = typeof item.eventId === 'string' ? item.eventId : isEvent && item.eventId === undefined ? item.id : null;
    if (title && title.length >= 3 && typeof id === 'string' && id) found.set(title, (found.get(title) ?? new Set()).add(id));
    Object.values(item).forEach((child) => visit(child, depth + 1));
  };
  for (const part of parts) visit((part as { output?: unknown } | null)?.output, 0);
  // Longest first, so a name inside a longer one does not take its place.
  return [...found].flatMap(([title, ids]) => ids.size === 1 ? [{ title, href: eventHref([...ids][0]) }] : []).sort((left, right) => right.title.length - left.title.length);
}

type Node = { type: string; value?: string; url?: string; children?: Node[] };

const wholeWords = (title: string) => new RegExp(`(?<![\\p{L}\\p{N}])${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u');

/** A remark plugin: the first mention of each event becomes a link. Text already in a link or in code is left alone. */
export function remarkEventLinks(events: NamedEvent[]) {
  return (tree: Node) => {
    const left = events.map((event) => ({ ...event, pattern: wholeWords(event.title) }));
    const split = (text: string): Node[] => {
      for (let index = 0; index < left.length; index++) {
        const match = left[index].pattern.exec(text);
        if (!match) continue;
        const [event] = left.splice(index, 1);
        return [...split(text.slice(0, match.index)), { type: 'link', url: event.href, children: [{ type: 'text', value: match[0] }] }, ...split(text.slice(match.index + match[0].length))];
      }
      return text ? [{ type: 'text', value: text }] : [];
    };
    const walk = (node: Node) => {
      if (!node.children || node.type === 'link') return;
      node.children = node.children.flatMap((child) => { if (child.type === 'text') return split(plain(child.value ?? '')); walk(child); return [child]; });
    };
    walk(tree);
  };
}
