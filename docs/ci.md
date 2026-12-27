# CI and releases

Tape is developed in a private repository, and this public copy is generated from it. This page describes how the private repository checks, deploys and publishes. Much of it is in the workflow here too: [`ci.yml`](../.github/workflows/ci.yml).

The rules apply to coding agents as much as to people, so they are checks that fail and not advice.

```mermaid
flowchart LR
  pr[Pull request] --> checks[check, danger,<br/>public copy, audits]
  checks -->|all pass| main[Merge to main]
  main --> check[check] --> deploy[Migrate D1, then deploy]
  main -.->|by hand| publish[Publish public copy] --> release[Tag and GitHub release]
```

## On every pull request

| Job | What it does | Here too |
| --- | --- | --- |
| `check` | `pnpm check` (lint, tests, type checks, dashboard build) and a dry-run bundle of the Worker | Yes |
| `danger` | Fails a pull request with the wrong title or no `Verification` section, or one that edits an applied migration ([rules](../.github/danger/rules.ts)) | Yes |
| `public-export` | Builds this public copy and runs `pnpm check` on it, so the two cannot drift apart unnoticed | No |
| `audits` | Runs the app with demo data in a browser and checks loading states, phone layout, forms, cursors and tables. Only for changes to the dashboard or the audits | No, run `pnpm audit:all` |

GitGuardian also scans each pull request for secrets.

`pnpm check` holds rules that a review tends to miss. The project has its own lint rules in [`lint/`](../lint), and a test fails when a new API route has neither an agent tool nor a recorded reason to be for people only.

## Deploys

Merging to `main` deploys. The `check` job runs again, then the D1 migrations are applied and the Worker and dashboard go out together. A failed migration stops the deploy. Nothing is deployed by hand.

## Runners of our own

Jobs run on GitHub's runners. When a private repository runs out of Actions minutes, three Docker runners on a Mac take over: two for checks and one for deploys. A small script starts them and sets the `CI_RUNNER` and `DEPLOY_RUNNER` repository variables, which the workflow reads in `runs-on`. Turning it off removes the variables, and jobs go back to GitHub.

Things that mattered:

- The script refuses a public repository. Anyone who can open a pull request there could run code on the Mac.
- A job on these runners has no `sudo`, so the runner image carries the browser's system libraries.
- A runner keeps its disk between jobs, so it keeps the package store there instead of using GitHub's cache.
- Jobs wait in the queue while the Mac is asleep.

## Publishing this copy

A script exports the private tree, swaps in the stubs that make the collector yours to write, and adds one commit here. Before it pushes, it installs and checks the exported tree and scans it for secrets and for text that must stay private. Version tags follow semantic versioning, and [`release.yml`](../.github/workflows/release.yml) turns each one into a GitHub release.

A release can also be pentested first. That uses [Strix](https://github.com/usestrix/strix), an open source AI pentesting tool, on the exported code. It runs when asked for, and a high or critical finding stops the release. Thanks to the Strix team.
