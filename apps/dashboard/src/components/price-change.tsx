import { cn } from '@/lib/utils';

/** How far a price has moved, in the colors of DESIGN.md: up, down, or flat. */
export function PriceChange({ cents, className }: { cents: number; className?: string }) {
  if (cents === 0) return <span className={cn('text-muted-foreground', className)}>Flat</span>;
  return <span className={cn(cents > 0 ? 'text-chart-3' : 'text-destructive', className)}>{cents > 0 ? '+' : '−'}${(Math.abs(cents) / 100).toFixed(2)}</span>;
}
