import { Button } from '@/components/ui/button';

type Props = { onClick: () => void } & (
  /** How many rows this click adds, or `'fewer'` to put them away again. */
  | { count: number | 'fewer'; loading?: never }
  /** A list the server pages, where how many are left isn't known. */
  | { count?: never; loading: boolean });

/**
 * The control under a list that shows more of it, or less again. It sits at the left with its words on the list's edge, and
 * it writes those words itself (DESIGN.md, Lists). The `lists/use-list-more` lint rule sends such a control here.
 */
export function ListMore({ onClick, count, loading }: Props) {
  const words = count === undefined ? (loading ? 'Loading…' : 'Load more') : count === 'fewer' ? 'Show fewer' : `Show ${count} more`;
  // The negative margin takes back the button's padding, so the words line up and the hover fill reaches past them.
  return <Button type="button" variant="ghost" size="sm" className="-ml-2.5 self-start justify-self-start" disabled={loading} onClick={onClick}>{words}</Button>;
}
