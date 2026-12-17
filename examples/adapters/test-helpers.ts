import type { CrowdVoltObservation } from '../../packages/contracts/src/index.ts';
import type { BrowserCollectionInput } from '../../apps/worker/src/collector/types.ts';
import type { TestContext } from 'node:test';
import type { ParsedTargetPage } from './shared.ts';

export const TARGET = 'https://example.com/events/123';
export const HTML_FIXTURE = '<!doctype html><main><h1>Example event</h1></main>';

export const COLLECTION_INPUT: BrowserCollectionInput = {
  event: {
    id: 'event-example',
    canonicalUrl: TARGET,
    title: 'Example event',
    venue: 'Example venue',
    startsAt: '2026-12-20T19:00:00-05:00',
    timeZone: 'America/New_York',
    collectionCutoffAt: '2026-12-21T00:00:00Z',
    metadataSource: 'example',
    active: true
  },
  dueSlot: '2026-12-16T15:00:00Z',
  collectorVersion: 'example-test'
};

export const OBSERVATION_FIXTURE: CrowdVoltObservation = {
  observationId: 'example-observation',
  schemaVersion: 1,
  runId: 'example-run',
  observedAt: '2026-12-16T15:00:00Z',
  collectedStartedAt: '2026-12-16T14:59:59Z',
  collectedEndedAt: '2026-12-16T15:00:00Z',
  collectorVersion: 'example-test',
  manifestVersion: 'example-manifest',
  event: {
    id: 'event-example',
    canonicalUrl: TARGET,
    title: 'Example event',
    venue: 'Example venue',
    startsAt: '2026-12-20T19:00:00-05:00',
    timeZone: 'America/New_York'
  },
  currency: 'USD',
  priceBasis: 'as_displayed_per_ticket',
  headline: { buyPriceCents: null, sellPriceCents: null, metadataFloorCents: null },
  rows: [],
  traversal: {
    ask: { state: 'empty', rowsSeen: 0, scrollPasses: 0, termination: 'explicit_empty' },
    bid: { state: 'empty', rowsSeen: 0, scrollPasses: 0, termination: 'explicit_empty' }
  }
};

export const PAGE_FIXTURE: ParsedTargetPage = {
  observation: OBSERVATION_FIXTURE,
  details: {
    title: 'Example event',
    venue: 'Example venue',
    city: null,
    startsAtLocal: '2026-12-20T19:00',
    timeZone: 'America/New_York'
  }
};

// These response bodies are hand-written fixtures based on the linked provider API references.
export const CONTEXT_DEV_RESPONSE = {
  url: TARGET,
  html: { requested: true, success: true, data: HTML_FIXTURE }
};

export const KERNEL_CREATE_RESPONSE = { session_id: 'fixture-session' };
export const KERNEL_EXECUTE_RESPONSE = { success: true, result: HTML_FIXTURE };

export const BROWSERBASE_RESPONSE = {
  id: 'fixture-fetch',
  statusCode: 200,
  headers: { 'Content-Type': 'text/html; charset=utf-8' },
  content: HTML_FIXTURE,
  contentType: 'text/html; charset=utf-8',
  encoding: 'utf-8'
};

export function mockGlobalFetch(context: TestContext, handler: (url: string, init?: RequestInit) => Promise<Response> | Response): void {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => handler(String(input), init)) as typeof fetch;
  context.after(() => {
    globalThis.fetch = originalFetch;
  });
}

export function setEnvironment(context: TestContext, values: Record<string, string>): void {
  const original = new Map(Object.keys(values).map((key) => [key, process.env[key]]));
  Object.assign(process.env, values);
  context.after(() => {
    for (const [key, value] of original) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

export function parserThatRecords(received: string[]) {
  return (html: string): ParsedTargetPage => {
    received.push(html);
    return PAGE_FIXTURE;
  };
}

export function robotsResponse(text = 'User-agent: *\nAllow: /'): Response {
  return new Response(text, { status: 200, headers: { 'Content-Type': 'text/plain' } });
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

export function timeoutUntilAborted(_url: string, init?: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    const signal = init?.signal;
    const rejectOnAbort = () => reject(signal?.reason ?? new Error('aborted'));
    if (signal?.aborted) rejectOnAbort();
    else signal?.addEventListener('abort', rejectOnAbort, { once: true });
  });
}
