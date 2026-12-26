import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { createRoot } from 'react-dom/client';
import { AuthNotice, ConfirmSignIn } from '@/components/auth-notice';
import { LegalPage } from '@/components/legal-page';
import { LoginForm } from '@/components/login-form';
import { LEGAL } from '@/legal-content';
import { queryClient } from '@/lib/api';
import './styles.css';

// The terms and privacy pages are drawn here too, so they can be read before there is an account.
const legal = LEGAL && (location.pathname === '/terms' ? LEGAL.terms : location.pathname === '/privacy' ? LEGAL.privacy : null);
if (legal) document.title = legal.title + ' · Tape';

/** An emailed link opened in a browser that did not ask for it. The server serves this page at the link's own address. */
const openedLink = /\/callback\/+email\/*$/.test(location.pathname) ? new URLSearchParams(location.search) : null;

function SignIn() {
  const path = location.pathname;
  const signInError = new URLSearchParams(location.search).get('error');
  // Where to go after signing in, for pages that send people here (such as connecting an app). Same-site paths only.
  const requested = new URLSearchParams(location.search).get('callbackUrl') ?? '/';
  const callbackUrl = /^\/(?![/\\])/.test(requested) ? requested : '/';
  const csrfQuery = useQuery({
    queryKey: ['csrf'],
    enabled: path === '/api/auth/signin',
    queryFn: async () => {
      const response = await fetch('/api/auth/csrf', { cache: 'no-store' });
      if (!response.ok) throw new Error();
      const data = await response.json() as { csrfToken: string };
      if (!data.csrfToken) throw new Error();
      return data.csrfToken;
    }
  });
  // Which ways in are set up here. Email always is; Google only once it has its secrets.
  const providers = useQuery({
    queryKey: ['providers'],
    enabled: path === '/api/auth/signin',
    queryFn: async () => (await (await fetch('/api/auth/providers', { cache: 'no-store' })).json()) as Record<string, unknown>
  });
  const csrf = csrfQuery.data ?? null;
  const error = csrfQuery.isError;
  return <div className="flex min-h-svh flex-col items-center justify-center gap-6 bg-muted p-6 text-foreground md:p-10">
    <div className="w-full max-w-sm">{openedLink ? <ConfirmSignIn link={openedLink} /> : path.endsWith('/verify-request') ? <AuthNotice kind="verify" /> : path.endsWith('/error') ? <AuthNotice kind="error" error={signInError} /> : <LoginForm csrf={csrf} google={!!providers.data?.google} legal={!!LEGAL} unavailable={error} error={signInError} callbackUrl={callbackUrl} />}</div>
  </div>;
}

createRoot(document.getElementById('root')!).render(legal ? <LegalPage document={legal} contact={LEGAL!.contact} /> : <QueryClientProvider client={queryClient}><SignIn /></QueryClientProvider>);
