# Tape

Tape tracks ticket prices over time. A Cloudflare Worker checks which events are due, asks a collector adapter for a price snapshot, validates it, and stores it in D1. The same Worker serves a React dashboard behind email sign-in, a JSON API, and an MCP server and `tape` CLI so AI agents can use the data too.

> **Not affiliated with CrowdVolt.** Tape is an independent project. It is not made, endorsed or sponsored by CrowdVolt, and "CrowdVolt" is their name and trademark, used here only to say which marketplace the original deployment reads. If you point an adapter at any site, you are responsible for following that site's terms of service and `robots.txt` and for the load you put on it.

## What is in this repository

This is the public part of a larger project. Everything that runs the product is here: the scheduler, validation, alerts, auth and accounts, the audit log, the API, the dashboard, the agent tools, the MCP server and the CLI. The part that reads a marketplace page is **not** included. It lives in a private repository.

The seam is two functions, both stubs here:

- `collectBrowserObservation` in `apps/worker/src/collector/browser.ts` returns a price snapshot for an event, or a reason it could not.
- `lookupEvent` in `apps/worker/src/collector/event-lookup.ts` reads an event's title, venue and start time from its page.

Until you supply adapters, collection reports `provider_not_configured`, and the dashboard, sign-in, API and agent tools all run on whatever data is in the database. The tests use fixtures, so `pnpm check` needs no outside account.

## Repository layout

- `apps/worker`: the Worker (cron, queue consumer, API, auth, alerts) and the D1 migrations.
- `apps/dashboard`: the React dashboard, built with Vite and shadcn/ui.
- `packages/contracts`: the observation schema, validation, event cadence and the agent tool registry.
- `packages/cli`: the `tape` command line.
- `docs/agent-access.md`: connect an agent through MCP or the CLI, and what agents can and cannot do.
- `DESIGN.md`: copy, color and layout conventions for the dashboard.

## Collection schedule

Each event collects on a schedule that gets faster as the event nears.

| Time until the event starts | Collects |
| --- | --- |
| More than 30 days | once a week |
| 14 to 30 days | once a day |
| 4 to 14 days | every 8 hours |
| 1 to 4 days | every 4 hours |
| Under 1 day, until 7 hours after start | every hour |

The cron fires every 15 minutes and queues one message per due event. The queue consumer runs at most two collections at a time. A person can speed a tier up for events they track, and a run uses the fastest pick among the people tracking the event.

## Local development

Requirements: Node.js 22.23+, 24.22+ or 26.12+, and pnpm 9.15.9. No Cloudflare account is needed.

~~~sh
pnpm install
cp apps/worker/.dev.vars.example apps/worker/.dev.vars
pnpm --filter @crowdvolt/worker exec cf d1 migrations apply 11111111-1111-4111-8111-111111111111 --dir migrations --local
pnpm worker:dev
pnpm dashboard:dev
~~~

Open http://localhost:4173. Scripts and agents that call the Worker directly (http://localhost:8787) can sign in by visiting `/api/dev/signin` (add `?as=member` for a non-admin). It only works when `ENVIRONMENT=development`, with no Cloudflare edge headers, from a loopback address.

`pnpm check` runs lint, the tests, both typechecks and the dashboard build. CI runs the same command.

## Running your own copy

`apps/worker/cloudflare.config.ts` is a template. Create a D1 database, a KV namespace and an R2 bucket, put their ids in it, and set the hostname and addresses marked `CHANGE ME`. Set `AUTH_SECRET` (a long random value) and any adapter key as Worker secrets with `cf workers secrets update`, apply the migrations, and deploy with `pnpm worker:deploy`. Sign-in links are sent by Cloudflare Email Sending, which needs a verified sending domain and the Workers Paid plan to reach arbitrary addresses.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE).
