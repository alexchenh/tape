import type { ReactNode } from 'react';
import { Skeleton } from '@/components/ui/skeleton';

/**
 * A page: its heading, then what is on it. The space under the heading is set here, so every page has the same one.
 * Lint refuses an `<h1>` written anywhere else.
 */
export function Page({ title, details, actions, children }: {
  /** Null while it is still loading. */
  title: string | null;
  /** Lines under the title. While the title loads, pass placeholders for the lines it will have. */
  details?: ReactNode;
  /** Buttons beside it, or under it on a phone. */
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return <div className="flex flex-col gap-6">
    {/* A phone always stacks. Wrapping to fit would move a button when its label changes, such as to “Syncing…”. */}
    <div className="flex flex-col items-start gap-3 sm:flex-row sm:flex-wrap sm:justify-between">
      <div>
        {title === null ? <>
          <h1 className="sr-only">Loading</h1>
          <Skeleton className="h-8 w-64 max-w-full" />
        </> : <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>}
        {(details || title === null) && <div className="mt-1 flex flex-col gap-2 text-sm text-muted-foreground">{details || <Skeleton className="h-5 w-48 max-w-full" />}</div>}
      </div>
      {actions}
    </div>
    {children}
  </div>;
}
