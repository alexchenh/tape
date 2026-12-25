import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

// How a text link looks and reacts, everywhere (DESIGN.md, Links). `inline` sits in running text and is always underlined.
// `title` is a name that heads a card or a row: underlined once you point at it. Both turn the accent's text color on hover, and an
// inline link's underline goes from faint to solid, since in light mode that color is the ink most text already is.
// That color is `!` because Alert, Dialog and other containers set their own on any link inside them.
const BASE = 'rounded-sm underline-offset-4 outline-none transition-colors hover:text-primary! focus-visible:ring-2 focus-visible:ring-ring';
const LOOK = { inline: cn(BASE, 'underline decoration-current/40 hover:decoration-current'), title: cn(BASE, 'hover:underline') };
type Look = { variant?: keyof typeof LOOK };

export function TextLink({ variant = 'inline', className, ...props }: ComponentProps<'a'> & Look) {
  return <a className={cn(LOOK[variant], className)} {...props} />;
}

/** The same look for words that run an action and have no address, such as "Try again". */
export function TextButton({ variant = 'inline', className, ...props }: ComponentProps<'button'> & Look) {
  return <button type="button" className={cn(LOOK[variant], 'text-left disabled:pointer-events-none disabled:opacity-50', className)} {...props} />;
}
