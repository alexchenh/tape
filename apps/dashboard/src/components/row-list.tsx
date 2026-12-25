import type { ReactNode } from 'react';
import { Item, ItemContent, ItemGroup } from '@/components/ui/item';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

/** A list to scan down: Overview's events, and a table on a phone (DESIGN.md, Rows and cards). */
export type RowProps = {
  /** The row's name. */
  title: ReactNode;
  /** At the right of the name: the number to scan for, or a status. */
  value?: ReactNode;
  /** Under the value: a change or a status. */
  note?: ReactNode;
  /** Muted lines under the name. Empty ones are left out. */
  details?: (ReactNode | false | null | undefined)[];
  /** A middle column where there is room for one. */
  aside?: ReactNode;
  /** One control at the end: a button or a "⋯" menu. `null` keeps the space, so the values of a list line up. */
  action?: ReactNode;
  /** Something that is over, such as an alert on an ended event. */
  dim?: boolean;
  /** Where the whole row leads. */
  href?: string;
  /** What pressing anywhere on the row does, when it leads to no address. */
  onOpen?: () => void;
  onHover?: (over: boolean) => void;
};

/** A press anywhere on the row is a press on its name, whose pseudo-element covers the row. */
const OPENS = 'block w-full rounded-sm text-left outline-none after:absolute after:inset-0 after:content-[\'\'] focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset';
/** Above that cover, so it takes its own press. */
const ON_TOP = 'relative z-10';
/** As wide as the card around it. Outside a card, set `--card-spacing` to bleed as far as its container's padding. */
const BLEED = 'mx-[calc(var(--card-spacing,0px)*-1)]';
const INSET = 'px-[var(--card-spacing,0px)]';

export function RowList({ className, children }: { className?: string; children: ReactNode }) {
  return <ItemGroup className={cn(BLEED, 'w-auto gap-0 divide-y divide-border', className)}>{children}</ItemGroup>;
}

export function ListRow({ title, value, note, details = [], aside, action, dim, href, onOpen, onHover }: RowProps) {
  const opens = !!(href || onOpen);
  const name = <span className="line-clamp-2 wrap-anywhere">{title}</span>;
  const lines = details.filter(Boolean);
  // The divider is this wrapper's: an Item has its own border, clear, which would hide one set on it.
  return <div role="listitem" className={cn('relative', opens && 'transition-colors hover:bg-muted/50 active:bg-muted')}
    onMouseEnter={onHover && (() => { onHover(true); })} onMouseLeave={onHover && (() => { onHover(false); })} onFocus={onHover && (() => { onHover(true); })} onBlur={onHover && (() => { onHover(false); })}>
    <Item className={cn('min-h-14 flex-nowrap items-start gap-4 rounded-none border-0 py-2.5', INSET)}>
      <ItemContent className={cn('min-w-0 gap-0.5', dim && 'opacity-60')}>
        <div className="font-medium">
          {/* link-ok: the whole row is the link */}
          {href ? <a href={href} className={OPENS}>{name}</a> : onOpen ? <button type="button" className={OPENS} onClick={onOpen}>{name}</button> : name}
        </div>
        {lines.map((line, index) => <div key={index} className="text-xs text-muted-foreground wrap-anywhere">{line}</div>)}
      </ItemContent>
      {aside && <div className={cn('hidden w-44 shrink-0 self-center truncate text-xs text-muted-foreground sm:block', dim && 'opacity-60')}>{aside}</div>}
      {(value || note) && <div className={cn('flex shrink-0 flex-col items-end gap-1 text-right tabular-nums', !action && 'min-w-20', dim && 'opacity-60')}>
        {value && <div>{value}</div>}
        {note && <div className="text-xs">{note}</div>}
      </div>}
      {action !== undefined && <div className={cn('-mt-1 flex min-w-14 shrink-0 justify-end', ON_TOP)}>{action}</div>}
    </Item>
  </div>;
}

/** For a control inside a value or a note, such as a status that explains itself. */
export function RowControl({ children }: { children: ReactNode }) {
  return <span className={cn('inline-flex', ON_TOP)}>{children}</span>;
}

/** The rows of a list still loading, to put inside a `RowList`. */
export function RowSkeletons({ rows = 4 }: { rows?: number }) {
  return Array.from({ length: rows }, (_, row) => <div key={row} role="listitem" aria-hidden className={cn('flex min-h-14 items-start justify-between gap-4 py-2.5', INSET)}>
    <div className="flex flex-col gap-1.5"><Skeleton className="h-4 w-48" /><Skeleton className="h-3 w-32" /></div>
    <Skeleton className="h-4 w-16" />
  </div>);
}
