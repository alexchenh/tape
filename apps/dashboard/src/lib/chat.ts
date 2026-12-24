import { useQuery } from '@tanstack/react-query';
import { getJson } from './api';
import { CHAT_COPY } from '@/private-slots';

/** The centred column the chat is set in: 48rem of content inside the page's gutters. Each block takes it itself, so the conversation can scroll from anywhere across the page. */
export const CHAT_COLUMN = 'mx-auto w-full max-w-[52rem] px-4 md:px-8';

export type ChatMode = 'ask' | 'auto' | 'dangerously';
export type Effort = 'none' | 'low' | 'medium' | 'high' | 'max';
export type ChatModel = { id: string; label: string; efforts: Effort[]; defaultEffort: Effort; thinkingSwitch?: boolean; vision: boolean };
export type ChatSettings = { instructions: string; model: string | null; effort: Effort | null; mode: ChatMode | null };
export type ChatOptions = { models: ChatModel[]; defaultModel: string; modes: ChatMode[]; defaultMode: ChatMode; researchConfigured: boolean; settings: ChatSettings };
export type ProposalPreview = {
  title: string; money: boolean; rows: Array<{ label: string; value: string; date?: boolean }>;
  confirm?: string; warning?: string; acknowledge?: string;
};
export type ChatAction = { id: string; tool: string; preview: ProposalPreview; state: 'pending' | 'running' | 'done' | 'failed' | 'rejected'; result: unknown; expiresAt: string };
export type RunStep =
  | { kind: 'model'; ms: number; inputTokens: number; cachedTokens: number; outputTokens: number; finishReason: string }
  | { kind: 'tool'; name: string; ms: number; ok: boolean; input: string; output: string }
  | { kind: 'note'; text: string };
export type ChatRun = { id: string; model: string; effort: string; mode: string; startedAt: string; durationMs: number | null; inputTokens: number; cachedTokens: number; outputTokens: number; costUsd: number | null; finishReason: string | null; error: string | null; steps: RunStep[]; feedback: 1 | -1 | null };
export type Conversation = { id: string; title: string; tainted: boolean; updatedAt: string };
export type ConversationDetail = {
  conversation: Conversation;
  messages: Array<{ id: string; role: 'user' | 'assistant'; parts: unknown[]; runId: string | null; createdAt: string }>;
  actions: ChatAction[];
  runs: ChatRun[];
};

export const MODE_LABELS: Record<ChatMode, { label: string; description: string }> = {
  ask: { label: 'Ask', description: 'Every change waits for your click.' },
  auto: { label: 'Auto', description: 'Easy-to-undo changes run. The rest wait.' },
  dangerously: { label: 'Full access', description: CHAT_COPY.fullAccessDescription }
};

const EFFORT_LABELS: Record<Effort, string> = { none: 'Off', low: 'Low', medium: 'Medium', high: 'High', max: 'Max' };
/** How much a model thinks, in words. A model that can only switch thinking on or off says just that. */
export const effortLabel = (effort: Effort, model?: Pick<ChatModel, 'thinkingSwitch'>) => model?.thinkingSwitch && effort !== 'none' ? 'On' : EFFORT_LABELS[effort] ?? effort;

export async function sendJson<T>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, { method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
  const data = await response.json().catch(() => null) as { error?: string } | null;
  if (!response.ok) throw new Error(chatError(data?.error, response.status));
  return data as T;
}

const ERRORS: Record<string, string> = {
  images_not_supported: 'This model can’t read pictures. Pick another one, or remove them.',
  chat_limit: 'You reached today’s message limit. Try again tomorrow.',
  chat_unavailable: 'Chat has no model to call. Add the Workers AI binding and deploy again.',
  chat_not_enabled: 'Chat is not turned on for this account.',
  action_expired: 'This request expired. Ask again for a fresh one.',
  action_not_pending: 'This was already decided. Reload to see what happened.',
  acknowledgment_required: CHAT_COPY.acknowledgmentRequired,
  server_url_not_allowed: 'Use an https address of another server.',
  server_unreachable: 'That server did not answer. Check the address and token.',
  server_not_added: 'Couldn’t add the server. Use a new name, and keep to five servers.',
  memory_full: 'The memory list is full. Delete an entry first.',
  skills_full: 'You have the most skills allowed. Delete one first.'
};
export const chatError = (code: string | undefined, status: number) => (code && ERRORS[code]) || `Request failed (${status}). Try again.`;

export const conversationQueryKey = (id: string) => ['chat', 'conversation', id] as const;

/** Whether to show the chat at all. Off, unknown and failed all hide it. */
export function useChatEnabled() {
  const query = useQuery({ queryKey: ['chat', 'status'], queryFn: () => getJson<{ enabled: boolean }>('/api/chat/status'), staleTime: Infinity });
  return { enabled: query.data?.enabled === true, loading: query.isPending };
}
