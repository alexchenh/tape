import assert from 'node:assert/strict';
import test from 'node:test';
import { createKernelAdapter } from './kernel.ts';
import { ROBOTS_USER_AGENT } from './shared.ts';
import {
  COLLECTION_INPUT,
  HTML_FIXTURE,
  KERNEL_CREATE_RESPONSE,
  KERNEL_EXECUTE_RESPONSE,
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
const API_BASE = 'https://kernel.test';

function configureKernel(context: Parameters<typeof setEnvironment>[0]): void {
  setEnvironment(context, { KERNEL_API_KEY: 'test-kernel-key', KERNEL_API_URL: API_BASE });
}

test('Kernel creates one browser, navigates once, reads HTML, deletes the browser, and passes content to both parsers', async (context) => {
  configureKernel(context);
  const parsedContent: string[] = [];
  const adapter = createKernelAdapter({ timeoutMs: 50, parseTargetPage: parserThatRecords(parsedContent) });
  const requests: Array<{ url: string; method: string | undefined }> = [];

  mockGlobalFetch(context, async (url, init) => {
    requests.push({ url, method: init?.method });
    if (url === ROBOTS_URL) {
      assert.equal(new Headers(init?.headers).get('user-agent'), ROBOTS_USER_AGENT);
      return robotsResponse();
    }

    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-kernel-key');
    if (url === `${API_BASE}/browsers` && init?.method === 'POST') {
      assert.deepEqual(JSON.parse(String(init.body)), { headless: true });
      return Response.json(KERNEL_CREATE_RESPONSE);
    }
    if (url === `${API_BASE}/browsers/fixture-session/playwright/execute`) {
      assert.equal(init?.method, 'POST');
      const body = JSON.parse(String(init?.body)) as { code: string; timeout_sec: number };
      assert.equal(body.timeout_sec, 15);
      assert.equal((body.code.match(/page\.goto\(/g) ?? []).length, 1);
      assert.ok(body.code.includes(JSON.stringify(TARGET)));
      assert.ok(body.code.includes('return await page.content()'));
      return Response.json(KERNEL_EXECUTE_RESPONSE);
    }
    if (url === `${API_BASE}/browsers/fixture-session`) {
      assert.equal(init?.method, 'DELETE');
      assert.equal(init?.body, undefined);
      return new Response(null, { status: 204 });
    }
    assert.fail(`Unexpected request: ${init?.method} ${url}`);
  });

  const collected = await adapter.collectBrowserObservation(COLLECTION_INPUT);
  const lookedUp = await adapter.lookupEvent('unused-example-token', TARGET);

  assert.deepEqual(collected, { kind: 'observation', observation: OBSERVATION_FIXTURE });
  assert.deepEqual(lookedUp, { kind: 'details', details: PAGE_FIXTURE.details });
  assert.deepEqual(parsedContent, [HTML_FIXTURE, HTML_FIXTURE]);
  assert.deepEqual(requests.map(({ url, method }) => [url, method]), [
    [ROBOTS_URL, 'GET'],
    [`${API_BASE}/browsers`, 'POST'],
    [`${API_BASE}/browsers/fixture-session/playwright/execute`, 'POST'],
    [`${API_BASE}/browsers/fixture-session`, 'DELETE'],
    [ROBOTS_URL, 'GET'],
    [`${API_BASE}/browsers`, 'POST'],
    [`${API_BASE}/browsers/fixture-session/playwright/execute`, 'POST'],
    [`${API_BASE}/browsers/fixture-session`, 'DELETE']
  ]);
});

test('Kernel does not create a browser when robots.txt disallows the target', async (context) => {
  configureKernel(context);
  const requestedUrls: string[] = [];
  mockGlobalFetch(context, (url) => {
    requestedUrls.push(url);
    return robotsResponse('User-agent: TapeExample\nDisallow: /events/');
  });

  const result = await createKernelAdapter({ timeoutMs: 50 }).collectBrowserObservation(COLLECTION_INPUT);

  assert.deepEqual(result, { kind: 'failed', reason: 'browser_error' });
  assert.deepEqual(requestedUrls, [ROBOTS_URL]);
});

test('Kernel fails closed when the robots.txt request errors', async (context) => {
  configureKernel(context);
  const requestedUrls: string[] = [];
  mockGlobalFetch(context, async (url) => {
    requestedUrls.push(url);
    throw new Error('offline');
  });

  const result = await createKernelAdapter({ timeoutMs: 50 }).collectBrowserObservation(COLLECTION_INPUT);

  assert.deepEqual(result, { kind: 'failed', reason: 'browser_error' });
  assert.deepEqual(requestedUrls, [ROBOTS_URL]);
});

for (const [status, reason] of [[401, 'browser_error'], [429, 'page_loading']] as const) {
  test(`Kernel maps browser creation HTTP ${status} to a failed collection`, async (context) => {
    configureKernel(context);
    mockGlobalFetch(context, (url) => url === ROBOTS_URL ? robotsResponse() : new Response('{}', { status }));

    const result = await createKernelAdapter({ timeoutMs: 50 }).collectBrowserObservation(COLLECTION_INPUT);

    assert.deepEqual(result, { kind: 'failed', reason });
  });
}

test('Kernel maps an execution timeout to page_loading and still deletes the browser', async (context) => {
  configureKernel(context);
  const requestedUrls: string[] = [];
  mockGlobalFetch(context, (url, init) => {
    requestedUrls.push(url);
    if (url === ROBOTS_URL) return robotsResponse();
    if (url === `${API_BASE}/browsers`) return Response.json(KERNEL_CREATE_RESPONSE);
    if (url === `${API_BASE}/browsers/fixture-session/playwright/execute`) return timeoutUntilAborted(url, init);
    if (url === `${API_BASE}/browsers/fixture-session`) return new Response(null, { status: 204 });
    assert.fail(`Unexpected request: ${init?.method} ${url}`);
  });

  const result = await createKernelAdapter({ timeoutMs: 5 }).collectBrowserObservation(COLLECTION_INPUT);

  assert.deepEqual(result, { kind: 'failed', reason: 'page_loading' });
  assert.deepEqual(requestedUrls, [
    ROBOTS_URL,
    `${API_BASE}/browsers`,
    `${API_BASE}/browsers/fixture-session/playwright/execute`,
    `${API_BASE}/browsers/fixture-session`
  ]);
});
