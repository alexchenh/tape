/** Where an email address in free text starts and ends. Plain on purpose: it only has to find what is shown, not validate it. */
const ADDRESS = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;

/** The text with every address cut out, each part marked. */
export function splitEmails(text: string): Array<{ text: string; address: boolean }> {
  const parts: Array<{ text: string; address: boolean }> = [];
  let from = 0;
  for (const match of text.matchAll(ADDRESS)) {
    if (match.index > from) parts.push({ text: text.slice(from, match.index), address: false });
    parts.push({ text: match[0], address: true });
    from = match.index + match[0].length;
  }
  if (from < text.length) parts.push({ text: text.slice(from), address: false });
  return parts;
}

/** What stands in for an address while it is hidden: one dot per character, so the real letters never reach the page. */
export const maskEmail = (email: string) => '•'.repeat(email.length);

/** The text with every address masked. For places that cannot hold a button, such as a code block. */
export const maskEmails = (text: string) => splitEmails(text).map((part) => part.address ? maskEmail(part.text) : part.text).join('');

type Node = { type: string; value?: string; children?: Node[]; data?: { hName: string } };

/** The element name `remarkEmails` gives an address, for `react-markdown`'s `components`. */
export const EMAIL_ELEMENT = 'tape-email';

/** A remark plugin: an address in the text becomes an `EMAIL_ELEMENT`, so it is drawn hidden. Code and links are left to their renderers. */
export function remarkEmails() {
  return (tree: Node) => {
    const walk = (node: Node) => {
      // A link is drawn by the `a` renderer, which decides what its label shows.
      if (!node.children || node.type === 'link') return;
      node.children = node.children.flatMap((child): Node[] => {
        if (child.type !== 'text') { walk(child); return [child]; }
        return splitEmails(child.value ?? '').map((part) => part.address ? { type: 'emailMention', data: { hName: EMAIL_ELEMENT }, children: [{ type: 'text', value: part.text }] } : { type: 'text', value: part.text });
      });
    };
    walk(tree);
  };
}
