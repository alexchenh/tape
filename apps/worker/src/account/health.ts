import type { Env } from '../platform.ts';
import { closeAccountBrowser, inspectAccountBrowser, openAccountBrowser } from './kernel.ts';
import { sendSessionExpiryAlert } from './email.ts';
import { changed } from '../audit.ts';

// With `defer` (the request's waitUntil) the browser work outlives the HTTP request, so a closed tab can't lose the result or strand the lock.
// A health check browser only needs to outlive its own 20s of work. A leaked one then costs minutes, not the 30 an interactive login needs.
const CHECK_IDLE_SECONDS = 120;

export async function checkAccountHealth(env: Env, automatic = false, defer?: (work: Promise<unknown>) => void): Promise<'checked' | 'started' | 'busy' | 'disabled'> {
  if (!env.KERNEL_API_KEY) return 'disabled';
  const owner = crypto.randomUUID();
  const now = new Date();
  const claim = await env.DB.prepare("UPDATE account_connection SET session_check_owner = ?, session_check_expires_at = ? WHERE id = 1 AND (? = 0 OR session_check_enabled = 1) AND (session_check_owner IS NULL OR session_check_expires_at <= ?)")
    .bind(owner, new Date(now.getTime() + 180000).toISOString(), automatic ? 1 : 0, now.toISOString()).run();
  if (!changed(claim)) return automatic ? 'disabled' : 'busy';
  if (!defer) { await runCheck(env, owner, automatic); return 'checked'; }
  defer(runCheck(env, owner, automatic).catch(error => console.error(JSON.stringify({ outcome: 'session_check_crashed', message: error instanceof Error ? error.message : String(error) }))));
  return 'started';
}

async function runCheck(env: Env, owner: string, automatic: boolean): Promise<void> {
  const token = env.KERNEL_API_KEY!;
  let sessionId: string | undefined;
  let health: 'signed_in' | 'signed_out' | 'unknown' = 'unknown';
  try {
    const browser = await openAccountBrowser(token, 'crowdvolt-account', CHECK_IDLE_SECONDS);
    sessionId = browser.sessionId;
    const result = await inspectAccountBrowser(token, sessionId);
    health = result === 'signed_in' || result === 'signed_out' ? result : 'unknown';
  } catch (error) {
    health = 'unknown';
    console.error(JSON.stringify({ outcome: 'session_check_failed', message: error instanceof Error ? error.message : String(error) }));
  } finally {
    if (sessionId) await closeAccountBrowser(token, sessionId).catch(() => {});
  }
  const saved = await env.DB.prepare("UPDATE account_connection SET session_expiry_generation = CASE WHEN ? = 'signed_out' AND session_health <> 'signed_out' THEN session_expiry_generation + 1 ELSE session_expiry_generation END, session_health = CASE WHEN ? = 'unknown' AND session_health = 'signed_out' THEN 'signed_out' ELSE ? END, session_checked_at = ?, session_check_enabled = CASE WHEN ? = 0 AND ? IN ('signed_in', 'signed_out') THEN 1 ELSE session_check_enabled END, session_check_owner = NULL, session_check_expires_at = NULL WHERE id = 1 AND session_check_owner = ?")
    .bind(health, health, health, new Date().toISOString(), automatic ? 1 : 0, health, owner).run();
  if (changed(saved)) await sendSessionExpiryAlert(env);
}
