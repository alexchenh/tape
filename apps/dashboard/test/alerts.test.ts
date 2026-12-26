import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { alertMarks, alertsLeft, alertSentence, alertStatus, money, parseDollars, pickableEvents, relativeTime } from '../src/lib/alerts.ts';

test('a typed price becomes whole cents, or nothing when it is not a price', () => {
  assert.equal(parseDollars('125.5'), 12550);
  assert.equal(parseDollars(' $1,250 '), 125000);
  assert.equal(parseDollars('0.01'), 1);
  assert.equal(parseDollars('100000'), 10_000_000);
  for (const bad of ['', '0', '0.00', 'abc', '1.234', '-5', '100000.01', '1e3']) assert.equal(parseDollars(bad), null, bad);
});

test('an alert reads as a sentence with its status', () => {
  assert.equal(alertSentence({ side: 'ask', direction: 'below', priceCents: 12550, ticketType: null }), 'Best ask at or below $125.50');
  assert.equal(alertSentence({ side: 'bid', direction: 'above', priceCents: 100, ticketType: 'VIP' }), 'Best bid at or above $1.00');
  assert.equal(money(1234567), '$12,345.67');
  assert.equal(alertStatus({ matched: true }), 'Reached');
  assert.equal(alertStatus({ matched: false }), 'Waiting');
});

test('the last time an alert fired is said in the nearest unit, and old or future times are dates', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  const ago = (ms: number) => relativeTime(new Date(now - ms).toISOString(), now);
  assert.equal(ago(20_000), 'just now');
  assert.equal(ago(60_000), '1 minute ago');
  assert.equal(ago(5 * 60_000), '5 minutes ago');
  assert.equal(ago(60 * 60_000), '1 hour ago');
  assert.equal(ago(23 * 60 * 60_000), '23 hours ago');
  assert.equal(ago(24 * 60 * 60_000), '1 day ago');
  assert.equal(ago(29 * 24 * 60 * 60_000), '29 days ago');
  assert.match(ago(40 * 24 * 60 * 60_000), /2026/);
  assert.match(relativeTime('2027-01-10T12:00:00Z', now), /2027/);
  assert.equal(relativeTime('not a date', now), '—');
});

test('only tracked events that have not ended can be picked, soonest first', () => {
  const event = (id: string, startsAt: string, tracking = true, ended = false) => ({ id, startsAt, tracking, ended });
  const picked = pickableEvents([event('late', '2027-03-01T00:00:00Z'), event('past', '2020-01-01T00:00:00Z', true, true), event('other', '2027-01-01T00:00:00Z', false), event('soon', '2027-02-01T00:00:00Z')]);
  assert.deepEqual(picked.map((item) => item.id), ['soon', 'late']);
});

test('the room left on an event counts only the alerts on it', () => {
  const alerts = [...Array.from({ length: 4 }, () => ({ event: { id: 'a' } })), { event: { id: 'b' } }];
  assert.equal(alertsLeft(alerts, 'a'), 6);
  assert.equal(alertsLeft(alerts, 'c'), 10);
  assert.equal(alertsLeft(Array.from({ length: 12 }, () => ({ event: { id: 'a' } })), 'a'), 0);
});

test('the chart of a ticket type can show its alerts and those for any type, each only when pointed at', () => {
  const alert = (id: string, ticketType: string | null) => ({ id, side: 'ask' as const, direction: 'below' as const, priceCents: 7000, ticketType, matched: false, lastSentAt: null });
  assert.deepEqual(alertMarks([alert('a', 'GA'), alert('b', null), alert('c', 'VIP')], 'GA').map((mark) => [mark.id, mark.name, mark.onPoint]), [['a', 'Your alert $70.00', true], ['b', 'Your alert $70.00', true]]);
});
