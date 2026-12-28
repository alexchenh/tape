import { changed } from '../audit.ts';
import type { D1Database } from '../platform.ts';
import type { ChatMode, ProposalPreview } from './policy.ts';

/** Every read and write here takes the user id and filters by it: one person never reaches another's chat. */

export type Conversation = { id: string; title: string; tainted: boolean; createdAt: string; updatedAt: string };
export type StoredMessage = { id: string; role: 'user' | 'assistant'; parts: unknown[]; runId: string | null; createdAt: string };
export type ActionState = 'pending' | 'running' | 'done' | 'failed' | 'rejected';
export type Action = { id: string; conversationId: string; tool: string; args: Record<string, unknown>; preview: ProposalPreview; state: ActionState; result: unknown; createdAt: string; expiresAt: string };
export type RunStep =
  | { kind: 'model'; ms: number; inputTokens: number; cachedTokens: number; outputTokens: number; finishReason: string }
  | { kind: 'tool'; name: string; ms: number; ok: boolean; input: string; output: string }
  | { kind: 'note'; text: string };
export type Run = { id: string; model: string; effort: string; mode: string; startedAt: string; durationMs: number | null; inputTokens: number; cachedTokens: number; outputTokens: number; costUsd: number | null; finishReason: string | null; error: string | null; steps: RunStep[]; feedback: 1 | -1 | null };
export type Settings = { instructions: string; model: string | null; effort: string | null; mode: ChatMode | null };
export type Memory = { id: string; content: string; createdAt: string };
export type Skill = { id: string; name: string; description: string; body: string; enabled: boolean };
export type McpServerRow = { id: string; name: string; url: string; tokenEncrypted: string | null; readTools: string[]; enabled: boolean };

const json = <T>(text: string | null, fallback: T): T => {
  if (!text) return fallback;
  try { return JSON.parse(text) as T; } catch { return fallback; }
};

const CONVERSATION = 'SELECT id, title, tainted, created_at AS createdAt, updated_at AS updatedAt FROM chat_conversations';
type ConversationRow = Omit<Conversation, 'tainted'> & { tainted: number };
const conversation = (row: ConversationRow): Conversation => ({ ...row, tainted: row.tainted === 1 });

export async function listConversations(db: D1Database, userId: string): Promise<Conversation[]> {
  return (await db.prepare(`${CONVERSATION} WHERE user_id = ? ORDER BY updated_at DESC LIMIT 100`).bind(userId).all<ConversationRow>()).results.map(conversation);
}

export async function getConversation(db: D1Database, userId: string, id: string): Promise<Conversation | null> {
  const row = await db.prepare(`${CONVERSATION} WHERE id = ? AND user_id = ?`).bind(id, userId).first<ConversationRow>();
  return row ? conversation(row) : null;
}

/** False when the id is already someone's. */
export async function createConversation(db: D1Database, userId: string, id: string, title: string, now: string): Promise<boolean> {
  return changed(await db.prepare('INSERT OR IGNORE INTO chat_conversations(id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').bind(id, userId, title, now, now).run());
}

export async function markTainted(db: D1Database, userId: string, id: string): Promise<void> {
  await db.prepare('UPDATE chat_conversations SET tainted = 1 WHERE id = ? AND user_id = ?').bind(id, userId).run();
}

export async function deleteConversation(db: D1Database, userId: string, id: string): Promise<boolean> {
  if (!await getConversation(db, userId, id)) return false;
  await db.batch(['chat_messages', 'chat_actions', 'chat_runs'].map((table) => db.prepare(`DELETE FROM ${table} WHERE conversation_id = ? AND user_id = ?`).bind(id, userId))
    // The prompts may have been written from this chat.
    .concat(db.prepare('DELETE FROM chat_conversations WHERE id = ? AND user_id = ?').bind(id, userId), dropSuggestions(db, userId)));
  return true;
}

export async function appendMessage(db: D1Database, userId: string, conversationId: string, message: { id: string; role: 'user' | 'assistant'; parts: unknown[]; runId?: string | null }, now: string): Promise<void> {
  await db.batch([
    db.prepare('INSERT INTO chat_messages(id, conversation_id, user_id, seq, role, parts_json, run_id, created_at) SELECT ?, ?, ?, COALESCE(MAX(seq), 0) + 1, ?, ?, ?, ? FROM chat_messages WHERE conversation_id = ?')
      .bind(message.id, conversationId, userId, message.role, JSON.stringify(message.parts), message.runId ?? null, now, conversationId),
    db.prepare('UPDATE chat_conversations SET updated_at = ? WHERE id = ? AND user_id = ?').bind(now, conversationId, userId)
  ]);
}

/** Ids are the page's own, so one that is taken gets a new one. */
export async function messageExists(db: D1Database, id: string): Promise<boolean> {
  return !!await db.prepare('SELECT 1 FROM chat_messages WHERE id = ?').bind(id).first();
}

/**
 * Removes a question and everything after it, to ask it again or differently. A change still waiting there is turned down, so it
 * cannot be confirmed once it is out of sight. What already ran stays done.
 */
export async function removeFrom(db: D1Database, userId: string, conversationId: string, messageId: string, now: string): Promise<boolean> {
  const from = await db.prepare("SELECT seq, created_at AS createdAt FROM chat_messages WHERE id = ? AND conversation_id = ? AND user_id = ? AND role = 'user'")
    .bind(messageId, conversationId, userId).first<{ seq: number; createdAt: string }>();
  if (!from) return false;
  await db.batch([
    db.prepare("UPDATE chat_actions SET state = 'rejected', decided_at = ? WHERE conversation_id = ? AND user_id = ? AND state = 'pending' AND created_at >= ?").bind(now, conversationId, userId, from.createdAt),
    db.prepare('DELETE FROM chat_messages WHERE conversation_id = ? AND user_id = ? AND seq >= ?').bind(conversationId, userId, from.seq)
  ]);
  return true;
}

export async function renameConversation(db: D1Database, userId: string, id: string, title: string): Promise<boolean> {
  return changed(await db.prepare('UPDATE chat_conversations SET title = ? WHERE id = ? AND user_id = ?').bind(title, id, userId).run());
}

export async function stopConversation(db: D1Database, userId: string, id: string, now: string): Promise<boolean> {
  return changed(await db.prepare('UPDATE chat_conversations SET stopped_at = ? WHERE id = ? AND user_id = ?').bind(now, id, userId).run());
}

export async function stoppedSince(db: D1Database, userId: string, id: string, since: string): Promise<boolean> {
  return !!await db.prepare('SELECT 1 FROM chat_conversations WHERE id = ? AND user_id = ? AND stopped_at >= ?').bind(id, userId, since).first();
}

export async function listMessages(db: D1Database, userId: string, conversationId: string): Promise<StoredMessage[]> {
  const rows = (await db.prepare('SELECT id, role, parts_json AS partsJson, run_id AS runId, created_at AS createdAt FROM chat_messages WHERE conversation_id = ? AND user_id = ? ORDER BY seq').bind(conversationId, userId)
    .all<{ id: string; role: 'user' | 'assistant'; partsJson: string; runId: string | null; createdAt: string }>()).results;
  return rows.map(({ partsJson, ...row }) => ({ ...row, parts: json<unknown[]>(partsJson, []) }));
}

const ACTION = 'SELECT id, conversation_id AS conversationId, tool, args_json AS argsJson, preview_json AS previewJson, state, result_json AS resultJson, created_at AS createdAt, expires_at AS expiresAt FROM chat_actions';
type ActionRow = Omit<Action, 'args' | 'preview' | 'result'> & { argsJson: string; previewJson: string | null; resultJson: string | null };
const action = ({ argsJson, previewJson, resultJson, ...row }: ActionRow): Action =>
  ({ ...row, args: json(argsJson, {}), preview: json(previewJson, { title: row.tool, money: false, rows: [] }), result: json(resultJson, null) });

export async function createAction(db: D1Database, userId: string, value: Pick<Action, 'id' | 'conversationId' | 'tool' | 'args' | 'preview' | 'createdAt' | 'expiresAt'>): Promise<void> {
  await db.prepare("INSERT INTO chat_actions(id, conversation_id, user_id, tool, args_json, preview_json, state, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)")
    .bind(value.id, value.conversationId, userId, value.tool, JSON.stringify(value.args), JSON.stringify(value.preview), value.createdAt, value.expiresAt).run();
}

export async function getAction(db: D1Database, userId: string, id: string): Promise<Action | null> {
  const row = await db.prepare(`${ACTION} WHERE id = ? AND user_id = ?`).bind(id, userId).first<ActionRow>();
  return row ? action(row) : null;
}

export async function listActions(db: D1Database, userId: string, conversationId: string): Promise<Action[]> {
  return (await db.prepare(`${ACTION} WHERE conversation_id = ? AND user_id = ? ORDER BY created_at`).bind(conversationId, userId).all<ActionRow>()).results.map(action);
}

/**
 * Takes a waiting action for one decision. The single statement is what makes a proposal run at most once: a second click,
 * a second tab and a retry all find it no longer pending.
 */
export async function claimAction(db: D1Database, userId: string, id: string, next: 'running' | 'rejected', now: string): Promise<boolean> {
  return changed(await db.prepare("UPDATE chat_actions SET state = ?, decided_at = ? WHERE id = ? AND user_id = ? AND state = 'pending' AND expires_at > ?").bind(next, now, id, userId, now).run());
}

/**
 * Claims a proposal that is to run without a click. Refused when the person already ran the same tool on this event
 * since `since`, however it was approved: a retry, a resent message or a model that repeats itself then waits for them. One
 * statement, so two calls at once cannot both pass.
 */
export async function claimUnattended(db: D1Database, userId: string, id: string, now: string, since: string): Promise<boolean> {
  return changed(await db.prepare(`UPDATE chat_actions SET state = 'running', decided_at = ?
    WHERE id = ? AND user_id = ? AND state = 'pending' AND NOT EXISTS (
      SELECT 1 FROM chat_actions AS earlier WHERE earlier.user_id = chat_actions.user_id AND earlier.tool = chat_actions.tool
        AND earlier.id != chat_actions.id AND earlier.state IN ('running', 'done', 'failed') AND earlier.decided_at > ?
        AND json_extract(earlier.args_json, '$.eventId') = json_extract(chat_actions.args_json, '$.eventId'))`)
    .bind(now, id, userId, since).run());
}

export async function finishAction(db: D1Database, userId: string, id: string, state: 'done' | 'failed', result: unknown): Promise<void> {
  await db.prepare("UPDATE chat_actions SET state = ?, result_json = ? WHERE id = ? AND user_id = ? AND state = 'running'").bind(state, JSON.stringify(result), id, userId).run();
}

export async function createRun(db: D1Database, userId: string, conversationId: string, run: { id: string; model: string; effort: string; mode: string; startedAt: string }): Promise<void> {
  await db.prepare('INSERT INTO chat_runs(id, conversation_id, user_id, model, effort, mode, started_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(run.id, conversationId, userId, run.model, run.effort, run.mode, run.startedAt).run();
}

export async function saveRun(db: D1Database, userId: string, id: string, run: Pick<Run, 'durationMs' | 'inputTokens' | 'cachedTokens' | 'outputTokens' | 'costUsd' | 'finishReason' | 'error' | 'steps'>): Promise<void> {
  await db.prepare('UPDATE chat_runs SET duration_ms = ?, input_tokens = ?, cached_tokens = ?, output_tokens = ?, cost_usd = ?, finish_reason = ?, error = ?, steps_json = ? WHERE id = ? AND user_id = ?')
    .bind(run.durationMs, run.inputTokens, run.cachedTokens, run.outputTokens, run.costUsd, run.finishReason, run.error, JSON.stringify(run.steps), id, userId).run();
}

export async function listRuns(db: D1Database, userId: string, conversationId: string): Promise<Run[]> {
  const rows = (await db.prepare('SELECT id, model, effort, mode, started_at AS startedAt, duration_ms AS durationMs, input_tokens AS inputTokens, cached_tokens AS cachedTokens, output_tokens AS outputTokens, cost_usd AS costUsd, finish_reason AS finishReason, error, steps_json AS stepsJson, feedback FROM chat_runs WHERE conversation_id = ? AND user_id = ? ORDER BY started_at').bind(conversationId, userId)
    .all<Omit<Run, 'steps'> & { stepsJson: string }>()).results;
  return rows.map(({ stepsJson, ...row }) => ({ ...row, steps: json<RunStep[]>(stepsJson, []) }));
}

const FEEDBACK_TEXT = 8000;
const spoken = (message: StoredMessage) => (message.parts as Array<{ type?: string; text?: unknown }>)
  .flatMap((part) => part.type === 'text' && typeof part.text === 'string' ? [part.text] : []).join('\n').slice(0, FEEDBACK_TEXT);

/** A rating replaces the one before, note included, and is new to the admin again. No rating removes all of it. */
export async function rateRun(db: D1Database, userId: string, id: string, value: 1 | -1 | null, note: string | null, now: string): Promise<boolean> {
  const run = await db.prepare('SELECT conversation_id AS conversationId FROM chat_runs WHERE id = ? AND user_id = ?').bind(id, userId).first<{ conversationId: string }>();
  if (!run) return false;
  if (value === null) return changed(await db.prepare('UPDATE chat_runs SET feedback = NULL, feedback_note = NULL, feedback_at = NULL, feedback_question = NULL, feedback_answer = NULL, feedback_done_at = NULL, feedback_admin_note = NULL WHERE id = ? AND user_id = ?').bind(id, userId).run());
  const messages = await listMessages(db, userId, run.conversationId);
  const at = messages.findIndex((message) => message.runId === id);
  const question = at < 0 ? undefined : messages.slice(0, at).reverse().find((message) => message.role === 'user');
  // The messages may be gone by now (asked again in another tab), so what was copied before stays.
  return changed(await db.prepare('UPDATE chat_runs SET feedback = ?, feedback_note = ?, feedback_at = ?, feedback_question = COALESCE(?, feedback_question), feedback_answer = COALESCE(?, feedback_answer), feedback_done_at = NULL WHERE id = ? AND user_id = ?')
    .bind(value, note, now, question ? spoken(question) : null, at < 0 ? null : spoken(messages[at]), id, userId).run());
}

export type Feedback = { id: string; at: string; rating: 'good' | 'bad'; note: string | null; question: string | null; answer: string | null; tools: string[]; model: string; effort: string; mode: string; userId: string; mine: boolean; doneAt: string | null; adminNote: string | null };

/** What an admin is shown: their own ratings, and other people's where a note was written. */
const LISTED = 'feedback IS NOT NULL AND (user_id = ? OR feedback_note IS NOT NULL)';

/** Your own ratings, and other people's where they wrote a note: a note is something they chose to send. Newest first. `open` leaves out what is done. */
export async function listFeedback(db: D1Database, viewerId: string, open = false): Promise<Feedback[]> {
  const rows = (await db.prepare('SELECT id, COALESCE(feedback_at, started_at) AS at, feedback, feedback_note AS note, feedback_question AS question, feedback_answer AS answer, steps_json AS stepsJson, model, effort, mode, user_id AS userId, feedback_done_at AS doneAt, feedback_admin_note AS adminNote FROM chat_runs WHERE ' + LISTED + (open ? ' AND feedback_done_at IS NULL' : '') + ' ORDER BY at DESC LIMIT 100')
    .bind(viewerId).all<Omit<Feedback, 'rating' | 'tools' | 'mine'> & { feedback: 1 | -1; stepsJson: string }>()).results;
  return rows.map(({ feedback, stepsJson, ...row }) => ({
    ...row, rating: feedback > 0 ? 'good' : 'bad', mine: row.userId === viewerId,
    tools: json<RunStep[]>(stepsJson, []).flatMap((step) => step.kind === 'tool' ? [step.name] : [])
  }));
}

/** Marks a listed rating done or open again, and keeps a note of what was done. What is left out stays as it was. */
export async function markFeedback(db: D1Database, viewerId: string, id: string, change: { done?: boolean; note?: string }, now: string): Promise<{ id: string; doneAt: string | null; adminNote: string | null } | null> {
  const sets: string[] = [], binds: unknown[] = [];
  // Marked done twice keeps the first time.
  if (change.done !== undefined) { sets.push(change.done ? 'feedback_done_at = COALESCE(feedback_done_at, ?)' : 'feedback_done_at = NULL'); if (change.done) binds.push(now); }
  if (change.note !== undefined) { sets.push('feedback_admin_note = ?'); binds.push(change.note || null); }
  if (!changed(await db.prepare(`UPDATE chat_runs SET ${sets.join(', ')} WHERE id = ? AND ${LISTED}`).bind(...binds, id, viewerId).run())) return null;
  return db.prepare('SELECT id, feedback_done_at AS doneAt, feedback_admin_note AS adminNote FROM chat_runs WHERE id = ?').bind(id).first<{ id: string; doneAt: string | null; adminNote: string | null }>();
}

export async function getSettings(db: D1Database, userId: string): Promise<Settings> {
  return await db.prepare('SELECT instructions, model, effort, mode FROM chat_settings WHERE user_id = ?').bind(userId).first<Settings>() ?? { instructions: '', model: null, effort: null, mode: null };
}

export async function saveSettings(db: D1Database, userId: string, settings: Settings): Promise<void> {
  await db.prepare('INSERT INTO chat_settings(user_id, instructions, model, effort, mode) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET instructions = excluded.instructions, model = excluded.model, effort = excluded.effort, mode = excluded.mode')
    .bind(userId, settings.instructions, settings.model, settings.effort, settings.mode).run();
}

export async function listMemories(db: D1Database, userId: string): Promise<Memory[]> {
  return (await db.prepare('SELECT id, content, created_at AS createdAt FROM chat_memories WHERE user_id = ? ORDER BY created_at').bind(userId).all<Memory>()).results;
}

export const MAX_MEMORIES = 100;

export async function addMemory(db: D1Database, userId: string, content: string, now: string): Promise<boolean> {
  return changed(await db.prepare('INSERT INTO chat_memories(id, user_id, content, created_at) SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM chat_memories WHERE user_id = ?) < ?')
    .bind(crypto.randomUUID(), userId, content, now, userId, MAX_MEMORIES).run());
}

export async function deleteMemory(db: D1Database, userId: string, id: string): Promise<boolean> {
  const deleted = changed(await db.prepare('DELETE FROM chat_memories WHERE id = ? AND user_id = ?').bind(id, userId).run());
  if (deleted) await dropSuggestions(db, userId).run();
  return deleted;
}

const dropSuggestions = (db: D1Database, userId: string) => db.prepare('DELETE FROM chat_suggestions WHERE user_id = ?').bind(userId);

export async function getSuggestions(db: D1Database, userId: string): Promise<{ prompts: string[] | null; nextAt: string } | null> {
  const row = await db.prepare('SELECT prompts_json AS promptsJson, next_at AS nextAt FROM chat_suggestions WHERE user_id = ?').bind(userId).first<{ promptsJson: string | null; nextAt: string }>();
  return row ? { prompts: json<string[] | null>(row.promptsJson, null), nextAt: row.nextAt } : null;
}

/** Takes the turn to write new prompts if they are due. `claim` is when to try again should nothing come of it. */
export async function claimSuggestions(db: D1Database, userId: string, now: string, claim: string): Promise<boolean> {
  return changed(await db.prepare('INSERT INTO chat_suggestions(user_id, next_at) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET next_at = excluded.next_at WHERE chat_suggestions.next_at <= ?')
    .bind(userId, claim, now).run());
}

/** Keeps them only if the claim still stands: a chat deleted meanwhile takes the claim with it. */
export async function saveSuggestions(db: D1Database, userId: string, claim: string, prompts: string[], nextAt: string): Promise<void> {
  await db.prepare('UPDATE chat_suggestions SET prompts_json = ?, next_at = ? WHERE user_id = ? AND next_at = ?').bind(JSON.stringify(prompts), nextAt, userId, claim).run();
}

/** Whether the person has done anything since then: asked the chat something, set an alert, or changed anything the audit log records. */
export async function activeSince(db: D1Database, userId: string, since: string): Promise<boolean> {
  // The person themself is `user:<id>`, and an agent acting for them `agent:<name> (user:<id>)`.
  return !!await db.prepare(`SELECT 1 WHERE
      EXISTS (SELECT 1 FROM chat_messages WHERE user_id = ? AND role = 'user' AND created_at >= ?)
      OR EXISTS (SELECT 1 FROM event_alerts WHERE user_id = ? AND created_at >= ?)
      OR EXISTS (SELECT 1 FROM audit_log WHERE actor = ? AND at >= ?)
      OR EXISTS (SELECT 1 FROM audit_log WHERE actor >= 'agent:' AND actor < 'agent;' AND instr(actor, ?) > 0 AND at >= ?)`)
    .bind(userId, since, userId, since, 'user:' + userId, since, '(user:' + userId + ')', since).first();
}

/** What the person typed lately, across their chats. */
export async function recentQuestions(db: D1Database, userId: string, { since = '', limit = 20 } = {}): Promise<string[]> {
  const rows = (await db.prepare("SELECT parts_json AS partsJson FROM chat_messages WHERE user_id = ? AND role = 'user' AND created_at >= ? ORDER BY created_at DESC LIMIT ?").bind(userId, since, limit).all<{ partsJson: string }>()).results;
  return rows.flatMap((row) => json<Array<{ type?: string; text?: string }>>(row.partsJson, []).flatMap((part) => part.type === 'text' && part.text ? [part.text.slice(0, 200)] : []));
}

export const MAX_SKILLS = 30;

export async function listSkills(db: D1Database, userId: string): Promise<Skill[]> {
  const rows = (await db.prepare('SELECT id, name, description, body, enabled FROM chat_skills WHERE user_id = ? ORDER BY name').bind(userId).all<Omit<Skill, 'enabled'> & { enabled: number }>()).results;
  return rows.map((row) => ({ ...row, enabled: row.enabled === 1 }));
}

/** Adds a skill, or replaces the one with the same name. */
export async function saveSkill(db: D1Database, userId: string, skill: Omit<Skill, 'id'>, now: string): Promise<boolean> {
  return changed(await db.prepare(
    `INSERT INTO chat_skills(id, user_id, name, description, body, enabled, updated_at)
     SELECT ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM chat_skills WHERE user_id = ? AND name <> ?) < ?
     ON CONFLICT(user_id, name) DO UPDATE SET description = excluded.description, body = excluded.body, enabled = excluded.enabled, updated_at = excluded.updated_at`
  ).bind(crypto.randomUUID(), userId, skill.name, skill.description, skill.body, skill.enabled ? 1 : 0, now, userId, skill.name, MAX_SKILLS).run());
}

export async function deleteSkill(db: D1Database, userId: string, id: string): Promise<boolean> {
  return changed(await db.prepare('DELETE FROM chat_skills WHERE id = ? AND user_id = ?').bind(id, userId).run());
}

export const MAX_MCP_SERVERS = 5;

export async function listMcpServers(db: D1Database, userId: string): Promise<McpServerRow[]> {
  const rows = (await db.prepare('SELECT id, name, url, token_encrypted AS tokenEncrypted, read_tools_json AS readToolsJson, enabled FROM chat_mcp_servers WHERE user_id = ? ORDER BY name').bind(userId)
    .all<{ id: string; name: string; url: string; tokenEncrypted: string | null; readToolsJson: string; enabled: number }>()).results;
  return rows.map(({ readToolsJson, enabled, ...row }) => ({ ...row, readTools: json<string[]>(readToolsJson, []), enabled: enabled === 1 }));
}

export async function addMcpServer(db: D1Database, userId: string, server: { id: string; name: string; url: string; tokenEncrypted: string | null }, now: string): Promise<boolean> {
  return changed(await db.prepare('INSERT OR IGNORE INTO chat_mcp_servers(id, user_id, name, url, token_encrypted, created_at) SELECT ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM chat_mcp_servers WHERE user_id = ?) < ?')
    .bind(server.id, userId, server.name, server.url, server.tokenEncrypted, now, userId, MAX_MCP_SERVERS).run());
}

export async function updateMcpServer(db: D1Database, userId: string, id: string, value: { readTools: string[]; enabled: boolean }): Promise<boolean> {
  return changed(await db.prepare('UPDATE chat_mcp_servers SET read_tools_json = ?, enabled = ? WHERE id = ? AND user_id = ?').bind(JSON.stringify(value.readTools), value.enabled ? 1 : 0, id, userId).run());
}

export async function deleteMcpServer(db: D1Database, userId: string, id: string): Promise<boolean> {
  return changed(await db.prepare('DELETE FROM chat_mcp_servers WHERE id = ? AND user_id = ?').bind(id, userId).run());
}
