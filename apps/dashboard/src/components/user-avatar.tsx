import { cn } from '@/lib/utils';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';

/** Sizes the Worker will serve. Ask for about twice the CSS size so the picture stays sharp on high-density screens. */
/** Initials scale with the circle: the base fallback is text-sm, which crowds a 24 or 32 px circle and is small in a 64 px one. */
const INITIALS_TEXT = { sm: 'text-[10px] group-data-[size=sm]/avatar:text-[10px]', md: 'text-xs', lg: 'text-xl' } as const;

export const AVATAR_PX = { sm: 64, md: 64, lg: 256 } as const;

function initials(name: string | null | undefined, email: string) {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length) return (words[0][0] + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase();
  return (email[0] ?? '?').toUpperCase();
}

/** The person's picture, shrunk by the Worker to the size shown, or their initials when they have none. */
export function UserAvatar({ url, name, email, size = 'md', className }: { url: string | null | undefined; name?: string | null; email: string; size?: keyof typeof AVATAR_PX; className?: string }) {
  return <Avatar size={size === 'sm' ? 'sm' : 'default'} className={className}>
    {url && <AvatarImage src={url + '?size=' + AVATAR_PX[size]} alt="" />}
    <AvatarFallback className={cn(INITIALS_TEXT[size])}>{initials(name, email)}</AvatarFallback>
  </Avatar>;
}
