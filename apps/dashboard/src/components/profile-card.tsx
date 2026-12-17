import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '@/components/ui/item';
import { Switch } from '@/components/ui/switch';
import { UserAvatar } from '@/components/user-avatar';

export type Profile = { email: string; firstName: string | null; lastName: string | null; avatarUrl: string | null; shown: boolean };

const MAX_BYTES = 8 * 1024 * 1024;
const TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/** Name and picture, on the Account page. The picture is stored once and shrunk by the Worker when it is shown. */
export function ProfileCard({ profile }: { profile: Profile }) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['me'] });
  const [first, setFirst] = useState(profile.firstName ?? '');
  const [last, setLast] = useState(profile.lastName ?? '');
  const [photoError, setPhotoError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const display = [profile.firstName, profile.lastName].filter(Boolean).join(' ');

  const saveName = useMutation({
    mutationFn: async () => {
      const response = await fetch('/api/me/profile', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ firstName: first, lastName: last }), signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error('Request failed (' + response.status + ')');
    },
    onSuccess: refresh
  });
  const upload = useMutation({
    mutationFn: async (file: File) => {
      const response = await fetch('/api/me/avatar', { method: 'POST', headers: { 'content-type': file.type }, body: file, signal: AbortSignal.timeout(60000) });
      if (!response.ok) throw new Error(response.status === 413 ? 'That photo is over 8 MB.' : response.status === 415 ? 'Use a JPEG, PNG or WebP photo.' : response.status === 429 ? 'Too many uploads. Try again later.' : response.status === 503 ? 'Photos are unavailable right now.' : 'Couldn’t upload the photo. Try again.');
    },
    onSuccess: () => { setPhotoError(null); void refresh(); },
    onError: (error) => { setPhotoError(error.message); }
  });
  const remove = useMutation({
    mutationFn: async () => {
      const response = await fetch('/api/me/avatar', { method: 'DELETE', signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error('Request failed (' + response.status + ')');
    },
    onSuccess: () => { setPhotoError(null); void refresh(); },
    onError: () => { setPhotoError('Couldn’t remove the photo. Try again.'); }
  });
  const visibility = useMutation({
    mutationFn: async (shown: boolean) => {
      const response = await fetch('/api/me/visibility', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ shown }), signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error('Request failed (' + response.status + ')');
    },
    onSuccess: refresh
  });
  const busy = upload.isPending || remove.isPending;
  const dirty = first.trim() !== (profile.firstName ?? '') || last.trim() !== (profile.lastName ?? '');

  function pick(file: File | undefined) {
    if (!file) return;
    if (!TYPES.includes(file.type)) { setPhotoError('Use a JPEG, PNG or WebP photo.'); return; }
    if (file.size > MAX_BYTES) { setPhotoError('That photo is over 8 MB.'); return; }
    upload.mutate(file);
  }

  return <Card>
    <CardHeader><CardTitle>Profile</CardTitle><CardDescription>Your name and photo appear on events you track.</CardDescription></CardHeader>
    <CardContent className="flex flex-col gap-6">
      <div className="flex items-center gap-4">
        <UserAvatar url={profile.avatarUrl} name={display} email={profile.email} size="lg" className="size-16!" />
        <div className="flex flex-col items-start gap-2">
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={busy} onClick={() => input.current?.click()}>{upload.isPending && <LoaderCircle className="animate-spin" data-icon="inline-start" />}{profile.avatarUrl ? 'Change photo' : 'Upload photo'}</Button>
            {profile.avatarUrl && <Button variant="ghost" size="sm" disabled={busy} onClick={() => { remove.mutate(); }}>Remove photo</Button>}
          </div>
          <input ref={input} type="file" accept={TYPES.join(',')} className="sr-only" aria-label="Profile photo" onChange={(event) => { pick(event.target.files?.[0]); event.target.value = ''; }} />
          {photoError && <p role="alert" className="text-sm text-destructive">{photoError}</p>}
        </div>
      </div>
      <form onSubmit={(event) => { event.preventDefault(); if (first.trim() && dirty) saveName.mutate(); }}>
        <FieldGroup>
          <div className="grid gap-4 sm:grid-cols-2 sm:max-w-xl">
            <Field>
              <FieldLabel htmlFor="profile-first">First name</FieldLabel>
              <Input id="profile-first" autoComplete="given-name" maxLength={60} required value={first} onChange={(event) => { setFirst(event.target.value); saveName.reset(); }} />
            </Field>
            <Field>
              <FieldLabel htmlFor="profile-last">Last name <span className="font-normal text-muted-foreground">(optional)</span></FieldLabel>
              <Input id="profile-last" autoComplete="family-name" maxLength={60} value={last} onChange={(event) => { setLast(event.target.value); saveName.reset(); }} />
            </Field>
          </div>
          <div className="flex items-center gap-3">
            <Button type="submit" disabled={!first.trim() || !dirty || saveName.isPending}>{saveName.isPending && <LoaderCircle className="animate-spin" data-icon="inline-start" />}Save name</Button>
            {saveName.isSuccess && !dirty && <span className="text-sm text-muted-foreground">Saved.</span>}
            {saveName.isError && <span role="alert" className="text-sm text-destructive">Couldn’t save your name. Try again.</span>}
          </div>
        </FieldGroup>
      </form>
      <Item variant="outline">
        <ItemContent>
          <ItemTitle id="visibility-label">Show my name and photo</ItemTitle>
          <ItemDescription>Other people here see them in the list of who tracks an event. Your email is never shown. Turn off to appear as part of the count only.</ItemDescription>
        </ItemContent>
        <ItemActions><Switch aria-labelledby="visibility-label" checked={visibility.isPending ? visibility.variables : profile.shown} disabled={visibility.isPending} onCheckedChange={(next) => { visibility.mutate(next); }} /></ItemActions>
      </Item>
      {visibility.isError && <p role="alert" className="text-sm text-destructive">Couldn’t save that. Try again.</p>}
    </CardContent>
  </Card>;
}
