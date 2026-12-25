import type { ReactNode } from 'react';
import { CountBadge } from '@/components/count-badge';
import { buttonVariants } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { BarItem, NavPage } from '@/lib/pages';
import { cn } from '@/lib/utils';

/** A phone's way between pages. shadcn has no bottom bar, so it is a row of link buttons. */
export function BottomBar({ items, active }: { items: BarItem[]; active: string }) {
  return <nav aria-label="Main" data-bottom-bar className="fixed inset-x-0 bottom-0 z-40 flex border-t bg-background pt-1 pr-[max(0.5rem,env(safe-area-inset-right))] pb-[max(0.25rem,env(safe-area-inset-bottom))] pl-[max(0.5rem,env(safe-area-inset-left))]">
    {items.map(({ key, label, href, icon: Icon, keys, main, count }) => {
      const current = keys.includes(active);
      // Links, not `Button` with `render`, which would give each one the button role.
      return <a key={key} href={href} aria-current={current ? 'page' : undefined} className={cn(buttonVariants({ variant: 'ghost' }), 'h-12 min-w-0 flex-1 flex-col gap-0.5 px-0 text-xs', current ? 'text-primary hover:text-primary' : 'text-muted-foreground')}>
        {main ? <span className="flex h-7 w-14 items-center justify-center rounded-full bg-primary text-primary-foreground"><Icon /></span> : <span className="relative flex"><Icon /><CountBadge count={count} className="absolute -top-2 left-3 h-4 min-w-4 px-1" /></span>}{label}
      </a>;
    })}
  </nav>;
}

/** The views of one group, as tabs above the page. On a wider screen the sidebar lists them instead. */
export function ViewTabs({ label, pages, active, children }: { label: string; pages: NavPage[]; active: string; children: ReactNode }) {
  // `data-horizontal` is what the primitive's styles stack on; Base UI sets data-orientation only.
  return <Tabs data-horizontal="" value={active} className="min-w-0 gap-6">
    <TabsList aria-label={label} className="w-full group-data-horizontal/tabs:h-10">
      {pages.map((page) => <TabsTrigger key={page.key} value={page.key} nativeButton={false} render={<a href={page.href} />}>{page.label}<CountBadge count={page.count} /></TabsTrigger>)}
    </TabsList>
    {/* The panel keeps the page's own text size. */}
    <TabsContent value={active} className="text-base">{children}</TabsContent>
  </Tabs>;
}
