import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { StillTape } from '@/components/tape-art';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';

type Kind =
  /** Tape has nothing recorded here yet. The only kind with the cassette. */
  | { kind: 'nothing-yet'; line?: 'flat' | 'target'; icon?: never }
  /** Something stands in the way, such as no account or no access. */
  | { kind: 'blocked'; icon: LucideIcon; line?: never }
  /** There is something, and the filters hide it. */
  | { kind: 'filtered'; icon?: never; line?: never };

/** The empty state of a page or a card. `children` are its actions. A quiet part of a page is one muted line, not this. */
export function EmptyState({ kind, line = 'flat', icon: Icon, title, description, children, className }: Kind & { title?: ReactNode; description?: ReactNode; children?: ReactNode; className?: string }) {
  return <Empty className={className}>
    <EmptyHeader>
      {kind === 'nothing-yet' && <EmptyMedia><StillTape line={line} /></EmptyMedia>}
      {Icon && <EmptyMedia variant="icon"><Icon /></EmptyMedia>}
      {title && <EmptyTitle>{title}</EmptyTitle>}
      {description && <EmptyDescription>{description}</EmptyDescription>}
    </EmptyHeader>
    {children && <EmptyContent>{children}</EmptyContent>}
  </Empty>;
}
