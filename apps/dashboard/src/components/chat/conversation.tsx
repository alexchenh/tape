import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport, type FileUIPart, type UIMessage } from 'ai';
import { Copy } from 'lucide-react';
import { toast } from 'sonner';
import { Composer, type Choices } from '@/components/chat/composer';
import { copyText, MessageParts, picturesOf, textOf } from '@/components/chat/message-parts';
import { QueuedMessages } from '@/components/chat/queued-messages';
import { QuoteSelection } from '@/components/chat/quote-selection';
import { TapeCassette } from '@/components/tape-cassette';
import { RunDetails } from '@/components/chat/run-details';
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ChatEmpty } from '@/components/chat/chat-frame';
import { EmptyContent } from '@/components/ui/empty';
import { Marker, MarkerContent, MarkerIcon } from '@/components/ui/marker';
import { Message, MessageContent, MessageFooter } from '@/components/ui/message';
import { MessageScroller, MessageScrollerButton, MessageScrollerContent, MessageScrollerItem, MessageScrollerProvider, MessageScrollerViewport } from '@/components/ui/message-scroller';
import { getJson } from '@/lib/api';
import { CHAT_COLUMN, chatError, conversationQueryKey, sendJson, type ChatOptions, type ConversationDetail } from '@/lib/chat';
import { addToQuote, splitQuote, withQuote } from '@/lib/chat-quote';
import { readDraft, readQueue, writeDraft, writeQueue, type Outgoing, type Queued } from '@/lib/chat-drafts';
import { shownPrompts } from '@/lib/chat-prompts';
import { RESUME_MS } from '@/lib/chat-resume';
import { runningTool, serverAhead, unanswered } from '@/lib/chat-recovery';
import { namedEvents } from '@/lib/event-links';
import { useExternalEffect } from '@/lib/effects';
import { cn } from '@/lib/utils';
import { FullAccessBanner, OutsideContentBanner } from '@/components/chat/full-access-banner';


/** The code of a message the route turned away. The transport hands over its JSON body as the error's text. */
function refusalCode(error: Error) {
  try { return (JSON.parse(error.message) as { error?: string }).error ?? null; } catch { return null; }
}

const POLL_MS = 2_000, LATE_POLL_MS = 15_000;

const outgoing = (message: UIMessage): Outgoing => ({ ...splitQuote(textOf(message)), images: picturesOf(message) });
const filePart = (url: string): FileUIPart => ({ type: 'file', mediaType: url.slice(5, url.indexOf(';')), url });
const isEmpty = (message: Outgoing) => !message.text && !message.images.length && !message.quote;

/** Whether the answer being streamed already shows that something is happening: words arriving, or a tool's line shimmering. */
function visiblyWorking(message: UIMessage | undefined) {
  if (message?.role !== 'assistant') return false;
  const last = message.parts.filter((part) => part.type !== 'step-start').at(-1) as { type: string; state?: string } | undefined;
  return !!last && (last.type === 'text' || last.type === 'reasoning' ? last.state === 'streaming' : last.state === 'input-streaming' || last.state === 'input-available');
}

/** The send in progress: whether the server took it, and which draft the box belongs to. Handlers read it, rendering never does. */
function sendTracker(startKey: string) {
  let key = startKey, taken = true, flying = false, before: UIMessage[] | null = null;
  let waiting: Array<() => void> = [];
  const settle = () => { waiting.forEach((resolve) => resolve()); waiting = []; };
  return {
    draftKey: () => key, moveDraft: (next: string) => { key = next; },
    accepted: () => taken, flying: () => flying,
    /** For a message that replaces others: what the conversation held before, so a refusal can put it back. */
    begin: (replaced: UIMessage[] | null) => { taken = false; flying = true; before = replaced; },
    accept: () => { taken = true; settle(); },
    end: () => { flying = false; settle(); },
    replaced: () => before,
    /** Resolves once the server has the message in hand, so that Stop reaches the answer it is writing. */
    whenTaken: () => !flying || taken ? Promise.resolve() : new Promise<void>((resolve) => { waiting.push(resolve); })
  };
}

/** One conversation. `saved` holds what the server already has; a new conversation starts without it. */
export function Conversation({ id, saved, options, choices, onChoices, onStarted, onRefused }: {
  id: string; saved: ConversationDetail | null; options: ChatOptions; choices: Choices; onChoices: (next: Choices) => void; onStarted: () => void;
  /** The first message of a new conversation was turned away, so there is nothing at its address. */
  onRefused: () => void;
}) {
  const client = useQueryClient();
  const [answered, setAnswered] = useState(!!saved);
  // Until a new conversation has sent something, its draft belongs to "a new chat", whatever id this page load gave it.
  const [sending] = useState(() => sendTracker(saved ? id : 'new'));
  // What is in the box. A ref follows it, because the chat client's callbacks outlive the render that made them.
  const [box, setBoxState] = useState<Outgoing>(() => {
    const words = () => {
      const typed = readDraft('draft', id);
      if (typed) return typed;
      // Sent from a page that closed before the server answered: back in the box, unless the server did get it.
      const pending = readDraft('pending', id);
      const lastAsked = saved?.messages.filter((message) => message.role === 'user').at(-1) as UIMessage | undefined;
      if (pending && !(lastAsked && textOf(lastAsked) === pending)) return pending;
      return saved ? '' : readDraft('draft', 'new');
    };
    return { ...splitQuote(words()), images: [] };
  });
  const boxRef = useRef(box);
  const setBox = (next: Outgoing) => { boxRef.current = next; setBoxState(next); };
  const fill = (next: Outgoing) => { setBox(next); writeDraft('draft', sending.draftKey(), withQuote(next.quote, next.text)); };
  const composer = useRef<HTMLFormElement>(null);

  const [queue, setQueue] = useState<Queued[]>(() => readQueue(id));
  const updateQueue = (change: (current: Queued[]) => Queued[]) => setQueue((current) => { const next = change(current); writeQueue(id, next); return next; });
  // A queue found on opening waits to be resumed: nothing is sent just because a page was opened.
  const [paused, setPaused] = useState(() => readQueue(id).length > 0);
  const [stopping, setStopping] = useState(false);
  // The queued message that goes as soon as the tool that is running returns.
  const [steering, setSteering] = useState<string | null>(null);
  const [unsent, setUnsent] = useState(false);
  // The server's messages this page shows as they are, or null once it has sent something and has its own.
  const [taken, setTaken] = useState(saved?.messages ?? null);
  // Actions and traces are the server's, read back after each answer, and every few seconds while one is owed.
  const detail = useQuery({
    queryKey: conversationQueryKey(id), queryFn: () => getJson<ConversationDetail>('/api/chat/conversations/' + id), enabled: answered, ...(saved && { initialData: saved }),
    // The page reads a conversation as it opens it, so this one only reads when told to. It is kept as long as Chat goes back to it.
    staleTime: Infinity, gcTime: RESUME_MS,
    refetchInterval: (query) => {
      const owed = unanswered(query.state.data, Date.now());
      return owed === 'answering' ? POLL_MS : owed === 'stalled' ? LATE_POLL_MS : false;
    }
  });
  const [transport] = useState(() => new DefaultChatTransport<UIMessage>({
    api: '/api/chat/messages',
    // The server keeps the history, so only the new message is sent.
    prepareSendMessagesRequest: ({ messages, body }) => {
      const message = messages[messages.length - 1], images = picturesOf(message);
      return { body: { conversationId: id, messageId: message.id, text: textOf(message), ...(images.length && { images }), ...body } };
    },
    // An answer that starts means the server has the message, and the copy kept here can go.
    fetch: async (input, init) => {
      const response = await fetch(input, init);
      if (response.ok) { sending.accept(); writeDraft('pending', id, ''); }
      return response;
    }
  }));
  const readBack = () => {
    setAnswered(true);
    void client.invalidateQueries({ queryKey: conversationQueryKey(id) });
    void client.invalidateQueries({ queryKey: ['chat', 'conversations'] });
  };
  const { messages, setMessages, sendMessage, status, error, clearError } = useChat<UIMessage>({
    id, transport, messages: (saved?.messages ?? []) as UIMessage[],
    onFinish: () => {
      const accepted = sending.accepted();
      sending.end();
      if (accepted) readBack();
    },
    onError: () => {
      const accepted = sending.accepted();
      sending.end();
      setPaused(true);
      if (accepted) { readBack(); return; }
      // Turned away, or never arrived. Take it back out of the conversation and put its words back in the box.
      setUnsent(true);
      const replaced = sending.replaced();
      setMessages((current) => {
        const last = current.at(-1);
        if (last?.role !== 'user') return current;
        const first = current.length === 1 && !saved && !replaced;
        if (first) sending.moveDraft('new');
        const refused = outgoing(last);
        // A question being asked again is still in what comes back, so only a new one has words to save.
        if (!replaced) {
          if (isEmpty(boxRef.current)) fill(refused);
          // Something else is being typed, so it waits at the head of the queue instead of being lost.
          else updateQueue((items) => [{ ...refused, id: last.id }, ...items.filter((item) => item.id !== last.id)]);
        }
        writeDraft('pending', id, '');
        if (first) onRefused();
        return replaced ?? current.slice(0, -1);
      });
      // What the server holds settles it, if the message did get there.
      if (saved || replaced) readBack();
    }
  });
  const busy = status === 'submitted' || status === 'streaming';

  /** The id the server knows a question by. It differs from this page's when the server kept an earlier copy of the same question. */
  const savedId = (list: UIMessage[], messageId: string) => {
    const stored = detail.data?.messages ?? [];
    if (stored.some((message) => message.id === messageId)) return messageId;
    const position = list.filter((message) => message.role === 'user').findIndex((message) => message.id === messageId);
    return stored.filter((message) => message.role === 'user')[position]?.id ?? messageId;
  };

  /** Sends a message. With `replace`, that earlier question and everything after it go first. */
  const send = (message: Outgoing, replace?: { id: string; list?: UIMessage[] }) => {
    setTaken(null);
    const list = replace?.list ?? messages;
    const cut = replace ? list.findIndex((item) => item.id === replace.id) : -1;
    let replaceFrom: string | undefined;
    if (cut >= 0) {
      replaceFrom = savedId(list, replace!.id);
      setMessages(list.slice(0, cut));
      // The copy read from the server still has what is being replaced, and must not be copied back over the new answer.
      void client.cancelQueries({ queryKey: conversationQueryKey(id) });
      client.setQueryData<ConversationDetail>(conversationQueryKey(id), (data) => {
        const from = data?.messages.findIndex((item) => item.id === replaceFrom) ?? -1;
        return data && from >= 0 ? { ...data, messages: data.messages.slice(0, from) } : data;
      });
    }
    sending.begin(cut >= 0 ? list : null);
    setUnsent(false);
    setStopping(false);
    clearError();
    const words = withQuote(message.quote, message.text);
    writeDraft('pending', id, words);
    if (sending.draftKey() !== id) {
      const typed = readDraft('draft', sending.draftKey());
      writeDraft('draft', sending.draftKey(), '');
      sending.moveDraft(id);
      writeDraft('draft', id, typed);
    }
    onStarted();
    void sendMessage({ text: words, files: message.images.map(filePart) }, { body: { ...choices, ...(replaceFrom && { replaceFrom }) } });
  };

  // The server can be ahead: it went on writing after this page lost the stream, or another tab asked. Its copy then replaces ours.
  const server = detail.data?.messages;
  // Until something is sent from here, the messages are only a copy of what the server had, and each newer read of it replaces them.
  const ahead = !busy && !unsent && !!server && (taken ? taken !== server : serverAhead(server, messages, status === 'error'));
  useExternalEffect(() => {
    if (!ahead) return;
    setMessages(server as UIMessage[]);
    setTaken((current) => current && server);
    clearError();
  }, [ahead, detail.dataUpdatedAt, server, setMessages, clearError], 'Copies what the server saved into the chat client, which keeps its own message store.');
  // Judged at the time of the last read, so each poll judges it again. An answer this page has in full is not owed, however old that read is.
  const whole = status === 'ready' && messages.at(-1)?.role === 'assistant';
  const owed = busy || unsent || whole ? null : unanswered(detail.data, detail.dataUpdatedAt);
  const lastAsked = messages.filter((message) => message.role === 'user').at(-1);
  const askAgain = () => {
    const list = server as UIMessage[];
    const question = list.at(-1)!;
    send(outgoing(question), { id: question.id, list });
  };
  const retry = () => { if (lastAsked) send(outgoing(lastAsked), { id: lastAsked.id }); };

  const answering = busy || owed === 'answering';
  const submit = () => {
    const message = { text: box.text.trim(), images: box.images, quote: box.quote };
    fill({ text: '', images: [] });
    if (answering) updateQueue((items) => [...items, { ...message, id: crypto.randomUUID() }]);
    else send(message);
  };
  const toolRunning = busy && runningTool(messages.at(-1));
  /** Sends what is typed without waiting for the answer to end. */
  const steer = () => {
    const message = { text: box.text.trim(), images: box.images, quote: box.quote };
    fill({ text: '', images: [] });
    if (answering) sendNow({ ...message, id: crypto.randomUUID() });
    else send(message);
  };
  const quote = (picked: string) => {
    const typed = boxRef.current, next = addToQuote(typed.quote, picked);
    if (withQuote(next, typed.text).length > 8000) { toast.error('This message is too long to add that.'); return; }
    fill({ ...typed, quote: next });
    // On a phone this would raise the keyboard over what is being read.
    if (window.matchMedia('(pointer: fine)').matches) composer.current?.querySelector('textarea')?.focus();
  };
  /** Stops the answer being written. The queue waits, unless the point of stopping was to send something from it. */
  const stop = (pause = true) => {
    if (pause) { setPaused(true); setSteering(null); }
    setStopping(true);
    void sending.whenTaken().then(async () => {
      if (!sending.accepted()) return;
      await sendJson('POST', `/api/chat/conversations/${id}/stop`);
      if (!sending.flying()) readBack();
    }).catch(() => { setStopping(false); toast.error('Couldn’t stop the answer. Try again.'); });
  };
  /** Puts a message at the head of the queue and ends the answer for it, after any tool that is running. */
  const sendNow = (item: Queued) => {
    setPaused(false);
    updateQueue((items) => [item, ...items.filter((other) => other.id !== item.id)]);
    if (!answering) return;
    if (toolRunning) setSteering(item.id);
    else stop(false);
  };
  const editQueued = (item: Queued) => {
    const typed = boxRef.current;
    // What was in the box takes its place in the queue.
    updateQueue((items) => items.flatMap((other) => other.id !== item.id ? [other] : isEmpty(typed) ? [] : [{ ...typed, id: crypto.randomUUID() }]));
    fill({ text: item.text, images: item.images, quote: item.quote });
  };

  // The next queued message goes once nothing is being answered. `flying` covers the moment before the client says it is busy.
  const next = queue[0];
  const free = status === 'ready' && owed === null;
  useExternalEffect(() => {
    if (!free || paused || !next || sending.flying()) return;
    updateQueue((items) => items.filter((item) => item.id !== next.id));
    send(next);
    // `send` and `updateQueue` are new on every render. The effect takes them from the render where the queue's turn came, which is the one wanted.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [free, paused, next?.id], 'Follows the chat client, which runs outside React: when it goes idle, the next queued message goes to it.');

  useExternalEffect(() => {
    if (steering === null || toolRunning) return;
    setSteering(null);
    if (answering && next?.id === steering) stop(false);
    // `stop` is new on every render. The effect takes it from the render where the tool had returned.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [steering, toolRunning, answering, next?.id], 'Follows the chat client, which runs outside React: a message waiting on a tool goes when the tool returns.');

  // With outside content, or a server that is on, Full access runs only what Auto does.
  const outside = useQuery({ queryKey: ['chat', 'servers'], queryFn: () => getJson<{ servers: Array<{ enabled: boolean }> }>('/api/chat/servers') });
  const heldBack = !!detail.data?.conversation.tainted || !!outside.data?.servers.some((item) => item.enabled);

  const actions = new Map((detail.data?.actions ?? []).map((action) => [action.id, action]));
  const events = namedEvents(messages.flatMap((message) => message.parts));
  const runs = new Map((detail.data?.runs ?? []).map((run) => [run.id, run]));
  const runOf = new Map((detail.data?.messages ?? []).flatMap((message) => message.runId ? [[message.id, message.runId] as const] : []));
  const waiting = owed === 'answering' || (busy && !visiblyWorking(messages.at(-1)));
  const lost = owed === 'stalled' ? detail.data?.runs.at(-1)?.error : null;

  // Written for this person from their data, at most daily. They stay put once shown, so none moves under a finger.
  const own = useQuery({
    queryKey: ['chat', 'suggestions'], queryFn: () => getJson<{ prompts: string[] | null }>('/api/chat/suggestions'),
    enabled: messages.length === 0, staleTime: 3_600_000, refetchOnWindowFocus: false
  });
  const suggestions = shownPrompts(own.data?.prompts);
  // One that has been asked makes way for the next, without waiting for the server to say so.
  const ask = (suggestion: string) => {
    send({ text: suggestion, images: [] });
    client.setQueryData<{ prompts: string[] | null }>(['chat', 'suggestions'], (old) => old?.prompts ? { prompts: old.prompts.filter((prompt) => prompt !== suggestion) } : old);
  };

  return <div className="flex min-h-0 flex-1 flex-col gap-3">
    {messages.length === 0 ? <ChatEmpty>
      <EmptyContent className={cn('max-w-md', own.isPending && 'invisible')}>{suggestions.map((suggestion) => <Button key={suggestion} variant="outline" className="h-auto min-h-8 whitespace-normal" onClick={() => { ask(suggestion); }}>{suggestion}</Button>)}</EmptyContent>
    </ChatEmpty> : <MessageScrollerProvider autoScroll defaultScrollPosition="end">
      <MessageScroller className="flex-1">
        <MessageScrollerViewport aria-label="Conversation">
          <MessageScrollerContent className={cn(CHAT_COLUMN, 'py-2')}>
            {messages.map((message) => {
              const run = runs.get(runOf.get(message.id) ?? '');
              const last = message === messages.at(-1);
              return <MessageScrollerItem key={message.id} messageId={message.id} scrollAnchor={message.role === 'user'}>
                <Message align={message.role === 'user' ? 'end' : 'start'}>
                  <MessageContent>
                    <MessageParts message={message} actions={actions} events={events} live={busy && last} />
                    {run?.finishReason === 'stopped' && <Marker><MarkerContent>Stopped</MarkerContent></Marker>}
                    {run && <RunDetails run={run} model={options.models.find((model) => model.id === run.model)} text={textOf(message)} onRetry={last && !answering ? retry : undefined} />}
                    {message.role === 'user' && textOf(message) && <MessageFooter className="px-0 pointer-fine:opacity-0 pointer-fine:group-hover/message:opacity-100 pointer-fine:focus-within:opacity-100">
                      <Button size="icon-sm" variant="ghost" aria-label="Copy message" title="Copy" onClick={() => copyText(textOf(message))}><Copy /></Button>
                    </MessageFooter>}
                  </MessageContent>
                </Message>
              </MessageScrollerItem>;
            })}
            {waiting && <MessageScrollerItem messageId="answering"><Marker role="status"><MarkerIcon><TapeCassette playing /></MarkerIcon><MarkerContent className="shimmer">Thinking</MarkerContent></Marker></MessageScrollerItem>}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton />
      </MessageScroller>
    </MessageScrollerProvider>}
    <div className={cn(CHAT_COLUMN, 'flex flex-col gap-3')}>
      {owed === 'stalled' ? <Alert>
        <AlertTitle>This answer didn’t finish</AlertTitle>
        <AlertDescription>{lost ? lost + ' ' : ''}Anything it had already changed stays changed.</AlertDescription>
        <AlertAction><Button size="sm" variant="outline" onClick={askAgain}>Ask again</Button></AlertAction>
      </Alert> : error && owed !== 'answering' && <Alert variant="destructive">
        <AlertTitle>{unsent ? 'Message not sent' : 'No answer'}</AlertTitle>
        <AlertDescription>{refusalCode(error) ? chatError(refusalCode(error)!, 0) : unsent ? 'It’s still here. Check your connection and send it again.' : error.message || 'The answer stopped. Try again.'}</AlertDescription>
        {!unsent && lastAsked && <AlertAction><Button size="sm" variant="outline" onClick={retry}>Try again</Button></AlertAction>}
      </Alert>}
      {choices.mode === 'dangerously' && (heldBack ? <OutsideContentBanner key={'outside ' + id} chatId={id} /> : <FullAccessBanner key="full-access" />)}
      <QueuedMessages queue={queue} paused={paused} steering={toolRunning && next?.id === steering} onResume={() => setPaused(false)} onSendNow={sendNow} onEdit={editQueued} onRemove={(item) => updateQueue((items) => items.filter((other) => other.id !== item.id))} />
      <Composer value={box} formRef={composer} onText={(text) => fill({ ...boxRef.current, text })} onRemoveQuote={() => fill({ ...boxRef.current, quote: undefined })} onPictures={(change) => fill({ ...boxRef.current, images: change(boxRef.current.images) })}
        onSubmit={submit} onSteer={steer} onSendQueued={next && (() => sendNow(next))} answering={answering} stopping={stopping && answering} onStop={() => stop()}
        options={options} choices={choices} onChoices={onChoices} />
    </div>
    <QuoteSelection onQuote={quote} />
  </div>;
}
