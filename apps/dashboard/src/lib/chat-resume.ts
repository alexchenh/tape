/**
 * Which chat to go back to. Chat, reached from another page, opens the conversation left a moment ago, so a look at an event
 * does not lose it. Later than that it opens a new one, with fresh suggestions and no old prices in it.
 */
export const RESUME_MS = 30 * 60_000;
const KEY = 'tape.chat.left';

/** The conversation that was on screen, if it was left recently. */
export function lastChat(now = Date.now()): string | null {
  try {
    const left = JSON.parse(window.localStorage.getItem(KEY) ?? 'null') as { id: string; at: number } | null;
    return left && now - left.at < RESUME_MS ? left.id : null;
  } catch { return null; }
}

/** Called while a conversation is on screen and as it leaves. Null for a new chat, which leaves nothing to go back to. */
export function noteChat(id: string | null, now = Date.now()) {
  try {
    if (id) window.localStorage.setItem(KEY, JSON.stringify({ id, at: now }));
    else window.localStorage.removeItem(KEY);
  } catch { /* storage is off, so chat always opens a new one */ }
}
