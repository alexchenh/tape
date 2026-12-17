# Agent instructions

Read `CONTRIBUTING.md` and follow it: work on a branch, run `pnpm check`, title the pull request `type(scope): subject`, and give it a `Verification` section.

- A new or changed API route needs an agent tool in `packages/contracts/src/agent.ts` (and its route opened in `apps/worker/src/tokens.ts`), or a `HUMAN_ONLY` entry with the reason in `apps/worker/test/agent-parity.test.ts`. `pnpm check` fails until one exists.
- Dashboard UI follows `DESIGN.md` and uses shadcn/ui components first. Customize through props, variants and the theme tokens in `apps/dashboard/src/styles.css`.
- Do not use `useEffect`; the lint bans it. Use TanStack Query for data, put work that follows an event in its handler, and use `useExternalEffect` from `@/lib/effects` for a real sync with the outside world.
- Never edit or delete an applied D1 migration. Add a new one.
- Keep secrets, real email addresses and production data out of code, screenshots and descriptions.
