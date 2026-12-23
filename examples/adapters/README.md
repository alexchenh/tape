# Adapter examples

Each provider adapter implements the collector's `collectBrowserObservation` and `lookupEvent` seam. It checks the target's `robots.txt`, gets page content through its provider, then passes the HTML to `parseTargetPage`. Kernel opens one page, reads it, and deletes the browser session. The shipped parser returns `null`. Write a parser for a site you are permitted to access, and return its `CrowdVoltObservation` and `EventDetails` values. Tests use `https://example.com/events/123` as a placeholder; the adapter functions take their target from the collector input.

| Provider | How the example gets the page | Environment variables | API reference |
| --- | --- | --- | --- |
| Context.dev | `POST /v1/web/scrape` with HTML output | `CONTEXT_DEV_API_KEY` | [Scrape API](https://docs.context.dev/api-reference/web-scraping/scrape) |
| Kernel | Create a browser, navigate once with Playwright, read `page.content()`, then delete the browser | `KERNEL_API_KEY`, `KERNEL_API_URL` (the HTTPS API origin shown in Kernel's reference) | [Create](https://www.kernel.sh/docs/api-reference/browsers/create-a-browser-session), [execute Playwright](https://www.kernel.sh/docs/api-reference/browser-playwright/execute-playwrighttypescript-code-against-the-browser), [delete](https://www.kernel.sh/docs/api-reference/browsers/delete-a-browser-session-by-id-or-name) |
| Browserbase | `POST /v1/fetch` for the raw page body, with proxy support disabled | `BROWSERBASE_API_KEY` | [Fetch API](https://docs.browserbase.com/reference/api/fetch-a-page) |

Set the listed environment variables before running an example. Run the mocked provider and robots.txt tests with `pnpm test`. Run the strict adapter typecheck with `pnpm typecheck:examples`. No provider SDK dependencies are required.

The reader is responsible for the target site's terms and `robots.txt`. The adapters fail closed on robots.txt errors and disallowed paths, do not retry a block, and do not enable CAPTCHA solving, stealth, fingerprint changes, or proxy rotation.

## Event search

`event-search.ts` implements the `searchEvents` and `listEvents` seam over a JSON feed. Without an adapter, a live search in the dashboard or chat fails. To use this one, replace `apps/worker/src/collector/event-search.ts` with:

```ts
import { createEventSearch } from '../../../../examples/adapters/event-search.ts';

export const { searchEvents, listEvents } = createEventSearch('https://your-feed.example/api/events');
```

Pass `{ headers }` as a second argument if the feed needs a key. `GET <url>?q=words` answers with the matching events and `GET <url>` with every upcoming one, both in this shape:

```json
{
  "events": [
    {
      "slug": "example-night",
      "title": "Example night",
      "venue": "Example hall",
      "city": "New York, NY",
      "startsAt": "2027-05-01T22:00:00-04:00",
      "timeZone": "America/New_York",
      "performers": ["Example artist"]
    }
  ]
}
```

`slug`, `title`, `venue` and `startsAt` (with a UTC offset) are required. `slug` is the last part of the event's page address, because Tape builds the event's link from it (`apps/worker/src/events.ts`). The feed's origin needs a `robots.txt` that allows the path: a missing file counts as a refusal. Tape keeps what a search finds. It also reads the whole list once a week, only when the `KERNEL_API_KEY` secret is set.

The API reference pages were checked on 2026-12-16. Tests use hand-written provider response fixtures; no vendor account or live provider call is required.
