import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { CodeBlock, CodeBlockContent } from '@/components/ui/code-block';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Children, cloneElement, isValidElement, type ReactNode } from 'react';
import { Email, EmailsIn } from '@/components/email';
import { EMAIL_ELEMENT, maskEmails, remarkEmails } from '@/lib/email';
import { remarkEventLinks, type NamedEvent } from '@/lib/event-links';

/** The text of a fenced block: react-markdown hands `pre` a `code` element holding it. */
const fenced = (children: React.ReactNode) => String((children as React.ReactElement<{ children?: React.ReactNode }>).props.children ?? '').replace(/\n$/, '');

/** react-markdown's `components` types only the standard elements, and `remarkEmails` adds one. */
const emailElement = { [EMAIL_ELEMENT]: ({ children }: { children?: React.ReactNode }) => <Email value={String(children)} /> } as Components;

const plainText = (node: ReactNode): string => Children.toArray(node).map((child) => typeof child === 'string' || typeof child === 'number' ? String(child) : isValidElement<{ children?: ReactNode }>(child) ? plainText(child.props.children) : '').join('');

/** The same children with every address in their text hidden for good, as a link cannot hold a button: pressing it would open the link too. */
const lockEmails = (node: ReactNode): ReactNode => Children.map(node, (child) => typeof child === 'string' ? <EmailsIn text={child} locked /> : isValidElement<{ children?: ReactNode }>(child) && child.props.children !== undefined ? cloneElement(child, undefined, lockEmails(child.props.children)) : child);

/** A link made from an address (`mailto:`, or one the text autolinked) is not a link: its label is shown, with any address in it hidden until clicked. The address behind a label such as "Email Bob" is never shown. */
const mailLabel = (children: ReactNode) => <span className="underline underline-offset-3"><EmailsIn text={plainText(children)} /></span>;

/**
 * Renders model text. It comes from a model that reads web pages, so it can never load anything: images are not drawn
 * (a remote image could carry data out in its address), raw HTML is not parsed, and a link only opens when someone clicks it.
 * A link to an event's page stays in the app, and any other opens in a new tab.
 */
export function Markdown({ text, events = [] }: { text: string; events?: NamedEvent[] }) {
  return <div data-quotable="" className="space-y-2 text-sm leading-relaxed [&_h1]:text-base [&_h1]:font-semibold [&_h2]:text-base [&_h2]:font-semibold [&_h3]:font-semibold [&_li]:ml-4 [&_ol]:list-decimal [&_ul]:list-disc">
    <ReactMarkdown remarkPlugins={[remarkGfm, remarkEmails, [remarkEventLinks, events]]} components={{ ...emailElement,
      img: ({ alt }) => <span className="text-muted-foreground">{alt ? `[image: ${alt}]` : '[image]'}</span>,
      a: ({ href, children }) => /^mailto:/i.test(href ?? '') ? mailLabel(children) : <a href={href} {...(!/^\/events\/[^/?#]+$/.test(href ?? '') && { target: '_blank', rel: 'noopener noreferrer nofollow' })} className="underline underline-offset-3">{lockEmails(children)}</a>,
      // A narrow screen scrolls a table sideways. Only its last column, usually the words, wraps.
      table: ({ children }) => <Table className="tabular-nums">{children}</Table>,
      thead: ({ children }) => <TableHeader>{children}</TableHeader>,
      tbody: ({ children }) => <TableBody>{children}</TableBody>,
      tr: ({ children }) => <TableRow>{children}</TableRow>,
      th: ({ children, style }) => <TableHead style={style}>{children}</TableHead>,
      td: ({ children, style }) => <TableCell style={style} className="last:min-w-32 last:whitespace-normal">{children}</TableCell>,
      code: ({ children }) => <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">{typeof children === 'string' ? maskEmails(children) : children}</code>,
      pre: ({ children }) => <CodeBlock size="sm"><CodeBlockContent>{maskEmails(fenced(children))}</CodeBlockContent></CodeBlock>
    }}>{text}</ReactMarkdown>
  </div>;
}
