import {
  addMonths,
  computeSplits,
  invoiceBalance,
  invoiceForReference,
  invoiceStatus,
  planInstallments,
  receivableStatus,
  receivablesByInvoice,
  shiftInvoice,
  toSaoPauloDate,
  type InvoiceWindow,
  type Split,
  type SplitShare,
  type TransactionInputT,
} from '@todocontrole/core';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import type { DB } from '../db/client.ts';
import {
  cards,
  installmentGroups,
  invoices,
  people,
  receivablePayments,
  receivables,
  transactionSplits,
  transactions,
} from '../db/schema.ts';
import { audit, HttpError, newId, nowIso, type Actor } from '../lib/util.ts';

export type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];
type Conn = DB | Tx;

const paymentHash = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest().subarray(0, 20).toString('base64url');

/**
 * O prefixo identifica a chave no seu escopo. O sufixo registra o payload
 * validado no próprio ID, inclusive em backups e após exclusão lógica.
 * A consulta e a inserção precisam ocorrer na mesma transação IMMEDIATE.
 */
export function resolvePaymentId(
  tx: Tx,
  table: typeof transactions | typeof receivablePayments,
  ownerId: string,
  targetId: string,
  key: string | undefined,
  payload: object,
) {
  if (key === undefined) return { id: newId(), replay: false };
  if (!/^[\x21-\x2b\x2d-\x7e]{1,128}$/.test(key)) {
    throw new HttpError(422, 'Idempotency-Key inválido');
  }
  const operation = table === transactions ? 'invoice' : 'receivable';
  // O recurso tem ID global. Conferir seu titular na consulta também funciona
  // quando o backup é restaurado numa instalação com outro OWNER_ID.
  const prefix = `pay1_${paymentHash([operation, targetId, key])}.`;
  const id = prefix + paymentHash(payload);
  const existing = tx
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.ownerId, ownerId), sql`${table.id} GLOB ${prefix + '*'}`))
    .get();
  if (existing && existing.id !== id) throw new HttpError(409, 'idempotency_key_conflict');
  return { id, replay: existing !== undefined };
}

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

function invoiceOfMonth(db: Conn, ownerId: string, cardId: string, referenceMonth: string) {
  return db
    .select()
    .from(invoices)
    .where(
      and(
        eq(invoices.ownerId, ownerId),
        eq(invoices.cardId, cardId),
        eq(invoices.referenceMonth, referenceMonth),
        isNull(invoices.deletedAt),
      ),
    )
    .get();
}

export function ensureInvoice(
  db: Conn,
  ownerId: string,
  cardId: string,
  window: InvoiceWindow,
): typeof invoices.$inferSelect {
  const existing = invoiceOfMonth(db, ownerId, cardId, window.referenceMonth);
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
  /** Replay de chave cujo lançamento foi excluído (não recria; só informa). */
  deleted?: boolean;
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
        .select({
          id: transactions.id,
          groupId: transactions.installmentGroupId,
          deletedAt: transactions.deletedAt,
        })
        .from(transactions)
        .where(and(eq(transactions.ownerId, ownerId), eq(transactions.sourceRef, input.clientId)))
        .all();
      if (dup.length > 0) {
        return {
          transactionIds: dup.map((d) => d.id),
          installmentGroupId: dup[0]?.groupId ?? null,
          idempotent: true,
          ...(dup.every((d) => d.deletedAt) ? { deleted: true } : {}),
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
    const touchedInvoiceIds = new Set<string>();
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
      if (invoice) touchedInvoiceIds.add(invoice.id);
      insertSplits(tx, ownerId, id, splits);
      audit(tx, ownerId, actor, 'transactions', id, 'create', undefined, { ...item, splits });
      ids.push(id);
    }
    // Lançamento em fatura já fechada (ou com recebíveis) recalcula os
    // recebíveis na hora, igual à exclusão e ao PATCH web; sem isso a parte
    // da pessoa na fatura diverge do valor a receber. Vale MCP, web e bot.
    for (const invoiceId of touchedInvoiceIds) {
      const inv = tx
        .select({ status: invoices.status })
        .from(invoices)
        .where(eq(invoices.id, invoiceId))
        .get();
      const hasReceivables = tx
        .select({ id: receivables.id })
        .from(receivables)
        .where(
          and(
            eq(receivables.invoiceId, invoiceId),
            eq(receivables.ownerId, ownerId),
            isNull(receivables.deletedAt),
          ),
        )
        .get();
      if (inv?.status === 'closed' || hasReceivables) {
        syncInvoiceReceivables(tx, ownerId, invoiceId);
      }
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

export function softDeleteTransactions(
  db: Conn,
  ownerId: string,
  ids: string[],
  actor: Actor,
  today = toSaoPauloDate(new Date()),
) {
  if (ids.length === 0) return;
  const ts = nowIso();
  const deleted = db
    .update(transactions)
    .set({ deletedAt: ts, updatedAt: ts })
    .where(
      and(
        eq(transactions.ownerId, ownerId),
        inArray(transactions.id, ids),
        isNull(transactions.deletedAt),
      ),
    )
    .returning({ id: transactions.id, invoiceId: transactions.invoiceId })
    .all();
  if (deleted.length === 0) return;
  db.update(transactionSplits)
    .set({ deletedAt: ts, updatedAt: ts })
    .where(
      and(
        inArray(
          transactionSplits.transactionId,
          deleted.map((row) => row.id),
        ),
        isNull(transactionSplits.deletedAt),
      ),
    )
    .run();
  for (const { id } of deleted)
    audit(db, ownerId, actor, 'transactions', id, 'delete', undefined, undefined);
  const invoiceIds = [...new Set(deleted.flatMap((row) => (row.invoiceId ? [row.invoiceId] : [])))];
  if (invoiceIds.length === 0) return;
  const affected = db
    .select({ invoice: invoices, activeCardId: cards.id })
    .from(invoices)
    .leftJoin(cards, and(eq(cards.id, invoices.cardId), isNull(cards.deletedAt)))
    .where(
      and(
        inArray(invoices.id, invoiceIds),
        eq(invoices.ownerId, ownerId),
        isNull(invoices.deletedAt),
      ),
    )
    .orderBy(invoices.referenceMonth)
    .all();
  for (const { invoice, activeCardId } of affected) {
    if (
      invoice.status === 'closed' ||
      db
        .select({ id: receivables.id })
        .from(receivables)
        .where(
          and(
            eq(receivables.invoiceId, invoice.id),
            eq(receivables.ownerId, ownerId),
            isNull(receivables.deletedAt),
          ),
        )
        .get()
    ) {
      syncInvoiceReceivables(db, ownerId, invoice.id);
    }
    if (activeCardId && today > invoice.closingDate) recomputeCarry(db, ownerId, invoice.id, today);
  }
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
    payableCents: invoicePayableCents(db, invoice, balance.payableCents),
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

function nextReferenceMonth(invoice: typeof invoices.$inferSelect): string {
  return addMonths(`${invoice.referenceMonth}-01`, 1).slice(0, 7);
}

export function invoicePayableCents(
  db: Conn,
  invoice: typeof invoices.$inferSelect,
  rawPayableCents: number,
): number {
  if (rawPayableCents === 0) return 0;
  const next = invoiceOfMonth(db, invoice.ownerId, invoice.cardId, nextReferenceMonth(invoice));
  const carriedForward = Math.max(0, next?.carriedBalanceCents ?? 0);
  return Math.max(0, rawPayableCents - carriedForward);
}

/** Recalcula o saldo que passa para a fatura seguinte (pagamento parcial ou crédito). */
export function recomputeCarry(db: Conn, ownerId: string, invoiceId: string, today: string): void {
  const s = invoiceSummary(db, ownerId, invoiceId, today);
  if (today <= s.invoice.closingDate) return;
  const rawPayable = Math.max(0, s.totalCents - s.paidCents);
  const carry = s.totalCents < 0 ? s.totalCents : s.paidCents > 0 ? rawPayable : 0;
  const card = getCard(db, ownerId, s.invoice.cardId);
  const next = ensureInvoice(
    db,
    ownerId,
    card.id,
    invoiceForReference(nextReferenceMonth(s.invoice), card),
  );
  if (next.carriedBalanceCents === carry) return;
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
 * Encerra cobranças removidas e mantém o histórico de valores recebidos.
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
      .where(
        and(
          eq(transactions.invoiceId, invoiceId),
          eq(transactions.ownerId, ownerId),
          isNull(transactions.deletedAt),
        ),
      )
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
    .where(and(eq(receivables.invoiceId, invoiceId), eq(receivables.ownerId, ownerId)))
    .all();
  const byPerson = new Map(existingRows.map((r) => [r.personId, r] as const));
  const targets = new Map(drafts.map((d) => [d.personId, d.amountCents] as const));
  for (const r of existingRows) if (!targets.has(r.personId)) targets.set(r.personId, 0);
  for (const [personId, dueCents] of targets) {
    const existing = byPerson.get(personId);
    if (existing) {
      const amountCents = Math.max(dueCents, existing.receivedCents);
      const updatedAt = nowIso();
      const deletedAt = amountCents === 0 ? (existing.deletedAt ?? updatedAt) : null;
      const status = receivableStatus(amountCents, existing.receivedCents);
      if (
        existing.amountCents === amountCents &&
        existing.deletedAt === deletedAt &&
        existing.status === status
      )
        continue;
      tx.update(receivables)
        .set({ amountCents, status, deletedAt, updatedAt })
        .where(eq(receivables.id, existing.id))
        .run();
    } else if (dueCents !== 0) {
      tx.insert(receivables)
        .values({ id: newId(), ownerId, personId, invoiceId, amountCents: dueCents })
        .run();
    }
  }
  return drafts;
}
