/** Offered when a person has none of their own to show. */
const GENERAL = ['What are my tracked events priced at?', 'Chart one event’s price history', 'Which event has the widest spread?'];

/** The three an empty chat shows: the person's own first, made up with general ones. Always three, whatever the server sends. */
export const shownPrompts = (own: string[] | null | undefined) => [...new Set([...own ?? [], ...GENERAL])].slice(0, 3);
