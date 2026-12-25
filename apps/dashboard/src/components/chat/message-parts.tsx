import type { UIMessage } from 'ai';
import { BookOpen, ChartLine, Globe, Rows3, Search, Server, Wrench } from 'lucide-react';
import { toast } from 'sonner';
import { ActionCard, PreviewCard } from '@/components/chat/action-card';
import { ChatAlerts, type ChatAlert } from '@/components/chat/alerts-card';
import { ChatDataChart, ChatOrderBook, ChatPriceChart, type DataChartData, type OrderBookData, type PriceChartData } from '@/components/chat/charts';
import { Markdown } from '@/components/chat/markdown';
import type { NamedEvent } from '@/lib/event-links';
import { Pictures } from '@/components/chat/pictures';
import { TapeCassette } from '@/components/tape-cassette';
import { toolName } from '@/components/chat/tool-names';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Bubble, BubbleContent } from '@/components/ui/bubble';
import { CodeBlock, CodeBlockContent, CodeBlockHeader, CodeBlockTitle } from '@/components/ui/code-block';
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '@/components/ui/item';
import { Marker, MarkerContent } from '@/components/ui/marker';
import { Trace, TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceIcon, TraceLine, TraceTitle } from '@/components/ui/trace';
import type { ChatAction, ProposalPreview } from '@/lib/chat';
import { splitQuote } from '@/lib/chat-quote';
import { cn } from '@/lib/utils';
import { ChatExtraResults } from '@/private-slots';

type ToolPart = { type: string; toolName?: string; state: string; input?: unknown; output?: unknown; errorText?: string };
type Output = {
  error?: string; message?: string; actionId?: string; status?: string; preview?: ProposalPreview;
  unattended?: boolean; result?: unknown;
  chart?: PriceChartData | DataChartData;
  book?: OrderBookData;
  alerts?: ChatAlert[];
  results?: Array<{ title: string; url: string; published: string | null }>; asOf?: string | null;
  card?: ProposalPreview;
};

export const textOf = (message: UIMessage) => message.parts.map((part) => part.type === 'text' ? part.text : '').join('');
/** Only pictures held in the message itself: an address elsewhere is never fetched. */
export const picturesOf = (message: UIMessage) => message.parts.flatMap((part) => part.type === 'file' && part.url.startsWith('data:image/') ? [part.url] : []);
export const copyText = (text: string) => { void navigator.clipboard.writeText(text).then(() => toast.success('Copied.'), () => toast.error('Couldn’t copy.')); };

const isTool = (part: { type: string }) => part.type.startsWith('tool-') || part.type === 'dynamic-tool';
const nameOf = (part: ToolPart) => part.toolName ?? part.type.slice(5);

/** A call that only asked for a change, or was turned down, must not read as if it had happened. */
function toolTitle(part: ToolPart) {
  const name = nameOf(part), output = part.output as Output | undefined;
  if (output?.actionId) return (!output.unattended ? 'Asked you to: ' : output.status === 'ran' ? 'Ran: ' : 'Tried: ') + (output.preview?.title ?? toolName(name)).toLowerCase();
  if (output?.status === 'refused') return 'Refused: ' + toolName(name).toLowerCase();
  const query = (part.input as { query?: string } | undefined)?.query;
  if (name === 'research') return query ? `Researched “${query}”` : 'Researched the web';
  return toolName(name);
}

const day = (value: string) => new Date(value).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

const toolIcon = (name: string) => name.startsWith('mcp__') ? <Server /> : name === 'research' ? <Globe /> : name.includes('chart') ? <ChartLine /> : name === 'show_order_book' ? <Rows3 /> : name === 'load_skill' ? <BookOpen /> : name.startsWith('list') || name.startsWith('get') ? <Search /> : <Wrench />;

const pretty = (value: unknown) => {
  const text = JSON.stringify(value, null, 2) ?? '';
  return text.length > 4000 ? text.slice(0, 4000) + '\n…' : text;
};

type Thought = { type: 'reasoning'; text: string; state?: string };

/** The model's thinking before it answered. Plain text: it is a draft, not the answer. */
function ThoughtLine({ part, live }: { part: Thought; live: boolean }) {
  // A stopped answer leaves its last part marked as still arriving.
  const running = live && part.state === 'streaming';
  return <TraceCollapsible>
    <TraceCollapsibleTrigger>
      <TraceLine status={running ? 'running' : undefined}>
        <TraceIcon><TapeCassette playing={running} /></TraceIcon>
        <TraceTitle>{running ? 'Thinking' : 'Thought'}</TraceTitle>
      </TraceLine>
    </TraceCollapsibleTrigger>
    <TraceCollapsibleContent><p className="max-h-64 overflow-y-auto text-xs whitespace-pre-wrap text-muted-foreground">{part.text.trim()}</p></TraceCollapsibleContent>
  </TraceCollapsible>;
}

/** One line in the trace. Opening it shows exactly what was sent and what came back. */
function ToolLine({ part, live }: { part: ToolPart; live: boolean }) {
  const name = nameOf(part);
  const running = part.state === 'input-streaming' || part.state === 'input-available';
  // A call with no result and nothing still arriving was cut short.
  const failed = part.state === 'output-error' || !!(part.output as Output | undefined)?.error || (running && !live);
  return <TraceCollapsible>
    <TraceCollapsibleTrigger>
      <TraceLine status={failed ? 'error' : running ? 'running' : undefined}>
        <TraceIcon>{toolIcon(name)}</TraceIcon>
        <TraceTitle>{toolTitle(part)}</TraceTitle>
      </TraceLine>
    </TraceCollapsibleTrigger>
    <TraceCollapsibleContent className="space-y-2">
      <CodeBlock size="sm">
        <CodeBlockHeader><CodeBlockTitle>Sent</CodeBlockTitle></CodeBlockHeader>
        <CodeBlockContent wrap className="max-h-48">{pretty(part.input)}</CodeBlockContent>
      </CodeBlock>
      {!running && <CodeBlock size="sm">
        <CodeBlockHeader><CodeBlockTitle>Returned</CodeBlockTitle></CodeBlockHeader>
        <CodeBlockContent wrap className="max-h-64">{part.errorText ?? pretty(part.output)}</CodeBlockContent>
      </CodeBlock>}
    </TraceCollapsibleContent>
  </TraceCollapsible>;
}

const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };

/** Links are shown, never fetched: no favicons or previews, which would tell a site someone is looking. */
function Sources({ output }: { output: Output }) {
  if (!output.results?.length) return null;
  return <div className="space-y-2">
    <Marker><MarkerContent>{output.asOf ? `Sources as of ${day(output.asOf)}` : 'Sources'}</MarkerContent></Marker>
    <ItemGroup className="gap-2">
      {output.results.map((source) => <Item key={source.url} variant="outline" size="sm" render={<a href={source.url} target="_blank" rel="noopener noreferrer nofollow" />}>
        <ItemContent>
          <ItemTitle className="line-clamp-2 sm:line-clamp-1">{source.title}</ItemTitle>
          <ItemDescription>{host(source.url)}{source.published ? ` · ${day(source.published)}` : ''}</ItemDescription>
        </ItemContent>
      </Item>)}
    </ItemGroup>
  </div>;
}

/** What a tool's result draws under the trace, if anything. */
function ToolResult({ part, proposed }: { part: ToolPart; proposed: boolean }) {
  if (part.state !== 'output-available') return null;
  const output = part.output as Output | undefined;
  if (!output) return null;
  if (output.status === 'refused') return <Alert className="max-w-md"><AlertTitle>{toolName(nameOf(part))} was refused</AlertTitle><AlertDescription>{output.message}</AlertDescription></Alert>;
  if (output.chart) return output.chart.kind === 'price' ? <ChatPriceChart chart={output.chart} /> : <ChatDataChart chart={output.chart} />;
  if (output.book) return <ChatOrderBook book={output.book} />;
  if (nameOf(part) === 'research') return <Sources output={output} />;
  // Once there is a card with a button, a preview of the same thing would only be a second copy.
  if (output.card && !proposed) return <PreviewCard preview={output.card} />;
  return null;
}

/**
 * Cards for what a run of calls read. A message that asks for a change shows only that change's card, so what it read
 * on the way there is not drawn.
 */
function ReadResults({ tools, events }: { tools: ToolPart[]; events: NamedEvent[] }) {
  const results = tools.flatMap((part) => part.state === 'output-available' && part.output ? [{ name: nameOf(part), input: part.input, output: part.output }] : []);
  return <>
    {results.map((result, index) => {
      const alerts = result.name === 'list_alerts' ? (result.output as Output).alerts : undefined;
      return alerts ? <ChatAlerts key={index} alerts={alerts} eventId={(result.input as { eventId?: string } | undefined)?.eventId} events={events} /> : null;
    })}
    <ChatExtraResults results={results} />
  </>;
}

/** The card for each change a message asked for. */
function Proposals({ parts, actions }: { parts: UIMessage['parts']; actions: Map<string, ChatAction> }) {
  return parts.filter(isTool).map((part) => {
    const output = (part as ToolPart).output as Output | undefined;
    if (!output?.actionId) return null;
    const preview = output.preview ?? actions.get(output.actionId)?.preview;
    // What ran without a click says how it went before the conversation is read back, so it never shows buttons.
    const ran: ChatAction | undefined = output.unattended && preview ? { id: output.actionId, tool: nameOf(part as ToolPart), preview, state: output.status === 'ran' ? 'done' : 'failed', result: output.result, expiresAt: '' } : undefined;
    const action = actions.get(output.actionId) ?? ran;
    return preview ? <ActionCard key={output.actionId} id={output.actionId} action={action} preview={preview} unattended={output.unattended} /> : null;
  });
}

/**
 * A message's parts in order, with thinking and tool calls that follow each other gathered into one trace.
 * Cards to confirm come last: the reply says a change is waiting, and the card under it says where it stands now.
 */
export function MessageParts({ message, actions, live, events }: { message: UIMessage; actions: Map<string, ChatAction>;
  /** The events the conversation's results name, to link where the answer mentions them. */
  events: NamedEvent[];
  /** This answer is still arriving. */
  live: boolean }) {
  if (message.role === 'user') {
    const pictures = picturesOf(message), { quote, text } = splitQuote(textOf(message));
    return <>
      {pictures.length > 0 && <Pictures urls={pictures} className="justify-end" />}
      {(quote || text) && <Bubble variant="muted" align="end"><BubbleContent className="whitespace-pre-wrap" data-quotable="">
        {quote && <blockquote className={cn('line-clamp-3 border-l-2 border-foreground/20 pl-2 text-muted-foreground', text && 'mb-1')}>{quote.replace(/\n{2,}/g, '\n')}</blockquote>}
        {text}
      </BubbleContent></Bubble>}
    </>;
  }
  const blocks: Array<{ text: string } | { steps: Array<ToolPart | Thought> }> = [];
  for (const part of message.parts) {
    if (part.type === 'text' && part.text.trim()) blocks.push({ text: part.text });
    else if (isTool(part) || (part.type === 'reasoning' && part.text.trim())) {
      const last = blocks[blocks.length - 1];
      if (last && 'steps' in last) last.steps.push(part as ToolPart | Thought); else blocks.push({ steps: [part as ToolPart | Thought] });
    }
  }
  const proposed = message.parts.some((part) => isTool(part) && !!((part as ToolPart).output as Output | undefined)?.actionId);
  return <>
    {blocks.map((block, index) => {
      if ('text' in block) return <Markdown key={index} text={block.text} events={events} />;
      const tools = block.steps.filter(isTool) as ToolPart[];
      return <div key={index} className="space-y-3">
        <Trace>{block.steps.map((part, position) => isTool(part) ? <ToolLine key={position} part={part as ToolPart} live={live} /> : <ThoughtLine key={position} part={part as Thought} live={live} />)}</Trace>
        {tools.map((part, position) => <ToolResult key={position} part={part} proposed={proposed} />)}
        {!proposed && <ReadResults tools={tools} events={events} />}
      </div>;
    })}
    <Proposals parts={message.parts} actions={actions} />
  </>;
}
