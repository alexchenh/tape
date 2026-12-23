import { MockLanguageModelV4, convertArrayToReadableStream } from 'ai/test';
import type { Env } from '../src/platform.ts';
import { createDb, loadEntry, memoryKv } from './support.ts';

/** The chat on the real entry point, with a scripted model, so what the server enforces is tested without a model or a network. */

const entry = await loadEntry();

/** `hang` says that much and then waits to be stopped. `think` comes before the text. */
export type Step = { tool: string; input: Record<string, unknown> } | { text: string; think?: string } | { hang: string };

const usage = { inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 10, text: 10, reasoning: 0 } };

export function scriptedModel() {
  const steps: Step[] = [];
  let calls = 0;
  /** What the model was sent, one entry for each call. */
  const prompts: Array<Array<{ role: string; content: unknown }>> = [];
  const model = new MockLanguageModelV4({
    doStream: async ({ prompt, abortSignal }) => {
      prompts.push(prompt as Array<{ role: string; content: unknown }>);
      const step = steps.shift() ?? { text: 'Done.' };
      const id = 'call-' + (calls += 1);
      const start = { type: 'stream-start', warnings: [] };
      if ('hang' in step) {
        return { stream: new ReadableStream({
          start(controller) {
            for (const part of [start, { type: 'text-start', id }, ...(step.hang ? [{ type: 'text-delta', id, delta: step.hang }] : [])]) controller.enqueue(part as never);
            const stop = () => controller.error(new DOMException('stopped', 'AbortError'));
            if (abortSignal?.aborted) stop(); else abortSignal?.addEventListener('abort', stop);
          }
        }) };
      }
      const parts = 'tool' in step
        ? [{ type: 'tool-call', toolCallId: id, toolName: step.tool, input: JSON.stringify(step.input) }]
        : [...(step.think ? [{ type: 'reasoning-start', id: id + 'r' }, { type: 'reasoning-delta', id: id + 'r', delta: step.think }, { type: 'reasoning-end', id: id + 'r' }] : []),
          { type: 'text-start', id }, { type: 'text-delta', id, delta: step.text }, { type: 'text-end', id }];
      return { stream: convertArrayToReadableStream([start, ...parts, { type: 'finish', finishReason: { unified: 'tool' in step ? 'tool-calls' : 'stop', raw: undefined }, usage }] as never[]) };
    }
  });
  return { model, prompts, script: (...next: Step[]) => { steps.push(...next); } };
}

export function chatHarness(extraEnv: Record<string, unknown> = {}) {
  const { sqlite, db } = createDb();
  sqlite.prepare("INSERT INTO events(id, canonical_url, title, venue, starts_at, time_zone, collection_cutoff_at, active, created_at, updated_at) VALUES ('alpha', 'https://www.crowdvolt.com/event/alpha', 'Alpha', 'Venue', '2099-06-01T20:00:00-04:00', 'America/New_York', '2099-06-02T03:00:00-04:00', 1, 'x', 'x')").run();
  for (const user of ['dev-alice', 'dev-bob']) sqlite.prepare("INSERT INTO user_events(user_id, event_id, created_at) VALUES (?, 'alpha', 'x')").run(user);
  const scripted = scriptedModel();
  // Alice and Bob have the chat. Carol does not.
  const FLAGS = { getBooleanValue: async (_key: string, _fallback: boolean, who?: Record<string, unknown>) => /^(alice|bob)/.test(String(who?.email)) };
  const env = { DB: db, OAUTH_KV: memoryKv(), ENVIRONMENT: 'development', AUTH_SECRET: 's'.repeat(64), SIGNUPS: 'open', FLAGS, CHAT_TEST_MODEL: scripted.model, ...extraEnv } as unknown as Env;
  /** What the Worker asked to keep running after its reply. */
  const deferred: Array<Promise<unknown>> = [];
  const context = { waitUntil(work: Promise<unknown>) { deferred.push(work); }, passThroughOnException() {} } as unknown as ExecutionContext;
  const fetcher = (input: string | URL, init?: RequestInit) => entry.fetch(new Request(input, init), env, context) as Promise<Response>;
  const call = async (who: string, method: string, path: string, body?: unknown) => {
    const response = await fetcher('http://localhost' + path, {
      method, headers: { 'x-crowdvolt-dev-auth': 'member:' + who, origin: 'http://localhost', 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const text = await response.text();
    let data: any = null;
    try { data = JSON.parse(text); } catch { /* a stream */ }
    return { status: response.status, data, text };
  };
  /** Sends one message and reads the whole answer, after which it is saved. */
  const say = async (who: string, conversationId: string, extra: Record<string, unknown> = {}) => {
    const sent = await call(who, 'POST', '/api/chat/messages', { conversationId, text: 'Please do it.', ...extra });
    const detail = await call(who, 'GET', '/api/chat/conversations/' + conversationId);
    return { ...sent, detail: detail.data };
  };
  const count = (table: string) => (sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  return { sqlite, env, fetcher, call, say, count, deferred, ...scripted };
}
