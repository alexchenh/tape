import { ChevronsUpDown, LogOut, MessageSquareText, Settings, UserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from '@/components/ui/sidebar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Email } from '@/components/email';
import { UserAvatar } from '@/components/user-avatar';

export type AccountMenuUser = { email: string; name: string; avatarUrl: string | null };

const PausedDot = ({ label, className }: { label: string; className?: string }) => <span className={'size-2 shrink-0 rounded-full bg-amber-500 ' + (className ?? '')} role="img" aria-label={label} />;

/** `locked` in the sidebar button, which cannot hold another button: the address stays hidden there and opens in the menu. */
function Identity({ user, locked = false }: { user: AccountMenuUser | null; locked?: boolean }) {
  return <>
    {user ? <UserAvatar url={user.avatarUrl} name={user.name} /> : <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-sidebar-accent group-data-[collapsible=icon]:bg-transparent"><UserRound className="size-4" /></span>}
    <span className="grid min-w-0 flex-1 text-left leading-tight">
      <span className="truncate text-sm font-medium">{user?.name.trim() || 'Account'}</span>
      <span className="truncate text-xs text-muted-foreground">{user ? <Email value={user.email} locked={locked} /> : 'Menu'}</span>
    </span>
  </>;
}

/** The account menu: the person, Settings, Send feedback and Log out. It sits in the sidebar footer (shadcn's nav-user), and `compact` is the avatar in a phone's header. */
export function AccountMenu({ compact = false, user, active, collectionPaused, signingOut, onFeedback, onSignOut }: { compact?: boolean; user: AccountMenuUser | null; active: 'settings' | null; collectionPaused: boolean; signingOut: boolean; onFeedback: () => void; onSignOut: () => void }) {
  const { isMobile, state } = useSidebar();
  const menu = <DropdownMenuContent className="min-w-56 rounded-lg" side={isMobile ? 'bottom' : 'right'} align="end" sideOffset={4}>
    <DropdownMenuGroup>
      <DropdownMenuLabel className="p-0 font-normal">
        <div className="flex items-center gap-2 px-1 py-1.5 text-left text-sm"><Identity user={user} /></div>
      </DropdownMenuLabel>
    </DropdownMenuGroup>
    <DropdownMenuSeparator />
    <DropdownMenuGroup>
      <DropdownMenuItem render={<a href="/settings" aria-current={active === 'settings' ? 'page' : undefined} />}><Settings />Settings{collectionPaused && <PausedDot label="Collection paused" className="ml-auto" />}</DropdownMenuItem>
      <DropdownMenuItem onClick={onFeedback}><MessageSquareText />Send feedback</DropdownMenuItem>
    </DropdownMenuGroup>
    <DropdownMenuSeparator />
    <DropdownMenuGroup>
      <DropdownMenuItem disabled={signingOut} onClick={onSignOut}><LogOut />{signingOut ? 'Signing out…' : 'Log out'}</DropdownMenuItem>
    </DropdownMenuGroup>
  </DropdownMenuContent>;
  if (compact) return <DropdownMenu>
    <DropdownMenuTrigger render={<Button variant="ghost" size="icon" className="relative" aria-label="Account menu" />}>
      {user ? <UserAvatar url={user.avatarUrl} name={user.name} /> : <UserRound />}
      {collectionPaused && <PausedDot label="Collection paused" className="absolute top-0 right-0" />}
    </DropdownMenuTrigger>
    {menu}
  </DropdownMenu>;
  return <SidebarMenu>
    <SidebarMenuItem>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger render={<DropdownMenuTrigger render={<SidebarMenuButton size="lg" aria-label="Account menu" isActive={active !== null} className="data-popup-open:bg-sidebar-accent data-popup-open:text-sidebar-accent-foreground" />} />}>
            <Identity user={user} locked />
            {collectionPaused && <PausedDot label="Collection paused" className="group-data-[collapsible=icon]:absolute group-data-[collapsible=icon]:top-1.5 group-data-[collapsible=icon]:right-1.5" />}
            <ChevronsUpDown className="ml-auto size-4 shrink-0 group-data-[collapsible=icon]:hidden" />
          </TooltipTrigger>
          <TooltipContent side="right" align="center" hidden={state !== 'collapsed' || isMobile}>Account menu</TooltipContent>
        </Tooltip>
        {menu}
      </DropdownMenu>
    </SidebarMenuItem>
  </SidebarMenu>;
}
