/** The text a user pastes into an agent. `token` is the real secret only in the moment it is created; otherwise the placeholder. */
export const TOKEN_PLACEHOLDER = 'YOUR_TOKEN';

/**
 * `oauth` is true when this Tape server can connect apps by sign-in. The prompt then leads with the bare server URL, which needs no
 * token, and keeps the API token as the fallback for clients that cannot sign in, the CLI and scripts.
 */
export function buildAgentPrompt(origin: string, token: string = TOKEN_PLACEHOLDER, oauth = true): string {
  const mcp = origin + '/mcp';
  const placeholder = token === TOKEN_PLACEHOLDER;
  const signIn = `## Option 1: MCP with sign-in (recommended, no token)
Server URL: ${mcp}  (streamable HTTP)
Add the URL. Your client opens a browser where I sign in to Tape and approve access. Do not ask me for a token for this option.

Claude Code:
  claude mcp add --transport http tape ${mcp}
then run /mcp in Claude Code, pick tape and choose Authenticate.

Codex:
  codex mcp add tape --url ${mcp}
  codex mcp login tape

Cursor, in ~/.cursor/mcp.json:
  { "mcpServers": { "tape": { "url": "${mcp}" } } }

Claude (claude.ai or desktop): Settings, Connectors, Add custom connector, and paste the URL.

Any other client that supports MCP authorization: add a streamable HTTP server at ${mcp}.
I can disconnect the app at ${origin}/settings/agent-access.

`;
  const tokenSetup = `## ${oauth ? 'Option 2' : 'Option 1'}: MCP with an API token (for clients that cannot sign in)
Server URL: ${mcp}  (streamable HTTP, header "Authorization: Bearer ${token}")

My API token: ${token}
Treat it as a secret. Do not print it, commit it or send it anywhere except Tape. It can be revoked at ${origin}/settings/agent-access.${placeholder ? '\nReplace YOUR_TOKEN with my token. If I have not given you one, ask me to create one on that page.' : ''}

Claude Code:
  claude mcp add --transport http tape ${mcp} --header "Authorization: Bearer ${token}"

Codex, in ~/.codex/config.toml (keep the token in an environment variable):
  [mcp_servers.tape]
  url = "${mcp}"
  bearer_token_env_var = "TAPE_TOKEN"
and export TAPE_TOKEN=${token} before starting Codex.

Any other MCP client: add a streamable HTTP server at ${mcp} with that Authorization header.
`;
  return `Set up Tape for me, then do the tasks I give you.

## What Tape is
Tape tracks CrowdVolt ticket prices. It reads the order book of events I add on a schedule that speeds up as the event nears, and keeps the history. You can browse the events Tape has, add events by URL, take a live snapshot, read prices, and set price alerts that email me.
- You only read prices. You cannot write or edit price data. Alerts are private to me, and each one emails me once when the best ask or bid reaches its price.
- Limits: 10 page lookups and 20 snapshots a day. Lookups and snapshots take up to two minutes.

${oauth ? signIn : ''}${tokenSetup}
Tools: list_events, search_events, track_event, join_event, take_snapshot, get_order_book, get_history, get_schedule, set_collection_paused, stop_tracking, list_alerts, create_alert, update_alert, delete_alert, list_notifications, mark_notifications_read.

## ${oauth ? 'Option 3' : 'Option 2'}: the tape CLI (uses an API token)
From a checkout of the Tape repository, with Node 22.18 or newer:
  pnpm install
  pnpm tape login --url ${origin} --token ${token}
Then run \`pnpm tape --help\`. Add --json to any command for machine-readable output. Exit codes: 0 ok, 1 request failed, 2 bad usage or setup. Or set TAPE_URL=${origin} and TAPE_TOKEN instead of logging in.

## Example tasks
1. "Track <artist> at <venue>": call search_events (CLI: tape search <words>), then track_event with the url of the match (CLI: tape track <url>).
2. "Take a snapshot of <event>": call take_snapshot (CLI: tape snapshot <id>), then get_order_book.
3. "What events are there that I don't track?": call list_events with scope "all" (CLI: tape events --all). To follow one, call join_event with its id (CLI: tape join <id>).
4. "Tell me when <event> general admission asks drop to $120": call create_alert with side ask, direction below, price 120 and that ticket type (CLI: tape alert <id> ask below 120 --type "General Admission"), then list_alerts to confirm.

When something fails, tell me the error code and the sentence that came with it.`;
}
