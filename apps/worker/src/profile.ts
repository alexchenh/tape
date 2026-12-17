import type { D1Database } from './platform.ts';
import { changed } from './audit.ts';
import { avatarPath } from './avatars.ts';

export const NAME_MAX = 60;

export type Profile = { firstName: string; lastName: string | null };

/** A first name is required, a last name is optional. Both are trimmed, single-line and at most `NAME_MAX` characters. */
export function parseProfile(body: unknown): { ok: true; profile: Profile } | { ok: false } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false };
  const value = body as Record<string, unknown>;
  if (Object.keys(value).some((key) => key !== 'firstName' && key !== 'lastName')) return { ok: false };
  const clean = (input: unknown) => typeof input === 'string' ? input.replace(/\s+/g, ' ').trim() : input === undefined || input === null ? '' : null;
  const first = clean(value.firstName);
  const last = clean(value.lastName);
  if (first === null || last === null || first.length === 0 || first.length > NAME_MAX || last.length > NAME_MAX || /\p{C}/u.test(first + last)) return { ok: false };
  return { ok: true, profile: { firstName: first, lastName: last || null } };
}

/** What `/api/me` says about the viewer's name. `needsName` is true only for a new sign-up that has not given a first name yet. */
export async function nameState(db: D1Database, userId: string) {
  const row = await db.prepare('SELECT first_name AS firstName, last_name AS lastName, name_required AS required, avatar_key AS avatarKey, public_profile AS shown FROM users WHERE id = ?').bind(userId).first<{ firstName: string | null; lastName: string | null; required: number; avatarKey: string | null; shown: number | null }>();
  return { firstName: row?.firstName ?? null, lastName: row?.lastName ?? null, avatarUrl: avatarPath(row?.avatarKey ?? null), needsName: row !== null && row.firstName === null && row.required === 1, profileChoice: row?.shown === 0 ? 'hidden' as const : 'shown' as const };
}

export async function saveProfile(db: D1Database, userId: string, { firstName, lastName }: Profile) {
  const result = await db.prepare('UPDATE users SET first_name = ?, last_name = ?, name = ?, name_required = 0 WHERE id = ?').bind(firstName, lastName, lastName ? firstName + ' ' + lastName : firstName, userId).run();
  return changed(result);
}

/** Whether other people see this person's name and photo on events. Shown is the default (NULL); 0 hides them. */
export async function setVisibility(db: D1Database, userId: string, shown: boolean) {
  const result = await db.prepare('UPDATE users SET public_profile = ? WHERE id = ?').bind(shown ? 1 : 0, userId).run();
  return changed(result);
}
