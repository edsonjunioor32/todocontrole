import {
  addDays,
  budgetStatus,
  categoryWithDescendants,
  computeSplits,
  occurrencesBetween,
  parseRecurrenceRule,
  type BudgetStatus,
  type SplitShare,
} from '@todocontrole/core';
import { and, eq, inArray, isNull, like } from 'drizzle-orm';
import type { DB } from '../db/client.ts';
import { budgets, categories, recurrences, transactionSplits, transactions } from '../db/schema.ts';
import { audit, HttpError, nowIso, type Actor } from '../lib/util.ts';
import { createTransaction, getSelfPerson, insertSplits, splitsOf, type Tx } from './finance.ts';

type Conn = DB | Tx;

/** Gasto do titular (splits is_self de despesas menos estornos) num mês. */
export function selfSpendByCategory(
  db: Conn,
  ownerId: string,
  month: string,
): Map<string | null, number> {
  const self = getSelfPerson(db, ownerId);
  const rows = db
    .select({
      type: transactions.type,
      categoryId: transactions.categoryId,
      amount: transactionSplits.amountCents,
    })
    .from(transactionSplits)
    .innerJoin(transactions, eq(transactions.id, transactionSplits.transactionId))
    .where(
      and(
        eq(transactions.ownerId, ownerId),
        eq(transactionSplits.personId, self.id),
        inArray(transactions.type, ['expense', 'refund']),
        like(transactions.date, `${month}-%`),
        isNull(transactions.deletedAt),
        isNull(transactionSplits.deletedAt),
      ),
    )
    .all();
  const out = new Map<string | null, number>();
  for (const r of rows) out.set(r.categoryId, (out.get(r.categoryId) ?? 0) + r.amount);
  return out;
}

export interface BudgetStatusRow extends BudgetStatus {
  budgetId: string;
  categoryId: string;
  categoryName: string;
  month: string;
}

export function budgetsStatus(db: Conn, ownerId: string, month: string): BudgetStatusRow[] {
  const cats = db
    .select({ id: categories.id, name: categories.name, parentId: categories.parentId })
    .from(categories)
    .where(and(eq(categories.ownerId, ownerId), isNull(categories.deletedAt)))
    .all();
  const spend = selfSpendByCategory(db, ownerId, month);
  return db
    .select()
    .from(budgets)
    .where(and(eq(budgets.ownerId, ownerId), eq(budgets.month, month), isNull(budgets.deletedAt)))
    .all()
    .map((b) => {
      const ids = categoryWithDescendants(b.categoryId, cats);
      const spent = ids.reduce((a, id) => a + (spend.get(id) ?? 0), 0);
      return {
        budgetId: b.id,
        categoryId: b.categoryId,
        categoryName: cats.find((c) => c.id === b.categoryId)?.name ?? '',
        month,
        ...budgetStatus(b.limitCents, spent),
      };
    })
    .sort((a, b) => b.percent - a.percent);
}

/** Janela de geração: início do mês corrente até hoje + 31 dias. */
export const RECURRENCE_HORIZON_DAYS = 31;

/** Gera lançamentos PENDENTES (estimados) das recorrências; idempotente por recorrência+data. */
export function runRecurrences(db: DB, ownerId: string, today: string, actor: Actor) {
  const from = `${today.slice(0, 7)}-01`;
  const to = addDays(today, RECURRENCE_HORIZON_DAYS);
  const recs = db
    .select()
    .from(recurrences)
    .where(and(eq(recurrences.ownerId, ownerId), isNull(recurrences.deletedAt)))
    .all();
  let created = 0;
  for (const r of recs) {
    const rule = parseRecurrenceRule(r.rule);
    if (!rule) continue;
    const shares = JSON.parse(r.splitsJson) as SplitShare[];
    for (const date of occurrencesBetween(rule, { start: r.startDate, end: r.endDate }, from, to)) {
      const result = createTransaction(
        db,
        ownerId,
        {
          clientId: `rec:${r.id}:${date}`,
          type: r.type === 'income' ? 'income' : 'expense',
          description: r.description,
          amountCents: r.estimatedCents,
          date,
          accountId: r.accountId,
          cardId: r.cardId,
          categoryId: r.categoryId,
          status: 'pending',
          installments: 1,
          splits: shares,
          source: 'recurrence',
        },
        actor,
        (tx, res) => {
          tx.update(transactions)
            .set({ recurrenceId: r.id, estimated: true, status: 'pending' })
            .where(inArray(transactions.id, res.transactionIds))
            .run();
        },
      );
      if (!result.idempotent) created += 1;
    }
    db.update(recurrences)
      .set({ lastGenerated: to, updatedAt: nowIso() })
      .where(eq(recurrences.id, r.id))
      .run();
  }
  return { created, from, to };
}

/** Confirma o valor real de um lançamento pendente (recalcula splits na mesma proporção). */
export function confirmTransaction(
  db: DB,
  ownerId: string,
  id: string,
  input: { amountCents?: number | undefined; date?: string | undefined },
  actor: Actor,
) {
  return db.transaction((tx) => {
    const before = tx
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
    if (!before) throw new HttpError(404, 'lançamento não encontrado');
    if (before.status !== 'pending' && !before.estimated)
      throw new HttpError(409, 'lançamento já confirmado');
    if (before.cardId && !before.estimated) throw new HttpError(409, 'lançamento já confirmado');
    const amount = input.amountCents ?? before.amountCents;
    tx.update(transactions)
      .set({
        amountCents: amount,
        ...(input.date ? { date: input.date } : {}),
        status: before.cardId ? before.status : 'paid',
        estimated: false,
        updatedAt: nowIso(),
      })
      .where(eq(transactions.id, id))
      .run();
    if (amount !== before.amountCents) {
      const self = getSelfPerson(tx, ownerId);
      const shares = splitsOf(tx, [id])
        .filter((s) => s.personId !== self.id)
        .map((s) => ({
          personId: s.personId,
          percent: (Math.abs(s.amountCents) * 100) / Math.max(1, before.amountCents),
        }));
      tx.update(transactionSplits)
        .set({ deletedAt: nowIso() })
        .where(and(eq(transactionSplits.transactionId, id), isNull(transactionSplits.deletedAt)))
        .run();
      insertSplits(tx, ownerId, id, computeSplits(amount, self.id, shares));
    }
    audit(tx, ownerId, actor, 'transactions', id, 'confirm', before, { amountCents: amount });
    return id;
  });
}
