import { useState } from 'react';
import { ListFilter } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Field, FieldContent, FieldDescription, FieldLegend, FieldSet, FieldTitle } from '@/components/ui/field';
import { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle, DrawerTrigger } from '@/components/ui/drawer';
import { useIsMobile } from '@/hooks/use-mobile';
import { MAX_SELECTED_EVENTS, type Series } from '@/lib/overview';

type Props = {
  events: Series[];
  selectedIds: string[];
  colorById: Map<string, string>;
  onToggle: (id: string) => void;
  onDeselectAll: () => void;
  onReset: () => void;
};

function eventDate(startsAt: string) {
  return new Date(startsAt).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function OverviewEventSelector({ events, selectedIds, colorById, onToggle, onDeselectAll, onReset }: Props) {
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(false);
  const selected = new Set(selectedIds);
  const selectedEvents = events.filter((event) => selected.has(event.id));
  const atLimit = selectedIds.length >= MAX_SELECTED_EVENTS && selectedIds.length < events.length;
  const countText = selectedIds.length + ' of ' + events.length + ' selected';

  if (!isMobile) return <div role="group" aria-label="Choose events to show on the chart" className="mt-3 flex flex-wrap items-center gap-2">
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {events.map((event) => {
        const isSelected = selected.has(event.id);
        return <Button key={event.id} type="button" variant="outline" size="sm" aria-label={'Show ' + event.title + ' on the chart'} aria-pressed={isSelected} disabled={!isSelected && selectedIds.length >= MAX_SELECTED_EVENTS} title={event.title} onClick={() => onToggle(event.id)} className={isSelected ? 'max-w-48' : 'max-w-48 text-muted-foreground'}>
          {isSelected && <span aria-hidden className="size-2 shrink-0 rounded-[2px]" style={{ backgroundColor: colorById.get(event.id) }} />}
          <span className="truncate">{event.title}</span>
        </Button>;
      })}
    </div>
    {atLimit && <span className="text-xs text-muted-foreground">Up to {MAX_SELECTED_EVENTS} at a time</span>}
    <div className="ml-auto flex shrink-0 items-center gap-1">
      <Button type="button" variant="ghost" size="sm" onClick={onDeselectAll} disabled={selectedIds.length === 0}>Deselect all</Button>
      <Button type="button" variant="ghost" size="sm" onClick={onReset}>Reset</Button>
    </div>
    <span className="sr-only" aria-live="polite">{countText}</span>
  </div>;

  return <div role="group" aria-label="Selected events" className="mt-3 flex flex-wrap items-center gap-1.5">
    {selectedEvents.map((event) => <Badge key={event.id} variant="outline" className="max-w-full shrink-0 gap-1.5 px-2 py-1 text-xs">
      <span aria-hidden className="size-2 shrink-0 rounded-[2px]" style={{ backgroundColor: colorById.get(event.id) }} />
      <span className="min-w-0 truncate" title={event.title}>{event.title}</span>
    </Badge>)}
    <Drawer open={open} onOpenChange={setOpen}>
      <DrawerTrigger render={<Button type="button" variant="outline" size="sm" aria-label={'Choose events, ' + countText} className="shrink-0" />}>
        <ListFilter data-icon="inline-start" aria-hidden="true" />
        Events
      </DrawerTrigger>
      <DrawerContent className="h-[min(88dvh,44rem)] max-h-[calc(100dvh-env(safe-area-inset-top))] rounded-t-xl pb-[max(env(safe-area-inset-bottom),1rem)]">
        <div className="flex min-h-0 flex-1 flex-col px-4 pt-[max(env(safe-area-inset-top),1rem)]">
          <DrawerHeader className="p-0 text-left sm:text-left">
            <DrawerTitle>Choose events</DrawerTitle>
            <DrawerDescription>Select up to 5 events.</DrawerDescription>
          </DrawerHeader>
          <FieldSet className="mt-3 min-h-0 flex-1 gap-0">
            <FieldLegend className="sr-only">Events</FieldLegend>
            <div className="min-h-0 flex-1 divide-y overflow-y-auto">
              {events.map((event) => {
                const isSelected = selected.has(event.id);
                const color = colorById.get(event.id);
                return <Field key={event.id} orientation="horizontal" className="items-center py-3">
                  <Checkbox checked={isSelected} onCheckedChange={() => onToggle(event.id)} aria-label={'Show ' + event.title + ' on the chart'} disabled={!isSelected && selectedIds.length >= MAX_SELECTED_EVENTS} />
                  <FieldContent className="min-w-0">
                    <FieldTitle className="min-w-0 gap-2 truncate">
                      <span aria-hidden className="size-2 shrink-0 rounded-[2px] border border-border" style={{ backgroundColor: color }} />
                      <span className="truncate" title={event.title}>{event.title}</span>
                    </FieldTitle>
                    <FieldDescription className="truncate">{event.venue} · {eventDate(event.startsAt)}</FieldDescription>
                  </FieldContent>
                </Field>;
              })}
            </div>
          </FieldSet>
          <div className="flex shrink-0 items-center gap-1 border-t pt-3">
            <Button type="button" variant="ghost" size="sm" onClick={onDeselectAll} disabled={selectedIds.length === 0}>Deselect all</Button>
            <Button type="button" variant="ghost" size="sm" onClick={onReset}>Reset</Button>
            <DrawerClose render={<Button type="button" className="ml-auto" size="sm">Done</Button>} />
          </div>
        </div>
      </DrawerContent>
    </Drawer>
    <span className="sr-only" aria-live="polite">{countText}</span>
  </div>;
}
