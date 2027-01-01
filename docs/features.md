# Features

- **Price history.** Tape collects more often as an event gets closer, rejects snapshots that fail validation and keeps the full history.
- **Price alerts.** Set a threshold on the best ask or bid for an event and ticket type. Tape sends an in-app notification and, if you turn it on, an email.
- **A ticker on the Events page.** A strip of paper tape shows each event you track, its best ask and the change over 30 days.
- **Event search and sharing.** Search a cached event catalog, or add live search with an adapter. A share link (`/e/:id`) shows signed-out visitors the current prices and a blurred 30-day line.
- **A first run with prices in it.** A new account picks from events that other people already track, so the charts are full from the start. Each person can track up to 100 upcoming events.
- **Desktop and phone.** The phone layout puts Chat in the middle of a bottom bar. Tables drop columns to fit instead of scrolling sideways. Themes are System, Light and Dark.
- **Admin.** User management, an append-only audit log, a read-only data explorer that hides tokens and keys, and a feedback dialog.
- **Agent access.** OAuth 2.1 with PKCE and dynamic client registration for `/mcp`, plus `tape_` API tokens and the `tape` CLI. See [agent access](agent-access.md).
- **Local development.** Runs on a simulated D1 database with no Cloudflare account. Chat is the exception, because Workers AI calls go to Cloudflare.

## AI chat

Chat is optional and sits behind a feature flag. It uses the same tools as MCP through the Worker's own router, so permissions, limits and the audit log apply to it.

- There are three permission modes. **Auto** is the default: it runs changes that are easy to undo and asks before the rest. **Ask** asks before every change. **Full access** does not ask.
- Once a conversation has read outside content (web research, a picture or an MCP server), deletes, admin actions and saved memories wait for a click, even in Full access.
- It draws price charts straight from D1, so the model never types a price.
- It can research the web with Exa, including pages as they were on a past date.
- Each person has their own memory, instructions, skills and remote MCP servers.
- You can stop, queue or steer a reply, attach up to 3 images and quote text back into the chat.
- Each answer has a trace with its model calls, tools, time, tokens and estimated cost.

[chat.md](chat.md) covers models, cost and evals.

## More screenshots

| Picking events on first run | Data explorer |
| --- | --- |
| ![Tape first run screen listing events that others track](images/welcome.png) | ![Tape admin data explorer showing the events table](images/data-explorer.png) |

![Tape overview in dark mode](images/overview-dark.png)
