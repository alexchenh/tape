# Architecture

## System overview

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

## How a chat turn runs

Every chat message goes through the permission allowlist in `apps/worker/src/chat/policy.ts`. A tool that is not on a list always waits for a click. Once a conversation has read outside content (web research, a picture, or an enabled MCP server), full access runs only the easy-to-undo changes that auto runs, and saving a memory waits.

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
  alt Read tool or allowed by mode (full access counts as auto once tainted)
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

## What is in this repository

This repository contains the Worker, scheduler, queue consumer, snapshot validation, D1 migrations, JSON API, React dashboard, optional AI chat, MCP server, agent tools, and `tape` CLI. It does not contain a marketplace collector implementation.

The collector boundary has three stub files under `apps/worker/src/collector/`:

- `browser.ts`: `collectBrowserObservation(input)` returns a price snapshot. Until you implement it, collection returns `provider_not_configured`.
- `event-lookup.ts`: `lookupEvent(token, canonicalUrl)` reads event details from a pasted URL.
- `event-search.ts`: `searchEvents(query, browserToken)` and `listEvents(seenCities, browserToken)` search and periodically list upcoming events for the catalog.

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
- [docs/chat.md](chat.md): AI chat features, safety policy, local setup, models, and evals.
- [docs/agent-access.md](agent-access.md): MCP, OAuth 2.1, API tokens, and CLI setup.
- [DESIGN.md](../DESIGN.md): dashboard copy and design conventions.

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
