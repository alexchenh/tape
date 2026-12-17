import test from 'node:test';
import assert from 'node:assert/strict';
import { autoCadenceTiers, cadenceMinutes, eligibleRows, nextDueAt, TIER_OPTIONS, validCadenceChoice, validateObservation, type CrowdVoltObservation, type EventConfig } from '../src/index.ts';

const event: EventConfig = {
  id: 'fixture-event',
  canonicalUrl: 'https://www.crowdvolt.com/event/fixture-event',
  title: 'Fixture Event',
  venue: 'Fixture Venue',
  startsAt: '2026-09-18T23:00:00-04:00',
  timeZone: 'America/New_York',
  collectionCutoffAt: '2026-09-20T06:00:00-04:00',
  metadataSource: 'test fixture',
  active: true
};

function observation(overrides: Partial<CrowdVoltObservation> = {}): CrowdVoltObservation {
  return {
    observationId: 'fixture-event:run-0001:2026-09-05T18:00',
    schemaVersion: 1,
    runId: 'run-0001',
    observedAt: '2026-09-05T18:00:00Z',
    collectedStartedAt: '2026-09-05T17:59:00Z',
    collectedEndedAt: '2026-09-05T18:00:00Z',
    collectorVersion: 'test',
    manifestVersion: 'test',
    event: {
      id: event.id,
      canonicalUrl: event.canonicalUrl,
      title: event.title,
      venue: event.venue,
      startsAt: event.startsAt,
      timeZone: event.timeZone
    },
    currency: 'USD',
    priceBasis: 'as_displayed_per_ticket',
    headline: { buyPriceCents: 12000, sellPriceCents: 15000, metadataFloorCents: null },
    rows: [
      { side: 'ask', rank: 1, ticketType: 'General Admission', priceCents: 15000, quantityMin: 1, quantityMax: 2, status: 'available' },
      { side: 'bid', rank: 1, ticketType: 'General Admission', priceCents: 12000, quantityMin: 1, quantityMax: 1, status: 'available' }
    ],
    traversal: {
      ask: { state: 'complete', rowsSeen: 1, scrollPasses: 2, termination: 'sentinel_reached' },
      bid: { state: 'complete', rowsSeen: 1, scrollPasses: 2, termination: 'sentinel_reached' }
    },
    ...overrides
  };
}

test('accepts a complete observation and exposes only available priced rows', () => {
  const result = validateObservation(observation(), event);
  assert.equal(result.accepted, true);
  assert.equal(result.status, 'complete');
  assert.equal(eligibleRows(result.observation!, 'ask').length, 1);
});

test('accepts incomplete sides as partial data', () => {
  const value = observation({
    traversal: {
      ask: { state: 'incomplete', rowsSeen: 1, scrollPasses: 1, termination: 'unknown' },
      bid: { state: 'complete', rowsSeen: 1, scrollPasses: 1, termination: 'sentinel_reached' }
    }
  });
  const result = validateObservation(value, event);
  assert.equal(result.accepted, true);
  assert.equal(result.status, 'partial');
});

test('rejects challenge markers represented as blocked traversal', () => {
  const value = observation({
    traversal: {
      ask: { state: 'blocked', rowsSeen: 0, scrollPasses: 0, termination: 'challenge_detected' },
      bid: { state: 'complete', rowsSeen: 1, scrollPasses: 1, termination: 'sentinel_reached' }
    },
    rows: observation().rows.filter((row) => row.side === 'bid')
  });
  const result = validateObservation(value, event);
  assert.equal(result.accepted, false);
  assert.ok(result.errors.some((error) => error.code === 'challenge'));
});

test('rejects unknown identity-like fields', () => {
  const value = { ...observation(), sellerName: 'should never persist' };
  const result = validateObservation(value, event);
  assert.equal(result.accepted, false);
  assert.ok(result.errors.some((error) => error.code === 'unknown_field'));
});

test('rejects out-of-order prices within a ticket type', () => {
  const value = observation({
    rows: [
      { side: 'ask', rank: 1, ticketType: 'General Admission', priceCents: 16000, quantityMin: 1, quantityMax: 1, status: 'available' },
      { side: 'ask', rank: 2, ticketType: 'General Admission', priceCents: 15000, quantityMin: 1, quantityMax: 1, status: 'available' },
      { side: 'bid', rank: 1, ticketType: 'General Admission', priceCents: 12000, quantityMin: 1, quantityMax: 1, status: 'available' }
    ],
    traversal: {
      ask: { state: 'complete', rowsSeen: 2, scrollPasses: 1, termination: 'sentinel_reached' },
      bid: { state: 'complete', rowsSeen: 1, scrollPasses: 1, termination: 'sentinel_reached' }
    }
  });
  const result = validateObservation(value, event);
  assert.equal(result.accepted, false);
  assert.ok(result.errors.some((error) => error.code === 'price_order'));
});

test('uses the adaptive cadence and stops after the configured cutoff', () => {
  const at = (iso: string) => cadenceMinutes(event, new Date(iso));
  assert.equal(at('2026-08-01T00:00:00Z'), 10080, '49 days out');
  assert.equal(at('2026-08-25T00:00:00Z'), 1440, '25 days out');
  assert.equal(at('2026-09-05T18:00:00Z'), 480, '13.4 days out');
  assert.equal(at('2026-09-10T00:00:00Z'), 480, '9 days out');
  assert.equal(at('2026-09-14T00:00:00Z'), 480, '5 days out');
  assert.equal(at('2026-09-16T00:00:00Z'), 240, '3 days out');
  assert.equal(at('2026-09-17T12:00:00Z'), 240, 'before 9 AM on the day before');
  assert.equal(at('2026-09-18T00:00:00Z'), 120, 'the day before');
  assert.equal(at('2026-09-18T12:00:00Z'), 120, 'the morning of the day, before 9 AM');
  assert.equal(at('2026-09-18T20:00:00Z'), 60, 'the day of');
  assert.equal(at('2026-09-20T11:00:00Z'), null);
  assert.equal(cadenceMinutes({ ...event, active: false }, new Date('2026-09-05T18:00:00Z')), null);
});

test('the automatic tiers list matches what cadenceMinutes does inside each tier', () => {
  const tiers = autoCadenceTiers(event);
  assert.deepEqual(tiers.map((tier) => tier.minutes), [10080, 1440, 480, 240, 120, 60]);
  assert.equal(tiers[0].from, null);
  assert.equal(tiers[1].from, '2026-08-19T13:00:00.000Z', 'tier edges snap to 9 AM local (EDT)');
  assert.equal(tiers[4].from, '2026-09-17T13:00:00.000Z', 'the day before starts at 9 AM local');
  assert.equal(tiers[5].from, '2026-09-18T13:00:00.000Z', 'the day of starts at 9 AM local');
  assert.equal(tiers[5].until, '2026-09-20T10:00:00.000Z');
  tiers.forEach((tier, index) => {
    if (index) assert.equal(tier.from, tiers[index - 1].until, 'tiers are contiguous');
    const inside = new Date(Date.parse(tier.until) - 60_000);
    assert.equal(cadenceMinutes(event, inside), tier.minutes);
  });
});

test('a due time never skips past the start of the next, faster tier', () => {
  const mark = '2026-08-19T13:00:00.000Z';
  const lastWeekly = new Date(Date.parse(mark) - 2 * 3_600_000);
  assert.equal(nextDueAt(event, null, lastWeekly), mark, 'a weekly run just before the 30-day mark is followed by one at the mark, which is 9 AM local');
  assert.equal(cadenceMinutes(event, new Date(mark)), 1440);
});

test('daily and weekly runs land at 9 AM in the event time zone, across daylight saving', () => {
  const due = (target: EventConfig, last: string | null, now: string) => nextDueAt(target, last, new Date(now));
  assert.equal(due(event, '2026-08-25T13:00:30Z', '2026-08-25T13:00:30Z'), '2026-08-26T13:00:00.000Z', 'daily in EDT, UTC-4');
  assert.equal(due(event, null, '2026-08-25T00:00:00Z'), '2026-08-25T13:00:00.000Z', 'before 9 AM local, the same day');
  assert.equal(due(event, '2026-08-25T20:00:00Z', '2026-08-25T20:00:00Z'), '2026-08-26T13:00:00.000Z', 'a manual refresh does not shift the daily slot');
  assert.equal(due(event, '2026-08-01T13:00:30Z', '2026-08-01T13:00:30Z'), '2026-08-08T13:00:00.000Z', 'weekly is the same weekday and hour a week later');
  const winter = { ...event, startsAt: '2027-01-20T23:00:00-05:00', collectionCutoffAt: '2027-01-21T06:00:00-05:00' };
  assert.equal(due(winter, null, '2026-12-25T00:00:00Z'), '2026-12-25T14:00:00.000Z', 'EST is UTC-5');
  const spring = { ...event, startsAt: '2027-04-02T23:00:00-04:00', collectionCutoffAt: '2027-04-03T06:00:00-04:00' };
  assert.equal(due(spring, '2027-03-13T14:00:00Z', '2027-03-13T14:00:00Z'), '2027-03-14T13:00:00.000Z', 'the slot stays at 9 AM local after clocks go forward');
});

test('quarantines a large complete-book row drop unless the side is partial or empty', () => {
  const value = observation();
  const result = validateObservation(value, event, 20);
  assert.equal(result.accepted, false);
  assert.ok(result.errors.some((error) => error.code === 'row_drop'));
});

test('sub-daily runs sit on a grid anchored at 9 AM local, and tier changes land at 9 AM', () => {
  const due = (now: string) => nextDueAt(event, now, new Date(now));
  assert.equal(due('2026-09-10T15:30:00Z'), '2026-09-10T21:00:00.000Z', 'every 8 hours: 01:00, 09:00, 17:00 EDT');
  assert.equal(due('2026-09-10T21:00:30Z'), '2026-09-11T05:00:00.000Z', 'after 17:00 EDT comes 01:00 EDT');
  assert.equal(due('2026-09-16T14:10:00Z'), '2026-09-16T17:00:00.000Z', 'every 4 hours: 13:00 EDT');
  assert.equal(due('2026-09-19T10:20:00Z'), '2026-09-19T11:00:00.000Z', 'hourly on the hour');
  for (const tier of autoCadenceTiers(event).slice(1, -1)) {
    const local = new Intl.DateTimeFormat('en-US', { timeZone: event.timeZone, hour: 'numeric', hourCycle: 'h23' }).format(new Date(tier.from!));
    assert.equal(Number(local), 9, 'tier starts at 9 AM local');
  }
});

test('each tier can be sped up to the next default tier, and the last tier to every 15 minutes', () => {
  const defaults = TIER_OPTIONS.map((options) => options[0]);
  assert.deepEqual(defaults, [10080, 1440, 480, 240, 120, 60]);
  TIER_OPTIONS.forEach((options, index) => {
    const fastest = index + 1 < defaults.length ? defaults[index + 1] : 15;
    assert.equal(Math.min(...options), fastest, 'the fastest option is the next default tier');
    assert.deepEqual([...options].sort((a, b) => b - a), [...options], 'options run slowest to fastest');
    options.forEach((minutes) => assert.equal(minutes % 15, 0, 'every option is a multiple of the 15-minute cron tick'));
  });
  assert.equal(validCadenceChoice([null, 720, null, 120, 60, 15]), true);
  assert.equal(validCadenceChoice([null, 720, null, 60, null, 15]), false, '60 is faster than the 4 hour tier allows');
  assert.equal(validCadenceChoice([null, null, null, null, null]), false, 'one entry per tier');
});

test('a chosen cadence changes the tier it belongs to and only that tier, and bad picks are ignored', () => {
  const fast = { ...event, cadenceOverrides: [null, 720, null, null, null, 15] };
  assert.deepEqual(autoCadenceTiers(fast).map((tier) => tier.minutes), [10080, 720, 480, 240, 120, 15]);
  assert.deepEqual(autoCadenceTiers(fast).map((tier) => tier.defaultMinutes), [10080, 1440, 480, 240, 120, 60]);
  assert.equal(cadenceMinutes(fast, new Date('2026-08-25T00:00:00Z')), 720);
  assert.equal(cadenceMinutes(fast, new Date('2026-09-18T20:00:00Z')), 15);
  assert.equal(cadenceMinutes({ ...event, cadenceOverrides: [5, 1, null, 99999, 7, 3] }, new Date('2026-09-18T20:00:00Z')), 60, 'a value outside the tier list falls back to the default');
});
