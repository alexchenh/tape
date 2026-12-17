# Adapter examples

Each adapter implements the collector's `collectBrowserObservation` and `lookupEvent` seam. It checks the target's `robots.txt`, gets page content through its provider, then passes the HTML to `parseTargetPage`. Kernel opens one page, reads it, and deletes the browser session. The shipped parser returns `null`. Write a parser for a site you are permitted to access, and return its `CrowdVoltObservation` and `EventDetails` values. Tests use `https://example.com/events/123` as a placeholder; the adapter functions take their target from the collector input.

| Provider | How the example gets the page | Environment variables | API reference |
| --- | --- | --- | --- |
| Context.dev | `POST /v1/web/scrape` with HTML output | `CONTEXT_DEV_API_KEY` | [Scrape API](https://docs.context.dev/api-reference/web-scraping/scrape) |
| Kernel | Create a browser, navigate once with Playwright, read `page.content()`, then delete the browser | `KERNEL_API_KEY`, `KERNEL_API_URL` (the HTTPS API origin shown in Kernel's reference) | [Create](https://www.kernel.sh/docs/api-reference/browsers/create-a-browser-session), [execute Playwright](https://www.kernel.sh/docs/api-reference/browser-playwright/execute-playwrighttypescript-code-against-the-browser), [delete](https://www.kernel.sh/docs/api-reference/browsers/delete-a-browser-session-by-id-or-name) |
| Browserbase | `POST /v1/fetch` for the raw page body, with proxy support disabled | `BROWSERBASE_API_KEY` | [Fetch API](https://docs.browserbase.com/reference/api/fetch-a-page) |

Set the listed environment variables before running an example. Run the mocked provider and robots.txt tests with `pnpm test`. Run the strict adapter typecheck with `pnpm typecheck:examples`. No provider SDK dependencies are required.

The reader is responsible for the target site's terms and `robots.txt`. The adapters fail closed on robots.txt errors and disallowed paths, do not retry a block, and do not enable CAPTCHA solving, stealth, fingerprint changes, or proxy rotation.

The API reference pages were checked on 2026-12-16. Tests use hand-written provider response fixtures; no vendor account or live provider call is required.
