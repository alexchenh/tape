// API reference checked 2026-12-16: https://docs.context.dev/api-reference/web-scraping/scrape
// The reader is responsible for the target site's terms and robots.txt; this example checks robots.txt before scraping.
// This example makes one scrape request and does not use challenge solving, stealth, fingerprint, or proxy settings.
import type { BrowserCollectionInput, BrowserCollectionResult } from '../../apps/worker/src/collector/types.ts';
import type { LookupResult, ParsedTargetPage } from './shared.ts';
import {
  AdapterFailure,
  DEFAULT_FETCH_TIMEOUT_MS,
  failedCollection,
  failedLookup,
  isRecord,
  fetchWithTimeout,
  requireSuccessfulResponse,
  robotsAllows
} from './shared.ts';

const SCRAPE_URL = 'https://api.context.dev/v1/web/scrape';

/**
 * Parse permitted target HTML into the collection observation and event details consumed by the collector seam.
 * @param _html Rendered HTML returned by Context.dev.
 * @returns Both collector values, or null when the target layout is not recognized.
 */
export function parseTargetPage(_html: string): ParsedTargetPage | null {
  return null;
}

interface AdapterOptions {
  parseTargetPage?: (html: string) => ParsedTargetPage | null;
  timeoutMs?: number;
}

export function createContextDevAdapter(options: AdapterOptions = {}) {
  const parsePage = options.parseTargetPage ?? parseTargetPage;
  const timeoutMs = options.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;

  async function fetchHtml(url: string): Promise<string> {
    if (!(await robotsAllows(url, timeoutMs))) throw new AdapterFailure('browser_error', 'The target robots.txt check failed or disallows this path.');
    const apiKey = process.env.CONTEXT_DEV_API_KEY;
    if (!apiKey) throw new AdapterFailure('browser_error', 'Set CONTEXT_DEV_API_KEY before using this example.');

    return fetchWithTimeout(
      SCRAPE_URL,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ url, formats: { html: true }, maxAgeMs: 0 })
      },
      async (response) => {
        requireSuccessfulResponse(response);
        const payload: unknown = await response.json();
        const html = isRecord(payload) && isRecord(payload.html) ? payload.html : null;
        if (!html || html.requested !== true || html.success !== true || typeof html.data !== 'string') {
          throw new AdapterFailure('browser_error', 'Context.dev did not return successful HTML.');
        }
        return html.data;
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

const adapter = createContextDevAdapter();
export const collectBrowserObservation = adapter.collectBrowserObservation;
export const lookupEvent = adapter.lookupEvent;
