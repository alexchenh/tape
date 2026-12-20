import pluralize from 'pluralize';
import { renderEmail } from './email-layout.ts';

type Built = { subject: string; text: string; html: string };

const footer = 'You get this because you run Tape.';

/** A person's feedback, with a Reply button that opens their address in a mail app. */
export function feedbackEmail({ origin, from, userId, message }: { origin: string; from: string; userId: string; message: string }): Built {
  return {
    subject: 'Tape feedback',
    text: `From: ${from}\nUser ID: ${userId}\n\n${message}`,
    html: renderEmail({
      origin, preheader: message.slice(0, 120), title: 'New feedback', lead: 'Sent from the feedback form in Tape.', details: [['From', from], ['User ID', userId]], quote: message,
      button: { label: 'Reply', url: `mailto:${encodeURIComponent(from)}?subject=${encodeURIComponent('Re: Tape feedback')}` }, footer
    })
  };
}

/** A new person signed up. `total` is how many accounts exist now, when it could be counted. */
export function signupEmail({ origin, email, total }: { origin: string; email: string; total: number | null }): Built {
  return {
    subject: total ? `New Tape sign-up (${total} total)` : 'New Tape sign-up',
    text: `${email} just signed up for Tape.${total ? `\n\nThat is ${pluralize('user', total, true)} in total.` : ''}`,
    html: renderEmail({
      origin, preheader: `${email} just signed up.`, title: 'New sign-up', lead: `${email} just signed up for Tape.`,
      ...(total ? { details: [['Users in total', String(total)] as [string, string]] } : {}),
      button: { label: 'Open users', url: origin + '/admin/users' }, footer
    })
  };
}

/** The saved CrowdVolt login expired. `origin` is null when the app has no public address to link to. */
export function sessionExpiryEmail({ origin, checkedAt }: { origin: string | null; checkedAt: string }): Built {
  const lead = 'Your saved CrowdVolt login expired. Reconnect it from the CrowdVolt connection settings in Tape. Price collection isn’t affected.';
  return {
    subject: 'Your CrowdVolt session needs attention',
    text: `${lead}${origin ? `\n\n${origin}/` : ''}\n\nThe last session check was ${checkedAt}.`,
    html: renderEmail({
      origin: origin ?? 'http://localhost:8787', preheader: 'Reconnect it from the CrowdVolt connection settings. Price collection isn’t affected.', title: 'Your CrowdVolt session needs attention', lead,
      details: [['Last checked', new Date(checkedAt).toLocaleString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })]], ...(origin ? { button: { label: 'Open settings', url: origin + '/settings/crowdvolt' } } : {}), footer
    })
  };
}
