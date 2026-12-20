import { ChevronsUpDown, CircleUserRound, LogOut, Settings, UserRound } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from '@/components/ui/sidebar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { UserAvatar } from '@/components/user-avatar';

export type AccountMenuUser = { email: string; name: string; avatarUrl: string | null };

/** What to call someone: their name, or the part of their email before the @. */
export const displayName = (name: string, email: string) => name.trim() || email.split('@')[0] || email;

const PausedDot = ({ label, className }: { label: string; className?: string }) => <span className={'size-2 shrink-0 rounded-full bg-amber-500 ' + (className ?? '')} role="img" aria-label={label} />;

function Identity({ user }: { user: AccountMenuUser | null }) {
  return <>
    {user ? <UserAvatar url={user.avatarUrl} name={user.name} email={user.email} /> : <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-sidebar-accent group-data-[collapsible=icon]:bg-transparent"><UserRound className="size-4" /></span>}
    <span className="grid min-w-0 flex-1 text-left leading-tight">
      <span className="truncate text-sm font-medium">{user ? displayName(user.name, user.email) : 'Account'}</span>
      <span className="truncate text-xs text-muted-foreground">{user ? user.email : 'Menu'}</span>
    </span>
  </>;
}

/** The sidebar footer's account menu (shadcn's nav-user): the person, Account, Settings and Log out. */
export function AccountMenu({ user, active, collectionPaused, signingOut, onSignOut }: { user: AccountMenuUser | null; active: 'account' | 'settings' | null; collectionPaused: boolean; signingOut: boolean; onSignOut: () => void }) {
  const { isMobile, state } = useSidebar();
  return <SidebarMenu>
    <SidebarMenuItem>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger render={<DropdownMenuTrigger render={<SidebarMenuButton size="lg" aria-label="Account menu" isActive={active !== null} className="data-popup-open:bg-sidebar-accent data-popup-open:text-sidebar-accent-foreground" />} />}>
            <Identity user={user} />
            {collectionPaused && <PausedDot label="Collection paused" className="group-data-[collapsible=icon]:absolute group-data-[collapsible=icon]:top-1.5 group-data-[collapsible=icon]:right-1.5" />}
            <ChevronsUpDown className="ml-auto size-4 shrink-0 group-data-[collapsible=icon]:hidden" />
          </TooltipTrigger>
          <TooltipContent side="right" align="center" hidden={state !== 'collapsed' || isMobile}>Account menu</TooltipContent>
        </Tooltip>
        <DropdownMenuContent className="min-w-56 rounded-lg" side={isMobile ? 'bottom' : 'right'} align="end" sideOffset={4}>
          <DropdownMenuGroup>
            <DropdownMenuLabel className="p-0 font-normal">
              <div className="flex items-center gap-2 px-1 py-1.5 text-left text-sm"><Identity user={user} /></div>
            </DropdownMenuLabel>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem render={<a href="/account" aria-current={active === 'account' ? 'page' : undefined} />}><CircleUserRound />Account</DropdownMenuItem>
            <DropdownMenuItem render={<a href="/settings" aria-current={active === 'settings' ? 'page' : undefined} />}><Settings />Settings{collectionPaused && <PausedDot label="Collection paused" className="ml-auto" />}</DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem disabled={signingOut} onClick={onSignOut}><LogOut />{signingOut ? 'Signing out…' : 'Log out'}</DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </SidebarMenuItem>
  </SidebarMenu>;
}
