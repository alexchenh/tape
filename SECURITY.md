# Security policy

## Reporting a vulnerability

Report it privately through GitHub: open the repository's Security tab and choose Report a vulnerability. Please do not open a public issue or pull request for it.

Include what you found, how to reproduce it, and what it lets someone do. I will reply as soon as I can. Fixes ship through the normal pull request flow, and you will be credited unless you prefer not to be.

## What is in scope

This repository's code: the Worker API, sign-in, API tokens and OAuth for agents, and the dashboard. The live deployment at `tape.alexchen.dev` is in scope for the same issues. Please do not test with real people's accounts, send automated traffic at it, or read or change other people's data.

## Secrets

No credentials live in this repository. The Worker reads `KERNEL_API_KEY` and `AUTH_SECRET` as Worker secrets, and deploys use `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` from a GitHub environment. If you find a secret in the history, report it the same way.
