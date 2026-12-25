import type { ComponentType } from 'react';
import { BellRing, CalendarDays, ChartLine, MessagesSquare } from 'lucide-react';

export type NavPage = {
  /** The first path segment, or "home". Matches the active page. */
  key: string;
  label: string;
  href: string;
  icon: ComponentType;
  /** The sidebar heading it sits under. Without one it sits by Search in the sidebar. */
  group?: string;
  /** One of several views of its group: the phone bar has one button for them all, and they are tabs on the page. */
  view?: boolean;
  /** Extra words that find it in search. */
  keywords?: string;
  /** How many things are open there, shown beside its name. */
  count?: number;
};

const MARKET: NavPage[] = [
  { key: 'home', label: 'Overview', href: '/', icon: ChartLine, group: 'Market' },
  { key: 'events', label: 'Events', href: '/events', icon: CalendarDays, group: 'Market' }
];
const AUTOMATIONS: NavPage[] = [{ key: 'alerts', label: 'Alerts', href: '/alerts', icon: BellRing, group: 'Automations', keywords: 'price alerts' }];

const CHAT: NavPage = { key: 'chat', label: 'Chat', href: '/chat', icon: MessagesSquare, keywords: 'ask assistant ai' };

/** The pages in the sidebar. Search reads the same list, so a page cannot be in one and not the other. */
export const navPages = (extra: ReadonlyArray<{ path: string; label: string; icon: ComponentType; group: string; count?: number }>, chat = false): NavPage[] => [
  ...(chat ? [CHAT] : []),
  ...MARKET,
  ...extra.map(({ path, label, icon, group, count }) => ({ key: path, label, href: '/' + path, icon, group, view: true, count })),
  ...AUTOMATIONS
];

/** The pages under each sidebar heading, in order. */
export const navGroups = (pages: readonly NavPage[]) => [...new Set(pages.flatMap((page) => page.group ?? []))].map((group) => ({ group, pages: pages.filter((page) => page.group === group) }));

export type BarItem = { key: string; label: string; href: string; icon: ComponentType; /** What its pages have open, together. */ count?: number; /** The pages it stands for. */ keys: string[]; /** The one the bar puts in the middle and fills in. */ main?: true };

/** The buttons of the phone bar: one for each page, and one for a whole group of views, which opens the first. Chat goes in the middle. */
export function barItems(pages: readonly NavPage[]): BarItem[] {
  const items: BarItem[] = navGroups(pages).flatMap(({ group, pages: inGroup }) => inGroup[0].view
    ? [{ key: group, label: group, href: inGroup[0].href, icon: inGroup[0].icon, keys: inGroup.map((page) => page.key), count: inGroup.reduce((sum, page) => sum + (page.count ?? 0), 0) || undefined }]
    : inGroup.map(({ key, label, href, icon }) => ({ key, label, href, icon, keys: [key] })));
  const chat = pages.find((page) => page.key === CHAT.key);
  if (chat) items.splice(Math.ceil(items.length / 2), 0, { key: chat.key, label: chat.label, href: chat.href, icon: chat.icon, keys: [chat.key], main: true });
  return items;
}
