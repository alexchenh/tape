import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Item, ItemContent, ItemDescription, ItemTitle } from '@/components/ui/item';
import { Skeleton } from '@/components/ui/skeleton';
import { TapeLogo } from '@/components/tape-logo';
import { AGENT_CANNOT_ADMIN, AGENT_CANNOT_MEMBER } from '@/private-slots';

type Details = { handle: string; clientName: string; clientDomain: string | null; redirectHost: string; redirectIsLoopback: boolean; scope: string[]; account: string; admin: boolean };
type State = { kind: 'loading' } | { kind: 'ready'; details: Details } | { kind: 'sending'; clientName: string; decision: 'approve' | 'deny' } | { kind: 'error'; title: string; message: string; signIn?: boolean };

/** What a grant lets the app do. It matches what API tokens do, because both resolve to the same routes. Scopes would narrow this list. */
const CAN = [
  'See every event on Tape, its prices, and who tracks it.',
  'Track events from a CrowdVolt URL, and take snapshots and pause collection for the events you track, inside your daily limits.'
];
const ADMIN_CAN = [
  'Use your admin tools: see everyone’s email, rename, archive and restore people, and read the audit log.',
  'Pause or speed up collection for any event, or pause it for everyone.'
];
const NO_PRICES = 'Write price data. Prices come only from Tape’s own collector.';
const CANNOT = [NO_PRICES, AGENT_CANNOT_MEMBER, 'See other people’s emails or change their events.'];
const ADMIN_CANNOT = [NO_PRICES, ...(AGENT_CANNOT_ADMIN ? [AGENT_CANNOT_ADMIN] : []), 'Create API tokens or connect other apps.'];

const ERROR_COPY: Record<string, { title: string; message: string }> = {
  invalid_authorization_request: { title: 'This request isn’t valid', message: 'The app’s request was incomplete or came from an app Tape doesn’t know. Go back to the app and start again.' },
  consent_expired: { title: 'This request expired', message: 'Approval links work once, for ten minutes, in the browser that opened them. Go back to the app and start again.' },
  oauth_unavailable: { title: 'App connections are off', message: 'This Tape server isn’t set up to connect apps. Use an API token instead.' }
};

/** The page an MCP client sends the browser to. Sign-in has already happened (the Worker redirects to it first). */
export function ConsentPage() {
  // The details load once, and a failed load is a result to show, not an error to retry: the approval link may only work once.
  const consent = useQuery({
    queryKey: ['oauth-consent', window.location.search],
    staleTime: Infinity,
    gcTime: 0,
    queryFn: async (): Promise<State> => {
      const response = await fetch('/api/oauth/consent' + window.location.search, { cache: 'no-store' });
      const data = await response.json().catch(() => ({})) as Partial<Details> & { error?: string; description?: string };
      if (response.ok) return { kind: 'ready', details: data as Details };
      if (data.error === 'viewer_auth_required') return { kind: 'error', title: 'Your session expired', message: 'Sign in again to continue connecting the app.', signIn: true };
      return { kind: 'error', ...(ERROR_COPY[data.error ?? ''] ?? { title: 'Couldn’t start the connection', message: 'Try again from the app.' }) };
    }
  });
  const [decided, setState] = useState<State | null>(null);
  const state: State = decided ?? (consent.isPending ? { kind: 'loading' } : consent.isError ? { kind: 'error', title: 'Couldn’t reach Tape', message: 'Check your connection and try again.' } : consent.data);

  async function decide(details: Details, decision: 'approve' | 'deny') {
    setState({ kind: 'sending', clientName: details.clientName, decision });
    try {
      const response = await fetch('/api/oauth/consent', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ handle: details.handle, decision }) });
      const data = await response.json().catch(() => ({})) as { redirectTo?: string; error?: string };
      if (!response.ok || !data.redirectTo) {
        const copy = ERROR_COPY[data.error ?? ''] ?? { title: 'Couldn’t finish', message: 'Try again from the app.' };
        setState({ kind: 'error', ...copy });
        return;
      }
      window.location.assign(data.redirectTo);
    } catch { setState({ kind: 'error', title: 'Couldn’t reach Tape', message: 'Check your connection and try again.' }); }
  }

  return <div className="flex min-h-svh flex-col items-center justify-center gap-6 bg-muted p-6 text-foreground md:p-10">
    <div className="flex w-full max-w-md flex-col items-center gap-6">
      {/* link-ok: the logo */}
      <a href="/" aria-label="Tape home" className="rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"><TapeLogo className="size-14" /></a>
      {state.kind === 'loading' && <Card className="w-full"><CardHeader><Skeleton className="h-6 w-3/4" /><Skeleton className="h-4 w-full" /></CardHeader><CardContent className="space-y-3"><Skeleton className="h-14 w-full" /><Skeleton className="h-24 w-full" /></CardContent></Card>}
      {state.kind === 'error' && <Card className="w-full">
        <CardHeader className="text-center"><CardTitle className="text-xl">{state.title}</CardTitle><CardDescription>{state.message}</CardDescription></CardHeader>
        <CardFooter><Button className="w-full" variant="outline" render={<a href={state.signIn ? '/api/auth/signin?callbackUrl=' + encodeURIComponent(window.location.pathname + window.location.search) : '/'} />}>{state.signIn ? 'Sign in' : 'Back to Tape'}</Button></CardFooter>
      </Card>}
      {state.kind === 'sending' && <Card className="w-full">
        <CardHeader className="text-center"><CardTitle className="text-xl">{state.decision === 'approve' ? 'Returning to ' + state.clientName : 'Request declined'}</CardTitle><CardDescription>If nothing happens, switch back to the app. You can close this tab.</CardDescription></CardHeader>
      </Card>}
      {state.kind === 'ready' && <Consent details={state.details} onDecide={(decision) => void decide(state.details, decision)} />}
    </div>
  </div>;
}

function Consent({ details, onDecide }: { details: Details; onDecide: (decision: 'approve' | 'deny') => void }) {
  return <Card className="w-full">
    <CardHeader className="text-center">
      <CardTitle className="text-xl">Connect {details.clientName} to Tape?</CardTitle>
      <CardDescription>It will act as {details.account}.</CardDescription>
    </CardHeader>
    <CardContent className="space-y-4">
      <Item variant="outline">
        <ItemContent>
          <ItemTitle>Sends access to {details.redirectHost}</ItemTitle>
          <ItemDescription>{details.clientDomain ? 'Published by ' + details.clientDomain + '.' : details.clientName + ' registered itself, so Tape can’t confirm who made it.'}</ItemDescription>
        </ItemContent>
      </Item>
      {details.redirectIsLoopback && <Alert>
        <AlertTitle>This app runs on your computer</AlertTitle>
        <AlertDescription>Continue only if you just started connecting it from there. Any program on your computer could be listening.</AlertDescription>
      </Alert>}
      <div className="space-y-2 text-sm">
        {/* oxlint-disable-next-line react/forbid-elements -- labels a list inside the consent card */}
        <h2 className="font-medium">It will be able to</h2>
        <ul className="list-disc space-y-1 pl-5 text-muted-foreground">{(details.admin ? [...CAN, ...ADMIN_CAN] : CAN).map((line) => <li key={line}>{line}</li>)}</ul>
      </div>
      <div className="space-y-2 text-sm">
        {/* oxlint-disable-next-line react/forbid-elements -- labels a list inside the consent card */}
        <h2 className="font-medium">It won’t be able to</h2>
        <ul className="list-disc space-y-1 pl-5 text-muted-foreground">{(details.admin ? ADMIN_CANNOT : CANNOT).map((line) => <li key={line}>{line}</li>)}</ul>
      </div>
    </CardContent>
    <CardFooter className="flex-col gap-3">
      <div className="grid w-full grid-cols-2 gap-2">
        <Button variant="outline" onClick={() => onDecide('deny')}>Deny</Button>
        <Button onClick={() => onDecide('approve')}>Allow access</Button>
      </div>
      <p className="text-center text-xs text-muted-foreground">You can disconnect it any time in Agent access under Settings.</p>
    </CardFooter>
  </Card>;
}
