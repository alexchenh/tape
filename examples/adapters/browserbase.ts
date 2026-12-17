// API reference checked 2026-12-16: https://docs.browserbase.com/reference/api/fetch-a-page
// The reader is responsible for the target site's terms and robots.txt; this example checks robots.txt before fetching.
// This example makes one Fetch request and does not use challenge solving, stealth, fingerprint, or proxy settings.
import type { BrowserCollectionInput, BrowserCollectionResult } from '../../apps/worker/src/collector/types.ts';
import type { LookupResult, ParsedTargetPage } from './shared.ts';
import {
  AdapterFailure,
  DEFAULT_FETCH_TIMEOUT_MS,
  failedCollection,
  failedLookup,
  fetchWithTimeout,
  isRecord,
  requireSuccessfulResponse,
  robotsAllows
} from './shared.ts';

const FETCH_URL = 'https://api.browserbase.com/v1/fetch';

/**
 * Parse permitted target HTML into the collection observation and event details consumed by the collector seam.
 * @param _html Raw HTML returned by Browserbase Fetch.
 * @returns Both collector values, or null when the target layout is not recognized.
 */
export function parseTargetPage(_html: string): ParsedTargetPage | null {
  return null;
}

interface AdapterOptions {
  parseTargetPage?: (html: string) => ParsedTargetPage | null;
  timeoutMs?: number;
}

export function createBrowserbaseAdapter(options: AdapterOptions = {}) {
  const parsePage = options.parseTargetPage ?? parseTargetPage;
  const timeoutMs = options.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;

  async function fetchHtml(url: string): Promise<string> {
    if (!(await robotsAllows(url, timeoutMs))) throw new AdapterFailure('browser_error', 'The target robots.txt check failed or disallows this path.');
    const apiKey = process.env.BROWSERBASE_API_KEY;
    if (!apiKey) throw new AdapterFailure('browser_error', 'Set BROWSERBASE_API_KEY before using this example.');

    return fetchWithTimeout(
      FETCH_URL,
      {
        method: 'POST',
        headers: {
          'X-BB-API-Key': apiKey,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ url, allowRedirects: false, allowInsecureSsl: false, proxies: false, format: 'raw' })
      },
      async (response) => {
        requireSuccessfulResponse(response);
        const payload: unknown = await response.json();
        if (!isRecord(payload) || typeof payload.statusCode !== 'number') {
          throw new AdapterFailure('browser_error', 'Browserbase returned an invalid Fetch response.');
        }
        if (payload.statusCode < 200 || payload.statusCode >= 300) throw new AdapterFailure(
          payload.statusCode === 408 || payload.statusCode === 429 || payload.statusCode >= 500 ? 'page_loading' : 'browser_error',
          `The target returned HTTP ${payload.statusCode}.`
        );
        const contentType = typeof payload.contentType === 'string' ? payload.contentType : '';
        const isHtml = /^(?:text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(contentType);
        if (typeof payload.content !== 'string' || payload.encoding !== 'utf-8' || !isHtml) {
          throw new AdapterFailure('browser_error', 'Browserbase did not return text page content.');
        }
        return payload.content;
      },
      timeoutMs
    );
  }

  async function collectBrowserObservation(input: BrowserCollectionInput): Promise<BrowserCollectionResult> {
    try {
      const page = parsePage(await fetchHtml(input.event.canonicalUrl));
      return page ? { kind: 'observation', observation: page.observation } : { kind: 'failed', reason: 'layout_unrecognized' };
    } catch (error) {
      return failedCollection(error);
    }
  }

  async function lookupEvent(_token: string, canonicalUrl: string): Promise<LookupResult> {
    try {
      const page = parsePage(await fetchHtml(canonicalUrl));
      return page ? { kind: 'details', details: page.details } : { kind: 'failed', reason: 'layout_unrecognized' };
    } catch (error) {
      return failedLookup(error);
    }
  }

  return { collectBrowserObservation, lookupEvent };
}

const adapter = createBrowserbaseAdapter();
export const collectBrowserObservation = adapter.collectBrowserObservation;
export const lookupEvent = adapter.lookupEvent;
