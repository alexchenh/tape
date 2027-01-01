# Chat

A page in the dashboard where you ask about your events and prices, get charts, and change things by confirming them. It is off unless the Flagship flag `chat` is on for you.

## What it does

- Reads through the same tools your own agents use (`packages/contracts/src/agent.ts`), each call going through the Worker's router as you. Permissions, limits and the audit log apply unchanged; changes are recorded with the agent name `chat`.
- Draws price charts from Tape's history. The model names the event and never types the numbers.
- Researches the web with Exa, including as of a past date, once a key is set.
- Keeps conversations, instructions, memory, skills and MCP servers per person in D1.
- Shows a trace under each answer: model calls, tools, time, tokens and estimated cost. Thumbs up and down are saved with it, with an optional note.

## In the conversation

- **Stop** ends an answer, from this tab or another, and keeps what was said. Esc does the same from the message box. A tool that was already running may still finish.
- **Queue.** Send while an answer is being written and the message waits its turn. Queued messages can be sent now, edited or removed. Stopping or an error pauses the queue, and so does opening a page that already has one.
- **Try again** asks the last question again. The old answer is removed, and anything still waiting for your click there is turned down. Changes already made stay. A sent message can't be edited.
- **Pictures.** Attach, paste or drop up to three. The page shrinks each one before sending. Only the newest two messages with pictures are sent to the model again.
- **Thinking** is shown folded under each answer and is not sent back to the model.
- Select text in a message and press **Add to chat** to ask about it. It is sent as a quote above your words, and more than one passage can be added.
- Copy a message or an answer, rename a conversation, and search conversations by title.
- **Coming back.** Go to another page and return to Chat within 30 minutes and the conversation you left is still open. Later than that, or after New chat, it opens a new one.
- **Suggested prompts** on an empty chat are written for each person from the events they track, their price alerts, what they asked to be remembered and their recent questions. Events with something of theirs on them come first. GLM 4.7 Flash writes six when the chat is opened, and writes them again, different from the last ones, only if they are a day old and the person did something in the past week: sent a message, set an alert, or changed anything the audit log records. Someone who did nothing keeps what they had, and someone who stays away costs nothing. They show from the next visit. Until then three plain ones name the same events, or general ones for someone who tracks nothing. Only prompts that ask to see something are kept. The chat shows three, and one asked in the past day gives its place to the next. When the written ones run short, plain ones naming their events fill in, then general ones. Deleting a chat or a memory drops them, and at most three are written in a day.

## Changes wait for your click

| Mode | Runs without a click |
| --- | --- |
| Ask | Reads only |
| Auto (default) | Also easy-to-undo changes: tracking, alerts, snapshots, memory, marking notifications read |
| Full access | Also deletes and admin actions |

The lists are written by hand in `apps/worker/src/chat/policy.ts`; a tool on none of them waits.

A proposal stores the exact tool and arguments. Confirming sends only the proposal's id, runs those arguments, and works once. Proposals expire after an hour.

A card says what the click will do. Stopping an event shows how many of your alerts go with it.

Once a conversation has read outside content (web research, a picture or an MCP server) or words other people wrote (the user list, the audit log or raw table rows), Full access runs only what Auto runs, because that text could talk the model into a call. Deletes and admin actions wait for a click, and so does saving a memory, which later chats would read. A switched-on MCP server counts from the first message, because the server writes the tool descriptions the model reads. Event names and ticket types come from the marketplace and do not count.

Each person gets 100 messages and 50 web searches a day, and can list a server’s tools 30 times an hour. A server’s reply reaches the chat as content only. Two tools whose names come out the same in the chat are both left out.

## If you leave mid-answer

An answer keeps running after you close or reload the page, and shows up when you come back, or in another tab, without a reload. Cloudflare allows about 30 seconds of work after the browser leaves. An answer that needs longer is lost, and after two minutes the page offers to ask again. A message the server never got stays in the box, per conversation, even after a reload.

## Run it locally

The model has no local stand-in. `cf dev` calls Workers AI on your Cloudflare account, so local messages are billed. Sign in once with `pnpm --filter @crowdvolt/worker exec cf auth login`.

If your `apps/worker/cloudflare.config.ts` has the `AI` and `FLAGS` bindings commented out (as in the public template), uncomment both and replace the Flagship `id` with your own Flagship app id first.

~~~sh
pnpm install
cp apps/worker/.dev.vars.example apps/worker/.dev.vars
echo "AUTH_SECRET=$(openssl rand -hex 32)" >> apps/worker/.dev.vars
cd apps/worker
# <database id> and <flag app id> are the ids in cloudflare.config.ts.
pnpm exec cf d1 migrations apply <database id> --dir migrations --local
pnpm exec cf flagship apps flags create <flag app id> --key chat --variations '{"on":true,"off":false}' --default-variation on --enabled true --rules '[]' --local
cd ../..
pnpm dashboard:build
pnpm worker:dev
~~~

Open http://localhost:8787/api/dev/signin?next=/chat. `pnpm chat:seed` adds made-up events with price history to the local database (run it after the first request has created the database).

The dashboard's dev server (`pnpm dashboard:dev`) works too.

## Model and cost

One value sets the default model: `CHAT_MODELS[0]` in `apps/worker/src/chat/models.ts`. You can pick another, and how much it thinks, in the message box. Calls go through the AI Gateway named `tape`.

| Model | Thinking levels | Pictures |
| --- | --- | --- |
| DeepSeek V4.1 Flash (default) | Off, Low, High, Max. It treats Medium as High, so Medium is not offered. | Yes |
| Inkling 2 Small | Low, Medium, High, Max. It thinks even when told not to, so Off is not offered. | Yes |

Measured with `pnpm chat:eval` on 21 December 2026:

| Model | Cases passed | Cost per question | Time |
| --- | --- | --- | --- |
| DeepSeek V4.1 Flash (default) | 12 of 12 | about $0.0008 with a warm cache, $0.003 to $0.004 for the first | about 3 s |
| Inkling 2 Small | 11 of 12: asked in words where it should have proposed | about $0.003 | about 2 s |

These runs were at the old default settings. Each person can send 100 messages a day (`apps/worker/src/limits.ts`).

## Tests and evals

- `pnpm check` runs the safety tests with a scripted model: no network and no cost (`apps/worker/test/chat.test.ts`).
- `pnpm chat:eval --url http://localhost:8787` asks a real model a fixed set of questions against the seeded data and checks the answers. It costs a few cents. `--model a,b` compares models, `--only <case>` runs one.
- A thumbs down is the place to find the next eval case. `pnpm tape chat-feedback --json` (or the `list_chat_feedback` tool) lists your own ratings and every note people sent, each with its question, answer and tools. Admins only, and the chat itself does not get this tool.
- Once a rating is fixed or settled, mark it done with a note of what was done (`update_chat_feedback`, or `pnpm tape chat-feedback-update <id> --done --note …`). `--open` lists what is left. A rating its owner changes is open again.

## Web research

Without `EXA_API_KEY` the research tool says research is not set up. Asking "as of" a date uses [Exa Snapshot](https://exa.ai/docs/search/snapshot), which needs Exa's Developer plan.

- Production: `pnpm --filter @crowdvolt/worker exec cf workers secrets update EXA_API_KEY --worker <your-worker-name>`
- Local: put `EXA_API_KEY=...` in `apps/worker/.dev.vars` and start with `CHAT_RESEARCH=1 pnpm worker:dev`. `cf dev` loads only the secrets the config declares, and this one is declared only with that variable, because a declared secret blocks every deploy until it is set.

## Deploying

1. Enable the `AI` and `FLAGS` bindings in `apps/worker/cloudflare.config.ts` if they are commented out, using your Flagship app id.
2. Create the flag `chat` in Flagship, default off, with a targeting rule on your email. Do this first: without the flag nothing is shown anyway.
3. Check the AI Gateway `tape` exists.
4. Apply the D1 migrations and deploy (`pnpm worker:deploy`). This adds the Workers AI binding.
5. Optionally add the Exa key.

## Not built yet

- Signing in with ChatGPT. OpenAI allows plan usage for locally run apps and asks hosted apps to apply first, so it could only work in local development.
- Files other than pictures, and MCP servers that need OAuth (a fixed access token works).
