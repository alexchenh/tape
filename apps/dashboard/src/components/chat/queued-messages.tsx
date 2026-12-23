import { ArrowUp, Pencil, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Item, ItemActions, ItemContent, ItemGroup, ItemTitle } from '@/components/ui/item';
import { Marker, MarkerContent } from '@/components/ui/marker';
import type { Queued } from '@/lib/chat-drafts';
import pluralize from 'pluralize';

const summary = ({ text, images }: Queued) => [text, images.length ? pluralize('picture', images.length, true) : ''].filter(Boolean).join(' · ');

/** What will be sent once the answer in progress ends, in order. Each can be sent now, changed or dropped. */
export function QueuedMessages({ queue, paused, steering, onResume, onSendNow, onEdit, onRemove }: {
  queue: Queued[]; paused: boolean; /** The first one is waiting only for a running tool. */ steering: boolean; onResume: () => void; onSendNow: (item: Queued) => void; onEdit: (item: Queued) => void; onRemove: (item: Queued) => void;
}) {
  if (!queue.length) return null;
  return <section aria-label="Queued messages" className="space-y-1">
    <div className="flex min-h-8 items-center justify-between gap-2">
      <Marker><MarkerContent>{paused ? 'Queue paused' : steering ? 'Sends when this step finishes' : 'Queued, sends after this answer'}</MarkerContent></Marker>
      {paused && <Button size="sm" variant="outline" onClick={onResume}>Resume</Button>}
    </div>
    <ItemGroup className="max-h-40 gap-1 overflow-y-auto">
      {queue.map((item, position) => <Item key={item.id} variant="outline" size="xs" className="flex-nowrap">
        <ItemContent className="min-w-0"><ItemTitle className="line-clamp-1 break-all">{summary(item)}</ItemTitle></ItemContent>
        <ItemActions className="gap-0">
          <Button size="icon-sm" variant="ghost" aria-label="Send now" title={position === 0 ? 'Send now (⌘ Enter)' : 'Send now'} onClick={() => onSendNow(item)}><ArrowUp /></Button>
          <Button size="icon-sm" variant="ghost" aria-label="Edit queued message" title="Edit" onClick={() => onEdit(item)}><Pencil /></Button>
          <Button size="icon-sm" variant="ghost" aria-label="Remove queued message" title="Remove" onClick={() => onRemove(item)}><X /></Button>
        </ItemActions>
      </Item>)}
    </ItemGroup>
  </section>;
}
