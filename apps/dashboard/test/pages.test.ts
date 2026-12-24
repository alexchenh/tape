import assert from 'node:assert/strict';
import test from 'node:test';
import { barItems, navGroups, navPages } from '../src/lib/pages.ts';

const Icon = () => null;
const extra = [
  { path: 'shown', label: 'Shown', icon: Icon, group: 'Extra' },
  { path: 'also', label: 'Also', icon: Icon, group: 'Extra' }
];

test('pages a build adds sit between the market pages and the automations', () => {
  assert.deepEqual(navPages(extra).map((page) => [page.key, page.href]), [['home', '/'], ['events', '/events'], ['shown', '/shown'], ['also', '/also'], ['alerts', '/alerts']]);
  assert.deepEqual(navGroups(navPages(extra)).map((group) => [group.group, group.pages.length]), [['Market', 2], ['Extra', 2], ['Automations', 1]]);
});

test('chat is first in the list search reads, under no sidebar heading, and in the middle of the phone bar', () => {
  assert.equal(navPages(extra, true)[0].key, 'chat');
  assert.deepEqual(navGroups(navPages(extra, true)), navGroups(navPages(extra)));
  assert.deepEqual(barItems(navPages(extra, true)).map((item) => [item.label, !!item.main]), [['Overview', false], ['Events', false], ['Chat', true], ['Extra', false], ['Alerts', false]]);
  assert.deepEqual(barItems(navPages([], true)).map((item) => item.label), ['Overview', 'Events', 'Chat', 'Alerts']);
});

test('the phone bar has one button for the views of an added group, and none when a build adds no pages', () => {
  assert.deepEqual(barItems(navPages(extra)).map((item) => [item.label, item.href, item.keys]), [['Overview', '/', ['home']], ['Events', '/events', ['events']], ['Extra', '/shown', ['shown', 'also']], ['Alerts', '/alerts', ['alerts']]]);
  assert.deepEqual(barItems(navPages([])).map((item) => item.label), ['Overview', 'Events', 'Alerts']);
});
