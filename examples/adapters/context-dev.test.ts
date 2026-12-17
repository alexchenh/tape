import assert from 'node:assert/strict';
import test from 'node:test';
import { createContextDevAdapter } from './context-dev.ts';
import { ROBOTS_USER_AGENT } from './shared.ts';
import {
  CONTEXT_DEV_RESPONSE,
  COLLECTION_INPUT,
  HTML_FIXTURE,
  mockGlobalFetch,
  OBSERVATION_FIXTURE,
  PAGE_FIXTURE,
  parserThatRecords,
  robotsResponse,
  setEnvironment,
  TARGET,
  timeoutUntilAborted
} from './test-helpers.ts';

const ROBOTS_URL = new URL('/robots.txt', TARGET).toString();
const API_URL = 'https://api.context.dev/v1/web/scrape';

test('Context.dev authenticates one HTML scrape and passes its content to both collector parsers', async (context) => {
  setEnvironment(context, { CONTEXT_DEV_API_KEY: 'test-context-key' });
  const parsedContent: string[] = [];
  const adapter = createContextDevAdapter({ timeoutMs: 50, parseTargetPage: parserThatRecords(parsedContent) });
  const apiUrls: string[] = [];

  mockGlobalFetch(context, async (url, init) => {
    if (url === ROBOTS_URL) {
      assert.equal(new Headers(init?.headers).get('user-agent'), ROBOTS_USER_AGENT);
      return robotsResponse();
    }
    apiUrls.push(url);
    assert.equal(url, API_URL);
    assert.equal(init?.method, 'POST');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-context-key');
    assert.deepEqual(JSON.parse(String(init?.body)), { url: TARGET, formats: { html: true }, maxAgeMs: 0 });
    return Response.json(CONTEXT_DEV_RESPONSE);
  });

  const collected = await adapter.collectBrowserObservation(COLLECTION_INPUT);
  const lookedUp = await adapter.lookupEvent('unused-example-token', TARGET);

  assert.deepEqual(collected, { kind: 'observation', observation: OBSERVATION_FIXTURE });
  assert.deepEqual(lookedUp, {
    kind: 'details',
    details: PAGE_FIXTURE.details
  });
  assert.deepEqual(apiUrls, [API_URL, API_URL]);
  assert.deepEqual(parsedContent, [HTML_FIXTURE, HTML_FIXTURE]);
});

test('Context.dev does not call its API when robots.txt disallows the target', async (context) => {
  setEnvironment(context, { CONTEXT_DEV_API_KEY: 'test-context-key' });
  const requestedUrls: string[] = [];
  mockGlobalFetch(context, (url) => {
    requestedUrls.push(url);
    return robotsResponse('User-agent: TapeExample\nDisallow: /events/');
  });

  const result = await createContextDevAdapter({ timeoutMs: 50 }).collectBrowserObservation(COLLECTION_INPUT);

  assert.deepEqual(result, { kind: 'failed', reason: 'browser_error' });
  assert.deepEqual(requestedUrls, [ROBOTS_URL]);
});

test('Context.dev fails closed when the robots.txt request errors', async (context) => {
  setEnvironment(context, { CONTEXT_DEV_API_KEY: 'test-context-key' });
  const requestedUrls: string[] = [];
  mockGlobalFetch(context, async (url) => {
    requestedUrls.push(url);
    throw new Error('offline');
  });

  const result = await createContextDevAdapter({ timeoutMs: 50 }).collectBrowserObservation(COLLECTION_INPUT);

  assert.deepEqual(result, { kind: 'failed', reason: 'browser_error' });
  assert.deepEqual(requestedUrls, [ROBOTS_URL]);
});

for (const [status, reason] of [[401, 'browser_error'], [429, 'page_loading']] as const) {
  test(`Context.dev maps provider HTTP ${status} to a failed collection`, async (context) => {
    setEnvironment(context, { CONTEXT_DEV_API_KEY: 'test-context-key' });
    mockGlobalFetch(context, (url) => url === ROBOTS_URL ? robotsResponse() : new Response('{}', { status }));

    const result = await createContextDevAdapter({ timeoutMs: 50 }).collectBrowserObservation(COLLECTION_INPUT);

    assert.deepEqual(result, { kind: 'failed', reason });
  });
}

test('Context.dev maps a timed out provider response to page_loading', async (context) => {
  setEnvironment(context, { CONTEXT_DEV_API_KEY: 'test-context-key' });
  mockGlobalFetch(context, (url, init) => url === ROBOTS_URL ? robotsResponse() : timeoutUntilAborted(url, init));

  const result = await createContextDevAdapter({ timeoutMs: 5 }).collectBrowserObservation(COLLECTION_INPUT);

  assert.deepEqual(result, { kind: 'failed', reason: 'page_loading' });
});
