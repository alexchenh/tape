import { isAdminEmail, isValidEmail, signupAllowed } from './auth.ts';
import type { D1Database, Env } from './platform.ts';
import type { Viewer } from './tenancy.ts';
import { json } from './http.ts';
import { changed } from './audit.ts';
import { avatarPath } from './avatars.ts';

export type AdminUser = { id: string; email: string; name: string | null; firstName: string | null; lastName: string | null; avatarUrl: string | null; emailVerified: string | null; createdAt: string | null; createdAtEstimated: boolean; archivedAt: string | null; role: 'admin' | 'member'; canImpersonate: boolean };

export async function listUsers(db: D1Database, env: Env): Promise<AdminUser[]> {
  const rows = (await db.prepare(`SELECT u.id, u.email, u.name, u.first_name AS firstName, u.last_name AS lastName, u.avatar_key AS avatarKey, u."emailVerified" AS emailVerified, u.created_at AS createdAt, u.created_at_estimated AS createdAtEstimated, u.archived_at AS archivedAt,
      EXISTS(SELECT 1 FROM blocked_emails b WHERE lower(b.email) = lower(u.email)) AS blocked
    FROM users u WHERE u.email IS NOT NULL ORDER BY lower(u.email), u.id`).all<{
      id: string; email: string; name: string | null; firstName: string | null; lastName: string | null; avatarKey: string | null; emailVerified: string | null; createdAt: string | null; createdAtEstimated: number; archivedAt: string | null; blocked: number;
    }>()).results;
  return rows.map((user) => {
    const role = isAdminEmail(user.email, env) ? 'admin' : 'member';
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      firstName: user.firstName,
      lastName: user.lastName,
      avatarUrl: avatarPath(user.avatarKey),
      emailVerified: user.emailVerified,
      createdAt: user.createdAt,
      createdAtEstimated: user.createdAtEstimated === 1,
      archivedAt: user.archivedAt,
      role,
      canImpersonate: user.archivedAt === null && isValidEmail(user.email) && (role === 'admin' || (env.SIGNUPS === 'open' && user.blocked === 0))
    };
  });
}

export async function adminUsersApi(db: D1Database, env: Env) {
  return json({ users: await listUsers(db, env) }, { headers: { 'cache-control': 'no-store' } });
}

export async function impersonationTarget(db: D1Database, env: Env, userId: string): Promise<Pick<AdminUser, 'id' | 'email' | 'role'> | null> {
  const user = await db.prepare('SELECT id, email FROM users WHERE id = ? AND archived_at IS NULL').bind(userId).first<{ id: string; email: string | null }>();
  if (!user?.email || !await signupAllowed(user.email, env)) return null;
  const email = user.email.trim().toLowerCase();
  return { id: user.id, email, role: isAdminEmail(email, env) ? 'admin' : 'member' };
}

export async function recordImpersonation(db: D1Database, admin: Pick<Viewer, 'id'>, targetId: string, op: 'insert' | 'delete') {
  const column = op === 'insert' ? 'new_json' : 'old_json';
  await db.prepare(`INSERT INTO audit_log(actor, request_id, table_name, row_id, op, ${column}) VALUES (?, ?, 'impersonations', ?, ?, json_object('adminId', ?, 'targetId', ?))`)
    .bind(`user:${admin.id}`, crypto.randomUUID(), targetId, op, admin.id, targetId).run();
}

export type ArchiveResult = 'archived' | 'not_found' | 'already_archived' | 'admin';

/**
 * Archives a user: stamps archived_at, drops them from every event they track and deactivates the events nobody else tracks, so collection
 * stops for them. Price history is kept. They sign in again to come back (see the signIn event in auth.ts); their events do not return.
 * Admins cannot be archived. Safe to repeat: a second call finds the stamp and does nothing.
 */
export async function archiveUser(db: D1Database, env: Env, userId: string, now = new Date()): Promise<ArchiveResult> {
  const user = await db.prepare('SELECT email, archived_at AS archivedAt FROM users WHERE id = ?').bind(userId).first<{ email: string | null; archivedAt: string | null }>();
  if (!user) return 'not_found';
  if (isAdminEmail(user.email, env)) return 'admin';
  if (user.archivedAt) return 'already_archived';
  const events = (await db.prepare('SELECT event_id AS id FROM user_events WHERE user_id = ?').bind(userId).all<{ id: string }>()).results.map((row) => row.id);
  const stamp = now.toISOString();
  if (!changed(await db.prepare('UPDATE users SET archived_at = ? WHERE id = ? AND archived_at IS NULL').bind(stamp, userId).run())) return 'already_archived';
  await db.prepare('DELETE FROM user_events WHERE user_id = ?').bind(userId).run();
  await db.prepare('DELETE FROM event_alerts WHERE user_id = ?').bind(userId).run();
  await db.prepare('DELETE FROM notifications WHERE user_id = ?').bind(userId).run();
  if (events.length > 0) await db.prepare('UPDATE events SET active = 0, updated_at = ? WHERE active = 1 AND id IN (SELECT value FROM json_each(?)) AND NOT EXISTS (SELECT 1 FROM user_events WHERE event_id = events.id)').bind(stamp, JSON.stringify(events)).run();
  return 'archived';
}

export type RestoreResult = 'restored' | 'not_found' | 'not_archived';

/** Clears the archive stamp, so the user's session, tokens and connected apps work again. The events they tracked are not put back. */
export async function restoreUser(db: D1Database, userId: string): Promise<RestoreResult> {
  const user = await db.prepare('SELECT archived_at AS archivedAt FROM users WHERE id = ?').bind(userId).first<{ archivedAt: string | null }>();
  if (!user) return 'not_found';
  if (!user.archivedAt) return 'not_archived';
  return changed(await db.prepare('UPDATE users SET archived_at = NULL WHERE id = ? AND archived_at IS NOT NULL').bind(userId).run()) ? 'restored' : 'not_archived';
}
