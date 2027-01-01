// Pure helpers for an answer that was interrupted. No React, so node's test runner loads this file as it is.

type Recoverable = {
  messages: ReadonlyArray<{ role: 'user' | 'assistant'; createdAt: string }>;
  runs: ReadonlyArray<{ startedAt: string; durationMs: number | null }>;
};

/** How long an answer may take before the page stops waiting for it and offers to ask again. */
export const STALL_MS = 120_000;

/**
 * Where a saved conversation's last question stands: nothing outstanding, an answer still being written (perhaps for another tab,
 * or one that was closed), or an answer that is not coming.
 */
export function unanswered(saved: Recoverable | undefined, now: number): 'answering' | 'stalled' | null {
  const last = saved?.messages.at(-1);
  if (!saved || last?.role !== 'user') return null;
  // A retry keeps the question and starts a new run, so the newest run is the one being waited for.
  const run = saved.runs.filter((candidate) => candidate.startedAt >= last.createdAt).at(-1);
  if (run && run.durationMs !== null) return 'stalled';
  return now - Date.parse(run?.startedAt ?? last.createdAt) < STALL_MS ? 'answering' : 'stalled';
}

/** Whether a tool is running for the answer right now, so that stopping would cut it off with its result unknown. */
export function runningTool(message: { role: string; parts: ReadonlyArray<{ type: string; state?: string }> } | undefined): boolean {
  return message?.role === 'assistant' && message.parts.some((part) => (part.type.startsWith('tool-') || part.type === 'dynamic-tool') && part.state === 'input-available');
}

type Said = ReadonlyArray<{ role: string }>;
const questions = (list: Said) => list.filter((message) => message.role === 'user').length;

/** Whether the server's copy holds an answer this page is missing: it lost the stream, or another tab asked. */
export const serverAhead = (server: Said, shown: Said, failed: boolean) =>
  server.at(-1)?.role === 'assistant' && questions(server) >= questions(shown) && (shown.at(-1)?.role === 'user' || failed);
