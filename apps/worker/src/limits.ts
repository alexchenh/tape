import type { D1Database } from './platform.ts';

export type Limit = { limit: number; windowSeconds: number };

const HOUR = 3600, DAY = 86400;

/** Every cost or abuse limit in one place. Members hit these; admins skip the per-user ones. */
export const LIMITS = {
  signinPerEmail: { limit: 5, windowSeconds: HOUR },
  signinPerIp: { limit: 20, windowSeconds: HOUR },
  // Admin addresses have this instead of the per-address limit and the shared budgets, so nothing anyone else does can use it up.
  signinPerAdmin: { limit: 10, windowSeconds: HOUR },
  // Shared by everyone who is not an admin, split so that made-up addresses cannot use up what members need. The account's
  // Email Sending quota is 1,000 a day, shared with alerts, so 40 an hour together stays under it.
  signinGlobalMember: { limit: 20, windowSeconds: HOUR },
  signinGlobalNew: { limit: 20, windowSeconds: HOUR },
  lookupPerUser: { limit: 10, windowSeconds: DAY },
  lookupGlobal: { limit: 100, windowSeconds: DAY },
  // Search as you type. A plain request is free; the browser it falls back to is not.
  searchPerUser: { limit: 300, windowSeconds: HOUR },
  searchGlobal: { limit: 3000, windowSeconds: HOUR },
  searchBrowserPerUser: { limit: 100, windowSeconds: DAY },
  searchBrowserGlobal: { limit: 300, windowSeconds: DAY },
  refreshPerUser: { limit: 20, windowSeconds: DAY },
  refreshGlobal: { limit: 200, windowSeconds: DAY },
  avatarPerUser: { limit: 20, windowSeconds: HOUR },
  feedbackPerUser: { limit: 5, windowSeconds: HOUR },
  // Price alert emails share the account's Email Sending quota with sign-in links. An alert only sends when a price reaches its target, so these are backstops.
  alertEmailPerUser: { limit: 100, windowSeconds: DAY },
  alertEmailGlobal: { limit: 200, windowSeconds: DAY },
  // Chat messages each cost model tokens. This one has no admin exemption: it is a spending backstop.
  chatPerUser: { limit: 100, windowSeconds: DAY },
  chatSuggestionsPerUser: { limit: 3, windowSeconds: DAY },
  // Paid web searches, and connections to a person's own tool servers. Neither has an admin exemption.
  chatResearchPerUser: { limit: 50, windowSeconds: DAY },
  chatMcpPerUser: { limit: 30, windowSeconds: HOUR },
  // Registering an app over OAuth needs no account. Hosted assistants register from a few shared addresses, hence the room per address.
  oauthRegisterPerIp: { limit: 20, windowSeconds: HOUR },
  oauthRegisterGlobal: { limit: 60, windowSeconds: HOUR },
  // Per API token. Costly actions (lookup, refresh) also spend the per-user daily quotas above.
  tokenRequests: { limit: 120, windowSeconds: 60 }
} as const satisfies Record<string, Limit>;

/** Events one member can track at once. */

/** API tokens one user can hold at once. */
export const MAX_TOKENS_PER_USER = 5;


/**
 * Counts one use of `key` in a fixed window and reports whether it is within the limit.
 * One atomic upsert, so concurrent requests cannot both slip under the cap.
 */
export async function consume(db: D1Database, key: string, { limit, windowSeconds }: Limit, nowMs = Date.now()): Promise<boolean> {
  const now = Math.floor(nowMs / 1000);
  const row = await db.prepare(
    `INSERT INTO rate_limits(key, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN excluded.window_start - rate_limits.window_start >= ? THEN 1 ELSE rate_limits.count + 1 END,
       window_start = CASE WHEN excluded.window_start - rate_limits.window_start >= ? THEN excluded.window_start ELSE rate_limits.window_start END
     RETURNING count`
  ).bind(key, now, windowSeconds, windowSeconds).first<{ count: number }>();
  return !!row && row.count <= limit;
}

export async function sha256Hex(value: string): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))), (b) => b.toString(16).padStart(2, '0')).join('');
}
