import type { Env } from '../platform.ts';
import { accountLiveView, closeAccountBrowser, inspectAccountBrowser, openAccountBrowser, readAccountSummary, saveAccountProfile, type AccountSummary } from './kernel.ts';
import { changed } from '../audit.ts';

const PROFILE = 'crowdvolt-account';
type Phase = 'idle' | 'starting' | 'login' | 'saving' | 'verify' | 'closing';
type State = { phase: Phase; sessionId: string | null; operationId: string | null; updatedAt: string; sessionHealth: string; sessionCheckedAt: string | null; sessionCheckEnabled: number; sessionAlertStatus: string; checking: number; accountSummary: string | null };

async function state(env: Env): Promise<State> {
  const row = await env.DB.prepare('SELECT phase, session_id AS sessionId, operation_id AS operationId, updated_at AS updatedAt, session_health AS sessionHealth, session_checked_at AS sessionCheckedAt, session_check_enabled AS sessionCheckEnabled, session_alert_status AS sessionAlertStatus, (session_check_owner IS NOT NULL AND session_check_expires_at > ?) AS checking, account_summary AS accountSummary FROM account_connection WHERE id = 1').bind(new Date().toISOString()).first<State>();
  if (!row) throw new Error('account_not_initialized');
  return row;
}

async function transition(env: Env, from: Phase, to: Phase, operationId: string, sessionId: string | null, expectedOperation?: string): Promise<boolean> {
  const result = await env.DB.prepare('UPDATE account_connection SET phase = ?, operation_id = ?, session_id = ?, updated_at = ? WHERE id = 1 AND phase = ? AND (? IS NULL OR operation_id = ?)')
    .bind(to, operationId, sessionId, new Date().toISOString(), from, expectedOperation || null, expectedOperation || null).run();
  return changed(result);
}

function isExpiredBrowser(error: unknown): boolean {
  return error instanceof Error && 'status' in error && (error.status === 404 || error.status === 410);
}

/** The stored summary of the connected account, or null when none was read. */
function summaryOf(row: State): AccountSummary | null {
  try { return row.accountSummary ? JSON.parse(row.accountSummary) as AccountSummary : null; } catch { return null; }
}

export async function accountConnection(env: Env, action: 'status' | 'start' | 'finish' | 'close' | 'resume') {
  if (!env.KERNEL_API_KEY) return { status: 503, body: { error: 'provider_not_configured' } };
  const token = env.KERNEL_API_KEY;
  let current = await state(env);
  if (['starting', 'saving', 'closing'].includes(current.phase) && Date.now() - Date.parse(current.updatedAt) > 5 * 60_000) {
    if (current.sessionId) await closeAccountBrowser(token, current.sessionId);
    await transition(env, current.phase, 'idle', crypto.randomUUID(), null, current.operationId || undefined);
    current = await state(env);
  }
  if (action === 'status') return { status: 200, body: { phase: current.phase, sessionHealth: current.sessionHealth, sessionCheckedAt: current.sessionCheckedAt, sessionCheckEnabled: current.sessionCheckEnabled === 1, sessionAlertStatus: current.sessionAlertStatus, checking: current.checking === 1, account: summaryOf(current) } };
  const operation = crypto.randomUUID();
  if (action === 'start') {
    if (!await transition(env, 'idle', 'starting', operation, null)) return { status: 409, body: { error: 'connection_in_progress' } };
    let browser: Awaited<ReturnType<typeof openAccountBrowser>> | undefined;
    try {
      browser = await openAccountBrowser(token);
      if (!await transition(env, 'starting', 'login', operation, browser.sessionId, operation)) throw new Error('connection_changed');
      return { status: 200, body: { phase: 'login', liveViewUrl: browser.liveViewUrl } };
    } catch {
      if (browser) await closeAccountBrowser(token, browser.sessionId).catch(() => {});
      await transition(env, 'starting', 'idle', operation, null, operation);
      return { status: 502, body: { error: 'connection_start_failed' } };
    }
  }
  if (!current.sessionId || !['login', 'verify'].includes(current.phase)) return { status: 409, body: { error: 'no_active_browser' } };
  if (action === 'resume') {
    try { return { status: 200, body: { phase: current.phase, liveViewUrl: await accountLiveView(token, current.sessionId) } }; }
    catch (error) {
      if (isExpiredBrowser(error)) {
        await transition(env, current.phase, 'idle', operation, null, current.operationId || undefined);
        return { status: 409, body: { error: 'browser_expired' } };
      }
      return { status: 502, body: { error: 'browser_unavailable' } };
    }
  }
  if (action === 'finish') {
    if (current.phase !== 'login' || !await transition(env, 'login', 'saving', operation, current.sessionId, current.operationId || undefined)) return { status: 409, body: { error: 'connection_in_progress' } };
    try {
      if (await inspectAccountBrowser(token, current.sessionId) === 'signed_out') {
        await transition(env, 'saving', 'login', operation, current.sessionId, operation);
        return { status: 409, body: { error: 'still_signed_out' } };
      }
      // Which account this is, so a sign-in to the wrong or an empty one is visible. Not being able to read it never stops a connect.
      const summary = await readAccountSummary(token, current.sessionId).catch((error: unknown) => {
        if (isExpiredBrowser(error)) throw error;
        return null;
      });
      await saveAccountProfile(token, current.sessionId, PROFILE);
      await env.DB.prepare("UPDATE account_connection SET session_check_enabled = 1, session_health = 'unchecked', session_checked_at = NULL, session_check_owner = NULL, session_check_expires_at = NULL, account_summary = ? WHERE id = 1 AND phase = 'saving' AND operation_id = ?").bind(summary ? JSON.stringify(summary) : null, operation).run();
    } catch (error) {
      if (isExpiredBrowser(error)) {
        await transition(env, 'saving', 'idle', operation, null, operation);
        return { status: 409, body: { error: 'browser_expired' } };
      }
      await transition(env, 'saving', 'login', operation, current.sessionId, operation);
      return { status: 502, body: { error: 'profile_save_failed' } };
    }
    try {
      await closeAccountBrowser(token, current.sessionId);
      const browser = await openAccountBrowser(token, PROFILE);
      if (!await transition(env, 'saving', 'verify', operation, browser.sessionId, operation)) {
        await closeAccountBrowser(token, browser.sessionId).catch(() => {});
        throw new Error('connection_changed');
      }
      return { status: 200, body: { phase: 'verify', liveViewUrl: browser.liveViewUrl } };
    } catch {
      await transition(env, 'saving', 'idle', operation, null, operation);
      return { status: 502, body: { error: 'verification_browser_failed' } };
    }
  }
  if (!await transition(env, current.phase, 'closing', operation, current.sessionId, current.operationId || undefined)) return { status: 409, body: { error: 'connection_in_progress' } };
  try {
    const expired = await closeAccountBrowser(token, current.sessionId);
    await transition(env, 'closing', 'idle', operation, null, operation);
    if (expired) return { status: 409, body: { error: 'browser_expired' } };
    return { status: 200, body: { phase: 'idle' } };
  } catch {
    await transition(env, 'closing', current.phase, operation, current.sessionId, operation);
    return { status: 502, body: { error: 'browser_close_failed' } };
  }
}
