# Agent access

Let an AI agent use Tape without a browser: through a remote MCP server or the `tape` CLI. Both are thin clients of the Worker's own API, so every tenancy rule, quota and limit that applies to you in the dashboard applies to your agent.

## Set up

1. Sign in, open **Account** in the sidebar and scroll to **Agent access**, then open **Send to agent**.
2. Select **ChatGPT** or **Grok** to open a prefilled prompt. Select **Claude** to copy the server URL and open Claude’s Add custom connector dialog with the name and URL filled in. Select **Gemini** to copy the server URL and open Gemini’s Connected Apps, where you add it as a custom app (Google offers this to adults in the US on a personal account). Choose **Copy prompt** to copy it without opening another app.
3. If a prompt is too long for a target URL, select that target to copy the prompt, then paste it into the app.
4. A prompt with a newly created token only offers **Copy prompt**. Tape never puts a token in a URL.
5. For MCP, your client opens a browser where you sign in to Tape and approve it. No token is involved (see [Connecting by sign-in](#connecting-by-sign-in)).

API tokens are the fallback for the CLI, scripts and clients that cannot sign in. Create one on the same page. The real token is in the prompt only while it is shown, right after you create it. Later the prompt holds a `YOUR_TOKEN` placeholder. Tape stores only a SHA-256 hash, so a lost token cannot be shown again; revoke it and create a new one.

## Connecting by sign-in

The MCP server follows the MCP authorization spec, so a client needs only the URL, `https://<your-tape-host>/mcp`:

- The client reads the protected resource metadata (RFC 9728, `/.well-known/oauth-protected-resource/mcp`) and the authorization server metadata (RFC 8414, `/.well-known/oauth-authorization-server`).
- It registers itself (dynamic client registration, RFC 7591, `POST /oauth/register`), then sends your browser to `/authorize` with a PKCE S256 challenge (OAuth 2.1; the implicit flow and plain PKCE are off). Registration needs no account, so it is limited to 20 an hour from one address, 60 an hour in all, and 16 KB each.
- If you are not signed in to Tape you sign in first and come back. The consent page shows the app's name, the host its tokens are sent to (with a warning for an app on your own computer) and what it can and cannot do. You allow or deny.
- The app trades the code for an access token (one hour) and a refresh token (idle for 30 days it lapses; 90 days at most). Refresh tokens rotate.

An OAuth grant resolves to the same user and capabilities as an API token: the same route allowlist, request budget (120 a minute per user and app), write limits and agent-only data rules. An admin's grant also reaches the admin tools. It never reaches token management, and its access token works only at `/mcp`. The owner is re-checked on every request, so removing or blocking the user stops it at once.

**Connected apps** on the Agent access page under Settings lists each grant. **Disconnect** deletes the grant and its tokens: the access token stops working on the next request (Workers KV can take up to about a minute to show a deletion in every location) and the refresh token no longer works.

Scopes are not implemented yet: every grant has the access described above. `apps/worker/src/oauth.ts` (`grantedScopes`) and `apps/worker/src/entry.ts` mark where to add them.

The OAuth state (registered apps, grants and tokens) lives in the Workers KV namespace bound as `OAUTH_KV`. Without that binding `/mcp` and the OAuth endpoints are off and the rest of Tape works as before.

## Tokens

- Format: `tape_` plus 43 random characters (32 bytes), so secret scanners can find a leaked one.
- A token acts as its owner: same events, same role, same quotas. It never grants more than the owner has.
- Up to 5 per user, 120 requests a minute per token.
- Revoking deletes the token, and it stops working on the next request. Blocking the owner's address, removing the user or closing sign-ups (non-admins) stops it the same way.
- A token reaches only the routes the agent tools use. It never reaches token management or app connections. Admin routes (users, audit log, database tables, collector, schedules, coverage, chat feedback) work only when the owner is an admin.
- Browser requests (cookies) keep the origin check. Token requests skip it, because a bearer header is not sent by a browser on its own.

## MCP

Endpoint: `POST /mcp` (streamable HTTP, stateless, JSON responses), built on the official `@modelcontextprotocol/sdk`. It accepts an OAuth access token or an API token as `Authorization: Bearer <token>`. The tools come from the registry in `packages/contracts/src/agent.ts` (zod schemas), which the CLI also uses.

With sign-in (no token):

An app that writes its own client may save the tools it saw when it connected, and then report that Tape cannot do something it can. Tools are added often: ask the app to list Tape's tools again (`tools/list`).

~~~sh
claude mcp add --transport http tape https://<your-tape-host>/mcp   # then /mcp in Claude Code, Authenticate
codex mcp add tape --url https://<your-tape-host>/mcp && codex mcp login tape
~~~

With an API token:

~~~sh
claude mcp add --transport http tape https://<your-tape-host>/mcp --header "Authorization: Bearer $TAPE_TOKEN"
~~~

Codex, in `~/.codex/config.toml` with `TAPE_TOKEN` exported:

~~~toml
[mcp_servers.tape]
url = "https://<your-tape-host>/mcp"
bearer_token_env_var = "TAPE_TOKEN"
~~~

| Tool | What it does | API route |
| --- | --- | --- |
| `list_events` | Your tracked events with latest collector prices. `scope: "all"` browses every event, with whether you track it | `GET /api/events` (`?scope=all`) |
| `search_events` | Find events on CrowdVolt by name, artist or venue, marked with whether Tape has them. Answered from a list read once a week, and from CrowdVolt when the list has nothing or `live` is set. 300 searches an hour | `GET /api/events/search?q=&live=` |
| `track_event` | Look up a CrowdVolt URL and track it (one call), for an event you have a URL for. With an event id from `list_events`, use `join_event`. A new event starts collecting when a browser slot is free; its response says `collection: "started"` or `collection: "queued_for_cron"`. Joining an existing event does not request an immediate collection | `POST /api/events/track` |
| `join_event` | Follow an event that is already on Tape (found with `list_events`, `scope: "all"`) so it appears in your list and gets price collection. Use it instead of `track_event` when you have an event id and not a CrowdVolt URL. No page read, no daily limit. Brings back an event nobody follows now, unless it has ended or Tape is at its event limit | `POST /api/events/:id/tracking` |
| `take_snapshot` | Start a live snapshot (daily quota applies). Returns `started` at once; the snapshot appears in `get_history` within a minute or two | `POST /api/events/:id/refresh` |
| `get_order_book` | Latest, or a given snapshot | `GET /api/events/:id/order-book/:snapshot` |
| `get_history` | Recent snapshots, `source` is `collector` or `agent` | `GET /api/events/:id/history` |
| `get_schedule` | Collection cadence and next run | `GET /api/events/:id/schedule` |
| `set_collection_paused` | Pause or resume collection for your events | `POST /api/me/collection` |
| `stop_tracking` | Remove an event from your list | `DELETE /api/events/:id/tracking` |
| `list_alerts` | Your price alerts, with whether each is waiting or reached. Give an `eventId` for one event, or leave it out for every alert you have, each with its event (newest first, capped, with `truncated`) | `GET /api/events/:id/alerts`, or `GET /api/alerts` without an event |
| `create_alert` | Email the owner when the best ask or bid reaches a price (`side`, `direction`, `price` in dollars, optional `ticketType`). Needs the event tracked | `POST /api/events/:id/alerts` |
| `update_alert` | Replace an alert's whole rule | `PATCH /api/events/:id/alerts/:alertId` |
| `delete_alert` | Delete an alert | `DELETE /api/events/:id/alerts/:alertId` |
| `list_notifications` | Your notifications, newest first, with the unread count. A firing alert adds one | `GET /api/notifications` |
| `mark_notifications_read` | Mark one read by `id`, or all of them when it is left out | `POST /api/notifications/read` |

An admin's connections also get these. The role is read on every request. For anyone else the tools are not offered, and the routes answer `admin_required`.

| Tool | What it does | API route |
| --- | --- | --- |
| `list_users` | Everyone with an account, with email and role | `GET /api/admin/users` |
| `archive_user` | Remove a person from every event and delete their alerts | `POST /api/admin/users/:id/archive` |
| `restore_user` | Lift an archive | `POST /api/admin/users/:id/restore` |
| `rename_user` | Set a person's name | `POST /api/admin/users/:id/name` |
| `list_audit_log` | Who changed what, newest first | `GET /api/audit` |
| `list_tables` | Every database table and its row count | `GET /api/admin/data` |
| `read_table` | One page of a table's rows, with search and sort. Credentials read as `[hidden]` | `GET /api/admin/data/:table` |
| `list_chat_feedback` | Ratings and notes on the in-app chat's answers, with the question and answer, and what was done about each | `GET /api/admin/chat-feedback` |
| `update_chat_feedback` | Mark a rating done or open again, and note what was done | `PATCH /api/admin/chat-feedback/{id}` |
| `get_coverage` | Whether collection is working, when each event was last collected, and recent gaps | `GET /api/coverage` |
| `set_global_collection` | Pause or resume collection for everyone | `POST /api/collector-state` |
| `set_event_schedule` | Pause one event, or collect it faster | `POST /api/events/:id/schedule` |

A failed tool call returns `isError` with `<code>: <sentence>`, for example `rate_limited: A usage limit was reached. Try again later.` The HTTP routes return the same codes in `{"error": "<code>"}`.

## CLI

Run from the repository with Node 22.18 or newer (no build step): `pnpm tape --help`.

~~~sh
pnpm tape login --url https://<your-tape-host> --token tape_...   # saves ~/.config/tape/config.json (mode 600)
pnpm tape events           # yours; add --all to browse every event
pnpm tape search "<artist, event or venue>" [--live]
pnpm tape track https://www.crowdvolt.com/event/<slug>
pnpm tape join <event-id>   # an event Tape already has, from events --all
pnpm tape snapshot <event-id>
pnpm tape book <event-id>
pnpm tape history <event-id>
pnpm tape pause   # and: resume, untrack <id>, schedule <id>

pnpm tape alerts [<event-id>] [--event <name>]
pnpm tape alert <event-id> ask below 120 --type "General Admission"   # best ask, at or below $120.00
pnpm tape edit-alert <event-id> <alert-id> bid above 90                # replaces the whole rule
pnpm tape delete-alert <event-id> <alert-id>
pnpm tape notifications
pnpm tape read <notification-id>   # and: read-all

# Admin only. archive-user changes nothing without --confirm.
pnpm tape users
pnpm tape archive-user <user-id>   # then add --confirm
pnpm tape audit --table users      # and: coverage, chat-feedback, chat-feedback-update, pause-all, resume-all, restore-user, rename-user
pnpm tape tables                   # database tables and row counts
pnpm tape table events --search <text> --sort starts_at --asc --limit 20
pnpm tape event-schedule <id> -,-,-,-,60,15   # or pause, resume
~~~

Or set `TAPE_URL` and `TAPE_TOKEN`. Every command takes `--json`. Exit codes: 0 success, 1 the request failed (with `--json` the error is printed to stdout as `{"error","message"}`), 2 bad usage or missing configuration. Plain `http` is refused except for localhost.

## Keeping up with the dashboard

`apps/worker/test/agent-parity.test.ts` is part of `pnpm check`. It reads the signed-in routes from `route()` in `src/index.ts` and asks the router which methods the per-event routes answer. Each route must be covered by a tool, listed as agent support (`GET /api/me`, used by `tape login`), or listed as `HUMAN_ONLY` with a reason. It also checks that the token allowlist opens every tool's route and refuses every human-only one. It also fails when a tool has no CLI command. Adding a route, or a method on a per-event route, without deciding fails the build and names the route. It does not see a method added to a literal route that is not one of the per-event routes unless the path and method sit in one `url.pathname === '…' && request.method === '…'` line, which is how those routes are written today.

## Price data is read-only

An agent can do what the dashboard does: add an event to track, take a snapshot of one you track, pause or resume your collection, stop tracking, manage your own price alerts, read and clear your notifications, and read events, order books, history and schedules. An admin's agent can also manage users, read the audit log and control collection. It cannot write price data. Prices come only from Tape's own collector, so what everyone sees is the same.

Snapshots an agent submitted before this change stay in the database, still visible only to their author and marked Agent in the history. Nothing can add or delete them now.

## Not covered

Scopes narrower than the owner's permissions (for tokens and OAuth grants), Client ID Metadata Documents for OAuth clients, and npm publishing.
