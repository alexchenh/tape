import assert from 'node:assert/strict';
import test from 'node:test';
import { createEventSearch, parseFeed } from './event-search.ts';
import { jsonResponse, mockGlobalFetch, robotsResponse } from './test-helpers.ts';

const FEED = 'https://example.com/api/events';
const ROBOTS = 'https://example.com/robots.txt';
const EVENT = { slug: 'example-night', title: 'Example night', venue: 'Example hall', city: 'New York, NY', startsAt: '2099-05-01T22:00:00-04:00', timeZone: 'America/New_York', performers: ['Example artist'] };
const FOUND = { ...EVENT, startsAt: '2099-05-02T02:00:00.000Z' };

test('a search asks the feed for the words, sends the headers and returns the events', async (context) => {
  const requested: string[] = [];
  mockGlobalFetch(context, (url, init) => {
    if (url === ROBOTS) return robotsResponse();
    requested.push(url);
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-key');
    assert.equal(init?.redirect, 'manual');
    return jsonResponse({ events: [EVENT] });
  });
  const { searchEvents, listEvents } = createEventSearch(FEED, { headers: { authorization: 'Bearer test-key' } });

  assert.deepEqual(await searchEvents('example night'), [FOUND]);
  assert.deepEqual(await listEvents(), [FOUND]);
  assert.deepEqual(requested, [FEED + '?q=example+night', FEED]);
});

test('events that are over or incomplete are left out, and an unknown time zone is dropped', () => {
  const events = [
    { ...EVENT, startsAt: '2020-01-01T00:00:00Z' },
    { ...EVENT, startsAt: '2099-05-01T22:00' },
    { ...EVENT, slug: '../account' },
    { ...EVENT, venue: '' },
    { ...EVENT, timeZone: 'Mars/Olympus' }
  ];
  assert.deepEqual(parseFeed({ events }), [{ ...FOUND, timeZone: null }]);
  assert.equal(parseFeed([EVENT]), null);
});

test('the feed is not read when robots.txt disallows it', async (context) => {
  const requested: string[] = [];
  mockGlobalFetch(context, (url) => {
    requested.push(url);
    return robotsResponse('User-agent: *\nDisallow: /api/');
  });

  assert.equal(await createEventSearch(FEED).searchEvents('example'), null);
  assert.deepEqual(requested, [ROBOTS]);
});

test('a feed that answers with an error or a redirect gives no answer', async (context) => {
  let status = 503;
  mockGlobalFetch(context, (url) => url === ROBOTS ? robotsResponse() : jsonResponse({ events: [EVENT] }, status));
  const { searchEvents } = createEventSearch(FEED);

  assert.equal(await searchEvents('example'), null);
  status = 302;
  assert.equal(await searchEvents('example'), null);
});
