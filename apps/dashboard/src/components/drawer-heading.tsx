import type { ReactNode } from 'react';
import { DrawerDescription, DrawerHeader, DrawerTitle } from '@/components/ui/drawer';

/**
 * The title of a bottom drawer: at the left, with as much room under it as above. shadcn's header centres it on a bottom
 * drawer and leaves no room under it, so every drawer takes this one and they cannot differ.
 */
export function DrawerHeading({ title, description }: { title: ReactNode; description?: ReactNode }) {
  return <DrawerHeader className="p-4 group-data-[swipe-axis=y]/drawer-popup:text-left">
    <DrawerTitle>{title}</DrawerTitle>
    {description && <DrawerDescription>{description}</DrawerDescription>}
  </DrawerHeader>;
}
