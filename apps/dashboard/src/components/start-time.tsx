import { cn } from '@/lib/utils';

/** A start time in a table: the day on one line and the time under it, which keeps the column narrow. */
export function StartTime({ value, className }: { value: string; className?: string }) {
  const date = new Date(value);
  return <time dateTime={value} className={cn('block whitespace-nowrap', className)}>
    {date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
    <span className="block text-xs text-muted-foreground">{date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
  </time>;
}
