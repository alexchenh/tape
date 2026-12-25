# Running your own copy

## Deploy

The public Worker configuration (`apps/worker/cloudflare.config.ts`) is a template. Before deploying:

1. Create a D1 database, KV namespace (`OAUTH_KV`), R2 bucket (`AVATARS`), and queue (`tape-refresh`), and replace every value marked `CHANGE ME` in `apps/worker/cloudflare.config.ts`.
2. Set `AUTH_SECRET` and any adapter secret (for example `KERNEL_API_KEY`) as Worker secrets. Configure Send Email if you enable email sign-in or price alert emails.
3. To enable the in-app chat, uncomment `AI` and `FLAGS` in `apps/worker/cloudflare.config.ts`, create an AI Gateway named `tape`, and create a Flagship flag named `chat` (default off, targeted to your email). Optionally add the `EXA_API_KEY` secret for web research.
4. Apply the D1 migrations and deploy with `pnpm worker:deploy`.
5. The template sets `COLLECTOR_ENABLED=false`; switch it to `true` after implementing the collector seam.

## Write an adapter

Implement `collectBrowserObservation(input)` and `lookupEvent(token, canonicalUrl)` at the collector seam. Each example exports those functions and a `parseTargetPage(html)` stub. The parser returns `null` until you implement it; a working parser returns `{ observation, details }` for a permitted target site.

| Provider | Retrieval method | Environment variables | Source |
| --- | --- | --- | --- |
| [Context.dev](https://docs.context.dev/) | Scrape API: `POST /v1/web/scrape`, returning HTML. | `CONTEXT_DEV_API_KEY` | [context-dev.ts](../examples/adapters/context-dev.ts) |
| [Kernel](https://www.kernel.sh/docs) | Hosted browser: create a session, navigate once with Playwright, read `page.content()`, then delete the session. | `KERNEL_API_KEY`, `KERNEL_API_URL` | [kernel.ts](../examples/adapters/kernel.ts) |
| [Browserbase](https://docs.browserbase.com/) | Fetch API: `POST /v1/fetch`, returning page HTML. | `BROWSERBASE_API_KEY` | [browserbase.ts](../examples/adapters/browserbase.ts) |

For live event search, [event-search.ts](../examples/adapters/event-search.ts) reads a JSON feed you are permitted to use. Without a search adapter, a search that Tape's own catalog cannot answer fails. The [adapter example notes](../examples/adapters/README.md#event-search) give the two lines that turn it on and the feed's shape.

All examples check the target's `robots.txt`, use request timeouts, and fail closed when access is disallowed. They do not include a site-specific parser or require provider SDK dependencies. See [adapter example notes](../examples/adapters/README.md) for API references, tests, and limits. Check the target site's terms of service and keep request volume low; do not retry around a block.

## Releases

Releases follow [semantic versioning](https://semver.org) and are listed on the [releases page](https://github.com/alexchenh/tape/releases). While the version starts with `0`, a new middle number (`0.2.0`) can include breaking changes, and a new last number (`0.2.1`) only fixes things. Read the upgrade notes before you update your copy: they name new database migrations and configuration changes.
