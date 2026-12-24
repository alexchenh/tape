import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { joinHref, movedPath, parseLocation, SETTINGS_SECTIONS, settingsHref, shareHref, welcomeHref } from '../src/lib/router.ts';
import { EXTRA_SETTINGS } from '../src/private-paths.ts';

test('the welcome has a screen for events and one for a build’s own step', () => {
  assert.deepEqual(parseLocation('/welcome'), { page: 'welcome', step: 'events' });
  assert.deepEqual(parseLocation('/welcome/setup'), { page: 'welcome', step: 'setup' });
  assert.deepEqual(parseLocation('/welcome/other'), { page: 'notfound' });
  assert.deepEqual(parseLocation('/welcome', '?preview=1'), { page: 'welcome', step: 'events', preview: true });
  assert.deepEqual(parseLocation('/welcome/name', '?preview=1'), { page: 'welcome', step: 'name', preview: true });
  assert.deepEqual(parseLocation('/welcome/name'), { page: 'notfound' });
  assert.equal(welcomeHref('events'), '/welcome');
  assert.equal(welcomeHref('setup', true), '/welcome/setup?preview=1');
});

test('Events and Overview are their own routes', () => {
  // The admin pages moved into Settings, and their old addresses still work.
  assert.deepEqual(parseLocation('/audit'), { page: 'settings', section: 'audit-log' });
  assert.deepEqual(parseLocation('/admin/users'), { page: 'settings', section: 'users' });
  assert.equal(movedPath('/audit'), '/settings/audit-log');
  assert.equal(movedPath('/admin/users'), '/settings/users');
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

test('each settings page has its own path, and Profile comes first', () => {
  assert.deepEqual(parseLocation('/settings'), { page: 'settings', section: 'profile' });
  assert.deepEqual(parseLocation('/settings/appearance'), { page: 'settings', section: 'appearance' });
  assert.deepEqual(parseLocation('/settings/collection'), { page: 'settings', section: 'collection' });
  assert.deepEqual(parseLocation('/settings/agent-access'), { page: 'settings', section: 'agent-access' });
  for (const section of SETTINGS_SECTIONS) assert.deepEqual(parseLocation(settingsHref(section)), { page: 'settings', section });
});

test('the old Agent access address moves to the settings page', () => {
  assert.equal(movedPath('/agent-access'), '/settings/agent-access');
  assert.equal(movedPath('/agent-access/'), '/settings/agent-access');
  assert.equal(movedPath('/settings/agent-access'), null);
  assert.deepEqual(parseLocation('/agent-access'), { page: 'settings', section: 'agent-access' });
});

test('an unknown sub-path of Account or Settings is not found', () => {
  assert.deepEqual(parseLocation('/account/appearance'), { page: 'notfound' });
  assert.deepEqual(parseLocation('/account/nope'), { page: 'notfound' });
  assert.deepEqual(parseLocation('/settings/nope'), { page: 'notfound' });
  assert.deepEqual(parseLocation('/settings/appearance/extra'), { page: 'notfound' });
});

test('the old Account page moves to the Profile tab', () => {
  assert.equal(movedPath('/account'), '/settings/profile');
  assert.equal(movedPath('/account/'), '/settings/profile');
  assert.deepEqual(parseLocation('/account'), { page: 'settings', section: 'profile' });
});

test('the removed CrowdVolt settings tab lands where the connection is now', () => {
  const section = (EXTRA_SETTINGS as readonly string[])[0] ?? 'profile';
  assert.equal(movedPath('/settings/crowdvolt'), '/settings/' + section);
  assert.deepEqual(parseLocation('/settings/crowdvolt'), { page: 'settings', section });
});

test('the Alerts page has its own address, and a sub-path of it falls back to home like any unknown path', () => {
  assert.deepEqual(parseLocation('/alerts'), { page: 'alerts' });
  assert.deepEqual(parseLocation('/alerts/'), { page: 'alerts' });
  assert.deepEqual(parseLocation('/alerts/x'), { page: 'home' });
});
