import { z } from 'zod';
import { errorResponse, json, parseBody } from '../http.ts';
import { consume, LIMITS } from '../limits.ts';
import { privateToolsEnabled } from '../private-routes.ts';
import type { Viewer } from '../tenancy.ts';
import type { ChatEnv } from './env.ts';
import { chatEnabled } from './flag.ts';
import { chatModel, CHAT_MODELS, DEFAULT_CHAT_MODEL, EFFORTS, modelEffort } from './models.ts';
import { allowedServerUrl, connectServer, sealToken } from './mcp-servers.ts';
import { CHAT_MODES, DEFAULT_CHAT_MODE, type ChatMode } from './policy.ts';
import { streamTurn } from './run.ts';
import * as store from './store.ts';
import { refreshSuggestions, starterPrompts } from './suggestions.ts';
import { runClaimed, type ToolContext } from './tools.ts';

/** The chat's routes. They are for a signed-in person: an API token or agent grant never reaches them (see tokens.ts). */

export type ChatDeps = {
  /** The Worker's own router, called as this person acting through the chat. */
  dispatch: (request: Request) => Promise<Response>;
  defer?: (work: Promise<unknown>) => void;
};

const id = z.string().regex(/^[A-Za-z0-9-]{8,64}$/);
const mode = z.enum(CHAT_MODES), effort = z.enum(EFFORTS), modelId = z.string().max(120);
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,23}$/, 'Use lower case letters, digits and hyphens.');

/** A picture travels and is stored as a data address. The page shrinks it well under this first. */
const picture = z.string().max(500_000).regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/);
const MESSAGE_BYTES = 1_600_000;

const BODIES = {
  message: z.strictObject({
    conversationId: id, text: z.string().trim().max(8000), mode: mode.optional(), model: modelId.optional(), effort: effort.optional(), fresh: z.boolean().optional(),
    messageId: id.optional(), replaceFrom: id.optional(), images: z.array(picture).max(3).optional()
  }).refine((value) => value.text || value.images?.length),
  rename: z.strictObject({ title: z.string().trim().min(1).max(80) }),
  // A decision, plus the tick some cards ask for, and nothing else: what runs is what was stored when it was proposed.
  decision: z.strictObject({ decision: z.enum(['confirm', 'reject']), acknowledged: z.boolean().optional() }),
  feedback: z.strictObject({ value: z.union([z.literal(1), z.literal(-1), z.literal(0)]), note: z.string().trim().max(2000).optional() }),
  settings: z.strictObject({ instructions: z.string().max(4000), model: modelId.nullable(), effort: effort.nullable(), mode: mode.nullable() }),
  memory: z.strictObject({ content: z.string().trim().min(1).max(500) }),
  skill: z.strictObject({ name: slug, description: z.string().trim().min(1).max(200), body: z.string().trim().min(1).max(8000), enabled: z.boolean() }),
  server: z.strictObject({ name: slug, url: z.string().max(500), token: z.string().max(2000).optional() }),
  serverUpdate: z.strictObject({ readTools: z.array(z.string().max(120)).max(200), enabled: z.boolean() })
};

async function body<T>(request: Request, schema: z.ZodType<T>, limit?: number): Promise<T | null> {
  try { return schema.parse(await parseBody(request, limit)); } catch { return null; }
}

const fresh = { headers: { 'cache-control': 'no-store' } };
const ok = (value: unknown, status = 200) => json(value, { status, ...fresh });
const invalid = () => errorResponse(400, 'invalid_request');
const notFound = () => errorResponse(404, 'not_found');

async function toolContext(request: Request, env: ChatEnv, viewer: Viewer, deps: ChatDeps, conversation: store.Conversation, chosen: ChatMode): Promise<ToolContext> {
  return {
    env, viewer, conversationId: conversation.id, mode: chosen, origin: new URL(request.url).origin, privateOn: await privateToolsEnabled(env, viewer),
    tainted: conversation.tainted, repeat: false, dispatch: deps.dispatch, note: () => {}, close: []
  };
}

async function sendMessage(request: Request, env: ChatEnv, viewer: Viewer, deps: ChatDeps): Promise<Response> {
  const input = await body(request, BODIES.message, MESSAGE_BYTES);
  if (!input) return invalid();
  if (!env.AI && !env.CHAT_TEST_MODEL) return errorResponse(503, 'chat_unavailable');
  if (!await consume(env.DB, 'chat:' + viewer.id, LIMITS.chatPerUser)) return errorResponse(429, 'chat_limit');
  const now = new Date().toISOString();
  const settings = await store.getSettings(env.DB, viewer.id);
  const model = chatModel(input.model ?? settings.model ?? DEFAULT_CHAT_MODEL);
  const images = input.images ?? [];
  if (images.length && !model.vision) return errorResponse(400, 'images_not_supported');
  await store.createConversation(env.DB, viewer.id, input.conversationId, input.text.replace(/\s+/g, ' ').slice(0, 60) || 'Picture', now);
  const conversation = await store.getConversation(env.DB, viewer.id, input.conversationId);
  if (!conversation) return notFound();
  if (input.replaceFrom && !await store.removeFrom(env.DB, viewer.id, conversation.id, input.replaceFrom, now)) return notFound();
  // A picture is outside content, like a web page: it can carry words meant for the model.
  if (images.length) { await store.markTainted(env.DB, viewer.id, conversation.id); conversation.tainted = true; }
  const context = await toolContext(request, env, viewer, deps, conversation, input.mode ?? settings.mode ?? DEFAULT_CHAT_MODE);
  context.repeat = !!input.replaceFrom;
  return streamTurn({
    context, conversation, settings, text: input.text, modelId: model.id, fresh: input.fresh ?? false,
    effort: modelEffort(model, input.effort ?? settings.effort), messageId: input.messageId, images,
    defer: deps.defer ?? ((work) => { work.catch(() => {}); })
  });
}

async function decide(request: Request, env: ChatEnv, viewer: Viewer, deps: ChatDeps, actionId: string): Promise<Response> {
  const input = await body(request, BODIES.decision);
  if (!input) return invalid();
  const action = await store.getAction(env.DB, viewer.id, actionId);
  if (!action) return notFound();
  const conversation = await store.getConversation(env.DB, viewer.id, action.conversationId);
  if (!conversation) return notFound();
  if (input.decision === 'confirm' && action.preview.acknowledge && !input.acknowledged) return errorResponse(400, 'acknowledgment_required');
  const now = new Date().toISOString();
  if (!await store.claimAction(env.DB, viewer.id, action.id, input.decision === 'confirm' ? 'running' : 'rejected', now)) {
    return errorResponse(409, action.state === 'pending' ? 'action_expired' : 'action_not_pending');
  }
  if (input.decision === 'confirm') {
    const context = await toolContext(request, env, viewer, deps, conversation, 'ask');
    const work = (async () => {
      await runClaimed(context, action);
      await Promise.allSettled(context.close.map((close) => close()));
    })();
    // Runs to its end and is recorded even if the browser goes away.
    deps.defer?.(work.catch(() => {}));
    await work;
  }
  return ok({ action: await store.getAction(env.DB, viewer.id, action.id) });
}

export async function handleChat(request: Request, env: ChatEnv, viewer: Viewer, deps: ChatDeps): Promise<Response> {
  const url = new URL(request.url);
  const [resource, key, sub, ...rest] = url.pathname.slice('/api/chat/'.length).split('/');
  const method = request.method;
  if (rest.length) return notFound();
  const enabled = await chatEnabled(env, viewer);
  // The one route that answers with the chat off, so the dashboard knows whether to show it.
  if (resource === 'status' && !key && method === 'GET') return ok({ enabled });
  if (!enabled) return errorResponse(403, 'chat_not_enabled');
  const db = env.DB, userId = viewer.id;

  if (resource === 'options' && !key && method === 'GET') {
    return ok({
      models: CHAT_MODELS.map(({ price: _price, ...model }) => model), defaultModel: DEFAULT_CHAT_MODEL, modes: CHAT_MODES, defaultMode: DEFAULT_CHAT_MODE,
      researchConfigured: !!env.EXA_API_KEY, settings: await store.getSettings(db, userId)
    });
  }
  if (resource === 'suggestions' && !key && method === 'GET') {
    const stored = await store.getSuggestions(db, userId);
    // Answers with what there is. New ones, when due, are written afterwards for the next visit.
    const visit = { env, viewer, origin: url.origin, dispatch: deps.dispatch };
    if ((env.AI || env.CHAT_TEST_MODEL) && (!stored || stored.nextAt <= new Date().toISOString())) {
      deps.defer?.(refreshSuggestions(visit)
        .catch((error) => console.log(JSON.stringify({ chat: 'suggestions_error', error: String(error).slice(0, 300) }))));
    }
    return ok({ prompts: stored?.prompts ?? await starterPrompts(visit) });
  }
  if (resource === 'messages' && !key && method === 'POST') return sendMessage(request, env, viewer, deps);
  if (resource === 'conversations') {
    if (!key && method === 'GET') return ok({ conversations: await store.listConversations(db, userId) });
    if (key && sub === 'stop' && method === 'POST') return await store.stopConversation(db, userId, key, new Date().toISOString()) ? ok({ stopped: true }) : notFound();
    if (!key || sub) return notFound();
    if (method === 'PATCH') {
      const input = await body(request, BODIES.rename);
      if (!input) return invalid();
      return await store.renameConversation(db, userId, key, input.title) ? ok({ saved: true }) : notFound();
    }
    if (method === 'DELETE') return await store.deleteConversation(db, userId, key) ? ok({ deleted: true }) : notFound();
    if (method !== 'GET') return notFound();
    const conversation = await store.getConversation(db, userId, key);
    if (!conversation) return notFound();
    return ok({ conversation, messages: await store.listMessages(db, userId, key), actions: await store.listActions(db, userId, key), runs: await store.listRuns(db, userId, key) });
  }
  if (resource === 'actions' && key && !sub && method === 'POST') return decide(request, env, viewer, deps, key);
  if (resource === 'runs' && key && sub === 'feedback' && method === 'POST') {
    const input = await body(request, BODIES.feedback);
    if (!input) return invalid();
    return await store.rateRun(db, userId, key, input.value === 0 ? null : input.value, input.note || null, new Date().toISOString()) ? ok({ saved: true }) : notFound();
  }
  if (resource === 'settings' && !key && method === 'PUT') {
    const input = await body(request, BODIES.settings);
    if (!input) return invalid();
    await store.saveSettings(db, userId, input);
    return ok({ settings: input });
  }
  if (resource === 'memories' && !sub) {
    if (!key && method === 'GET') return ok({ memories: await store.listMemories(db, userId) });
    if (!key && method === 'POST') {
      const input = await body(request, BODIES.memory);
      if (!input) return invalid();
      return await store.addMemory(db, userId, input.content, new Date().toISOString()) ? ok({ saved: true }, 201) : errorResponse(409, 'memory_full');
    }
    if (key && method === 'DELETE') return await store.deleteMemory(db, userId, key) ? ok({ deleted: true }) : notFound();
  }
  if (resource === 'skills' && !sub) {
    if (!key && method === 'GET') return ok({ skills: await store.listSkills(db, userId) });
    if (!key && method === 'PUT') {
      const input = await body(request, BODIES.skill);
      if (!input) return invalid();
      return await store.saveSkill(db, userId, input, new Date().toISOString()) ? ok({ saved: true }) : errorResponse(409, 'skills_full');
    }
    if (key && method === 'DELETE') return await store.deleteSkill(db, userId, key) ? ok({ deleted: true }) : notFound();
  }
  if (resource === 'servers') return mcpRoutes(request, env, viewer, key, sub);
  return notFound();
}

async function mcpRoutes(request: Request, env: ChatEnv, viewer: Viewer, key: string | undefined, sub: string | undefined): Promise<Response> {
  const db = env.DB, userId = viewer.id, method = request.method;
  const origin = new URL(request.url).origin;
  // The sealed token never leaves the server.
  const listed = async () => (await store.listMcpServers(db, userId)).map(({ tokenEncrypted, ...server }) => ({ ...server, hasToken: !!tokenEncrypted }));
  if (!key && method === 'GET') return ok({ servers: await listed() });
  if (!key && method === 'POST') {
    const input = await body(request, BODIES.server);
    if (!input) return invalid();
    if (!allowedServerUrl(env, origin, input.url)) return errorResponse(400, 'server_url_not_allowed');
    const tokenEncrypted = input.token ? await sealToken(env, userId, input.token) : null;
    if (input.token && !tokenEncrypted) return errorResponse(503, 'token_storage_unavailable');
    const added = await store.addMcpServer(db, userId, { id: crypto.randomUUID(), name: input.name, url: input.url, tokenEncrypted }, new Date().toISOString());
    return added ? ok({ servers: await listed() }, 201) : errorResponse(409, 'server_not_added');
  }
  const server = (await store.listMcpServers(db, userId)).find((candidate) => candidate.id === key);
  if (!server) return notFound();
  if (sub === 'tools' && method === 'GET') {
    if (!allowedServerUrl(env, origin, server.url)) return errorResponse(400, 'server_url_not_allowed');
    // Listing opens a connection to someone else's server, several requests each time.
    if (!await consume(db, 'chat-mcp:' + userId, LIMITS.chatMcpPerUser)) return errorResponse(429, 'rate_limited');
    try {
      const client = await connectServer(env, userId, server);
      try {
        const tools = Object.entries(await client.tools()).map(([name, tool]) => ({ name, description: typeof tool.description === 'string' ? tool.description.slice(0, 500) : '' }));
        return ok({ tools });
      } finally { await client.close(); }
    } catch {
      return errorResponse(502, 'server_unreachable');
    }
  }
  if (sub) return notFound();
  if (method === 'PATCH') {
    const input = await body(request, BODIES.serverUpdate);
    if (!input) return invalid();
    await store.updateMcpServer(db, userId, server.id, input);
    return ok({ servers: await listed() });
  }
  if (method === 'DELETE') return await store.deleteMcpServer(db, userId, server.id) ? ok({ servers: await listed() }) : notFound();
  return notFound();
}
