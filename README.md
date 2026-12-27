<div align="center">
  <img src="apps/dashboard/public/tape-logo.png" alt="" width="72" />
  <h1>Tape</h1>
  <p>Price history for live event tickets. Collect asks and bids, chart them, set alerts and ask an AI assistant about them.</p>
  <p><a href="https://tape.alexchen.dev"><strong>tape.alexchen.dev</strong></a></p>
  <p>
    <a href="https://github.com/alexchenh/tape/actions/workflows/ci.yml"><img src="https://github.com/alexchenh/tape/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT license" /></a>
    <img src="https://img.shields.io/badge/Cloudflare-Workers-orange" alt="Cloudflare Workers" />
  </p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/banner-dark.svg" />
    <img src="docs/images/banner-light.svg" alt="A cassette with a price line running between its two reels" width="880" />
  </picture>
</div>

Tape saves ticket prices as snapshots in Cloudflare D1. You can read them in the dashboard, over the JSON API, through the MCP server or with the `tape` CLI. This public repository has the whole app and an empty collector: you supply the adapter that reads a marketplace.

> **Not affiliated with CrowdVolt.** Tape is an independent project. CrowdVolt does not make, endorse, or sponsor it. CrowdVolt is the company's name and trademark. This README uses it only to identify the marketplace in the original deployment. If you point an adapter at any site, you are responsible for following that site's terms of service and `robots.txt` and for the load you put on it.

![Tape overview in light mode with synthetic local event data](docs/images/overview-light.png)

## Features

- **Price history.** Tape collects more often as an event gets closer and keeps every snapshot.
- **Alerts.** Get a notification or an email when the best ask or bid reaches your price.
- **AI chat (optional).** Ask about your events, get charts and make changes. Changes that are hard to undo wait for your click.
- **Agents.** An MCP server with OAuth, API tokens and the `tape` CLI.
- **Sharing.** A link that shows signed-out visitors an event's current prices.
- **Desktop and phone,** in light and dark.

[All features](docs/features.md)

| Events and the ticker | Event page |
| --- | --- |
| ![Tape events page with a paper ticker tape of tracked events under the header](docs/images/events.png) | ![Tape event page with price history and a price alert form](docs/images/event-page.png) |

| Chat with a price chart | Chat confirmation card |
| --- | --- |
| ![Tape chat answering with a price history chart](docs/images/chat-chart.png) | ![Tape chat asking for confirmation before it stops tracking an event](docs/images/chat-confirm.png) |

| Phone overview | Phone chat |
| --- | --- |
| ![Tape overview on a phone viewport](docs/images/phone-overview.png) | ![Tape empty chat on a phone with a cassette](docs/images/phone-chat.png) |

The screenshots show this public copy running locally with made-up data from `pnpm chat:seed`.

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

## Design

The name means two things, a cassette tape and ticker tape, and the design uses both.

The cassette is drawn in thin ink lines. It is the mark for a new chat, sign-in, empty states, thinking and loading, and it turns only when something is happening. The ticker is a strip of paper with a row of holes along each edge.

Color carries meaning. Blue is an ask and orange is a bid. Green and red say a price went up or down, always next to a plus or minus sign. Lime marks the main button and the page you are on. Charts draw smooth lines with a mark for each snapshot, because Tape does not collect at even intervals.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/design-dark.png" />
  <img src="docs/images/design-light.png" alt="Tape design sheet: the colors, the Space Grotesk type, the five forms of the cassette, the ticker and a price chart" width="880" />
</picture>

The rules are in [DESIGN.md](DESIGN.md), and lint rules and UI audits enforce many of them.

## Documentation

| Page | What is in it |
| --- | --- |
| [Features](docs/features.md) | Everything the dashboard, chat and admin pages do |
| [Running your own copy](docs/self-hosting.md) | Deploying, writing a collector adapter and upgrading |
| [Architecture](docs/architecture.md) | Diagrams, tech stack, repository layout and the collection schedule |
| [Development](docs/development.md) | The dev server, chat on your machine and the scripts |
| [CI and releases](docs/ci.md) | The checks, deploys, self-hosted runners and how this copy is published |
| [AI chat](docs/chat.md) | Permission modes, safety rules, models, cost and evals |
| [Agent access](docs/agent-access.md) | MCP, OAuth, API tokens and the CLI |

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidance and [SECURITY.md](SECURITY.md) for reporting security issues.

Security testing uses [Strix](https://github.com/usestrix/strix), an open source AI pentesting tool, with thanks to its team. [How releases are checked](docs/ci.md#publishing-this-copy).

## License

Tape is available under the [MIT License](LICENSE).
