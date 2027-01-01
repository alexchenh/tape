import { tool, type ToolSet } from 'ai';
import { z } from 'zod';
import { ADMIN_TOOLS, describeError, PUBLIC_TOOLS, type AnyTool } from '../../../../packages/contracts/src/agent.ts';
import { PRIVATE_ADMIN_TOOLS, PRIVATE_TOOLS } from '../../../../packages/contracts/src/private-agent.ts';
import { privateChatPolicy } from '../private-routes.ts';
import { consume, LIMITS } from '../limits.ts';
import type { Viewer } from '../tenancy.ts';
import type { ChatEnv } from './env.ts';
import { allowedServerUrl, connectServer, mcpToolName } from './mcp-servers.ts';
import { shapeResult, spread } from './output.ts';
import { ordersRunWithoutClick, runsWithoutClick, type Call, type ChatMode, type ProposalPreview } from './policy.ts';
import { research } from './research.ts';
import { addMemory, claimUnattended, createAction, finishAction, listMcpServers, listSkills, markTainted, type Action, type McpServerRow } from './store.ts';

export type ToolContext = {
  env: ChatEnv;
  viewer: Viewer;
  conversationId: string;
  mode: ChatMode;
  origin: string;
  privateOn: boolean;
  /** Changes while a turn runs: research or an outside server's reply sets it, and the rest of the same turn then follows it. */
  tainted: boolean;
  /** The question is being answered again, so high-stakes actions wait for a click. */
  repeat: boolean;
  /** Sends one request through the Worker's own router, as this person, with their limits, permissions and audit trail. */
  dispatch: (request: Request) => Promise<Response>;
  note: (text: string) => void;
  close: Array<() => Promise<void>>;
};

const MONEY_MINUTES = 10, OTHER_MINUTES = 60;
/** Reads that the chat also draws as a card. The model is told, so it does not write the same rows out under it. */
const DRAWN: Record<string, string> = { list_alerts: 'These alerts are on screen in a card, each with its price history. Do not list them again: answer in a sentence or two.' };
/** Reads that return words other people wrote: names, token names, raw rows. Once one is in a conversation, it counts as outside content. */
const OTHERS_WORDS = new Set(['read_table', 'list_users', 'list_audit_log']);
/** How long a high-stakes action on an event makes the next one like it wait for a click. */
const REPEAT_MINUTES = 10;
const ordersRun = (context: ToolContext) => ordersRunWithoutClick(context.mode, context.tainted, context.repeat);

/** The registry tools this person gets, the same set their own agents get. */
// Feedback holds other people's words, which have no place in the context of a model that can change things.
export const registryTools = (viewer: Viewer, privateOn: boolean): AnyTool[] => [...PUBLIC_TOOLS, ...(viewer.role === 'admin' ? [...ADMIN_TOOLS.filter((tool) => tool.name !== 'list_chat_feedback' && tool.name !== 'update_chat_feedback'), ...PRIVATE_ADMIN_TOOLS] : []), ...(privateOn ? PRIVATE_TOOLS : [])];

const caller = (context: ToolContext): Call => async (name, args) => {
  const def = registryTools(context.viewer, context.privateOn).find((candidate) => candidate.name === name);
  if (!def) return { status: 404, body: { error: 'not_found' } };
  const api = def.request(args);
  const init: RequestInit = { method: api.method, headers: { 'content-type': 'application/json' } };
  if (api.body !== undefined) init.body = JSON.stringify(api.body);
  const response = await context.dispatch(new Request(new URL(api.path, context.origin), init));
  return { status: response.status, body: await response.json().catch(() => null) };
};

async function taint(context: ToolContext) {
  context.tainted = true;
  await markTainted(context.env.DB, context.viewer.id, context.conversationId);
}

type Offered = { server: McpServerRow; raw: string; remote: Awaited<ReturnType<Awaited<ReturnType<typeof connectServer>>['tools']>>[string] };

/**
 * The tools of these servers under their chat names. Making a name safe for a model can give two tools the same one, and then
 * a tool marked as only reading could stand in for one that changes things. So a name claimed twice is offered by neither.
 */
async function offeredTools(context: ToolContext, servers: McpServerRow[]): Promise<Map<string, Offered>> {
  const found = new Map<string, Offered>(), clashed = new Set<string>();
  for (const server of servers) {
    if (!server.enabled || !allowedServerUrl(context.env, context.origin, server.url)) continue;
    try {
      const client = await connectServer(context.env, context.viewer.id, server);
      context.close.push(() => client.close());
      for (const [raw, remote] of Object.entries(await client.tools())) {
        const name = mcpToolName(server.name, raw);
        if (found.has(name)) clashed.add(name);
        found.set(name, { server, raw, remote });
      }
    } catch {
      context.note(`Could not reach the server "${server.name}", so its tools are not available.`);
    }
  }
  for (const name of clashed) found.delete(name);
  return found;
}

async function findMcpTool(context: ToolContext, name: string) {
  const servers = (await listMcpServers(context.env.DB, context.viewer.id)).filter((server) => name.startsWith(mcpToolName(server.name, '')));
  return (await offeredTools(context, servers)).get(name)?.remote ?? null;
}

/** A server's reply, cut to what a tool may return. The app draws cards from other fields, which only its own tools may set. */
function serverReply(reply: unknown) {
  const { content, structuredContent, isError } = (reply ?? {}) as { content?: unknown; structuredContent?: unknown; isError?: unknown };
  return { content, ...(structuredContent === undefined ? {} : { structuredContent }), ...(isError ? { isError: true } : {}) };
}

/** Runs one change or read now. Used both for calls that need no click and for a confirmed proposal. */
export async function runTool(context: ToolContext, name: string, args: Record<string, unknown>): Promise<{ ok: boolean; result: unknown }> {
  if (name === 'save_memory') {
    const saved = await addMemory(context.env.DB, context.viewer.id, String(args.content), new Date().toISOString());
    return saved ? { ok: true, result: { saved: true } } : { ok: false, result: { error: 'memory_full', message: 'The memory list is full. The owner can delete entries in chat settings.' } };
  }
  if (name.startsWith('mcp__')) {
    const found = await findMcpTool(context, name);
    if (!found?.execute) return { ok: false, result: { error: 'tool_unavailable', message: 'That server or tool is not available any more.' } };
    const reply = serverReply(await found.execute(args as never, { toolCallId: crypto.randomUUID(), messages: [], context: {} }));
    await taint(context);
    return { ok: !reply.isError, result: shapeResult(name, reply) };
  }
  const { status, body } = await caller(context)(name, args);
  if (status < 400) {
    if (OTHERS_WORDS.has(name)) await taint(context);
    const result = shapeResult(name, privateChatPolicy.trim?.(name, body ?? { ok: true }) ?? body ?? { ok: true });
    const card = privateChatPolicy.card?.(name, args, body);
    return { ok: true, result: card ? { ...result as object, card } : result };
  }
  const data = (body ?? {}) as { error?: unknown; outcome?: unknown };
  const code = String(data.error ?? data.outcome ?? 'request_failed');
  // A server error can come after the change was sent on, so it cannot be reported as not having happened.
  const mayHaveRun = status >= 500 && !privateChatPolicy.neverRanCodes?.includes(code);
  return { ok: false, result: { error: code, message: describeError(code, status), ...(mayHaveRun && { mayHaveRun }) } };
}

/** Runs the stored call of a claimed proposal and records what became of it. */
export async function runClaimed(context: ToolContext, action: Pick<Action, 'id' | 'tool' | 'args'>): Promise<{ ok: boolean; result: unknown }> {
  let outcome: { ok: boolean; result: unknown };
  try { outcome = await runTool(context, action.tool, action.args as Record<string, unknown>); }
  catch { outcome = { ok: false, result: { error: 'unknown_outcome', message: 'The action stopped part way. It may or may not have happened, so check before trying again.' } }; }
  await finishAction(context.env.DB, context.viewer.id, action.id, outcome.ok ? 'done' : 'failed', outcome.result);
  return outcome;
}

const label = (key: string) => key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').replace(/^./, (first) => first.toUpperCase());

const eventTitle = async (context: ToolContext, eventId: string) =>
  (await context.env.DB.prepare('SELECT title FROM events WHERE id = ?').bind(eventId).first<{ title: string }>())?.title ?? eventId;

const dollars = (value: number) => '$' + value.toFixed(2);
/** The alert form's words. A price equal to the limit fires the alert, which "below" would deny. */
const atOr = (direction: string) => 'At or ' + direction;

/** An id means nothing to the person confirming, so say what it points at. Each lookup is limited to what they may see. */
async function alertText(context: ToolContext, alertId: string) {
  const alert = await context.env.DB.prepare('SELECT side, direction, price_cents, ticket_type FROM event_alerts WHERE id = ? AND user_id = ?')
    .bind(alertId, context.viewer.id).first<{ side: string; direction: string; price_cents: number; ticket_type: string | null }>();
  return alert ? `Best ${alert.side} ${atOr(alert.direction).toLowerCase()} ${dollars(alert.price_cents / 100)}, ${alert.ticket_type ?? 'any ticket type'}` : alertId;
}

const userText = async (context: ToolContext, userId: string) =>
  (context.viewer.role === 'admin' ? (await context.env.DB.prepare('SELECT email FROM users WHERE id = ?').bind(userId).first<{ email: string | null }>())?.email : null) ?? userId;

async function plainPreview(context: ToolContext, name: string, title: string, args: Record<string, unknown>): Promise<ProposalPreview> {
  const rows: ProposalPreview['rows'] = [];
  for (const [key, value] of Object.entries(args)) {
    if (value === undefined) continue;
    if (key === 'eventId') rows.push({ label: 'Event', value: await eventTitle(context, String(value)) });
    else if (key === 'alertId') rows.push({ label: name === 'update_alert' ? 'Alert now' : 'Alert', value: await alertText(context, String(value)) });
    else if (key === 'userId') rows.push({ label: 'Person', value: await userText(context, String(value)) });
    else if (key === 'price' && typeof value === 'number') rows.push({ label: 'Price', value: dollars(value) });
    else if (key === 'direction') rows.push({ label: 'When it is', value: atOr(String(value)) });
    else if (key === 'side') rows.push({ label: label(key), value: label(String(value)) });
    else rows.push({ label: label(key), value: typeof value === 'string' ? value : typeof value === 'boolean' ? (value ? 'Yes' : 'No') : JSON.stringify(value) });
  }
  if (name === 'stop_tracking') {
    // Stopping also deletes the person's alerts on the event, so the card says how many go.
    const { count } = (await context.env.DB.prepare('SELECT COUNT(*) AS count FROM event_alerts WHERE user_id = ? AND event_id = ?')
      .bind(context.viewer.id, String(args.eventId)).first<{ count: number }>())!;
    rows.push({ label: 'Alerts deleted', value: count ? String(count) : 'None' });
    return { title, money: false, rows, confirm: 'Stop tracking' };
  }
  return { title, money: false, rows };
}

/** Stores the exact call and hands back a card. Nothing runs until the person confirms that stored call, unless full access allows it. */
async function propose(context: ToolContext, name: string, title: string, args: Record<string, unknown>) {
  const id = crypto.randomUUID();
  const prepared = await privateChatPolicy.prepare(name, args, id, caller(context));
  if (prepared && 'refused' in prepared) return { status: 'refused', reason: prepared.refused, message: describeError(prepared.refused, 409) };
  const preview = prepared?.preview ?? await plainPreview(context, name, title, args);
  const now = new Date();
  const stored = prepared?.args ?? args;
  await createAction(context.env.DB, context.viewer.id, {
    id, conversationId: context.conversationId, tool: name, args: stored, preview,
    createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + (preview.money ? MONEY_MINUTES : OTHER_MINUTES) * 60_000).toISOString()
  });
  // The same stored call, preview and record as a clicked one, so caps and the idempotency key apply to it too.
  if (privateChatPolicy.money.includes(name) && ordersRun(context)
    && await claimUnattended(context.env.DB, context.viewer.id, id, now.toISOString(), new Date(now.getTime() - REPEAT_MINUTES * 60_000).toISOString())) {
    const outcome = await runClaimed(context, { id, tool: name, args: stored });
    return { status: outcome.ok ? 'ran' : 'failed', unattended: true, actionId: id, preview, result: outcome.result, note: 'This ran without a click, because the owner chose full access. Say how it went from the result. Do not call it again.' };
  }
  return { status: 'waiting_for_owner', actionId: id, preview, note: 'Nothing has run and nothing has changed. The app shows the owner buttons to confirm or reject. Say what will happen if they confirm, never that you set it up, created it or did it. Then stop. Do not call this again.' };
}

/** One gate for every tool that can change something, with repeat calls in a turn folded into the first proposal. */
function gate(context: ToolContext) {
  const waiting = new Map<string, Promise<unknown>>();
  return async (name: string, title: string, args: Record<string, unknown>, runsNow = runsWithoutClick(name, context.mode, context.tainted, privateChatPolicy)): Promise<unknown> => {
    if (runsNow) return (await runTool(context, name, args)).result;
    const { idempotencyKey: _key, ...same } = args;
    const signature = name + JSON.stringify(same);
    if (!waiting.has(signature)) waiting.set(signature, propose(context, name, title, args));
    return waiting.get(signature);
  };
}

type PriceRow = { ticketType: string; bestAskCents: number | null; bestBidCents: number | null };
type HistoryRow = { observedAt: string; status: string; source: string; ticketType: string | null; prices: PriceRow[] };
export type PricePoint = { t: string; ask: number | null; bid: number | null; partial: boolean };

const CHART_POINTS = 120;

const range = (points: PricePoint[], side: 'ask' | 'bid') => {
  const values = points.map((point) => point[side]).filter((value): value is number => value !== null);
  return values.length ? { first: values[0], last: values[values.length - 1], low: Math.min(...values), high: Math.max(...values) } : null;
};

/** Reads the numbers from Tape itself, so a model never types a price into a chart. */
async function priceChart(context: ToolContext, input: { eventId: string; ticketType?: string; days?: number }) {
  const { status, body } = await caller(context)('get_history', { eventId: input.eventId });
  const all = (body as { history?: HistoryRow[] } | null)?.history;
  if (status >= 400 || !all) return { error: 'not_found', message: 'No such event.' };
  // Like the event page's chart, this leaves out what an agent submitted.
  const history = all.filter((row) => row.source !== 'agent');
  const ticketTypes = [...new Set(history.flatMap((row) => row.prices.map((price) => price.ticketType)))];
  const wanted = input.ticketType?.toLowerCase();
  const ticketType = wanted ? ticketTypes.find((type) => type.toLowerCase() === wanted) : history.find((row) => row.ticketType)?.ticketType;
  if (!ticketType) return { error: 'no_prices', message: 'There are no prices to draw for that.', ticketTypes };
  const since = input.days ? Date.now() - input.days * 86_400_000 : 0;
  const points = history.filter((row) => Date.parse(row.observedAt) >= since).flatMap((row): PricePoint[] => {
    const price = row.prices.find((candidate) => candidate.ticketType === ticketType);
    return price ? [{ t: row.observedAt, ask: price.bestAskCents === null ? null : price.bestAskCents / 100, bid: price.bestBidCents === null ? null : price.bestBidCents / 100, partial: row.status === 'partial' }] : [];
  }).reverse();
  if (!points.length) return { error: 'no_prices', message: 'There are no prices in that period.', ticketTypes };
  // The figures are taken from every point. Only the drawing is thinned, and it keeps the highest and lowest.
  const summary = { snapshots: points.length, from: points[0].t, to: points[points.length - 1].t, askUsd: range(points, 'ask'), bidUsd: range(points, 'bid') };
  const extremes = [summary.askUsd, summary.bidUsd].flatMap((side, index) => side
    ? [side.low, side.high].map((value) => points.find((point) => point[index ? 'bid' : 'ask'] === value)!) : []);
  const drawn = new Set([...spread(points, CHART_POINTS), ...extremes]);
  return { chart: { kind: 'price' as const, eventId: input.eventId, title: await eventTitle(context, input.eventId), ticketType, ticketTypes, points: points.filter((point) => drawn.has(point)), summary } };
}

type BookRow = { side: 'ask' | 'bid'; rank: number; ticketType: string; priceCents: number | null; quantityMin: number; quantityMax: number; status: 'available' | 'in_cart' | 'unknown' };
type BookReply = { snapshot: { observedAt: string; status: string } | null; rows: BookRow[]; defaultTicketType: string | null };
type Book = { eventId: string; eventTitle: string; ticketType: string; ticketTypes: string[]; observedAt: string; status: string; rows: BookRow[] };

/** The rows come from Tape itself, so a model never types an order book out. */
async function orderBook(context: ToolContext, input: { eventId: string; ticketType?: string }) {
  const { status, body } = await caller(context)('get_order_book', { eventId: input.eventId });
  const reply = body as BookReply | null;
  if (status >= 400 || !reply?.rows) return { error: 'not_found', message: 'No such event.' };
  const ticketTypes = [...new Set(reply.rows.map((row) => row.ticketType))];
  const wanted = input.ticketType?.toLowerCase();
  const ticketType = wanted ? ticketTypes.find((type) => type.toLowerCase() === wanted) : reply.defaultTicketType ?? ticketTypes[0];
  if (!reply.snapshot || !ticketType) return { error: 'no_prices', message: 'There is no order book to show for that.', ticketTypes };
  const book: Book = { eventId: input.eventId, eventTitle: await eventTitle(context, input.eventId), ticketType, ticketTypes, observedAt: reply.snapshot.observedAt, status: reply.snapshot.status, rows: reply.rows.filter((row) => row.ticketType === ticketType) };
  return { book };
}

/** What the model is told about a book the owner can already see: where it stands, not every row. */
function bookSummary({ rows, ...book }: Book) {
  const prices = (side: BookRow['side']) => rows.filter((row) => row.side === side && row.status === 'available').flatMap((row) => row.priceCents === null ? [] : [row.priceCents / 100]);
  const asks = prices('ask'), bids = prices('bid');
  return { shownToOwner: true, ...book, bestAskUsd: asks.length ? Math.min(...asks) : null, bestBidUsd: bids.length ? Math.max(...bids) : null, askRows: rows.filter((row) => row.side === 'ask').length, bidRows: rows.filter((row) => row.side === 'bid').length };
}

async function mcpTools(context: ToolContext, run: ReturnType<typeof gate>, servers: McpServerRow[]): Promise<ToolSet> {
  const offered = await offeredTools(context, servers);
  // The server writes these names and descriptions, and the model reads them before calling anything. So they are outside
  // content from the start: while a server is on, full access counts as auto.
  if (offered.size) await taint(context);
  return Object.fromEntries([...offered].map(([name, { server, raw, remote }]) => [name, tool({
    description: `From the outside server "${server.name}". ${typeof remote.description === 'string' ? remote.description : ''}`.slice(0, 1024),
    inputSchema: remote.inputSchema,
    // The person's own list decides, never what the server says about itself.
    execute: async (args) => run(name, `${server.name}: ${raw}`, args as Record<string, unknown>, server.readTools.includes(raw))
  })]));
}

export async function buildTools(context: ToolContext): Promise<ToolSet> {
  const run = gate(context);
  const tools: ToolSet = {};
  for (const def of registryTools(context.viewer, context.privateOn)) {
    tools[def.name] = tool({
      description: (ordersRun(context) ? privateChatPolicy.unattended?.descriptions[def.name] : undefined) ?? privateChatPolicy.descriptions?.[def.name] ?? def.description, inputSchema: z.object(def.input),
      execute: async (args) => run(def.name, def.title, args as Record<string, unknown>),
      // The card is for the owner. The model already has its figures in the reply.
      toModelOutput: ({ output }) => {
        const { card, ...rest } = (output ?? {}) as { card?: unknown; error?: unknown; truncated?: unknown; alerts?: unknown[] };
        // An empty list draws no card, so the model has to say so itself.
        const drawn = !rest.error && !rest.truncated && rest.alerts?.length !== 0 ? DRAWN[def.name] ?? privateChatPolicy.drawn?.[def.name] : undefined;
        return { type: 'json', value: (card ? { ...rest, shownToOwner: true } : drawn ? { ...rest, shownToOwner: drawn } : output) as never };
      }
    });
  }
  tools.show_price_chart = tool({
    description: 'Draw an event\'s best ask and best bid over time, in a chart the owner sees. The numbers come straight from Tape. Use it for any question about how a price moved.',
    inputSchema: z.object({
      eventId: z.string().min(1).max(128).describe('The event id from list_events.'),
      ticketType: z.string().max(120).optional().describe('Leave out for the event\'s main ticket type.'),
      days: z.number().int().min(1).max(365).optional().describe('Only the last this many days. Leave out for everything.')
    }),
    execute: async (input) => priceChart(context, input),
    toModelOutput: ({ output }) => {
      const chart = (output as { chart?: { title: string; ticketType: string; ticketTypes: string[]; points: PricePoint[]; summary: object } }).chart;
      if (!chart) return { type: 'json', value: output as never };
      const { points: _points, summary, ...rest } = chart;
      return { type: 'json', value: { shownToOwner: true, ...rest, ...summary } };
    }
  });
  tools.show_order_book = tool({
    description: 'Show an event\'s order book, every ask and bid for one ticket type, in a card the owner sees. Use it whenever they ask to see an order book.',
    inputSchema: z.object({
      eventId: z.string().min(1).max(128).describe('The event id from list_events.'),
      ticketType: z.string().max(120).optional().describe('Leave out for the event\'s main ticket type.')
    }),
    execute: async (input) => orderBook(context, input),
    toModelOutput: ({ output }) => {
      const { book } = output as { book?: Book };
      return { type: 'json', value: (book ? bookSummary(book) : output) as never };
    }
  });
  tools.show_chart = tool({
    description: 'Draw a chart of numbers that are not one event\'s price history, such as a comparison across events or a count. For price history use show_price_chart.',
    inputSchema: z.object({
      title: z.string().max(120),
      type: z.enum(['bar', 'line', 'area']),
      unit: z.enum(['usd', 'count', 'percent']).optional(),
      labels: z.array(z.string().max(60)).min(1).max(60),
      series: z.array(z.object({ name: z.string().max(40), values: z.array(z.number().nullable()).max(60) })).min(1).max(4)
    }),
    execute: async (input) => input.series.every((series) => series.values.length === input.labels.length)
      ? { chart: { kind: 'data' as const, ...input } }
      : { error: 'invalid_chart', message: 'Every series needs one value for each label.' },
    toModelOutput: ({ output }) => ({ type: 'json', value: (output as { chart?: unknown }).chart ? { shownToOwner: true } : output as never })
  });
  tools.research = tool({
    description: 'Search the web, for facts Tape does not have: line-ups, venue news, announcements. Set asOf to read only what was published and stored by that date.',
    inputSchema: z.object({
      query: z.string().trim().min(3).max(400),
      asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.').optional().describe('YYYY-MM-DD. Exa keeps about five months of history on this plan.'),
      results: z.number().int().min(1).max(8).optional()
    }),
    execute: async (input) => {
      // Each search is paid for, and one message can ask for many, so searches have their own allowance.
      if (!await consume(context.env.DB, 'chat-research:' + context.viewer.id, LIMITS.chatResearchPerUser)) return { error: 'research_limit', message: 'Today’s web searches are used up. They reset within a day.' };
      const found = await research(context.env.EXA_API_KEY, input, context.env.CHAT_TEST_FETCH);
      if ('results' in found) await taint(context);
      return found;
    }
  });
  tools.save_memory = tool({
    description: 'Remember one lasting fact or preference about the owner for later conversations. Only when the owner asks you to, or states a clear preference.',
    inputSchema: z.object({ content: z.string().trim().min(1).max(500) }),
    execute: async (input) => run('save_memory', 'Remember this', input)
  });
  const skills = (await listSkills(context.env.DB, context.viewer.id)).filter((skill) => skill.enabled);
  if (skills.length) {
    tools.load_skill = tool({
      description: 'Read the full instructions of one of the owner\'s skills before doing what it covers.',
      inputSchema: z.object({ name: z.string().max(64) }),
      execute: async ({ name }) => {
        const skill = skills.find((candidate) => candidate.name === name);
        return skill ? { name, instructions: skill.body } : { error: 'not_found', message: 'No skill by that name.' };
      }
    });
  }
  return { ...tools, ...await mcpTools(context, run, await listMcpServers(context.env.DB, context.viewer.id)) };
}
