import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { createRoot } from 'react-dom/client';
import { AuthNotice } from '@/components/auth-notice';
import { LoginForm } from '@/components/login-form';
import { queryClient } from '@/lib/api';
import './styles.css';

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
  const csrf = csrfQuery.data ?? null;
  const error = csrfQuery.isError;
  return <div className="flex min-h-svh flex-col items-center justify-center gap-6 bg-muted p-6 text-foreground md:p-10">
    <div className="w-full max-w-sm">{path.endsWith('/verify-request') ? <AuthNotice kind="verify" /> : path.endsWith('/error') ? <AuthNotice kind="error" error={signInError} /> : <LoginForm csrf={csrf} unavailable={error} error={signInError} callbackUrl={callbackUrl} />}</div>
  </div>;
}

createRoot(document.getElementById('root')!).render(<QueryClientProvider client={queryClient}><SignIn /></QueryClientProvider>);
