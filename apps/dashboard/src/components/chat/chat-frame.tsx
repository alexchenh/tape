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

/** The messages and the message box before they arrive. `saved` is a conversation with messages to come. */
export function ChatBodyLoading({ saved }: { saved: boolean }) {
  return <div className="flex min-h-0 flex-1 flex-col gap-3">
    {saved ? <div className="min-h-0 flex-1 overflow-hidden" aria-hidden>
      <div className={cn(CHAT_COLUMN, 'flex flex-col gap-6 py-2')}><Skeleton className="h-10 w-1/2 self-end" /><Skeleton className="h-24 w-full" /></div>
    </div> : <ChatEmpty>
      <EmptyContent className="max-w-md" aria-hidden><Skeleton className="h-8 w-72 max-w-full" /><Skeleton className="h-8 w-56" /><Skeleton className="h-8 w-64 max-w-full" /></EmptyContent>
    </ChatEmpty>}
    {/* The composer's own parts, so the box is the size it will be. */}
    <div className={CHAT_COLUMN}>
      <InputGroup>
        <InputGroupTextarea name="message" aria-label="Message" placeholder="Ask about your events and prices" autoComplete="off" rows={2} className="max-h-48 min-h-10 md:min-h-16" disabled />
        <InputGroupAddon align="block-end" className="gap-1">
          <Skeleton className="h-8 w-48" />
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
