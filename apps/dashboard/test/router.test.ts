import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseLocation } from '../src/lib/router.ts';

test('Events and Overview are their own routes, and the old welcome path is just Overview', () => {
  assert.deepEqual(parseLocation('/welcome'), { page: 'home' });
  assert.deepEqual(parseLocation('/audit'), { page: 'audit' });
  assert.deepEqual(parseLocation('/events'), { page: 'events' });
  assert.deepEqual(parseLocation('/events', '?track=1'), { page: 'events', adding: true });
  assert.deepEqual(parseLocation('/'), { page: 'home' });
});

test('an event link carries a join flag only when the sign-up from a share link asked for it', () => {
  assert.deepEqual(parseLocation('/events/abc', '?join=1'), { page: 'event', eventId: 'abc', observationId: undefined, ticketType: undefined, join: true });
  assert.deepEqual(parseLocation('/events/abc', '?join=0'), { page: 'event', eventId: 'abc', observationId: undefined, ticketType: undefined });
  assert.deepEqual(parseLocation('/events/abc'), { page: 'event', eventId: 'abc', observationId: undefined, ticketType: undefined });
});
