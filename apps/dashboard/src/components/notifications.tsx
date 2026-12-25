import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader } from '@/components/ui/empty';
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '@/components/ui/item';
import { Popover, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { eventHref } from '@/lib/router';
import { cn } from '@/lib/utils';

type AppNotification = { id: string; eventId: string; title: string; body: string; createdAt: string; readAt: string | null };
type Feed = { unread: number; notifications: AppNotification[] };

const KEY = ['notifications'];
const when = (value: string) => new Date(value).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

const feedQuery = {
  queryKey: KEY,
  queryFn: async (): Promise<Feed> => {
    const response = await fetch('/api/notifications');
    if (!response.ok) throw new Error('Request failed (' + response.status + ')');
    return response.json();
  },
  // A price alert fires when a snapshot lands, which is minutes apart, so a minute behind is fine and the tab refetches on focus anyway.
  refetchInterval: 60_000
};

/** The bell in the page header: an unread dot, and a popover with the latest notifications. A price alert that fires adds one. */
export function Notifications() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const { data, isError } = useQuery(feedQuery);
  const markRead = useMutation({
    mutationFn: async (id: string | null) => {
      const response = await fetch('/api/notifications/read', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(id ? { id } : {}) });
      if (!response.ok) throw new Error(response.status === 403 ? 'You can’t change notifications while viewing as someone else.' : 'Couldn’t mark as read.');
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: KEY }),
    onError: (error) => { toast.error(error.message); }
  });
  const unread = data?.unread ?? 0;
  const label = unread > 0 ? `Notifications, ${unread} unread` : 'Notifications';

  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger render={<Button size="icon-sm" variant="ghost" className="relative" aria-label={label} title="Notifications" />}>
      <Bell />
      {unread > 0 && <span className="absolute right-1 top-1 size-2 rounded-full bg-primary-text ring-2 ring-background" aria-hidden />}
    </PopoverTrigger>
    <PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)] gap-0 p-0">
      <PopoverHeader className="flex-row items-center justify-between gap-2 border-b p-3">
        <div className="flex flex-col gap-0.5">
          <PopoverTitle>Notifications</PopoverTitle>
          {unread > 0 && <PopoverDescription>{unread} unread</PopoverDescription>}
        </div>
        {unread > 0 && <Button size="sm" variant="ghost" disabled={markRead.isPending} onClick={() => markRead.mutate(null)}>Mark all read</Button>}
      </PopoverHeader>
      {data && data.notifications.length > 0
        ? <ItemGroup className="max-h-96 gap-0 overflow-y-auto p-1">
          {data.notifications.map((notification) => <Item key={notification.id} size="sm" render={<a href={eventHref(notification.eventId)} />} onClick={() => { setOpen(false); if (!notification.readAt) markRead.mutate(notification.id); }}>
            <span className={cn('mt-1.5 size-2 shrink-0 self-start rounded-full', notification.readAt ? 'bg-transparent' : 'bg-primary-text')} aria-label={notification.readAt ? undefined : 'Unread'} role={notification.readAt ? undefined : 'img'} />
            <ItemContent>
              <ItemTitle className={cn('line-clamp-2', notification.readAt && 'font-normal text-muted-foreground')}>{notification.title}</ItemTitle>
              <ItemDescription>{notification.body}</ItemDescription>
              <span className="text-xs text-muted-foreground">{when(notification.createdAt)}</span>
            </ItemContent>
          </Item>)}
        </ItemGroup>
        : data
          ? <Empty className="flex-none border-0 p-6">
            <EmptyHeader>
              <EmptyDescription>No notifications yet. You’ll see one here when a price alert you set is reached.</EmptyDescription>
            </EmptyHeader>
          </Empty>
          : <p className="p-6 text-center text-sm text-muted-foreground">{isError ? 'Couldn’t load notifications.' : 'Loading…'}</p>}
    </PopoverContent>
  </Popover>;
}
