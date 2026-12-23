/**
 * A message can answer a passage picked out of the conversation. The passage travels as a Markdown quote above the words,
 * so drafts, the queue, asking again and the server need nothing of their own for it.
 */
export const QUOTE_CHARS = 2000;

export function withQuote(quote: string | undefined, text: string): string {
  if (!quote) return text;
  const block = quote.split('\n').map((line) => line ? '> ' + line : '>').join('\n');
  return text ? block + '\n\n' + text : block;
}

export function splitQuote(message: string): { quote?: string; text: string } {
  const lines = message.split('\n');
  let end = 0;
  while (end < lines.length && (lines[end] === '>' || lines[end].startsWith('> '))) end += 1;
  if (!end) return { text: message };
  return { quote: lines.slice(0, end).map((line) => line.slice(2)).join('\n'), text: lines.slice(lines[end] === '' ? end + 1 : end).join('\n') };
}

/** Each passage added sits under the ones before it. */
export function addToQuote(current: string | undefined, picked: string): string {
  const all = [current, picked.trim()].filter(Boolean).join('\n\n');
  return all.length > QUOTE_CHARS ? all.slice(0, QUOTE_CHARS - 1) + '…' : all;
}
