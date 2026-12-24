import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Email } from '@/components/email';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { UserAvatar } from '@/components/user-avatar';
import { getJson } from '@/lib/api';
import { welcomeHref } from '@/lib/router';

type User = { id: string; email: string; name: string | null; firstName: string | null; lastName: string | null; avatarUrl: string | null; emailVerified: string | null; createdAt: string | null; createdAtEstimated: boolean; archivedAt: string | null; role: 'admin' | 'member'; canImpersonate: boolean };
type UsersResponse = { users: User[] };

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

  return <div className="space-y-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground">Viewing as a user lasts up to 15 minutes and is logged. Signing in again reactivates an archived user.</p>
      <Button variant="outline" size="sm" render={<a href={welcomeHref('name', true)} />}>Preview welcome</Button>
    </div>
    {usersQuery.isError && <p role="alert" className="text-sm text-destructive">Couldn’t load users. Try again.</p>}
    {archive.isError && <p role="alert" className="text-sm text-destructive">{archive.error.message}</p>}
    {restore.isError && <p role="alert" className="text-sm text-destructive">{restore.error.message}</p>}
    {impersonation.isError && <p role="alert" className="text-sm text-destructive">{impersonation.error.message}</p>}
    <Table>
      <TableHeader><TableRow><TableHead className="hidden sm:table-cell">Name</TableHead><TableHead className="sm:w-80">Account</TableHead><TableHead className="hidden lg:table-cell">Role</TableHead><TableHead className="hidden 2xl:table-cell">Verified</TableHead><TableHead className="hidden lg:table-cell">Signed up</TableHead><TableHead className="text-right">Action</TableHead></TableRow></TableHeader>
      <TableBody>
        {usersQuery.isPending && Array.from({ length: 5 }, (_, index) => <TableRow key={index}><TableCell colSpan={6}><Skeleton className="h-5 w-full" /></TableCell></TableRow>)}
        {users.map((user) => <TableRow key={user.id} className={user.archivedAt ? 'text-muted-foreground' : undefined}>
          <TableCell className="hidden sm:table-cell"><span className="flex items-center gap-2"><UserAvatar url={user.avatarUrl} name={user.name} size="sm" />{user.name || <span className="text-muted-foreground">No name</span>}</span></TableCell>
          <TableCell className="max-w-72 whitespace-normal wrap-anywhere"><Email value={user.email} />{user.archivedAt && <Badge variant="outline" className="ml-2 align-middle">Archived</Badge>}</TableCell>
          <TableCell className="hidden lg:table-cell"><Badge variant="outline">{user.role === 'admin' ? 'Admin' : 'Member'}</Badge></TableCell>
          <TableCell className="hidden 2xl:table-cell">{user.emailVerified ? 'Yes' : 'No'}</TableCell>
          <TableCell className="hidden whitespace-nowrap lg:table-cell">{user.createdAt ? (user.createdAtEstimated ? <span title="Not recorded when they signed up. This is the first time they were put on an event.">By {new Date(user.createdAt).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' })}</span> : new Date(user.createdAt).toLocaleString([], { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })) : <span className="text-muted-foreground">Unknown</span>}</TableCell>
          <TableCell className="text-right"><div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" size="sm" aria-label={`Edit name for ${user.email}`} onClick={() => edit(user)}>Edit name</Button>
            {!user.archivedAt && <Button variant="outline" size="sm" disabled={!user.canImpersonate || impersonation.isPending} aria-label={`View as ${user.email}`} onClick={() => impersonation.mutate(user.id)}>
              {impersonation.isPending && impersonation.variables === user.id ? 'Starting…' : user.canImpersonate ? 'View as' : 'Unavailable'}
            </Button>}
            {user.archivedAt && <Button variant="outline" size="sm" disabled={restore.isPending} aria-label={`Restore ${user.email}`} onClick={() => restore.mutate(user.id)}>{restore.isPending && restore.variables === user.id ? 'Restoring…' : 'Restore'}</Button>}
            {user.role === 'member' && !user.archivedAt && <AlertDialog>
              <AlertDialogTrigger render={<Button variant="outline" size="sm" disabled={archive.isPending} aria-label={`Archive ${user.email}`} />}>Archive</AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Archive <Email value={user.email} />?</AlertDialogTitle>
                  <AlertDialogDescription>They are signed out and removed from every event they track. Events nobody else tracks stop collecting, and their price history is kept. Their API tokens and connected apps stop working. If they sign in again, the account is active. Their events do not come back.</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction variant="destructive" onClick={() => archive.mutate(user.id)}>Archive user</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>}
          </div></TableCell>
        </TableRow>)}
        {!usersQuery.isPending && !usersQuery.isError && users.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">No users yet.</TableCell></TableRow>}
      </TableBody>
    </Table>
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
