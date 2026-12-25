import { useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Ellipsis } from 'lucide-react';
import { DataTable, SortHeader, type TableFeatures } from '@/components/data-table';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Email } from '@/components/email';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { UserAvatar } from '@/components/user-avatar';
import { getJson } from '@/lib/api';
import { welcomeHref } from '@/lib/router';

type User = { id: string; email: string; name: string | null; firstName: string | null; lastName: string | null; avatarUrl: string | null; emailVerified: string | null; createdAt: string | null; createdAtEstimated: boolean; archivedAt: string | null; role: 'admin' | 'member'; canImpersonate: boolean };
type UsersResponse = { users: User[] };

const FILTERS = [{ column: 'role', label: 'Role', options: [{ value: 'admin', label: 'Admin' }, { value: 'member', label: 'Member' }] }];
/** A narrow desk window keeps the person and the menu. A phone keeps every column and scrolls, with the menu held at the edge. */
const FOLD = { verified: 'md:@max-4xl/table:hidden', signedUp: 'md:@max-3xl/table:hidden', role: 'md:@max-xl/table:hidden', actions: 'max-md:sticky max-md:right-0 max-md:border-l max-md:bg-background' };

function SignedUp({ user }: { user: User }) {
  if (!user.createdAt) return <span className="text-muted-foreground">Unknown</span>;
  const at = new Date(user.createdAt);
  return <span className="whitespace-nowrap">{user.createdAtEstimated
    ? <span title="Not recorded when they signed up. This is the first time they were put on an event.">By {at.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' })}</span>
    : at.toLocaleString([], { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>;
}

/** `ready` is false until you are known to be an admin. Until then this shows its own loading state and asks for nothing. */
export function AdminUsersPage({ ready }: { ready: boolean }) {
  const queryClient = useQueryClient();
  const usersQuery = useQuery({ queryKey: ['admin-users'], queryFn: () => getJson<UsersResponse>('/api/admin/users'), enabled: ready });
  const impersonation = useMutation({
    mutationFn: async (userId: string) => {
      const response = await fetch('/api/admin/impersonation', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ userId }),
        signal: AbortSignal.timeout(15000)
      });
      if (!response.ok) throw new Error(response.status === 404 ? 'This account is no longer available to view.' : 'Couldn’t start a user session. Try again.');
    },
    onSuccess: () => window.location.replace('/')
  });
  const archive = useMutation({
    mutationFn: async (userId: string) => {
      const response = await fetch('/api/admin/users/' + encodeURIComponent(userId) + '/archive', { method: 'POST', signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error(response.status === 404 ? 'This account is no longer available.' : 'Couldn’t archive the user. Try again.');
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin-users'] })
  });
  const restore = useMutation({
    mutationFn: async (userId: string) => {
      const response = await fetch('/api/admin/users/' + encodeURIComponent(userId) + '/restore', { method: 'POST', signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error(response.status === 404 ? 'This account is no longer available.' : 'Couldn’t restore the user. Try again.');
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin-users'] })
  });
  const [editing, setEditing] = useState<User | null>(null);
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const saveName = useMutation({
    mutationFn: async (userId: string) => {
      const response = await fetch('/api/admin/users/' + encodeURIComponent(userId) + '/name', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ firstName: first, lastName: last }), signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error(response.status === 404 ? 'This account is no longer available.' : 'Couldn’t save the name. Try again.');
    },
    onSuccess: () => { setEditing(null); return queryClient.invalidateQueries({ queryKey: ['admin-users'] }); }
  });
  function edit(user: User) {
    saveName.reset();
    setFirst(user.firstName ?? '');
    setLast(user.lastName ?? '');
    setEditing(user);
  }
  const users = usersQuery.data?.users ?? [];
  const [archiving, setArchiving] = useState<User | null>(null);
  const columns: ColumnDef<TableFeatures, User>[] = [
    // The address is in the value only so the search finds it. Nothing draws the value.
    { id: 'user', header: ({ column }) => <SortHeader column={column} label="Name" />, accessorFn: (user) => [user.name, user.email].join(' '), filterFn: 'includesString', sortFn: 'alphanumeric',
      cell: ({ row }) => { const user = row.original; return <span className="flex min-w-32 items-center gap-2 max-md:whitespace-nowrap"><UserAvatar url={user.avatarUrl} name={user.name} size="sm" />{user.name || <span className="text-muted-foreground">No name</span>}</span>; } },
    { id: 'account', header: 'Account', cell: ({ row }) => { const user = row.original; return <span className="block min-w-36 max-w-72 wrap-anywhere"><Email value={user.email} />{user.archivedAt && <Badge variant="outline" className="ml-2 align-middle">Archived</Badge>}</span>; } },
    { id: 'role', header: ({ column }) => <SortHeader column={column} label="Role" />, accessorFn: (user) => user.role, filterFn: 'includesString', cell: ({ row }) => <Badge variant="outline">{row.original.role === 'admin' ? 'Admin' : 'Member'}</Badge> },
    { id: 'verified', header: 'Verified', cell: ({ row }) => row.original.emailVerified ? 'Yes' : 'No' },
    { id: 'signedUp', header: ({ column }) => <SortHeader column={column} label="Signed up" />, accessorFn: (user) => user.createdAt ?? '', cell: ({ row }) => <SignedUp user={row.original} /> },
    { id: 'actions', header: '', enableSorting: false, cell: ({ row }) => { const user = row.original; return <div className="flex justify-end">
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label={`More actions for ${user.email}`} />}><Ellipsis /></DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto min-w-40 pointer-coarse:min-w-48">
          <DropdownMenuGroup>
            <DropdownMenuItem className="pointer-coarse:py-3" onClick={() => { edit(user); }}>Edit name</DropdownMenuItem>
            {!user.archivedAt && <DropdownMenuItem className="pointer-coarse:py-3" disabled={!user.canImpersonate || impersonation.isPending} onClick={() => { impersonation.mutate(user.id); }}>{user.canImpersonate ? 'View as' : 'View as is unavailable'}</DropdownMenuItem>}
            {user.archivedAt && <DropdownMenuItem className="pointer-coarse:py-3" disabled={restore.isPending} onClick={() => { restore.mutate(user.id); }}>Restore</DropdownMenuItem>}
            {user.role === 'member' && !user.archivedAt && <DropdownMenuItem className="pointer-coarse:py-3" variant="destructive" disabled={archive.isPending} onClick={() => { setArchiving(user); }}>Archive</DropdownMenuItem>}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>; } }
  ];

  return <div className="space-y-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground">Viewing as a user lasts up to 15 minutes and is logged. Signing in again reactivates an archived user.</p>
      <Button variant="outline" size="sm" render={<a href={welcomeHref('name', true)} />}>Preview welcome</Button>
    </div>
    {usersQuery.isError && <p role="alert" className="text-sm text-destructive">Couldn’t load users. Try again.</p>}
    {archive.isError && <p role="alert" className="text-sm text-destructive">{archive.error.message}</p>}
    {restore.isError && <p role="alert" className="text-sm text-destructive">{restore.error.message}</p>}
    {impersonation.isError && <p role="alert" className="text-sm text-destructive">{impersonation.error.message}</p>}
    {/* An admin's table, read at a desk: a phone scrolls it sideways and drops no column (DESIGN.md, Tables on a phone). */}
    {!usersQuery.isError && /* row-click-ok: a user has no page of their own; the row holds its actions */ <DataTable columns={columns} data={users} loading={usersQuery.isPending} filterColumn="user" placeholder="Filter users…" empty={users.length ? 'No users match.' : 'No users yet.'}
      filters={FILTERS} tableClassName="max-md:min-w-3xl" fold={FOLD} />}
    <AlertDialog open={archiving !== null} onOpenChange={(open) => { if (!open) setArchiving(null); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Archive {archiving && <Email value={archiving.email} />}?</AlertDialogTitle>
          <AlertDialogDescription>They are signed out and removed from every event they track. Events nobody else tracks stop collecting, and their price history is kept. Their API tokens and connected apps stop working. If they sign in again, the account is active. Their events do not come back.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => { if (archiving) archive.mutate(archiving.id); setArchiving(null); }}>Archive user</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    <Dialog open={editing !== null} onOpenChange={(open) => { if (!open) setEditing(null); }}>
      <DialogContent>
        <form onSubmit={(event) => { event.preventDefault(); if (editing && first.trim()) saveName.mutate(editing.id); }}>
          <DialogHeader>
            <DialogTitle>Edit name</DialogTitle>
            <DialogDescription>{editing && <Email value={editing.email} />}. They can change it in their settings.</DialogDescription>
          </DialogHeader>
          <FieldGroup className="my-4">
            <Field>
              <FieldLabel htmlFor="admin-first">First name</FieldLabel>
              <Input id="admin-first" maxLength={60} required value={first} onChange={(event) => setFirst(event.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor="admin-last">Last name <span className="font-normal text-muted-foreground">(optional)</span></FieldLabel>
              <Input id="admin-last" maxLength={60} value={last} onChange={(event) => setLast(event.target.value)} />
            </Field>
            {saveName.isError && <p role="alert" className="text-sm text-destructive">{saveName.error.message}</p>}
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            <Button type="submit" disabled={!first.trim() || saveName.isPending}>{saveName.isPending ? 'Saving…' : 'Save name'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </div>;
}
