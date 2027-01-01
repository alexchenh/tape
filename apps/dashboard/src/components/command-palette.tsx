import { Activity, CalendarDays, MessageSquareText, Users, ScrollText, CircleUserRound, Settings } from 'lucide-react';
import { EXTRA_ADMIN_VIEWS } from '@/private-slots';
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from '@/components/ui/command';
import { useExternalEffect } from '@/lib/effects';
import type { NavPage } from '@/lib/pages';
import { eventHref, navigate, settingsHref, TRACK_EVENT_HREF, type SettingsSection } from '@/lib/router';

type CommandEvent = { id: string; title: string; venue: string; city: string | null; startsAt: string };

export function CommandPalette({ pages, settings, events, isAdmin, open, onOpenChange, onGiveFeedback }: { pages: NavPage[]; settings: ReadonlyArray<{ section: SettingsSection; label: string; keywords?: string }>; events: CommandEvent[]; isAdmin: boolean; open: boolean; onOpenChange: (open: boolean) => void; onGiveFeedback: () => void }) {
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
    ...pages.map(({ label, href, icon, keywords }) => ({ label, value: keywords ? `${label} ${keywords}` : label, href, icon })),
    { label: 'Profile', value: 'Profile account', href: settingsHref('profile'), icon: CircleUserRound },
    ...settings.map(({ section, label, keywords }) => ({ label, value: keywords ? `${label} ${keywords}` : label, href: settingsHref(section), icon: Settings })),
    { label: 'Settings', value: 'Settings', href: '/settings', icon: Settings },
    ...(isAdmin ? [
      { label: 'Health', value: 'Health', href: '/settings/health', icon: Activity },
      { label: 'Audit log', value: 'Audit log', href: '/settings/audit-log', icon: ScrollText },
      { label: 'Users', value: 'Users', href: '/settings/users', icon: Users },
      ...EXTRA_ADMIN_VIEWS.map(({ section, label }) => ({ label, value: label, href: settingsHref(section), icon: Settings }))
    ] : [])
  ];

  return <>
    {/* A third of the spare height above the box and two below. 21rem is the box at its tallest, so the field stays put while the results change. */}
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Search Tape" description="Search pages, events and actions." className="top-[max(calc(env(safe-area-inset-top)+0.75rem),calc((100dvh-21rem)/3))]">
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
            <CommandItem value="Send feedback give feedback" onSelect={() => { onOpenChange(false); onGiveFeedback(); }}><MessageSquareText />Send feedback</CommandItem>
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
