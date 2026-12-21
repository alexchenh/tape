import { BellRing, CalendarDays, ChartLine, MessageSquareText, Users, ScrollText, CircleUserRound, Settings } from 'lucide-react';
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from '@/components/ui/command';
import { useExternalEffect } from '@/lib/effects';
import { eventHref, navigate, TRACK_EVENT_HREF } from '@/lib/router';

type CommandEvent = { id: string; title: string; venue: string; city: string | null; startsAt: string };

export function CommandPalette({ events, isAdmin, open, onOpenChange, onGiveFeedback }: { events: CommandEvent[]; isAdmin: boolean; open: boolean; onOpenChange: (open: boolean) => void; onGiveFeedback: () => void }) {
  useExternalEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange], 'open the command palette with the keyboard shortcut');

  const pageItems = [
    { label: 'Overview', value: 'Overview', href: '/', icon: ChartLine },
    { label: 'Events', value: 'Events', href: '/events', icon: CalendarDays },
    { label: 'Alerts', value: 'Alerts price alerts', href: '/alerts', icon: BellRing },
    { label: 'Account', value: 'Account', href: '/account', icon: CircleUserRound },
    { label: 'Settings', value: 'Settings', href: '/settings', icon: Settings },
    ...(isAdmin ? [
      { label: 'Audit log', value: 'Audit log', href: '/audit', icon: ScrollText },
      { label: 'Users', value: 'Users', href: '/admin/users', icon: Users }
    ] : [])
  ];

  return <>
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Search Tape" description="Search pages, events and actions.">
      <Command>
        <CommandInput aria-label="Search pages, events and actions" autoComplete="off" placeholder="Search pages, events and actions…" />
        <CommandList>
          <CommandEmpty>No matching pages or events.</CommandEmpty>
          <CommandGroup heading="Pages">
            {pageItems.map(({ label, value, href, icon: Icon }) => <CommandItem key={href} value={value} onSelect={() => { onOpenChange(false); navigate(href); }}>
              <Icon />{label}
            </CommandItem>)}
          </CommandGroup>
          <CommandSeparator />
          <CommandGroup heading="Actions">
            <CommandItem value="Track a new event add event" onSelect={() => { onOpenChange(false); navigate(TRACK_EVENT_HREF); }}><CalendarDays />Track an event</CommandItem>
            <CommandItem value="Give feedback send feedback" onSelect={() => { onOpenChange(false); onGiveFeedback(); }}><MessageSquareText />Give feedback</CommandItem>
          </CommandGroup>
          {events.length > 0 && <>
            <CommandSeparator />
            <CommandGroup heading="Events">
              {events.map((item) => <CommandItem key={item.id} value={`${item.title} ${item.venue} ${item.city ?? ''} ${item.startsAt}`} onSelect={() => { onOpenChange(false); navigate(eventHref(item.id)); }}>
                <CalendarDays /><span className="min-w-0 flex-1 truncate">{item.title}<span className="ml-2 text-xs text-muted-foreground">{item.venue}{item.city ? ` · ${item.city}` : ''}</span></span>
              </CommandItem>)}
            </CommandGroup>
          </>}
        </CommandList>
      </Command>
    </CommandDialog>
  </>;
}
