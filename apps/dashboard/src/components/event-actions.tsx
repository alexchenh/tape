import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { DrawerHeading } from '@/components/drawer-heading';
import { Drawer, DrawerContent } from '@/components/ui/drawer';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

/** One thing to do on an event, such as setting an alert. */
export type EventAction = { value: string; label: string; element: ReactNode };

/** `pending` holds the place of actions that are not known yet, so nothing shows that may go away. */
type Props = { actions: EventAction[]; pending: boolean; value: string; onValueChange: (value: string) => void };

/** The actions of one event, as tabs. With only one there is nothing to switch, so it shows its name instead. */
export function EventActions({ actions, pending, value, onValueChange }: Props) {
  // `data-horizontal` is what the primitive's styles stack on; Base UI sets data-orientation only.
  return <Tabs data-horizontal="" value={value} onValueChange={(next) => { onValueChange(String(next)); }} className="min-w-0 gap-4">
    {pending ? <Skeleton className="h-8 w-full" aria-hidden /> : actions.length > 1
      ? <TabsList className="w-full">{actions.map((action) => <TabsTrigger key={action.value} value={action.value}>{action.label}</TabsTrigger>)}</TabsList>
      // oxlint-disable-next-line react/forbid-elements -- stands where the tabs would, when there is only one
      : <h2 className="text-base font-medium">{actions[0]?.label}</h2>}
    {actions.map((action) => <TabsContent key={action.value} value={action.value}>{action.element}</TabsContent>)}
  </Tabs>;
}

/** On a phone the actions are a bar along the bottom, and the chosen one opens in a drawer. */
export function EventActionBar({ title, open, onOpenChange, ...props }: Props & { title: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  return <>
    <div data-bottom-bar className="fixed inset-x-0 bottom-0 z-40 flex gap-2 border-t bg-background pt-3 pr-[max(1rem,env(safe-area-inset-right))] pb-[max(0.75rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))]">
      {props.pending && <Skeleton className="h-9 flex-[2]" aria-hidden />}
      {props.actions.map((action, index) => <Button key={action.value} size="lg" variant={index === 0 ? 'default' : 'outline'} className="flex-1" onClick={() => { props.onValueChange(action.value); onOpenChange(true); }}>{action.label}</Button>)}
    </div>
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent>
        <DrawerHeading title={title} />
        <div className="overflow-y-auto px-4 pb-6"><EventActions {...props} /></div>
      </DrawerContent>
    </Drawer>
  </>;
}
