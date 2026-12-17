// API references checked 2026-12-16:
// https://www.kernel.sh/docs/api-reference/browsers/create-a-browser-session
// https://www.kernel.sh/docs/api-reference/browser-playwright/execute-playwrighttypescript-code-against-the-browser
// https://www.kernel.sh/docs/api-reference/browsers/delete-a-browser-session-by-id-or-name
// The reader is responsible for the target site's terms and robots.txt; this example checks robots.txt before opening a browser.
// It uses one page navigation, does not enable challenge solving or stealth, and omits proxy and fingerprint settings.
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

/**
 * Parse permitted target HTML into the collection observation and event details consumed by the collector seam.
 * @param _html Rendered HTML returned by the Kernel browser.
 * @returns Both collector values, or null when the target layout is not recognized.
 */
export function parseTargetPage(_html: string): ParsedTargetPage | null {
  return null;
}

interface AdapterOptions {
  parseTargetPage?: (html: string) => ParsedTargetPage | null;
  timeoutMs?: number;
}

function kernelApiBase(): URL {
  const configuredBase = process.env.KERNEL_API_URL;
  if (!configuredBase) throw new AdapterFailure('browser_error', 'Set KERNEL_API_URL to the API host shown in Kernel documentation.');

  try {
    const base = new URL(configuredBase);
    if (base.protocol !== 'https:' || base.pathname !== '/' || base.username || base.password || base.search || base.hash) {
      throw new AdapterFailure('browser_error', 'KERNEL_API_URL must be an HTTPS origin without credentials or query values.');
    }
    return base;
  } catch (error) {
    if (error instanceof AdapterFailure) throw error;
    throw new AdapterFailure('browser_error', 'KERNEL_API_URL is not a valid URL.', { cause: error });
  }
}

export function createKernelAdapter(options: AdapterOptions = {}) {
  const parsePage = options.parseTargetPage ?? parseTargetPage;
  const timeoutMs = options.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;

  async function fetchHtml(url: string): Promise<string> {
    if (!(await robotsAllows(url, timeoutMs))) throw new AdapterFailure('browser_error', 'The target robots.txt check failed or disallows this path.');
    const apiKey = process.env.KERNEL_API_KEY;
    if (!apiKey) throw new AdapterFailure('browser_error', 'Set KERNEL_API_KEY before using this example.');
    const base = kernelApiBase();
    let sessionId: string | null = null;

    try {
      sessionId = await fetchWithTimeout(
        new URL('/browsers', base),
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ headless: true })
        },
        async (response) => {
          requireSuccessfulResponse(response);
          const payload: unknown = await response.json();
          if (!isRecord(payload) || typeof payload.session_id !== 'string' || !payload.session_id) {
            throw new AdapterFailure('browser_error', 'Kernel did not return a browser session ID.');
          }
          return payload.session_id;
        },
        timeoutMs
      );

      const code = `await page.goto(${JSON.stringify(url)}, { waitUntil: 'domcontentloaded' });\nreturn await page.content();`;
      return await fetchWithTimeout(
        new URL(`/browsers/${encodeURIComponent(sessionId)}/playwright/execute`, base),
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ code, timeout_sec: 15 })
        },
        async (response) => {
          requireSuccessfulResponse(response);
          const payload: unknown = await response.json();
          if (!isRecord(payload) || payload.success !== true || typeof payload.result !== 'string') {
            throw new AdapterFailure('browser_error', 'Kernel did not return page HTML.');
          }
          return payload.result;
        },
        timeoutMs
      );
    } finally {
      if (sessionId) {
        await fetchWithTimeout(
          new URL(`/browsers/${encodeURIComponent(sessionId)}`, base),
          { method: 'DELETE', headers: { Authorization: `Bearer ${apiKey}` } },
          async (response) => {
            requireSuccessfulResponse(response);
            return undefined;
          },
          Math.min(timeoutMs, 5_000)
        ).catch(() => undefined);
      }
    }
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

const adapter = createKernelAdapter();
export const collectBrowserObservation = adapter.collectBrowserObservation;
export const lookupEvent = adapter.lookupEvent;
