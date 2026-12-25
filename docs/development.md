# Development

Start with the [quick start](../README.md#quick-start).

## Dashboard dev server

To run the dashboard dev server alongside the Worker:

```sh
pnpm dashboard:dev
```

The Vite server listens on <http://localhost:4173> and proxies API calls to <http://localhost:8787>.

## Chat on your machine

Chat calls Workers AI on your Cloudflare account, so local messages are billed. [chat.md](chat.md#run-it-locally) has the steps.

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
