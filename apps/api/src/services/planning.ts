import {
  addDays,
  budgetStatus,
  categoryWithDescendants,
  computeSplits,
  ISODateSchema,
  occurrencesBetween,
  RecurrenceInput,
  RecurrenceRuleSchema,
  type BudgetStatus,
  type RecurrenceRule,
  type SplitShare,
} from '@todocontrole/core';
import { and, eq, inArray, isNull, like } from 'drizzle-orm';
import type { DB } from '../db/client.ts';
import { budgets, categories, recurrences, transactionSplits, transactions } from '../db/schema.ts';
import { audit, HttpError, nowIso, type Actor } from '../lib/util.ts';
import {
  createTransaction,
  getSelfPerson,
  insertSplits,
  softDeleteTransactions,
  splitsOf,
  type Tx,
} from './finance.ts';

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

type RecurrenceRow = typeof recurrences.$inferSelect;
type Occurrence = typeof transactions.$inferSelect;

export function checkRecurrenceSplits(amount: number, shares: readonly SplitShare[]) {
  const basisPoints = shares.reduce(
    (sum, share) => sum + Math.round((share.percent ?? 0) * 100),
    0,
  );
  if (basisPoints > 10_000) throw new HttpError(422, 'a soma dos percentuais excede 100%');
  try {
    computeSplits(amount, '', shares);
  } catch (err) {
    if (!(err instanceof RangeError)) throw err;
    throw new HttpError(422, 'o rateio excede o valor estimado');
  }
}

export function readRecurrenceSchedule(value: string) {
  const raw = JSON.parse(value) as { generateFrom?: unknown };
  const rule = RecurrenceRuleSchema.parse(raw);
  const generateFrom = ISODateSchema.optional().parse(raw.generateFrom);
  return { rule, generateFrom };
}

function seriesOccurrences(db: Conn, r: RecurrenceRow) {
  return db
    .select()
    .from(transactions)
    .where(and(eq(transactions.ownerId, r.ownerId), eq(transactions.recurrenceId, r.id)))
    .all();
}

function scheduledDate(occurrence: Occurrence) {
  const prefix = `rec:${occurrence.recurrenceId}:`;
  return occurrence.sourceRef?.startsWith(prefix)
    ? occurrence.sourceRef.slice(prefix.length)
    : null;
}

function recurrencePeriod(freq: RecurrenceRule['freq'], date: string): string {
  if (freq === 'yearly') return date.slice(0, 4);
  if (freq === 'monthly') return date.slice(0, 7);
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -weekday);
}

function isPendingEstimate(row: Occurrence): boolean {
  return row.deletedAt === null && row.estimated && row.status === 'pending';
}

function generateRecurrence(db: Conn, r: RecurrenceRow, from: string, to: string, actor: Actor) {
  const { rule, generateFrom } = readRecurrenceSchedule(r.rule);
  const shares = RecurrenceInput.shape.splits.parse(JSON.parse(r.splitsJson));
  checkRecurrenceSplits(r.estimatedCents, shares);
  const dates = occurrencesBetween(
    rule,
    { start: r.startDate, end: r.endDate },
    generateFrom && generateFrom > from ? generateFrom : from,
    to,
  );
  const occupied = new Set(
    seriesOccurrences(db, r)
      .map(scheduledDate)
      .filter((date): date is string => date !== null)
      .map((date) => recurrencePeriod(rule.freq, date)),
  );
  let created = 0;
  for (const date of dates) {
    if (occupied.has(recurrencePeriod(rule.freq, date))) continue;
    const result = createTransaction(
      db,
      r.ownerId,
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
  return created;
}

/** Gera a janela de cada série numa transação independente. */
export function runRecurrences(db: DB, ownerId: string, today: string, actor: Actor) {
  const from = `${today.slice(0, 7)}-01`;
  const to = addDays(today, RECURRENCE_HORIZON_DAYS);
  const active = and(eq(recurrences.ownerId, ownerId), isNull(recurrences.deletedAt));
  const series = db.select({ id: recurrences.id }).from(recurrences).where(active).all();
  const failures: { recurrenceId: string; error: string }[] = [];
  let created = 0;
  for (const { id } of series) {
    try {
      created += db.transaction(
        (tx) => {
          const r = tx
            .select()
            .from(recurrences)
            .where(and(active, eq(recurrences.id, id)))
            .get();
          return r ? generateRecurrence(tx, r, from, to, actor) : 0;
        },
        { behavior: 'immediate' },
      );
    } catch (err) {
      failures.push({ recurrenceId: id, error: err instanceof Error ? err.name : 'unknown' });
    }
  }
  return { created, from, to, failures };
}

export function reconcileRecurrenceSchedule(db: Tx, r: RecurrenceRow, today: string, actor: Actor) {
  const { rule } = readRecurrenceSchedule(r.rule);
  const bounds = { start: r.startDate, end: r.endDate };
  const obsolete = seriesOccurrences(db, r)
    .filter((row) => {
      if (!isPendingEstimate(row) || row.date < today) return false;
      const date = scheduledDate(row) ?? row.date;
      return occurrencesBetween(rule, bounds, date, date).length === 0;
    })
    .map((row) => row.id);
  if (obsolete.length > 0) {
    softDeleteTransactions(db, r.ownerId, obsolete, actor);
    // Só previsões descartadas pela edição liberam a referência para uma futura mudança de regra.
    db.update(transactions)
      .set({ sourceRef: null })
      .where(inArray(transactions.id, obsolete))
      .run();
  }
  generateRecurrence(db, r, today, addDays(today, RECURRENCE_HORIZON_DAYS), actor);
}

export function endRecurrence(
  db: Tx,
  r: RecurrenceRow,
  selection: { today: string } | { occurrenceId: string; scope: 'this' | 'following' },
  actor: Actor,
): number {
  const rows = seriesOccurrences(db, r);
  let cutoff: string;
  if ('occurrenceId' in selection) {
    const selected = rows.find((row) => row.id === selection.occurrenceId && !row.deletedAt);
    if (!selected) throw new HttpError(404, 'ocorrência não encontrada');
    if (selection.scope === 'this') {
      softDeleteTransactions(db, r.ownerId, [selected.id], actor);
      return 1;
    }
    cutoff = scheduledDate(selected) ?? selected.date;
  } else {
    cutoff = selection.today;
  }
  const archive = 'today' in selection || cutoff <= r.startDate;
  const endDate = r.endDate && r.endDate < cutoff ? r.endDate : addDays(cutoff, -1);
  const ids = rows
    .filter((row) => {
      const date = 'today' in selection ? row.date : (scheduledDate(row) ?? row.date);
      return isPendingEstimate(row) && date >= cutoff;
    })
    .map((row) => row.id);
  softDeleteTransactions(db, r.ownerId, ids, actor);
  const timestamp = nowIso();
  const fields = archive ? { deletedAt: timestamp } : { endDate };
  db.update(recurrences)
    .set({ ...fields, updatedAt: timestamp })
    .where(eq(recurrences.id, r.id))
    .run();
  audit(db, r.ownerId, actor, 'recurrences', r.id, archive ? 'delete' : 'update', r, {
    ...fields,
    cutoff,
  });
  return ids.length;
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
