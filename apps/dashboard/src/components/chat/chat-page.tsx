import { useState } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { SquarePen } from 'lucide-react';
import { ChatBodyLoading, ChatFrame, CustomizeLoading } from '@/components/chat/chat-frame';
import { ChatHistory } from '@/components/chat/chat-history';
import { ChatSettings } from '@/components/chat/chat-settings';
import type { Choices } from '@/components/chat/composer';
import { Conversation } from '@/components/chat/conversation';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty';
import { getJson } from '@/lib/api';
import { CHAT_COLUMN, chatError, conversationQueryKey, sendJson, type ChatOptions, type ConversationDetail } from '@/lib/chat';
import { readDraft } from '@/lib/chat-drafts';
import { lastChat, noteChat, RESUME_MS } from '@/lib/chat-resume';
import { useExternalEffect } from '@/lib/effects';
import { navigate } from '@/lib/router';
import { rearmFullAccessWarning } from '@/components/chat/full-access-banner';

/** Null when there is no such conversation, which is its own screen and not a failed request. */
async function openConversation(id: string, client: QueryClient, signal: AbortSignal): Promise<ConversationDetail | null> {
  const response = await fetch('/api/chat/conversations/' + encodeURIComponent(id), { signal });
  if (response.status === 404) {
    // One we went back to unasked, since deleted somewhere else: open a new chat instead of reporting it missing.
    if (lastChat() === id && !readDraft('pending', id) && !readDraft('draft', id)) { noteChat(null); navigate('/chat', true); }
    return null;
  }
  if (!response.ok) throw new Error(chatError(undefined, response.status));
  const detail = await response.json() as ConversationDetail;
  client.setQueryData(conversationQueryKey(id), detail);
  return detail;
}

const newDraft = () => ({ id: crypto.randomUUID() as string, used: false });

/** The chat: one conversation at a time, in a centred column filling the space under the header. */
export function ChatPage({ conversationId }: { conversationId: string | undefined }) {
  const client = useQueryClient();
  // A new conversation gets its id here, so its first answer can stream in while the address changes to it.
  const [draft, setDraft] = useState(newDraft);
  const [picked, setPicked] = useState<Choices | null>(null);
  // Once a draft has been sent and another conversation opened, "New chat" must not come back to it empty.
  if (conversationId && conversationId !== draft.id && draft.used) setDraft(newDraft());
  const id = conversationId ?? draft.id;
  const isDraft = id === draft.id;
  const options = useQuery({ queryKey: ['chat', 'options'], queryFn: () => getJson<ChatOptions>('/api/chat/options'), gcTime: RESUME_MS });
  const saved = useQuery({
    queryKey: [...conversationQueryKey(id), 'open'], queryFn: ({ signal }) => openConversation(id, client, signal), enabled: !isDraft,
    // One seen lately shows at once from the copy the view below keeps up to date, and is still read afresh each time it is opened.
    // Not while a message may still be on its way: only the server knows whether it arrived, or belongs back in the box.
    initialData: () => readDraft('pending', id) ? undefined : client.getQueryData<ConversationDetail>(conversationQueryKey(id)), initialDataUpdatedAt: 0, gcTime: 0
  });
  const startNew = () => { setDraft(newDraft()); navigate('/chat'); };
  // The conversation on screen, or null for a new chat. Undefined until the server has said there is one.
  const onScreen = isDraft ? (draft.used ? id : null) : saved.data ? id : undefined;
  useExternalEffect(() => {
    if (onScreen === undefined) return;
    const note = () => noteChat(onScreen);
    note();
    document.addEventListener('visibilitychange', note);
    return () => { document.removeEventListener('visibilitychange', note); note(); };
  }, [onScreen], 'Keeps which chat is on screen, and when it was left, for the way back to Chat.');

  const loaded = options.data;
  const settings = loaded?.settings;
  const choices: Choices | null = picked ?? (loaded && settings ? defaultChoices(loaded) : null);
  function choose(next: Choices) {
    if (next.mode !== 'dangerously') rearmFullAccessWarning();
    setPicked(next);
    if (!loaded) return;
    // Remembered for next time. A failure only means the old choice comes back after a reload.
    void sendJson('PUT', '/api/chat/settings', { instructions: loaded.settings.instructions, ...next })
      .then(() => client.invalidateQueries({ queryKey: ['chat', 'options'] })).catch(() => {});
  }
  // What is already on screen outlives a failed read of it.
  const failed = (loaded ? null : options.error) ?? (isDraft || saved.data ? null : saved.error);
  // Nothing on the server but words kept here: the page closed before its first message arrived. It opens as a new chat holding them.
  const unsent = !isDraft && saved.data === null && !!(readDraft('pending', id) || readDraft('draft', id));
  const fresh = isDraft || unsent;

  return <ChatFrame actions={<>
    {/* icon-ok: History and Customize beside it are icons alone on a phone, so the row is all icons. */}
    <Button variant="outline" onClick={startNew}><SquarePen data-icon="inline-start" />New chat</Button>
    <ChatHistory currentId={id} onDeletedCurrent={startNew} />
    {loaded ? <ChatSettings options={loaded} /> : <CustomizeLoading />}
  </>}>
    {failed ? <div className={CHAT_COLUMN}><Alert variant="destructive"><AlertTitle>Couldn’t open the chat</AlertTitle><AlertDescription>{failed.message}</AlertDescription></Alert></div>
      : !fresh && saved.data === null ? <Empty>
        <EmptyHeader><EmptyTitle>Conversation not found</EmptyTitle><EmptyDescription>It may have been deleted. Your other conversations are under History.</EmptyDescription></EmptyHeader>
        <EmptyContent><Button onClick={startNew}>New chat</Button></EmptyContent>
      </Empty>
      : loaded && choices && (fresh || saved.data) ? <Conversation key={id} id={id} saved={fresh ? null : saved.data!} options={loaded} choices={choices} onChoices={choose}
        onStarted={() => { if (conversationId) return; setDraft({ id, used: true }); navigate('/chat/' + id, true); }}
        onRefused={() => { setDraft({ id, used: false }); navigate('/chat', true); }} />
        : <ChatBodyLoading saved={!fresh} />}
  </ChatFrame>;
}

function defaultChoices({ settings, models, defaultModel, defaultMode }: ChatOptions): Choices {
  const model = models.find((item) => item.id === (settings.model ?? defaultModel)) ?? models[0];
  const effort = settings.effort && model.efforts.includes(settings.effort) ? settings.effort : model.defaultEffort;
  return { mode: settings.mode ?? defaultMode, model: model.id, effort };
}
