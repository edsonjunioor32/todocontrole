import { and, eq, gt, isNull } from 'drizzle-orm';
import type { MiddlewareHandler } from 'hono';
import type { DB } from '../db/client.ts';
import { sessions } from '../db/schema.ts';
import { newId, randomToken, sha256 } from '../lib/util.ts';

export type AuthVars = { ownerId: string; sessionId: string };

export function createSession(
  db: DB,
  ownerId: string,
  ttlDays: number,
  now: Date,
  userAgent: string | null,
): { token: string; expiresAt: string; id: string } {
  const token = randomToken(32);
  const id = newId();
  const expiresAt = new Date(now.getTime() + ttlDays * 86_400_000).toISOString();
  db.insert(sessions)
    .values({
      id,
      ownerId,
      tokenHash: sha256(token),
      expiresAt,
      userAgent: userAgent?.slice(0, 200) ?? null,
    })
    .run();
  return { token, expiresAt, id };
}

export function revokeSession(db: DB, ownerId: string, id: string, now: Date): boolean {
  const r = db
    .update(sessions)
    .set({ revokedAt: now.toISOString() })
    .where(and(eq(sessions.id, id), eq(sessions.ownerId, ownerId), isNull(sessions.revokedAt)))
    .run();
  return r.changes > 0;
}

/** Valida `Authorization: Bearer <token>` contra a tabela sessions (hash SHA-256). */
export function requireSession(
  db: DB,
  now: () => Date,
): MiddlewareHandler<{ Variables: AuthVars }> {
  return async (c, next) => {
    const header = c.req.header('authorization') ?? '';
    const m = /^Bearer ([A-Za-z0-9_-]{20,})$/.exec(header);
    if (!m) return c.json({ error: 'não autenticado' }, 401);
    const nowIso = now().toISOString();
    const row = db
      .select()
      .from(sessions)
      .where(
        and(
          eq(sessions.tokenHash, sha256(m[1] as string)),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, nowIso),
        ),
      )
      .get();
    if (!row) return c.json({ error: 'não autenticado' }, 401);
    db.update(sessions).set({ lastUsedAt: nowIso }).where(eq(sessions.id, row.id)).run();
    c.set('ownerId', row.ownerId);
    c.set('sessionId', row.id);
    await next();
  };
}
