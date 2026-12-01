import {
  applyReceivablePayment,
  billingSummary,
  computeSplits,
  ISODateSchema,
  PositiveCents,
  SplitShareSchema,
  toSaoPauloDate,
  TransactionInput,
} from '@todocontrole/core';
import { and, desc, eq, gte, isNull, like, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AuthVars } from '../auth/sessions.ts';
import type { DB } from '../db/client.ts';
import {
  accounts,
  invoices,
  people,
  receivablePayments,
  receivables,
  transactions,
} from '../db/schema.ts';
import { audit, HttpError, nowIso } from '../lib/util.ts';
import {
  closeInvoice,
  createTransaction,
  getCard,
  getSelfPerson,
  insertSplits,
  invoiceSummary,
  recomputeCarry,
  resolvePaymentId,
  softDeleteTransactions,
  splitsOf,
  syncInvoiceReceivables,
} from '../services/finance.ts';
import { parseBody } from './validate.ts';

type App = Hono<{ Variables: AuthVars }>;

export function transactionRoutes(db: DB, now: () => Date = () => new Date()): App {
  const app: App = new Hono();
  const find = (ownerId: string, id: string) => {
    const row = db
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.id, id),
          eq(transactions.ownerId, ownerId),
          isNull(transactions.deletedAt),
        ),
      )
      .get();
    if (!row) throw new HttpError(404, 'lançamento não encontrado');
    return row;
  };

  app.get('/', (c) => {
    const month = c.req.query('month');
    const cardId = c.req.query('cardId');
    if (month && !/^\d{4}-\d{2}$/.test(month)) throw new HttpError(422, 'month deve ser YYYY-MM');
    const conds = [eq(transactions.ownerId, c.get('ownerId')), isNull(transactions.deletedAt)];
    if (month) conds.push(like(transactions.date, `${month}-%`));
    if (cardId) conds.push(eq(transactions.cardId, cardId));
    const rows = db
      .select()
      .from(transactions)
      .where(and(...conds))
      .orderBy(desc(transactions.date))
      .limit(1000)
      .all();
    const splits = splitsOf(
      db,
      rows.map((r) => r.id),
    );
    return c.json({
      data: rows.map((r) => ({ ...r, splits: splits.filter((s) => s.transactionId === r.id) })),
    });
  });

  app.get('/:id', (c) => {
    const row = find(c.get('ownerId'), c.req.param('id'));
    return c.json({ data: { ...row, splits: splitsOf(db, [row.id]) } });
  });

  app.post('/', async (c) => {
    const input = await parseBody(c, TransactionInput);
    const ownerId = c.get('ownerId');
    if (input.accountId) {
      const acc = db
        .select({ id: accounts.id })
        .from(accounts)
        .where(
          and(
            eq(accounts.id, input.accountId),
            eq(accounts.ownerId, ownerId),
            isNull(accounts.deletedAt),
          ),
        )
        .get();
      if (!acc) throw new HttpError(404, 'conta não encontrada');
    }
    // Origem é definida pelo canal, não pelo cliente.
    const r = createTransaction(db, ownerId, { ...input, source: 'app' }, 'web');
    return c.json({ data: r }, r.idempotent ? 200 : 201);
  });

  const Patch = z
    .object({
      description: z.string().trim().min(1).max(200),
      categoryId: z.string().nullable(),
      status: z.enum(['paid', 'pending']),
      note: z.string().max(1000).nullable(),
      date: ISODateSchema,
      invoiceId: z.string(),
      amountCents: PositiveCents,
      splits: z.array(SplitShareSchema).max(20),
    })
    .partial();

  const PatchBody = Patch.extend({ confirmClosedInvoices: z.boolean().optional() });
  const Scope = z.enum(['this', 'following', 'all']);

  /**
   * scope (query): this | following | all. Campos de alocação (splits e
   * categoria) propagam às parcelas irmãs; os demais campos valem só para a
   * parcela atual. Faturas não abertas exigem confirmClosedInvoices.
   */
  app.patch('/:id', async (c) => {
    const ownerId = c.get('ownerId');
    const before = find(ownerId, c.req.param('id'));
    const scopeParsed = Scope.safeParse(c.req.query('scope') ?? 'this');
    if (!scopeParsed.success) throw new HttpError(422, 'scope inválido');
    const scope = scopeParsed.data;
    const { confirmClosedInvoices, ...p } = await parseBody(c, PatchBody);
    if (p.invoiceId) {
      const inv = db
        .select()
        .from(invoices)
        .where(
          and(
            eq(invoices.id, p.invoiceId),
            eq(invoices.ownerId, ownerId),
            isNull(invoices.deletedAt),
          ),
        )
        .get();
      if (!inv || inv.cardId !== before.cardId)
        throw new HttpError(422, 'fatura inválida para este cartão');
    }
    const propagates = p.splits !== undefined || p.categoryId !== undefined;
    let siblings: (typeof transactions.$inferSelect)[] = [];
    if (before.installmentGroupId && scope !== 'this' && propagates) {
      siblings = db
        .select()
        .from(transactions)
        .where(
          and(
            eq(transactions.ownerId, ownerId),
            eq(transactions.installmentGroupId, before.installmentGroupId),
            isNull(transactions.deletedAt),
            ...(scope === 'following'
              ? [gte(transactions.installmentNumber, before.installmentNumber ?? 1)]
              : []),
          ),
        )
        .all()
        .filter((t) => t.id !== before.id);
    }

    const today = toSaoPauloDate(now());
    const affectedInvoiceIds = [
      ...new Set(
        [before.invoiceId, p.invoiceId, ...siblings.map((s) => s.invoiceId)].filter(
          (id): id is string => Boolean(id),
        ),
      ),
    ];
    const closedInvoiceIds = affectedInvoiceIds.filter((id) => {
      const s = invoiceSummary(db, ownerId, id, today);
      return s.invoice.status !== 'open' || s.status !== 'open';
    });
    if (closedInvoiceIds.length > 0 && !confirmClosedInvoices) {
      return c.json({ error: 'invoice_closed', invoiceIds: closedInvoiceIds }, 409);
    }

    db.transaction((tx) => {
      const { splits, ...fields } = p;
      tx.update(transactions)
        .set({ ...fields, updatedAt: nowIso() })
        .where(eq(transactions.id, before.id))
        .run();
      const self = getSelfPerson(tx, ownerId);
      const rewriteSplits = (
        row: typeof transactions.$inferSelect,
        amount: number,
        explicit: typeof splits,
      ) => {
        // Percentual herdado sobre o valor absoluto: estorno legado pode estar negativo.
        const base = Math.max(1, Math.abs(row.amountCents));
        const shares =
          explicit ??
          splitsOf(tx, [row.id])
            .filter((s) => s.personId !== self.id)
            .map((s) => ({
              personId: s.personId,
              percent: Math.min(100, (Math.abs(s.amountCents) * 100) / base),
            }));
        const sign = row.type === 'refund' ? -1 : 1;
        const next = computeSplits(sign * Math.abs(amount), self.id, shares);
        tx.run(
          sql`UPDATE transaction_splits SET deleted_at = ${nowIso()} WHERE transaction_id = ${row.id} AND deleted_at IS NULL`,
        );
        insertSplits(tx, ownerId, row.id, next);
      };
      if (splits !== undefined || p.amountCents !== undefined) {
        rewriteSplits(before, p.amountCents ?? before.amountCents, splits);
      }
      audit(tx, ownerId, 'web', 'transactions', before.id, 'update', before, { ...p, scope });
      for (const sib of siblings) {
        const sibFields = p.categoryId !== undefined ? { categoryId: p.categoryId } : {};
        tx.update(transactions)
          .set({ ...sibFields, updatedAt: nowIso() })
          .where(eq(transactions.id, sib.id))
          .run();
        // Cada parcela recalcula sobre o seu próprio valor.
        if (splits !== undefined) rewriteSplits(sib, sib.amountCents, splits);
        audit(tx, ownerId, 'web', 'transactions', sib.id, 'update', sib, {
          ...sibFields,
          ...(splits !== undefined ? { splits } : {}),
          scope,
          origin: before.id,
        });
      }
      for (const invoiceId of closedInvoiceIds) syncInvoiceReceivables(tx, ownerId, invoiceId);
    });
    const after = find(ownerId, before.id);
    return c.json({ data: { ...after, splits: splitsOf(db, [after.id]) } });
  });

  /** scope: this | following | all (para grupos de parcelamento). */
  app.delete('/:id', (c) => {
    const ownerId = c.get('ownerId');
    const row = find(ownerId, c.req.param('id'));
    const scope = c.req.query('scope') ?? 'this';
    if (!['this', 'following', 'all'].includes(scope)) throw new HttpError(422, 'scope inválido');
    let ids = [row.id];
    if (row.installmentGroupId && scope !== 'this') {
      const group = db
        .select({ id: transactions.id, n: transactions.installmentNumber })
        .from(transactions)
        .where(
          and(
            eq(transactions.installmentGroupId, row.installmentGroupId),
            isNull(transactions.deletedAt),
            ...(scope === 'following'
              ? [gte(transactions.installmentNumber, row.installmentNumber ?? 1)]
              : []),
          ),
        )
        .all();
      ids = group.map((g) => g.id);
    }
    db.transaction((tx) => softDeleteTransactions(tx, ownerId, ids, 'web', toSaoPauloDate(now())));
    return c.json({ data: { deleted: ids.length } });
  });

  return app;
}

export function invoiceRoutes(db: DB, now: () => Date): App {
  const app: App = new Hono();
  const today = () => toSaoPauloDate(now());

  app.get('/', (c) => {
    const ownerId = c.get('ownerId');
    const cardId = c.req.query('cardId');
    const rows = db
      .select()
      .from(invoices)
      .where(
        and(
          eq(invoices.ownerId, ownerId),
          isNull(invoices.deletedAt),
          ...(cardId ? [eq(invoices.cardId, cardId)] : []),
        ),
      )
      .orderBy(desc(invoices.dueDate))
      .all();
    return c.json({
      data: rows.map((r) => {
        const { items: _items, ...s } = invoiceSummary(db, ownerId, r.id, today());
        return s;
      }),
    });
  });

  app.get('/:id', (c) =>
    c.json({ data: invoiceSummary(db, c.get('ownerId'), c.req.param('id'), today()) }),
  );

  const Adjust = z
    .object({ closingDate: ISODateSchema, dueDate: ISODateSchema })
    .partial()
    .refine((v) => v.closingDate || v.dueDate, 'informe closingDate ou dueDate');

  app.patch('/:id', async (c) => {
    const ownerId = c.get('ownerId');
    const before = invoiceSummary(db, ownerId, c.req.param('id'), today()).invoice;
    const p = await parseBody(c, Adjust);
    const closing = p.closingDate ?? before.closingDate;
    const due = p.dueDate ?? before.dueDate;
    if (due < closing) throw new HttpError(422, 'vencimento antes do fechamento');
    db.update(invoices)
      .set({ closingDate: closing, dueDate: due, manualOverride: true, updatedAt: nowIso() })
      .where(eq(invoices.id, before.id))
      .run();
    audit(db, ownerId, 'web', 'invoices', before.id, 'adjust', before, p);
    return c.json({ data: invoiceSummary(db, ownerId, before.id, today()) });
  });

  app.post('/:id/close', (c) => {
    const r = closeInvoice(db, c.get('ownerId'), c.req.param('id'), today(), 'web');
    return c.json({ data: r });
  });

  const Pay = z.object({
    amountCents: PositiveCents,
    accountId: z.string().min(1),
    date: ISODateSchema.optional(),
  });

  /** Pagamento de fatura é transferência (conta → cartão), não despesa. */
  app.post('/:id/payments', async (c) => {
    const ownerId = c.get('ownerId');
    const invoiceId = c.req.param('id');
    const p = await parseBody(c, Pay);
    const key = c.req.header('Idempotency-Key');
    const date = today();
    const data = db.transaction(
      (tx) => {
        const s = invoiceSummary(tx, ownerId, invoiceId, date);
        const { id, replay } = resolvePaymentId(tx, transactions, ownerId, invoiceId, key, {
          amountCents: p.amountCents,
          accountId: p.accountId,
          date: p.date,
        });
        if (replay) return s;
        assertPaymentAccount(tx, ownerId, p.accountId);
        if (p.amountCents > s.payableCents) {
          throw new HttpError(422, 'pagamento maior que o saldo devido da fatura');
        }
        const card = getCard(tx, ownerId, s.invoice.cardId);
        tx.insert(transactions)
          .values({
            id,
            ownerId,
            type: 'invoice_payment',
            description: `Pagamento fatura ${card.name} ${s.invoice.referenceMonth}`,
            amountCents: p.amountCents,
            date: p.date ?? date,
            accountId: p.accountId,
            cardId: card.id,
            invoiceId: s.invoice.id,
            status: 'paid',
            source: 'app',
          })
          .run();
        recomputeCarry(tx, ownerId, s.invoice.id, date);
        audit(tx, ownerId, 'web', 'invoices', s.invoice.id, 'payment', undefined, {
          amountCents: p.amountCents,
        });
        return invoiceSummary(tx, ownerId, invoiceId, date);
      },
      { behavior: 'immediate' },
    );
    return c.json({ data }, 201);
  });

  app.get('/:id/billing/:personId', (c) => {
    const ownerId = c.get('ownerId');
    const s = invoiceSummary(db, ownerId, c.req.param('id'), today());
    const person = db
      .select()
      .from(people)
      .where(and(eq(people.id, c.req.param('personId')), eq(people.ownerId, ownerId)))
      .get();
    if (!person) throw new HttpError(404, 'pessoa não encontrada');
    const self = getSelfPerson(db, ownerId);
    const splits = splitsOf(
      db,
      s.items.map((i) => i.id),
    ).filter((x) => x.personId === person.id);
    const items = splits.map((sp) => ({
      description: s.items.find((i) => i.id === sp.transactionId)?.description ?? '',
      amountCents: sp.amountCents,
    }));
    const text = billingSummary({
      personName: person.name,
      invoiceLabel: s.invoice.referenceMonth,
      items,
      pixKey: self.pixKey,
    });
    return c.json({ data: { text } });
  });

  return app;
}

export function receivableRoutes(db: DB): App {
  const app: App = new Hono();

  app.get('/', (c) => {
    const ownerId = c.get('ownerId');
    const personId = c.req.query('personId');
    const rows = db
      .select()
      .from(receivables)
      .where(
        and(
          eq(receivables.ownerId, ownerId),
          isNull(receivables.deletedAt),
          ...(personId ? [eq(receivables.personId, personId)] : []),
        ),
      )
      .all();
    return c.json({ data: rows });
  });

  const Payment = z.object({
    amountCents: PositiveCents,
    date: ISODateSchema,
    accountId: z.string().min(1).optional(),
  });

  /** Recebimento é reembolso, não receita. */
  app.post('/:id/payments', async (c) => {
    const ownerId = c.get('ownerId');
    const receivableId = c.req.param('id');
    const p = await parseBody(c, Payment);
    const key = c.req.header('Idempotency-Key');
    const data = db.transaction(
      (tx) => {
        const r = tx
          .select()
          .from(receivables)
          .where(
            and(
              eq(receivables.id, receivableId),
              eq(receivables.ownerId, ownerId),
              isNull(receivables.deletedAt),
            ),
          )
          .get();
        if (!r) throw new HttpError(404, 'recebível não encontrado');
        const { id, replay } = resolvePaymentId(tx, receivablePayments, ownerId, r.id, key, {
          amountCents: p.amountCents,
          date: p.date,
          accountId: p.accountId,
        });
        if (replay) return r;
        if (p.accountId !== undefined) assertPaymentAccount(tx, ownerId, p.accountId);
        let next;
        try {
          next = applyReceivablePayment(r, p.amountCents);
        } catch (err) {
          if (!(err instanceof RangeError)) throw err;
          throw new HttpError(422, err.message);
        }
        tx.insert(receivablePayments)
          .values({
            id,
            ownerId,
            receivableId: r.id,
            amountCents: p.amountCents,
            date: p.date,
            accountId: p.accountId ?? null,
          })
          .run();
        const updated = tx
          .update(receivables)
          .set({ ...next, updatedAt: nowIso() })
          .where(eq(receivables.id, r.id))
          .returning()
          .get();
        audit(tx, ownerId, 'web', 'receivables', r.id, 'payment', r, next);
        return updated;
      },
      { behavior: 'immediate' },
    );
    return c.json({ data }, 201);
  });

  return app;
}

function assertPaymentAccount(db: Pick<DB, 'select'>, ownerId: string, accountId: string): void {
  const account = db
    .select({ id: accounts.id })
    .from(accounts)
    .where(
      and(eq(accounts.id, accountId), eq(accounts.ownerId, ownerId), isNull(accounts.deletedAt)),
    )
    .get();
  if (!account) throw new HttpError(404, 'conta não encontrada');
}
