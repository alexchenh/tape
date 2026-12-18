<div align="center">
  <img src="apps/dashboard/public/tape-logo.png" alt="Tape logo" width="112" />
  <h1>Tape</h1>
  <p>Collect ticket asks and bids for live events, then query their price history.</p>
  <p><a href="https://tape.alexchen.dev"><strong>tape.alexchen.dev</strong></a></p>
  <p>
    <a href="https://github.com/alexchenh/tape/actions/workflows/ci.yml"><img src="https://github.com/alexchenh/tape/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT license" /></a>
    <img src="https://img.shields.io/badge/TypeScript-5.9.3-blue" alt="TypeScript 5.9.3" />
    <img src="https://img.shields.io/badge/Cloudflare-Workers-orange" alt="Cloudflare Workers" />
    <img src="https://img.shields.io/badge/Node.js-22.23%2B%20%7C%2024.22%2B%20%7C%2026.12%2B-green" alt="Node.js 22.23+, 24.22+, or 26.12+" />
  </p>
</div>

Tape records event ticket prices as snapshots in D1. Developers can browse ask and bid history in the dashboard, call the JSON API, or use the MCP server and `tape` CLI. The public repository includes the collector boundary, but no marketplace adapter.

> **Not affiliated with CrowdVolt.** Tape is an independent project. CrowdVolt does not make, endorse, or sponsor it. CrowdVolt is the company's name and trademark. This README uses it only to identify the marketplace in the original deployment. If you point an adapter at any site, you are responsible for following that site's terms of service and `robots.txt` and for the load you put on it.

![Tape dashboard with synthetic local event data](docs/images/dashboard-hero.png)

## Features

- Schedules collections in six cadence tiers. People tracking an event can choose a faster cadence.
- Validates snapshots and stores event price history in Cloudflare D1.
- Serves a React dashboard, JSON API, and MCP endpoint from a Cloudflare Worker.
- Provides the `tape` CLI for the same API and agent tools.
- Tracks events, controls collection, and sends price alerts.
- Runs locally with a simulated D1 database and no Cloudflare account.

## Architecture

```mermaid
flowchart LR
  Cron[Cron] --> Queue[Collection queue]
  Queue --> Seam[Collector seam]
  Seam --> Validate[Snapshot validation]
  Validate --> D1[(D1)]
  Dashboard[Dashboard] --> API[Worker API]
  CLI[tape CLI] --> API
  MCPClient[MCP client] --> MCP[MCP server]
  API --> Routes[Shared route handlers]
  MCP --> Routes
  Routes --> D1
```

## What is in this repository

This repository contains the Worker, scheduler, queue consumer, snapshot validation, D1 migrations, API, dashboard, MCP server, agent tools, and CLI. It does not contain a marketplace collector implementation.

The collector boundary has two stub functions in `apps/worker/src/collector/browser.ts` and `apps/worker/src/collector/event-lookup.ts`. One returns a price snapshot; the other reads event details. Until you add an adapter, collection returns `provider_not_configured`. You can develop the dashboard, API, MCP server, and CLI with local data and fixtures.

## Writing an adapter

Implement `collectBrowserObservation(input)` and `lookupEvent(token, canonicalUrl)` at the collector seam. Each example exports those functions and a `parseTargetPage(html)` stub. The parser returns `null` until you implement it; a working parser returns `{ observation, details }` for a permitted target site. `collectBrowserObservation` uses the observation, while `lookupEvent` uses the event details.

| Provider | Retrieval method | Environment variables | Source |
| --- | --- | --- | --- |
| [Context.dev](https://docs.context.dev/) | Scrape API: `POST /v1/web/scrape`, returning HTML. | `CONTEXT_DEV_API_KEY` | [context-dev.ts](examples/adapters/context-dev.ts) |
| [Kernel](https://www.kernel.sh/docs) | Hosted browser: create a session, navigate once with Playwright, read `page.content()`, then delete the session. | `KERNEL_API_KEY`, `KERNEL_API_URL` | [kernel.ts](examples/adapters/kernel.ts) |
| [Browserbase](https://docs.browserbase.com/) | Fetch API: `POST /v1/fetch`, returning page HTML. | `BROWSERBASE_API_KEY` | [browserbase.ts](examples/adapters/browserbase.ts) |

All examples check the target's `robots.txt`, use request timeouts, and fail closed when access is disallowed. They do not include a site-specific parser or require provider SDK dependencies. See [adapter example notes](examples/adapters/README.md) for API references, tests, and the full implementation limits. Check the target site's terms of service and keep request volume low; do not retry around a block.

## Quick start

Requirements: Node.js `^22.23.0`, `^24.22.0`, or `^26.12.0`; pnpm `9.15.9`.

```sh
pnpm install
cp apps/worker/.dev.vars.example apps/worker/.dev.vars
pnpm --filter @crowdvolt/worker exec cf d1 migrations apply 11111111-1111-4111-8111-111111111111 --dir migrations --local
pnpm dashboard:build
pnpm worker:dev
```

In another terminal, start the dashboard:

```sh
pnpm dashboard:dev
```

Open <http://localhost:4173>. The dashboard dev server signs in with the local admin identity. The Worker runs at <http://localhost:8787>. For direct API access, visit <http://localhost:8787/api/dev/signin> or add `?as=member` for a non-admin. This route works only when `ENVIRONMENT=development` and the request comes from loopback without Cloudflare edge headers. Local development uses a simulated D1 database and does not need a Cloudflare account.

## Tech stack

| Area | Technology |
| --- | --- |
| Runtime and API | Cloudflare Workers, TypeScript |
| Database | Cloudflare D1 (SQLite) |
| Dashboard | React, Vite, shadcn/ui |
| Agent access | Worker MCP server and `tape` CLI |
| Local tooling | Node.js 22.23+, 24.22+, or 26.12+; pnpm 9.15.9 |

## Repository layout

- `apps/worker`: Worker routes, scheduled and queued collection, and D1 migrations.
- `apps/dashboard`: React dashboard.
- `packages/contracts`: shared schemas, validation, cadence rules, and agent tool definitions.
- `packages/cli`: `tape` command line.
- [docs/agent-access.md](docs/agent-access.md): MCP and CLI setup and capabilities.
- [DESIGN.md](DESIGN.md): dashboard copy and design conventions.

## Collection schedule

The default cadence gets faster as an event approaches. People tracking an event can choose a faster cadence for each tier.

| Tier window | Default collection frequency |
| --- | --- |
| More than 30 days before the event date | Every 7 days |
| 14 to 30 days before the event date | Every 2 days |
| 4 to 14 days before the event date | Every 8 hours |
| 1 to 4 days before the event date | Every 4 hours |
| The day before the event | Every 2 hours |
| The event day, until the collection cutoff | Every hour |

Tier boundaries follow the event's local calendar date and are snapped to 9 AM. Collection ends at the configured cutoff. Cron checks for due events every 15 minutes, and the queue consumer runs up to two collections at once.

## Running your own copy

The public Worker configuration is a template. Create a D1 database, KV namespace, R2 bucket, and queue, then replace the marked values in `apps/worker/cloudflare.config.ts`. Set `AUTH_SECRET` and adapter credentials as Worker secrets. Configure email sending if you enable email sign-in. Apply the D1 migrations and deploy with `pnpm worker:deploy`. The template disables collection; set `COLLECTOR_ENABLED=true` after adding a working adapter for live snapshots.

## Scripts

| Command | Purpose |
| --- | --- |
| `pnpm worker:dev` | Run the local Worker and D1 database. |
| `pnpm dashboard:dev` | Run the Vite dashboard. |
| `pnpm dashboard:build` | Build the dashboard. |
| `pnpm test` | Run the repository tests. |
| `pnpm typecheck` | Type-check the Worker and dashboard. |
| `pnpm lint` | Run Oxlint on apps and packages. |
| `pnpm check` | Run lint, tests, typechecks, and dashboard build. |
| `pnpm worker:deploy` | Deploy the Worker using its Cloudflare configuration. |

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidance and [SECURITY.md](SECURITY.md) for reporting security issues.

## License

Tape is available under the [MIT License](LICENSE).
