import type { PriceMark } from './price-marks.ts';
import pluralize from 'pluralize';

export type AlertSide = 'ask' | 'bid';
export type AlertDirection = 'below' | 'above';
export type AlertRule = { side: AlertSide; ticketType: string | null; direction: AlertDirection; priceCents: number };
export type Alert = AlertRule & { id: string; matched: boolean; lastSentAt: string | null };
/** An alert with its event, as the all-events list returns it. */
export type AlertWithEvent = Alert & { event: { id: string; title: string; venue: string; startsAt: string; ended: boolean } };

/** The most alerts one person can have on one event. Keep in step with MAX_ALERTS_PER_EVENT in the worker. */
export const MAX_ALERTS_PER_EVENT = 10;
export const MAX_DOLLARS = 100_000;

export const money = (cents: number) => '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const alertSentence = (rule: AlertRule) => `Best ${rule.side} ${rule.direction === 'below' ? 'at or below' : 'at or above'} ${money(rule.priceCents)}`;
export const alertStatus = (alert: Pick<Alert, 'matched'>) => alert.matched ? 'Reached' : 'Waiting';

/** Dollars typed by a person to whole cents, or null when it is not a price between a cent and the cap. */
export function parseDollars(text: string): number | null {
  const cleaned = text.trim().replace(/^\$/, '').replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const cents = Math.round(Number(cleaned) * 100);
  return cents >= 1 && cents <= MAX_DOLLARS * 100 ? cents : null;
}

/** "5 minutes ago", for when an alert last fired. Anything over a month old, or in the future, is shown as a date. */
export function relativeTime(iso: string, now: number): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return '—';
  const minutes = Math.floor((now - then) / 60_000);
  const unit = (count: number, name: string) => `${pluralize(name, count, true)} ago`;
  if (minutes < 0) return new Date(then).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  if (minutes < 1) return 'just now';
  if (minutes < 60) return unit(minutes, 'minute');
  if (minutes < 60 * 24) return unit(Math.floor(minutes / 60), 'hour');
  if (minutes < 60 * 24 * 30) return unit(Math.floor(minutes / (60 * 24)), 'day');
  return new Date(then).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

/** The events an alert can be added to: ones the person tracks that have not ended, soonest first. */
export function pickableEvents<T extends { tracking: boolean; ended: boolean; startsAt: string }>(events: T[]): T[] {
  return events.filter((event) => event.tracking && !event.ended).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
}

/** How many more alerts can go on an event, given the ones the person has on it. */
export const alertsLeft = (alerts: Array<{ event: { id: string } }>, eventId: string) => Math.max(0, MAX_ALERTS_PER_EVENT - alerts.filter((alert) => alert.event.id === eventId).length);

/** The alerts the chart of one ticket type can show, each while its row is pointed at. One for any ticket type shows on each. */
export const alertMarks = (alerts: readonly Alert[], ticketType: string | null): PriceMark[] => alerts
  .filter((alert) => alert.ticketType === null || alert.ticketType === ticketType)
  .map((alert) => ({ id: alert.id, side: alert.side, priceCents: alert.priceCents, name: 'Your alert ' + money(alert.priceCents), onPoint: true }));

