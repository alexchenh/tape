import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { HEADING_CLASS, STEP_CLASS, stepLabel, WelcomeFrame } from '@/components/welcome-frame';

/** Shown once to a new sign-up, before anything else: a first name (required) and a last name (optional). */
export function NameForm({ email, steps, preview, onSaved }: { email: string; steps: number | null; preview?: boolean; onSaved: () => void }) {
  const queryClient = useQueryClient();
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const save = useMutation({
    mutationFn: async () => {
      const response = await fetch('/api/me/profile', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ firstName: first, lastName: last }), signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error('Request failed (' + response.status + ')');
    },
    onSuccess: () => { onSaved(); return queryClient.invalidateQueries({ queryKey: ['me'] }); }
  });
  return <WelcomeFrame preview={preview}>
    <p className={STEP_CLASS}>{stepLabel(1, steps)}</p>
    <div className="flex flex-col gap-2">
      {/* oxlint-disable-next-line react/forbid-elements -- a welcome screen, not a page */}
      <h1 className={HEADING_CLASS}>What should we call you?</h1>
      <p className="text-sm text-muted-foreground">Signed in as {email}. Other people see your first name and last initial on events you track. You can hide that in Settings, under Profile.</p>
    </div>
    <form onSubmit={(event) => { event.preventDefault(); if (!first.trim()) return; if (preview) onSaved(); else save.mutate(); }}>
      <FieldGroup className="gap-6">
        <Field>
          <FieldLabel htmlFor="first-name">First name</FieldLabel>
          <Input id="first-name" name="firstName" autoComplete="given-name" maxLength={60} required autoFocus value={first} onChange={(event) => { setFirst(event.target.value); }} />
        </Field>
        <Field>
          <FieldLabel htmlFor="last-name">Last name <span className="font-normal text-muted-foreground">(optional)</span></FieldLabel>
          <Input id="last-name" name="lastName" autoComplete="family-name" maxLength={60} value={last} onChange={(event) => { setLast(event.target.value); }} />
        </Field>
        {save.isError && <p role="alert" className="text-sm text-destructive">Couldn’t save your name. Try again.</p>}
        <Field>
          <Button type="submit" disabled={!first.trim() || save.isPending}>{save.isPending && <LoaderCircle className="animate-spin" data-icon="inline-start" />}Continue</Button>
        </Field>
      </FieldGroup>
    </form>
  </WelcomeFrame>;
}
