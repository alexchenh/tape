import { renderEmail } from './email-layout.ts';

/** The sign-in email: a plain-text body plus an HTML version in the shared email layout. */
export function signInEmail(url: string): { text: string; html: string } {
  const text = `Sign in to Tape\n\nOpen this link to sign in. It expires in 15 minutes and works once:\n\n${url}\n\nDidn't ask for this? You can ignore this email.`;
  const html = renderEmail({
    origin: new URL(url).origin,
    preheader: 'Your sign-in link expires in 15 minutes.',
    title: 'Sign in to Tape',
    lead: 'Use the button below to sign in. The link expires in 15 minutes and works once.',
    button: { label: 'Sign in', url },
    showLink: true,
    footer: 'Didn’t ask for this? You can ignore this email.'
  });
  return { text, html };
}
