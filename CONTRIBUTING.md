# Contributing

Thanks for looking. Small, focused pull requests are easiest to review. For anything large, open an issue first so we can agree on the approach.

## Set up

Follow the [quick start](README.md#quick-start) in the README. You need Node and pnpm; no Cloudflare or Kernel account is needed to run the tests and the dashboard locally.

## Before you open a pull request

- Work on a branch, not `main`.
- Run `pnpm check`. It runs lint, tests, type checks and the dashboard build, and CI runs the same.
- Title the pull request `type(scope): subject`, for example `fix(dashboard): wrap the chart legend`.
- Add a `Verification` section to the description: the commands you ran and their results, what you checked by hand, and what you did not check. The `danger` CI job enforces the title and this section for same-repository PRs. The `danger-fork` job runs the rules in text-only mode for forks to public repositories; forks to private repositories skip Danger because its API needs PR read access and the fork job has only `contents: read` (rules in `.github/danger/rules.ts`).
- A new or changed API route needs an agent tool in `packages/contracts/src/agent.ts`, or a reason in `apps/worker/test/agent-parity.test.ts`. `pnpm check` fails until one exists.
- UI work follows [`DESIGN.md`](DESIGN.md) and uses shadcn/ui components first. See `AGENTS.md` for the details.
- Never edit or delete an applied D1 migration. Add a new one.
- Keep secrets, real email addresses and production data out of code, screenshots and descriptions.

`AGENTS.md` is written for coding agents but describes the same rules. Deploys and merging are done by the maintainer.

## License

By contributing you agree that your contribution is licensed under the [MIT License](LICENSE).
