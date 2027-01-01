import type { ReactNode } from 'react';
import { ArrowUp, History, Settings2, SquarePen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { TurningTape } from '@/components/tape-art';
import { Empty, EmptyContent, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '@/components/ui/input-group';
import { Skeleton } from '@/components/ui/skeleton';
import { CHAT_COLUMN } from '@/lib/chat';
import { cn } from '@/lib/utils';

// Loaded with the app, not with the chat: this is what shows while the chat is being fetched.

/** The chat's heading row over whatever is under it. The loading state uses it too, so the two cannot drift apart. */
export function ChatFrame({ actions, children }: { actions: ReactNode; children: ReactNode }) {
  return <div className="flex min-h-0 w-full flex-1 flex-col gap-3">
    <div className={cn(CHAT_COLUMN, 'flex flex-wrap items-center gap-2')}>
      {/* oxlint-disable-next-line react/forbid-elements -- the chat fills the screen under its own header row */}
      <h1 className="mr-auto text-2xl font-semibold tracking-tight">Chat</h1>
      {actions}
    </div>
    {children}
  </div>;
}

/** A chat with nothing in it yet. The cassette steps aside where there isn't room for it, as above an open keyboard. */
export function ChatEmpty({ children }: { children: ReactNode }) {
  return <Empty className="min-h-0 flex-1 overflow-y-auto [container-type:size] [justify-content:safe_center] max-md:py-0">
    <EmptyHeader>
      {/* The media slot turns pointers off for its icon, and this one answers them. */}
      <EmptyMedia className="hidden [@container(min-height:18rem)]:flex [&_svg]:pointer-events-auto"><TurningTape /></EmptyMedia>
      <EmptyTitle>Ask Tape</EmptyTitle>
    </EmptyHeader>
    {children}
  </Empty>;
}

/** The Customize button before there is anything to customize. */
export const CustomizeLoading = () => <Button variant="outline" disabled><Settings2 /><span className="max-sm:sr-only">Customize</span></Button>;

/** Widths of the lines in each stand-in answer, so they read as paragraphs. */
const ANSWERS = [['w-11/12', 'w-full', 'w-3/5'], ['w-full', 'w-4/5', 'w-11/12', 'w-2/5'], ['w-5/6', 'w-1/2'], ['w-full', 'w-11/12', 'w-2/3']];
const QUESTIONS = ['w-3/5', 'w-2/5', 'w-1/2', 'w-1/3'];

/** Questions on the right and answers in lines of text, at the sizes of real ones. It sits at the foot, where a conversation opens. */
function MessagesLoading() {
  return <div className="flex min-h-0 flex-1 flex-col justify-end overflow-hidden" aria-hidden>
    <div className={cn(CHAT_COLUMN, 'flex shrink-0 flex-col gap-6 py-2')}>
      {ANSWERS.map((lines, turn) => <div key={turn} className="flex flex-col gap-6">
        <Skeleton className={cn('h-10 max-w-80 self-end rounded-xl', QUESTIONS[turn])} />
        <div className="flex flex-col">
          {lines.map((width, line) => <span key={line} className="flex h-6 items-center"><Skeleton className={cn('h-3', width)} /></span>)}
          <span className="mt-2 flex h-8 items-center"><Skeleton className="h-3 w-32" /></span>
        </div>
      </div>)}
    </div>
  </div>;
}

/** The messages and the message box before they arrive. `saved` is a conversation with messages to come. */
export function ChatBodyLoading({ saved }: { saved: boolean }) {
  return <div className="flex min-h-0 flex-1 flex-col gap-3">
    {saved ? <MessagesLoading /> : <ChatEmpty>
      <EmptyContent className="max-w-md" aria-hidden><Skeleton className="h-8 w-72 max-w-full" /><Skeleton className="h-8 w-56" /><Skeleton className="h-8 w-64 max-w-full" /></EmptyContent>
    </ChatEmpty>}
    {/* The composer's own parts, so the box is the size it will be. */}
    <div className={CHAT_COLUMN}>
      <InputGroup>
        <InputGroupTextarea name="message" aria-label="Message" placeholder="Ask about your events and prices" autoComplete="off" rows={2} className="max-h-48 min-h-10 md:min-h-16" disabled />
        <InputGroupAddon align="block-end" className="gap-1">
          <Skeleton className="size-8" /><Skeleton className="h-8 w-16" /><Skeleton className="h-8 w-28" />
          <span className="ml-auto" />
          <InputGroupButton size="icon-sm" variant="default" aria-label="Send" disabled><ArrowUp /></InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </div>
  </div>;
}

/** The whole chat before its code has arrived. */
export function ChatLoading({ saved }: { saved: boolean }) {
  return <ChatFrame actions={<>
    {/* icon-ok: History and Customize beside it are icons alone on a phone, so the row is all icons. */}
    <Button variant="outline" disabled><SquarePen data-icon="inline-start" />New chat</Button>
    <Button variant="outline" disabled><History /><span className="max-sm:sr-only">History</span></Button>
    <CustomizeLoading />
  </>}>
    <ChatBodyLoading saved={saved} />
  </ChatFrame>;
}
