import { createContext, useContext } from 'react';

/** A price of yours drawn across an event's price chart. */
export type PriceMark = { id: string; side: 'ask' | 'bid'; priceCents: number; name: string; /** Drawn only while its row is pointed at, in dots. */ onPoint?: boolean };

/** Which mark is being pointed at. The setter is its own context, so a row does not redraw each time the other changes. */
export const ShownMarkContext = createContext<string | null>(null);
export const ShowMarkContext = createContext<(id: string | null) => void>(() => {});

/** Handlers for the row a mark belongs to: hover, tap or focus brings its line forward. Does nothing where there is no chart. */
export function useShowsMark(id: string) {
  const show = useContext(ShowMarkContext);
  const on = () => { show(id); }, off = () => { show(null); };
  return { onMouseEnter: on, onMouseLeave: off, onFocus: on, onBlur: off };
}
