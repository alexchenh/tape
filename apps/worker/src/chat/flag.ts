import type { Env } from '../platform.ts';
import type { Viewer } from '../tenancy.ts';

export const CHAT_FLAG = 'chat';

type EnvWithFlags = Env & { FLAGS?: { getBooleanValue(key: string, defaultValue: boolean, context?: Record<string, unknown>): Promise<boolean> } };

/**
 * Whether the chat is on for this person. Flagship decides (flag `chat`, targeting on `email`), so it changes without a deploy.
 * Everything that is not a clear "on" is off: no binding, no flag, an error, or an admin viewing as someone else.
 */
export async function chatEnabled(env: Env, viewer: Pick<Viewer, 'id' | 'email' | 'impersonatedBy'>): Promise<boolean> {
  const flags = (env as EnvWithFlags).FLAGS;
  if (!flags || viewer.impersonatedBy) return false;
  try {
    return (await flags.getBooleanValue(CHAT_FLAG, false, { targetingKey: viewer.id, email: viewer.email.toLowerCase() })) === true;
  } catch {
    return false;
  }
}
