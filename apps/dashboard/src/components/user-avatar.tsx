import { UserRound } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';

/** Sizes the Worker will serve. Ask for about twice the CSS size so the picture stays sharp on high-density screens. */
/** Initials scale with the circle: the base fallback is text-sm, which crowds a 24 or 32 px circle and is small in a 64 px one. */
const INITIALS_TEXT = { sm: 'text-[10px] group-data-[size=sm]/avatar:text-[10px]', md: 'text-xs', lg: 'text-xl' } as const;

export const AVATAR_PX = { sm: 64, md: 64, lg: 256 } as const;

/** A name's initials, or nothing: an address's first letter would show part of it on a shared screen. */
function initials(name: string | null | undefined) {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
  return words.length ? (words[0][0] + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase() : null;
}

/** The person's picture, shrunk by the Worker to the size shown, or their initials, or a person icon when there is no name. */
export function UserAvatar({ url, name, size = 'md', className }: { url: string | null | undefined; name?: string | null; size?: keyof typeof AVATAR_PX; className?: string }) {
  return <Avatar size={size === 'sm' ? 'sm' : 'default'} className={className}>
    {url && <AvatarImage src={url + '?size=' + AVATAR_PX[size]} alt="" />}
    <AvatarFallback className={cn(INITIALS_TEXT[size])}>{initials(name) ?? <UserRound className="size-1/2" aria-hidden />}</AvatarFallback>
  </Avatar>;
}
