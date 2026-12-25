import { Badge } from '@/components/ui/badge';

/** How many things are open behind a way into a page. Draws nothing for none. */
export function CountBadge({ count, className }: { count?: number; className?: string }) {
  if (!count) return null;
  return <Badge className={className}><span className="tabular-nums">{count > 99 ? '99+' : count}</span><span className="sr-only"> open</span></Badge>;
}
