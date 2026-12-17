import type { Env } from './platform.ts';
import { publicOrigin } from './email-layout.ts';
import { signupEmail } from './owner-emails.ts';

/**
 * Tell the owner when someone new signs up, using the same email binding as the session alert.
 * Sign-up must never fail because this did, so every problem is swallowed.
 */
export async function notifySignup(env: Env, email: string | null | undefined): Promise<void> {
  if (!env.ALERT_EMAIL || !env.ALERT_EMAIL_FROM || !env.ALERT_EMAIL_TO || !email) return;
  try {
    const total = await env.DB.prepare('SELECT COUNT(*) AS total FROM users').first<{ total: number }>();
    const count = total ? Number(total.total) : null;
    await env.ALERT_EMAIL.send({ from: env.ALERT_EMAIL_FROM, to: env.ALERT_EMAIL_TO, ...signupEmail({ origin: publicOrigin(env), email, total: count }) });
  } catch { /* the sign-up already succeeded */ }
}
