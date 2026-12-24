<div align="center">
  <img src="apps/dashboard/public/tape-logo.png" alt="Tape logo" width="112" />
  <h1>Tape</h1>
  <p>Collect ticket asks and bids for live events, explore price history, and ask an in-app AI assistant.</p>
  <p><a href="https://tape.alexchen.dev"><strong>tape.alexchen.dev</strong></a></p>
  <p>
    <a href="https://github.com/alexchenh/tape/actions/workflows/ci.yml"><img src="https://github.com/alexchenh/tape/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT license" /></a>
    <img src="https://img.shields.io/badge/TypeScript-5.9.3-blue" alt="TypeScript 5.9.3" />
    <img src="https://img.shields.io/badge/Cloudflare-Workers-orange" alt="Cloudflare Workers" />
    <img src="https://img.shields.io/badge/Node.js-22.23%2B%20%7C%2024.22%2B%20%7C%2026.12%2B-green" alt="Node.js 22.23+, 24.22+, or 26.12+" />
  </p>
</div>

Tape records event ticket prices as snapshots in Cloudflare D1. Browse ask and bid history in the dashboard, get price alerts, ask questions in the optional AI chat, call the JSON API, or connect agents through the MCP server and `tape` CLI. The public repository includes the full collector boundary and UI, with no marketplace adapter.

> **Not affiliated with CrowdVolt.** Tape is an independent project. CrowdVolt does not make, endorse, or sponsor it. CrowdVolt is the company's name and trademark. This README uses it only to identify the marketplace in the original deployment. If you point an adapter at any site, you are responsible for following that site's terms of service and `robots.txt` and for the load you put on it.

![Tape overview in light mode with synthetic local event data](docs/images/overview-light.png)

## Features

- **In-app AI chat (optional, flag-gated).** Uses the same tools as MCP (`packages/contracts/src/agent.ts`) through the Worker's own router, so permissions, limits, and the audit log apply unchanged. Includes:
  - Permission modes (**Ask**, **Auto**, **Full access**) with one-time confirmation cards for changes. Auto is the default: easy-to-undo changes run, and the rest wait.
  - Price history charts drawn straight from D1 (`show_price_chart`, so the model never types prices) plus comparison charts (`show_chart`).
  - Optional web research via Exa, including historical snapshots as of a past date.
  - Per-user memory, custom instructions, skills, and remote MCP servers (with per-tool read allowlists).
  - Outside-content tainting: once web research, a picture, or an MCP server is in a conversation, every change waits for a click.
  - Stop, queue or steer follow-ups, try again, image attachments (up to 3), folded thinking, quote-to-chat, clickable event links, personalized suggested prompts, and answers that finish even if you leave mid-stream.
  - Per-answer traces (model calls, tools, timing, tokens, estimated cost), thumbs up/down feedback with optional notes, seeded demo data (`pnpm chat:seed`), and evals (`pnpm chat:eval`).
  - See [docs/chat.md](docs/chat.md) for details.
- **Price collection and history.** Schedules collections in six cadence tiers that speed up as an event approaches. Validates snapshots and keeps full price history in D1.
- **A first run that shows prices at once.** A new account picks from events other people already track, so there is price history to look at straight away.
- **Dashboard for desktop and phone.** Grouped sidebar navigation (Market, Automations) with Chat beside Search; phone layout with Chat in the middle of a bottom bar, solid header, and safe-area handling. Tables fit their place instead of scrolling sideways. System, Light, and Dark themes. Email addresses in the admin Users table start hidden.
- **Event search and sharing.** Search a cached event catalog or plug in live search via the collector seam. Share read-only event preview links (`/e/:id`) with signed-out visitors showing current prices and a blurred 30-day shape.
- **Price alerts and notifications.** Create ask or bid threshold alerts per event and ticket type with in-app notifications and optional email delivery.
- **Settings and admin.** Unified Settings tabs (Profile, Price collection, Agent access, Appearance, and Admin with Users, Audit log and Data). Includes an append-only audit log, a read-only data explorer that hides tokens and keys, and a Send feedback dialog.
- **Agent access.** OAuth 2.1 with PKCE and dynamic client registration for `/mcp`, plus `tape_` API tokens and the `tape` CLI. Admins' agents also get admin tools. See [docs/agent-access.md](docs/agent-access.md).
- **Local development.** Runs locally with a simulated D1 database and no Cloudflare account (Workers AI chat calls are the one exception and call Cloudflare remotely).

## Architecture

### System overview

Requests enter through `apps/worker/src/entry.ts`, which wraps the Worker in Cloudflare's `OAuthProvider` when `OAUTH_KV` is bound. Browser sessions, API requests, and internal calls from MCP and chat all converge on the shared route handler (`apps/worker/src/index.ts`).

```mermaid
flowchart LR
  subgraph Clients
    Dashboard["Dashboard (React + Vite)"]
    CLI["tape CLI"]
    MCPClient["MCP client (OAuth / token)"]
  end

  subgraph Worker["Cloudflare Worker"]
    Entry["entry.ts (OAuthProvider)"]
    Router["index.ts (shared routes)"]
    Chat["chat/ (AI SDK + policy)"]
    MCP["mcp.ts (MCP server)"]
    Cron["Cron (*/15, 0 */6)"]
    Queue["Queue consumer (tape-refresh)"]
    Seam["Collector seam (browser / event-lookup / event-search)"]
    Validate["Snapshot validation"]
  end

  subgraph Bindings["Cloudflare bindings & external services"]
    D1[("D1 (DB)")]
    KV[("KV (OAUTH_KV)")]
    R2[("R2 (AVATARS) + Images")]
    Email["Send Email (alerts & auth)"]
    AI["Workers AI (optional, AI Gateway: tape)"]
    Flags["Flagship (optional, flag: chat)"]
    Exa["Exa Search (optional)"]
  end

  Dashboard --> Entry
  CLI --> Entry
  MCPClient --> Entry
  Entry --> KV
  Entry --> MCP
  Entry --> Router
  MCP --> Router
  Router --> Chat
  Chat --> Flags
  Chat --> AI
  Chat --> Exa
  Chat --> Router
  Cron --> Queue
  Queue --> Seam
  Seam --> Validate
  Validate --> D1
  Router --> D1
  Router --> R2
  Router --> Email
```

### How a chat turn runs

Every chat message goes through the permission allowlist in `apps/worker/src/chat/policy.ts`. A tool that is not on a list always waits for a click. Once a conversation has read outside content (web research, a picture, or an enabled MCP server), every change waits regardless of mode.

```mermaid
sequenceDiagram
  actor User
  participant UI as Dashboard chat
  participant Routes as chat/routes.ts
  participant Run as chat/run.ts
  participant AI as Workers AI (gateway: tape)
  participant Tools as chat/tools.ts + policy.ts
  participant API as Worker router (index.ts)
  participant D1 as D1 (chat_* tables)

  User->>UI: Send message (+ optional pictures)
  UI->>Routes: POST /api/chat/messages
  Routes->>D1: Check Flagship flag, rate limit, save user message
  Note over Routes: Pictures mark the conversation tainted
  Routes->>Run: streamTurn()
  Run->>AI: streamText() with instructions, memories, skills, tools
  AI-->>Run: Tool call
  Run->>Tools: gate(name, args)
  alt Read tool or allowed by mode & untainted
    Tools->>API: Dispatch as user (agentId: chat)
    API->>D1: Read/write with quotas & audit log
    API-->>Tools: JSON result
  else Needs confirmation
    Tools->>D1: Store proposal in chat_actions (exact args)
    Tools-->>AI: waiting_for_owner + preview card
    AI-->>UI: Stream answer & confirmation card
    User->>UI: Click Confirm
    UI->>Routes: POST /api/chat/actions/:id
    Routes->>D1: Claim pending proposal once
    Routes->>API: Dispatch stored args as user
    API-->>D1: Save outcome on chat_actions
  end
  Run->>D1: Save assistant message & run trace (tokens, cost, steps)
```

## Screenshots

| Overview (dark) | Event page |
| --- | --- |
| ![Tape overview in dark mode](docs/images/overview-dark.png) | ![Tape event page with price history and a price alert form](docs/images/event-page.png) |

| Picking events on first run | Data explorer |
| --- | --- |
| ![Tape first run screen listing events that others track](docs/images/welcome.png) | ![Tape admin data explorer showing the events table](docs/images/data-explorer.png) |

| Chat with a price chart | Chat confirmation card |
| --- | --- |
| ![Tape chat answering with a price history chart](docs/images/chat-chart.png) | ![Tape chat asking for confirmation before it stops tracking an event](docs/images/chat-confirm.png) |

| Phone overview | Phone chat |
| --- | --- |
| ![Tape overview on a phone viewport](docs/images/phone-overview.png) | ![Tape empty chat on a phone with an animated cassette](docs/images/phone-chat.png) |

All screenshots come from this public copy running locally with synthetic demo data from `pnpm chat:seed`.

## What is in this repository

This repository contains the Worker, scheduler, queue consumer, snapshot validation, D1 migrations, JSON API, React dashboard, optional AI chat, MCP server, agent tools, and `tape` CLI. It does not contain a marketplace collector implementation.

The collector boundary has three stub files under `apps/worker/src/collector/`:

- `browser.ts`: `collectBrowserObservation(input)` returns a price snapshot. Until you implement it, collection returns `provider_not_configured`.
- `event-lookup.ts`: `lookupEvent(token, canonicalUrl)` reads event details from a pasted URL.
- `event-search.ts`: `searchEvents(query, browserToken)` and `listEvents(seenCities, browserToken)` search and periodically list upcoming events for the catalog.

## Writing an adapter

Implement `collectBrowserObservation(input)` and `lookupEvent(token, canonicalUrl)` at the collector seam. Each example exports those functions and a `parseTargetPage(html)` stub. The parser returns `null` until you implement it; a working parser returns `{ observation, details }` for a permitted target site.

| Provider | Retrieval method | Environment variables | Source |
| --- | --- | --- | --- |
| [Context.dev](https://docs.context.dev/) | Scrape API: `POST /v1/web/scrape`, returning HTML. | `CONTEXT_DEV_API_KEY` | [context-dev.ts](examples/adapters/context-dev.ts) |
| [Kernel](https://www.kernel.sh/docs) | Hosted browser: create a session, navigate once with Playwright, read `page.content()`, then delete the session. | `KERNEL_API_KEY`, `KERNEL_API_URL` | [kernel.ts](examples/adapters/kernel.ts) |
| [Browserbase](https://docs.browserbase.com/) | Fetch API: `POST /v1/fetch`, returning page HTML. | `BROWSERBASE_API_KEY` | [browserbase.ts](examples/adapters/browserbase.ts) |

For live event search, [event-search.ts](examples/adapters/event-search.ts) reads a JSON feed you are permitted to use. Without a search adapter, a search that Tape's own catalog cannot answer fails. The [adapter example notes](examples/adapters/README.md#event-search) give the two lines that turn it on and the feed's shape.

All examples check the target's `robots.txt`, use request timeouts, and fail closed when access is disallowed. They do not include a site-specific parser or require provider SDK dependencies. See [adapter example notes](examples/adapters/README.md) for API references, tests, and limits. Check the target site's terms of service and keep request volume low; do not retry around a block.

## Quick start

Requirements: Node.js `^22.23.0`, `^24.22.0`, or `^26.12.0`; pnpm `9.15.9`.

```sh
pnpm install
cp apps/worker/.dev.vars.example apps/worker/.dev.vars
pnpm --filter @crowdvolt/worker exec cf d1 migrations apply 11111111-1111-4111-8111-111111111111 --dir migrations --local
pnpm dashboard:build
pnpm worker:dev
```

Open <http://localhost:8787/api/dev/signin> (or add `?as=member` for a non-admin). This route works only when `ENVIRONMENT=development` and the request comes from loopback without Cloudflare edge headers. Local development uses a simulated D1 database and does not need a Cloudflare account.

To load synthetic demo events and price history after the first request creates the local database:

```sh
pnpm chat:seed
```

To run the dashboard dev server alongside the Worker:

```sh
pnpm dashboard:dev
```

The Vite server listens on <http://localhost:4173> and proxies API calls to <http://localhost:8787>.

### Turning chat on locally

In the public template, the `AI` and `FLAGS` bindings are commented out in `apps/worker/cloudflare.config.ts`. Chat has no local model stand-in: `cf dev` forwards Workers AI calls to your Cloudflare account, and those calls are billed.

1. Sign in to Cloudflare once:

   ```sh
   pnpm --filter @crowdvolt/worker exec cf auth login
   ```

2. Uncomment `AI` and `FLAGS` in `apps/worker/cloudflare.config.ts`, and replace `"CHANGE ME"` on `FLAGS` with a Flagship app id (any UUID works with `--local`):

   ```ts
   AI: bindings.ai({ dev: { remote: true } }),
   FLAGS: bindings.flagship({ id: "22222222-2222-4222-8222-222222222222" }),
   ```

3. Add an `AUTH_SECRET` to `apps/worker/.dev.vars`:

   ```sh
   echo "AUTH_SECRET=$(openssl rand -hex 32)" >> apps/worker/.dev.vars
   ```

4. Create the local `chat` flag using the same Flagship app id:

   ```sh
   cd apps/worker
   pnpm exec cf flagship apps flags create 22222222-2222-4222-8222-222222222222 --key chat --variations '{"on":true,"off":false}' --default-variation on --enabled true --rules '[]' --local
   cd ../..
   ```

5. Restart `pnpm worker:dev`, seed demo data with `pnpm chat:seed` if you have not already, and open <http://localhost:8787/api/dev/signin?next=/chat>.

Optional web research uses `EXA_API_KEY`: put it in `apps/worker/.dev.vars` and start with `CHAT_RESEARCH=1 pnpm worker:dev`. See [docs/chat.md](docs/chat.md) for models, pricing, and evals.

## Tech stack

| Area | Technology |
| --- | --- |
| Runtime and API | Cloudflare Workers, TypeScript |
| Storage | Cloudflare D1 (SQLite), Workers KV (OAuth), R2 (avatars), Cloudflare Images |
| AI chat (optional) | Workers AI, AI Gateway, AI SDK (`ai`, `@ai-sdk/mcp`, `@ai-sdk/react`), Cloudflare `agents`, Flagship |
| Dashboard | React 18, Vite 6, Tailwind CSS 4, shadcn/ui (Base UI), TanStack Query, TanStack Table, Recharts 3, `react-markdown`, `sonner` |
| Agent access | `@cloudflare/workers-oauth-provider`, `@modelcontextprotocol/sdk`, `zod`, `tape` CLI |
| Local tooling | Node.js 22.23+, 24.22+, or 26.12+; pnpm 9.15.9; `oxlint` |

## Repository layout

- `apps/worker`: Worker entrypoint (`entry.ts`), routes (`index.ts`), `chat/` (AI chat), `collector/` (scheduler, queue consumer, adapter seam), OAuth/MCP, and D1 migrations.
- `apps/dashboard`: React dashboard, chat UI, settings, alerts, shared previews, and theme tokens (`src/styles.css`).
- `packages/contracts`: shared schemas, validation, cadence rules, and agent tool definitions (`src/agent.ts`).
- `packages/cli`: `tape` command line client.
- `examples/adapters`: reference collector adapters using Context.dev, Kernel, and Browserbase, and an event search adapter for a JSON feed.
- `scripts`: demo seeding (`seed-chat-demo.ts`), chat evals (`chat-eval.ts`), and UI audits (`audit:loading`, `audit:phone`, `audit:forms`, `audit:cursors`, `audit:tables`).
- [docs/chat.md](docs/chat.md): AI chat features, safety policy, local setup, models, and evals.
- [docs/agent-access.md](docs/agent-access.md): MCP, OAuth 2.1, API tokens, and CLI setup.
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

The public Worker configuration (`apps/worker/cloudflare.config.ts`) is a template. Before deploying:

1. Create a D1 database, KV namespace (`OAUTH_KV`), R2 bucket (`AVATARS`), and queue (`tape-refresh`), and replace every value marked `CHANGE ME` in `apps/worker/cloudflare.config.ts`.
2. Set `AUTH_SECRET` and any adapter secret (for example `KERNEL_API_KEY`) as Worker secrets. Configure Send Email if you enable email sign-in or price alert emails.
3. To enable the in-app chat, uncomment `AI` and `FLAGS` in `apps/worker/cloudflare.config.ts`, create an AI Gateway named `tape`, and create a Flagship flag named `chat` (default off, targeted to your email). Optionally add the `EXA_API_KEY` secret for web research.
4. Apply the D1 migrations and deploy with `pnpm worker:deploy`.
5. The template sets `COLLECTOR_ENABLED=false`; switch it to `true` after implementing the collector seam.

## Scripts

| Command | Purpose |
| --- | --- |
| `pnpm worker:dev` | Run the local Worker and simulated D1 database. |
| `pnpm dashboard:dev` | Run the Vite dashboard dev server on port 4173. |
| `pnpm dashboard:build` | Build the dashboard. |
| `pnpm chat:seed` | Load synthetic events and price history into the local database. |
| `pnpm chat:eval` | Run live chat eval cases against a running local Worker. |
| `pnpm tape` | Run the `tape` CLI against a Tape server. |
| `pnpm test` | Run the repository tests. |
| `pnpm typecheck` | Type-check the Worker and dashboard. |
| `pnpm typecheck:examples` | Type-check the example adapters. |
| `pnpm lint` | Run Oxlint on apps and packages. |
| `pnpm check` | Run lint, tests, typechecks, and dashboard build. |
| `pnpm audit:all` | Build the app, fill it with demo data, and run every UI audit in Chrome. |
| `pnpm worker:deploy` | Deploy the Worker using its Cloudflare configuration. |

## Releases

Releases follow [semantic versioning](https://semver.org) and are listed on the [releases page](https://github.com/alexchenh/tape/releases). While the version starts with `0`, a new middle number (`0.2.0`) can include breaking changes, and a new last number (`0.2.1`) only fixes things. Read the upgrade notes before you update your copy: they name new database migrations and configuration changes.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidance and [SECURITY.md](SECURITY.md) for reporting security issues.

## License

Tape is available under the [MIT License](LICENSE).
