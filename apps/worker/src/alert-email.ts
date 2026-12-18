import { renderEmail } from './email-layout.ts';

export const money = (cents: number) => '$' + (cents / 100).toFixed(2);

export type PriceAlertEmail = {
  eventTitle: string; side: 'ask' | 'bid'; ticketType: string | null; direction: 'below' | 'above';
  targetCents: number; valueCents: number; observedAt: string; timeZone: string; url: string;
  /** The notification this email is about. Following the link in the email marks it read. */
  notificationId: string;
};

const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

/** What the alert says it watches: "best ask for General Admission at or below $54.00". */
export function alertSentence(alert: { side: 'ask' | 'bid'; ticketType: string | null; direction: 'below' | 'above'; targetCents: number }) {
  return `best ${alert.side}${alert.ticketType ? ' for ' + alert.ticketType : ''} ${alert.direction === 'below' ? 'at or below' : 'at or above'} ${money(alert.targetCents)}`;
}

/**
 * The email an alert sends: plain text plus an HTML version in the shared email layout. The link opens the event page, where alerts are managed, by way of
 * a route that marks the notification read, so a notification is read once its email's link is followed.
 */
export function priceAlertEmail(alert: PriceAlertEmail): { subject: string; text: string; html: string } {
  const seen = new Date(alert.observedAt).toLocaleString('en-US', { timeZone: alert.timeZone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  const headline = `${alert.eventTitle}: best ${alert.side} is ${money(alert.valueCents)}`;
  const watching = alertSentence(alert);
  const origin = new URL(alert.url).origin;
  const opened = `${origin}/api/notifications/${encodeURIComponent(alert.notificationId)}/open`;
  const manage = 'You get one email when a price reaches your alert, and another only after it has moved away and come back. Change or remove alerts in the Alerts section of the event page.';
  const text = `${headline}\n\nYour alert: ${watching}.\nSeen in the snapshot from ${seen}.\n\nOpen the event: ${opened}\n\n${manage}`;
  const html = renderEmail({
    origin,
    preheader: `${alert.eventTitle}: your alert, ${watching}, was reached.`,
    title: `Best ${alert.side} is ${money(alert.valueCents)}`,
    lead: alert.eventTitle,
    details: [['Your alert', capitalize(watching)], ['Seen', seen]],
    button: { label: 'Open the event', url: opened },
    showLink: true,
    footer: manage
  });
  return { subject: `Tape alert for ${headline}`, text, html };
}
