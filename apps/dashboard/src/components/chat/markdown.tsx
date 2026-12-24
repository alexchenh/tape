import ReactMarkdown from 'react-markdown';
import { TextLink } from '@/components/text-link';
import remarkGfm from 'remark-gfm';
import { CodeBlock, CodeBlockContent } from '@/components/ui/code-block';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { remarkEventLinks, type NamedEvent } from '@/lib/event-links';

/** The text of a fenced block: react-markdown hands `pre` a `code` element holding it. */
const fenced = (children: React.ReactNode) => String((children as React.ReactElement<{ children?: React.ReactNode }>).props.children ?? '').replace(/\n$/, '');

/**
 * Renders model text. It comes from a model that reads web pages, so it can never load anything: images are not drawn
 * (a remote image could carry data out in its address), raw HTML is not parsed, and a link only opens when someone clicks it.
 * A link to an event's page stays in the app, and any other opens in a new tab.
 */
export function Markdown({ text, events = [] }: { text: string; events?: NamedEvent[] }) {
  return <div data-quotable="" className="space-y-2 text-sm leading-relaxed [&_h1]:text-base [&_h1]:font-semibold [&_h2]:text-base [&_h2]:font-semibold [&_h3]:font-semibold [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_li]:ml-4 [&_ol]:list-decimal [&_ul]:list-disc">
    <ReactMarkdown remarkPlugins={[remarkGfm, [remarkEventLinks, events]]} components={{
      img: ({ alt }) => <span className="text-muted-foreground">{alt ? `[image: ${alt}]` : '[image]'}</span>,
      // An address is shown as text, never as a link, so a model cannot put words into a mail someone sends.
      a: ({ href, children }) => /^mailto:/i.test(href ?? '') ? <>{children}</> : <TextLink href={href} {...(!/^\/events\/[^/?#]+$/.test(href ?? '') && { target: '_blank', rel: 'noopener noreferrer nofollow' })} >{children}</TextLink>,
      // A narrow screen scrolls a table sideways. Only its last column, usually the words, wraps.
      table: ({ children }) => <Table className="tabular-nums">{children}</Table>,
      thead: ({ children }) => <TableHeader>{children}</TableHeader>,
      tbody: ({ children }) => <TableBody>{children}</TableBody>,
      tr: ({ children }) => <TableRow>{children}</TableRow>,
      th: ({ children, style }) => <TableHead style={style}>{children}</TableHead>,
      td: ({ children, style }) => <TableCell style={style} className="last:min-w-32 last:whitespace-normal">{children}</TableCell>,
      code: ({ children }) => <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">{children}</code>,
      pre: ({ children }) => <CodeBlock size="sm"><CodeBlockContent>{fenced(children)}</CodeBlockContent></CodeBlock>
    }}>{text}</ReactMarkdown>
  </div>;
}
