import assert from 'node:assert/strict';
import test from 'node:test';
import { robotsAllows, robotsAllowsFromText, ROBOTS_USER_AGENT } from './shared.ts';
import { mockGlobalFetch, robotsResponse, TARGET } from './test-helpers.ts';

test('robots uses the matching TapeExample group and the most specific Allow or Disallow path', () => {
  const robots = [
    'User-agent: *',
    'Disallow: /',
    '',
    'User-agent: TapeExample',
    'Disallow: /events/',
    'Allow: /events/public/',
    'Allow: /events/123$'
  ].join('\n');

  assert.equal(robotsAllowsFromText(robots, TARGET), true);
  assert.equal(robotsAllowsFromText(robots, 'https://example.com/events/123/tickets'), false);
  assert.equal(robotsAllowsFromText(robots, 'https://example.com/events/public/456'), true);
});

test('robots allows a path when no applicable group or rule disallows it', () => {
  assert.equal(robotsAllowsFromText('User-agent: OtherBot\nDisallow: /', TARGET), true);
  assert.equal(robotsAllowsFromText('User-agent: TapeExample\nDisallow: /events/\nAllow: /events/123', TARGET), true);
});

test('robots parsing fails closed on malformed rules and invalid targets', () => {
  assert.equal(robotsAllowsFromText('this is not a directive', TARGET), false);
  assert.equal(robotsAllowsFromText('User-agent: TapeExample\nDisallow: /events/', 'file:///events/123'), false);
});

test('robots fetch uses the target origin and fails closed when it errors', async (context) => {
  const requests: Array<{ url: string; agent: string | null }> = [];
  mockGlobalFetch(context, async (url, init) => {
    requests.push({ url, agent: new Headers(init?.headers).get('user-agent') });
    return robotsResponse('User-agent: TapeExample\nAllow: /events/');
  });

  assert.equal(await robotsAllows(TARGET, 50), true);
  assert.deepEqual(requests, [{ url: new URL('/robots.txt', TARGET).toString(), agent: ROBOTS_USER_AGENT }]);
});

test('robots network errors fail closed', async (context) => {
  mockGlobalFetch(context, async () => {
    throw new Error('offline');
  });

  assert.equal(await robotsAllows(TARGET, 50), false);
});
