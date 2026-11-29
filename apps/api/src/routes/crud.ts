import { and, eq, isNull } from 'drizzle-orm';
import type { SQLiteTableWithColumns } from 'drizzle-orm/sqlite-core';
import { Hono } from 'hono';
import type { z } from 'zod';
import type { DB } from '../db/client.ts';
import type { AuthVars } from '../auth/sessions.ts';
import { audit, HttpError, newId, nowIso } from '../lib/util.ts';
import { parseBody } from './validate.ts';

/* eslint-disable @typescript-eslint/no-explicit-any -- tabela genérica do Drizzle */
type AnyTable = SQLiteTableWithColumns<any>;
/* eslint-enable @typescript-eslint/no-explicit-any */

export interface CrudOptions<S extends z.ZodType<Record<string, unknown>>> {
  name: string;
  table: AnyTable;
  create: S;
  beforeDelete?: (row: Record<string, unknown>) => void;
  beforeWrite?: (data: Record<string, unknown>, ownerId: string) => void;
}

/** CRUD padrão: escopo por owner_id, exclusão lógica e auditoria. */
export function crudRoutes<S extends z.ZodType<Record<string, unknown>>>(
  db: DB,
  opts: CrudOptions<S>,
) {
  const app = new Hono<{ Variables: AuthVars }>();
  const t = opts.table;
  const find = (ownerId: string, id: string) =>
    db
      .select()
      .from(t)
      .where(and(eq(t.id, id), eq(t.ownerId, ownerId), isNull(t.deletedAt)))
      .get() as Record<string, unknown> | undefined;

  app.get('/', (c) => {
    const rows = db
      .select()
      .from(t)
      .where(and(eq(t.ownerId, c.get('ownerId')), isNull(t.deletedAt)))
      .all();
    return c.json({ data: rows });
  });

  app.get('/:id', (c) => {
    const row = find(c.get('ownerId'), c.req.param('id'));
    if (!row) throw new HttpError(404, `${opts.name} não encontrado`);
    return c.json({ data: row });
  });

  app.post('/', async (c) => {
    const ownerId = c.get('ownerId');
    const data = await parseBody(c, opts.create);
    opts.beforeWrite?.(data, ownerId);
    const id = newId();
    db.insert(t)
      .values({ ...data, id, ownerId })
      .run();
    const row = find(ownerId, id);
    audit(db, ownerId, 'web', opts.name, id, 'create', undefined, row);
    return c.json({ data: row }, 201);
  });

  app.patch('/:id', async (c) => {
    const ownerId = c.get('ownerId');
    const id = c.req.param('id');
    const before = find(ownerId, id);
    if (!before) throw new HttpError(404, `${opts.name} não encontrado`);
    const partial = (
      opts.create as unknown as { partial: () => z.ZodType<Record<string, unknown>> }
    ).partial;
    const schema = typeof partial === 'function' ? partial.call(opts.create) : opts.create;
    const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const parsed = schema.safeParse(raw);
    if (!parsed.success) throw new HttpError(422, 'dados inválidos');
    // remove defaults aplicados em campos não enviados
    const data = Object.fromEntries(Object.entries(parsed.data).filter(([k]) => raw && k in raw));
    opts.beforeWrite?.(data, ownerId);
    db.update(t)
      .set({ ...data, updatedAt: nowIso() })
      .where(eq(t.id, id))
      .run();
    const after = find(ownerId, id);
    audit(db, ownerId, 'web', opts.name, id, 'update', before, after);
    return c.json({ data: after });
  });

  app.delete('/:id', (c) => {
    const ownerId = c.get('ownerId');
    const id = c.req.param('id');
    const before = find(ownerId, id);
    if (!before) throw new HttpError(404, `${opts.name} não encontrado`);
    opts.beforeDelete?.(before);
    db.update(t).set({ deletedAt: nowIso() }).where(eq(t.id, id)).run();
    audit(db, ownerId, 'web', opts.name, id, 'delete', before, undefined);
    return c.body(null, 204);
  });

  return app;
}
