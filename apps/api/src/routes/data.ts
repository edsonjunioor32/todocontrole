import {
  ISODateSchema,
  LegacyStateSchema,
  PositiveCents,
  toSaoPauloDate,
} from '@todocontrole/core';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AuthVars } from '../auth/sessions.ts';
import type { DB } from '../db/client.ts';
import {
  deleteAllTransactions,
  exportAll,
  exportTransactionsCSV,
  importBackup,
  importLegacy,
  importStatement,
} from '../services/data.ts';
import { confirmTransaction } from '../services/planning.ts';
import { splitsOf } from '../services/finance.ts';
import { transactions } from '../db/schema.ts';
import { eq } from 'drizzle-orm';
import { HttpError } from '../lib/util.ts';
import { parseBody } from './validate.ts';

type App = Hono<{ Variables: AuthVars }>;

export const REPLACE_CONFIRMATION = 'SUBSTITUIR TUDO';
export const DELETE_ALL_CONFIRMATION = 'EXCLUIR TUDO';
const MAX_TEXT = 5 * 1024 * 1024;

export function exportRoutes(db: DB, now: () => Date): App {
  const app: App = new Hono();
  app.get('/', (c) => {
    c.header('content-disposition', 'attachment; filename="todocontrole-backup.json"');
    return c.json(exportAll(db, c.get('ownerId'), now()));
  });
  app.get('/transactions.csv', (c) => {
    c.header('content-type', 'text/csv; charset=utf-8');
    c.header('content-disposition', 'attachment; filename="lancamentos.csv"');
    return c.body(`${String.fromCharCode(0xfeff)}${exportTransactionsCSV(db, c.get('ownerId'))}`);
  });
  return app;
}

const BackupBody = z
  .object({
    mode: z.enum(['merge', 'replace']).default('merge'),
    confirm: z.string().optional(),
    backup: z.object({
      app: z.literal('todocontrole'),
      version: z.number().int(),
      data: z.record(z.string(), z.unknown()),
    }),
  })
  .refine((b) => b.mode !== 'replace' || b.confirm === REPLACE_CONFIRMATION, {
    message: `modo replace exige confirm: "${REPLACE_CONFIRMATION}"`,
    path: ['confirm'],
  });

const StatementBody = z
  .object({
    content: z.string().min(1).max(MAX_TEXT),
    format: z.enum(['ofx', 'csv', 'ourocard']).optional(),
    accountId: z.string().min(1).optional().nullable(),
    cardId: z.string().min(1).optional().nullable(),
    categoryId: z.string().min(1).optional().nullable(),
    invertSign: z.boolean().optional(),
    invoiceReferenceMonth: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'mês inválido (YYYY-MM)')
      .optional()
      .nullable(),
    acceptTotalMismatch: z.boolean().optional(),
    dryRun: z.boolean().default(true),
  })
  .refine((b) => Boolean(b.accountId) !== Boolean(b.cardId), {
    message: 'informe accountId ou cardId (apenas um)',
  })
  .refine((b) => b.format !== 'ourocard' || Boolean(b.cardId), {
    message: 'fatura Ourocard exige cartão como destino',
  });

const LegacyBody = z.object({ state: LegacyStateSchema, dryRun: z.boolean().default(true) });

export function importRoutes(db: DB, now: () => Date = () => new Date()): App {
  const app: App = new Hono();
  app.post('/backup', async (c) => {
    const b = await parseBody(c, BackupBody);
    return c.json({ data: importBackup(db, c.get('ownerId'), b.backup, b.mode) });
  });
  app.post('/statement', async (c) => {
    const b = await parseBody(c, StatementBody);
    return c.json({
      data: importStatement(db, c.get('ownerId'), { ...b, today: toSaoPauloDate(now()) }),
    });
  });
  app.post('/legacy', async (c) => {
    const b = await parseBody(c, LegacyBody);
    return c.json({ data: importLegacy(db, c.get('ownerId'), b.state, b.dryRun) });
  });
  return app;
}

const Confirm = z.object({ amountCents: PositiveCents.optional(), date: ISODateSchema.optional() });
const DeleteAll = z.object({ confirm: z.string() });

/** Rotas extras de lançamentos (montadas antes de /transactions/:id). */
export function transactionExtraRoutes(db: DB): App {
  const app: App = new Hono();
  app.post('/delete-all', async (c) => {
    const b = await parseBody(c, DeleteAll);
    if (b.confirm !== DELETE_ALL_CONFIRMATION)
      throw new HttpError(422, `confirme com confirm: "${DELETE_ALL_CONFIRMATION}"`);
    return c.json({ data: deleteAllTransactions(db, c.get('ownerId')) });
  });
  app.post('/:id/confirm', async (c) => {
    const ownerId = c.get('ownerId');
    const b = await parseBody(c, Confirm);
    const id = confirmTransaction(db, ownerId, c.req.param('id'), b, 'web');
    const row = db.select().from(transactions).where(eq(transactions.id, id)).get();
    return c.json({ data: { ...row, splits: splitsOf(db, [id]) } });
  });
  return app;
}
