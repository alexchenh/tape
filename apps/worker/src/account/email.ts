import type { Env } from '../platform.ts';
import { changed } from '../audit.ts';
import { publicOrigin } from '../email-layout.ts';
import { sessionExpiryEmail } from '../owner-emails.ts';

export async function sendSessionExpiryAlert(env: Env): Promise<void> {
  const owner = crypto.randomUUID();
  const now = new Date();
  const claimed = await env.DB.prepare("UPDATE account_connection SET session_alert_owner = ?, session_alert_expires_at = ?, session_alert_status = 'sending' WHERE id = 1 AND session_health = 'signed_out' AND session_expiry_generation > session_alert_sent_generation AND (session_alert_owner IS NULL OR session_alert_expires_at <= ?)")
    .bind(owner, new Date(now.getTime() + 180000).toISOString(), now.toISOString()).run();
  if (!changed(claimed)) return;
  const row = await env.DB.prepare('SELECT session_expiry_generation AS generation FROM account_connection WHERE id = 1 AND session_alert_owner = ?').bind(owner).first<{ generation: number }>();
  if (!row) return;
  let result: 'sent' | 'failed' | 'unconfigured' = 'unconfigured';
  if (env.ALERT_EMAIL && env.ALERT_EMAIL_FROM && env.ALERT_EMAIL_TO) {
    try {
      const origin = env.PUBLIC_HOSTNAME && !env.PUBLIC_HOSTNAME.startsWith('REPLACE_') ? publicOrigin(env) : null;
      await env.ALERT_EMAIL.send({ from: env.ALERT_EMAIL_FROM, to: env.ALERT_EMAIL_TO, ...sessionExpiryEmail({ origin, checkedAt: now.toISOString() }) });
      result = 'sent';
    } catch { result = 'failed'; }
  }
  await env.DB.prepare("UPDATE account_connection SET session_alert_sent_generation = CASE WHEN ? = 'sent' THEN MAX(session_alert_sent_generation, ?) ELSE session_alert_sent_generation END, session_alert_status = ?, session_alert_owner = NULL, session_alert_expires_at = NULL WHERE id = 1 AND session_alert_owner = ?")
    .bind(result, row.generation, result, owner).run();
}
