import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { canOpenSettings, joinHref, movedPath, parseLocation, SETTINGS_SECTIONS, settingsHref, shareHref } from '../src/lib/router.ts';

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

test('shared links carry an opaque reference through the preview and sign-in callback', () => {
  const ref = 'a'.repeat(32);
  assert.deepEqual(parseLocation('/e/fake-event', '?ref=' + ref), { page: 'shared', eventId: 'fake-event', shareRef: ref });
  assert.equal(shareHref('fake-event', ref), '/e/fake-event?ref=' + ref);
  assert.equal(shareHref('fake-event', null), '/e/fake-event');
  assert.equal(joinHref('fake-event', ref), '/events/fake-event?join=1&ref=' + ref);
  assert.deepEqual(parseLocation('/events/fake-event', '?join=1&ref=' + ref), { page: 'event', eventId: 'fake-event', observationId: undefined, ticketType: undefined, join: true });
});

test('Account and each settings page have their own path', () => {
  assert.deepEqual(parseLocation('/account'), { page: 'account' });
  assert.deepEqual(parseLocation('/settings'), { page: 'settings', section: 'appearance' });
  assert.deepEqual(parseLocation('/settings/appearance'), { page: 'settings', section: 'appearance' });
  assert.deepEqual(parseLocation('/settings/collection'), { page: 'settings', section: 'collection' });
  assert.deepEqual(parseLocation('/settings/agent-access'), { page: 'settings', section: 'agent-access' });
  assert.deepEqual(parseLocation('/settings/crowdvolt'), { page: 'settings', section: 'crowdvolt' });
  for (const section of SETTINGS_SECTIONS) assert.deepEqual(parseLocation(settingsHref(section)), { page: 'settings', section });
});

test('the old Agent access address moves to the settings page', () => {
  assert.equal(movedPath('/agent-access'), '/settings/agent-access');
  assert.equal(movedPath('/agent-access/'), '/settings/agent-access');
  assert.equal(movedPath('/settings/agent-access'), null);
  assert.equal(movedPath('/account'), null);
  assert.deepEqual(parseLocation('/agent-access'), { page: 'settings', section: 'agent-access' });
});

test('an unknown sub-path of Account or Settings is not found', () => {
  assert.deepEqual(parseLocation('/account/appearance'), { page: 'notfound' });
  assert.deepEqual(parseLocation('/account/nope'), { page: 'notfound' });
  assert.deepEqual(parseLocation('/settings/nope'), { page: 'notfound' });
  assert.deepEqual(parseLocation('/settings/appearance/extra'), { page: 'notfound' });
});

test('only admins may open the CrowdVolt connection settings', () => {
  assert.equal(canOpenSettings('crowdvolt', false), false);
  assert.equal(canOpenSettings('crowdvolt', true), true);
  for (const section of SETTINGS_SECTIONS.filter((item) => item !== 'crowdvolt')) assert.equal(canOpenSettings(section, false), true);
});

test('the Alerts page has its own address, and a sub-path of it falls back to home like any unknown path', () => {
  assert.deepEqual(parseLocation('/alerts'), { page: 'alerts' });
  assert.deepEqual(parseLocation('/alerts/'), { page: 'alerts' });
  assert.deepEqual(parseLocation('/alerts/x'), { page: 'home' });
});
