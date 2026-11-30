import {
  computeSplits,
  invoiceBalance,
  invoiceForReference,
  invoiceStatus,
  planInstallments,
  receivableStatus,
  receivablesByInvoice,
  shiftInvoice,
  type InvoiceWindow,
  type Split,
  type SplitShare,
  type TransactionInputT,
} from '@todocontrole/core';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { DB } from '../db/client.ts';
import {
  cards,
  installmentGroups,
  invoices,
  people,
  receivables,
  transactionSplits,
  transactions,
} from '../db/schema.ts';
import { audit, HttpError, newId, nowIso, type Actor } from '../lib/util.ts';

export type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];
type Conn = DB | Tx;

export function getSelfPerson(db: Conn, ownerId: string): typeof people.$inferSelect {
  const self = db
    .select()
    .from(people)
    .where(and(eq(people.ownerId, ownerId), eq(people.isSelf, true), isNull(people.deletedAt)))
    .get();
  if (self) return self;
  const row = { id: newId(), ownerId, name: 'Eu', isSelf: true };
  db.insert(people).values(row).run();
  return db.select().from(people).where(eq(people.id, row.id)).get() as typeof people.$inferSelect;
}

export function getCard(db: Conn, ownerId: string, cardId: string) {
  const card = db
    .select()
    .from(cards)
    .where(and(eq(cards.id, cardId), eq(cards.ownerId, ownerId), isNull(cards.deletedAt)))
    .get();
  if (!card) throw new HttpError(404, 'cartão não encontrado');
  return card;
}

export function ensureInvoice(
  db: Conn,
  ownerId: string,
  cardId: string,
  window: InvoiceWindow,
): typeof invoices.$inferSelect {
  const existing = db
    .select()
    .from(invoices)
    .where(
      and(
        eq(invoices.cardId, cardId),
        eq(invoices.referenceMonth, window.referenceMonth),
        isNull(invoices.deletedAt),
      ),
    )
    .get();
  if (existing) return existing;
  const row = { id: newId(), ownerId, cardId, ...window, status: 'open' };
  db.insert(invoices).values(row).run();
  return db
    .select()
    .from(invoices)
    .where(eq(invoices.id, row.id))
    .get() as typeof invoices.$inferSelect;
}

function assertPeople(db: Conn, ownerId: string, shares: readonly SplitShare[]): void {
  const ids = [...new Set(shares.map((s) => s.personId))];
  if (ids.length === 0) return;
  const found = db
    .select({ id: people.id })
    .from(people)
    .where(and(eq(people.ownerId, ownerId), inArray(people.id, ids), isNull(people.deletedAt)))
    .all();
  if (found.length !== ids.length) throw new HttpError(422, 'pessoa do split não encontrada');
}

export interface CreatedTransactions {
  transactionIds: string[];
  installmentGroupId: string | null;
  idempotent: boolean;
}

/** Cria lançamento(s) com splits, fatura e parcelamento calculados no core. */
export function createTransaction(
  db: Conn,
  ownerId: string,
  input: TransactionInputT,
  actor: Actor,
  onCommit?: (tx: Tx, result: CreatedTransactions) => void,
): CreatedTransactions {
  return db.transaction((tx) => {
    if (input.clientId) {
      const dup = tx
        .select({ id: transactions.id, groupId: transactions.installmentGroupId })
        .from(transactions)
        .where(and(eq(transactions.ownerId, ownerId), eq(transactions.sourceRef, input.clientId)))
        .all();
      if (dup.length > 0) {
        return {
          transactionIds: dup.map((d) => d.id),
          installmentGroupId: dup[0]?.groupId ?? null,
          idempotent: true,
        };
      }
    }
    const self = getSelfPerson(tx, ownerId);
    assertPeople(tx, ownerId, input.splits);
    const card = input.cardId ? getCard(tx, ownerId, input.cardId) : null;
    if (input.installments > 1 && !card) throw new HttpError(422, 'parcelamento exige cartão');
    if (input.invoiceReferenceMonth && !card)
      throw new HttpError(422, 'mês de referência exige cartão');

    const plan = planInstallments({
      totalCents: input.amountCents,
      count: input.installments,
      firstDate: input.date,
      ...(card ? { card: { closingDay: card.closingDay, dueDay: card.dueDay } } : {}),
    });
    let groupId: string | null = null;
    if (plan.length > 1) {
      groupId = newId();
      tx.insert(installmentGroups)
        .values({
          id: groupId,
          ownerId,
          description: input.description,
          totalCents: input.amountCents,
          count: plan.length,
          firstDate: input.date,
          cardId: card?.id ?? null,
        })
        .run();
    }

    const sign = input.type === 'refund' ? -1 : 1;
    const forcedInvoice =
      card && input.invoiceReferenceMonth
        ? ensureInvoice(
            tx,
            ownerId,
            card.id,
            invoiceForReference(input.invoiceReferenceMonth, card),
          )
        : null;
    const ids: string[] = [];
    for (const item of plan) {
      const id = newId();
      const invoice =
        (card && forcedInvoice
          ? item.number === 1
            ? forcedInvoice
            : ensureInvoice(
                tx,
                ownerId,
                card.id,
                shiftInvoice(forcedInvoice, item.number - 1, {
                  closingDay: card.closingDay,
                  dueDay: card.dueDay,
                }),
              )
          : null) ??
        (card && item.invoice ? ensureInvoice(tx, ownerId, card.id, item.invoice) : null);
      const splits = computeSplits(sign * item.amountCents, self.id, input.splits);
      tx.insert(transactions)
        .values({
          id,
          ownerId,
          type: input.type,
          description:
            plan.length > 1
              ? `${input.description} (${item.number}/${item.count})`
              : input.description,
          amountCents: item.amountCents,
          date: item.date,
          accountId: card ? null : (input.accountId ?? null),
          cardId: card?.id ?? null,
          invoiceId: invoice?.id ?? null,
          categoryId: input.categoryId ?? null,
          status: card ? 'pending' : input.status,
          installmentGroupId: groupId,
          installmentNumber: input.installmentNumber ?? (plan.length > 1 ? item.number : null),
          installmentCount: input.installmentCount ?? (plan.length > 1 ? item.count : null),
          source: input.source,
          sourceRef: input.clientId ?? null,
          note: input.note ?? null,
        })
        .run();
      insertSplits(tx, ownerId, id, splits);
      audit(tx, ownerId, actor, 'transactions', id, 'create', undefined, { ...item, splits });
      ids.push(id);
    }
    const result = { transactionIds: ids, installmentGroupId: groupId, idempotent: false };
    onCommit?.(tx, result);
    return result;
  });
}

export function insertSplits(
  db: Conn,
  ownerId: string,
  transactionId: string,
  splits: readonly Split[],
) {
  for (const s of splits) {
    db.insert(transactionSplits)
      .values({
        id: newId(),
        ownerId,
        transactionId,
        personId: s.personId,
        amountCents: s.amountCents,
      })
      .run();
  }
}

export function splitsOf(db: Conn, transactionIds: string[]) {
  if (transactionIds.length === 0) return [];
  return db
    .select()
    .from(transactionSplits)
    .where(
      and(
        inArray(transactionSplits.transactionId, transactionIds),
        isNull(transactionSplits.deletedAt),
      ),
    )
    .all();
}

export function softDeleteTransactions(db: Conn, ownerId: string, ids: string[], actor: Actor) {
  if (ids.length === 0) return;
  const ts = nowIso();
  db.update(transactions)
    .set({ deletedAt: ts, updatedAt: ts })
    .where(and(eq(transactions.ownerId, ownerId), inArray(transactions.id, ids)))
    .run();
  db.update(transactionSplits)
    .set({ deletedAt: ts, updatedAt: ts })
    .where(inArray(transactionSplits.transactionId, ids))
    .run();
  for (const id of ids)
    audit(db, ownerId, actor, 'transactions', id, 'delete', undefined, undefined);
}

export interface InvoiceSummary {
  invoice: typeof invoices.$inferSelect;
  status: string;
  totalCents: number;
  paidCents: number;
  payableCents: number;
  ownerCents: number;
  byPerson: { personId: string; amountCents: number }[];
  limitAvailableCents: number;
  daysToClosing: number;
  daysToDue: number;
  items: (typeof transactions.$inferSelect)[];
}

export function invoiceSummary(
  db: Conn,
  ownerId: string,
  invoiceId: string,
  today: string,
): InvoiceSummary {
  const invoice = db
    .select()
    .from(invoices)
    .where(
      and(eq(invoices.id, invoiceId), eq(invoices.ownerId, ownerId), isNull(invoices.deletedAt)),
    )
    .get();
  if (!invoice) throw new HttpError(404, 'fatura não encontrada');
  const card = getCard(db, ownerId, invoice.cardId);
  const items = db
    .select()
    .from(transactions)
    .where(and(eq(transactions.invoiceId, invoiceId), isNull(transactions.deletedAt)))
    .orderBy(transactions.date)
    .all();
  const charges = items.filter((t) => t.type === 'expense').map((t) => t.amountCents);
  const credits = items.filter((t) => t.type === 'refund').map((t) => t.amountCents);
  const paid = items
    .filter((t) => t.type === 'invoice_payment')
    .reduce((a, t) => a + t.amountCents, 0);
  const balance = invoiceBalance({
    charges,
    credits,
    carriedCents: invoice.carriedBalanceCents,
    paidCents: paid,
  });

  const self = getSelfPerson(db, ownerId);
  const byPersonMap = new Map<string, number>();
  for (const s of splitsOf(
    db,
    items.filter((t) => t.type !== 'invoice_payment').map((t) => t.id),
  )) {
    byPersonMap.set(s.personId, (byPersonMap.get(s.personId) ?? 0) + s.amountCents);
  }
  byPersonMap.set(self.id, (byPersonMap.get(self.id) ?? 0) + invoice.carriedBalanceCents);

  const openTotal = db
    .select({
      total: sql<number>`coalesce(sum(case when ${transactions.type}='refund' then -${transactions.amountCents} when ${transactions.type}='expense' then ${transactions.amountCents} else -${transactions.amountCents} end),0)`,
    })
    .from(transactions)
    .where(and(eq(transactions.cardId, card.id), isNull(transactions.deletedAt)))
    .get();
  const status = invoiceStatus(
    {
      closingDate: invoice.closingDate,
      dueDate: invoice.dueDate,
      totalCents: balance.totalCents,
      paidCents: paid,
    },
    today,
  );

  return {
    invoice,
    status,
    totalCents: balance.totalCents,
    paidCents: paid,
    payableCents: balance.payableCents,
    ownerCents: byPersonMap.get(self.id) ?? 0,
    byPerson: [...byPersonMap.entries()].map(([personId, amountCents]) => ({
      personId,
      amountCents,
    })),
    limitAvailableCents: card.limitCents - (openTotal?.total ?? 0),
    daysToClosing: Math.round((Date.parse(invoice.closingDate) - Date.parse(today)) / 86_400_000),
    daysToDue: Math.round((Date.parse(invoice.dueDate) - Date.parse(today)) / 86_400_000),
    items,
  };
}

function nextInvoiceOf(db: Conn, ownerId: string, invoice: typeof invoices.$inferSelect) {
  const card = getCard(db, ownerId, invoice.cardId);
  const window = shiftInvoice(invoice, 1, { closingDay: card.closingDay, dueDay: card.dueDay });
  return ensureInvoice(db, ownerId, card.id, window);
}

/** Recalcula o saldo que passa para a fatura seguinte (pagamento parcial ou crédito). */
export function recomputeCarry(db: Conn, ownerId: string, invoiceId: string, today: string): void {
  const s = invoiceSummary(db, ownerId, invoiceId, today);
  if (today <= s.invoice.closingDate) return;
  const carry = s.totalCents < 0 ? s.totalCents : s.paidCents > 0 ? s.payableCents : 0;
  const next = nextInvoiceOf(db, ownerId, s.invoice);
  db.update(invoices)
    .set({ carriedBalanceCents: carry, updatedAt: nowIso() })
    .where(eq(invoices.id, next.id))
    .run();
}

/** Fecha a fatura: status, recebíveis por pessoa e saldo para a próxima. */
export function closeInvoice(
  db: DB,
  ownerId: string,
  invoiceId: string,
  today: string,
  actor: Actor,
) {
  return db.transaction((tx) => {
    const s = invoiceSummary(tx, ownerId, invoiceId, today);
    const self = getSelfPerson(tx, ownerId);
    tx.update(invoices)
      .set({ status: 'closed', updatedAt: nowIso() })
      .where(eq(invoices.id, invoiceId))
      .run();
    const drafts = syncInvoiceReceivables(tx, ownerId, invoiceId, s.items, self.id);
    if (today > s.invoice.closingDate) recomputeCarry(tx, ownerId, invoiceId, today);
    audit(tx, ownerId, actor, 'invoices', invoiceId, 'close', undefined, { receivables: drafts });
    return { receivables: drafts };
  });
}

/**
 * Recalcula os recebíveis por pessoa de uma fatura a partir dos splits atuais.
 * Pessoas que deixaram de dever têm o recebível zerado (o histórico de
 * recebimentos é preservado). Não altera o status da fatura.
 */
export function syncInvoiceReceivables(
  tx: Conn,
  ownerId: string,
  invoiceId: string,
  items?: readonly (typeof transactions.$inferSelect)[],
  selfId?: string,
) {
  const rows =
    items ??
    tx
      .select()
      .from(transactions)
      .where(and(eq(transactions.invoiceId, invoiceId), isNull(transactions.deletedAt)))
      .all();
  const self = selfId ?? getSelfPerson(tx, ownerId).id;
  const txIds = rows.filter((t) => t.type !== 'invoice_payment').map((t) => t.id);
  const splitRows = splitsOf(tx, txIds);
  const drafts = receivablesByInvoice(
    [
      {
        invoiceId,
        splits: splitRows.map((r) => ({ personId: r.personId, amountCents: r.amountCents })),
      },
    ],
    self,
  );
  const existingRows = tx
    .select()
    .from(receivables)
    .where(eq(receivables.invoiceId, invoiceId))
    .all();
  const byPerson = new Map(existingRows.map((r) => [r.personId, r] as const));
  const targets = new Map(drafts.map((d) => [d.personId, d.amountCents] as const));
  for (const r of existingRows) if (!targets.has(r.personId)) targets.set(r.personId, 0);
  for (const [personId, amountCents] of targets) {
    const existing = byPerson.get(personId);
    if (existing) {
      if (existing.amountCents === amountCents) continue;
      tx.update(receivables)
        .set({
          amountCents,
          status: receivableStatus(amountCents, existing.receivedCents),
          updatedAt: nowIso(),
        })
        .where(eq(receivables.id, existing.id))
        .run();
    } else if (amountCents !== 0) {
      tx.insert(receivables)
        .values({ id: newId(), ownerId, personId, invoiceId, amountCents })
        .run();
    }
  }
  return drafts;
}
