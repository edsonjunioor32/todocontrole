import {
  accountBalance,
  addMonths,
  groupKeysOf,
  invoiceBalance,
  invoiceStatus,
  NO_GROUP,
  projectMonth,
  summarizeMonthlyExpenses,
  summarizeReport,
  type MonthlyExpenseSummary,
  type ProjectionItem,
  type ReportGroupBy,
  type ReportRow,
} from '@todocontrole/core';
import {
  and,
  eq,
  getTableColumns,
  gte,
  inArray,
  isNotNull,
  isNull,
  like,
  lte,
  or,
} from 'drizzle-orm';
import type { DB } from '../db/client.ts';
import {
  accounts,
  cards,
  categories,
  invoices,
  people,
  receivablePayments,
  receivables,
  transactions,
} from '../db/schema.ts';
import { getSelfPerson, invoiceSummary, splitsOf, type Tx } from './finance.ts';

type Conn = DB | Tx;
type TxRow = typeof transactions.$inferSelect;

const invoiceDueInRange = (from: string, to: string) =>
  and(gte(invoices.dueDate, from), lte(invoices.dueDate, to));

export function loadTransactions(db: Conn, ownerId: string, from: string, to: string) {
  const rows = db
    .select({ ...getTableColumns(transactions), invoiceDueDate: invoices.dueDate })
    .from(transactions)
    .leftJoin(
      invoices,
      and(
        eq(invoices.id, transactions.invoiceId),
        eq(invoices.ownerId, ownerId),
        isNull(invoices.deletedAt),
      ),
    )
    .where(
      and(
        eq(transactions.ownerId, ownerId),
        isNull(transactions.deletedAt),
        or(
          and(
            or(
              eq(transactions.type, 'income'),
              and(isNull(transactions.cardId), isNull(transactions.invoiceId)),
            ),
            gte(transactions.date, from),
            lte(transactions.date, to),
          ),
          and(
            inArray(transactions.type, ['expense', 'refund']),
            isNotNull(invoices.id),
            invoiceDueInRange(from, to),
          ),
        ),
      ),
    )
    .orderBy(transactions.date)
    .all();
  const splits = splitsOf(
    db,
    rows.map((r) => r.id),
  );
  return rows.map((r) => ({
    ...r,
    splits: splits
      .filter((s) => s.transactionId === r.id)
      .map((s) => ({ id: s.id, personId: s.personId, amountCents: s.amountCents })),
  }));
}

type Loaded = ReturnType<typeof loadTransactions>[number];
const toReportRow = (t: Loaded, selfId: string): ReportRow => ({
  id: t.id,
  type: t.type,
  amountCents: t.amountCents,
  date: t.type === 'income' ? t.date : (t.invoiceDueDate ?? t.date),
  categoryId: t.categoryId,
  cardId: t.cardId,
  accountId: t.accountId,
  // Assim como em Despesas do mês, um item antigo sem rateio é integralmente do titular.
  splits:
    t.splits.length === 0 && (t.type === 'expense' || t.type === 'refund')
      ? [{ personId: selfId, amountCents: t.amountCents }]
      : t.splits,
});

function labels(db: Conn, ownerId: string, groupBy: ReportGroupBy): Map<string, string> {
  const pick = (rows: { id: string; name: string }[]) => new Map(rows.map((r) => [r.id, r.name]));
  const m =
    groupBy === 'category'
      ? pick(
          db
            .select({ id: categories.id, name: categories.name })
            .from(categories)
            .where(eq(categories.ownerId, ownerId))
            .all(),
        )
      : groupBy === 'card'
        ? pick(
            db
              .select({ id: cards.id, name: cards.name })
              .from(cards)
              .where(eq(cards.ownerId, ownerId))
              .all(),
          )
        : groupBy === 'account'
          ? pick(
              db
                .select({ id: accounts.id, name: accounts.name })
                .from(accounts)
                .where(eq(accounts.ownerId, ownerId))
                .all(),
            )
          : groupBy === 'person'
            ? pick(
                db
                  .select({ id: people.id, name: people.name })
                  .from(people)
                  .where(eq(people.ownerId, ownerId))
                  .all(),
              )
            : new Map<string, string>();
  const none = {
    category: 'Sem categoria',
    card: 'Sem cartão',
    account: 'Sem conta',
    person: 'Sem pessoa',
    month: '',
  };
  m.set(NO_GROUP, none[groupBy]);
  return m;
}

export function reportSummary(
  db: Conn,
  ownerId: string,
  from: string,
  to: string,
  groupBy: ReportGroupBy,
) {
  const self = getSelfPerson(db, ownerId);
  const rows = loadTransactions(db, ownerId, from, to).map((t) => toReportRow(t, self.id));
  const r = summarizeReport(rows, groupBy, self.id);
  const names = labels(db, ownerId, groupBy);
  return {
    from,
    to,
    groupBy,
    totals: r.totals,
    groups: r.groups.map((g) => ({ ...g, label: names.get(g.key) ?? g.key })),
  };
}

export function reportDrilldown(
  db: Conn,
  ownerId: string,
  from: string,
  to: string,
  groupBy: ReportGroupBy,
  key: string,
) {
  const self = getSelfPerson(db, ownerId);
  return loadTransactions(db, ownerId, from, to).filter(
    (t) =>
      ['expense', 'refund', 'income'].includes(t.type) &&
      groupKeysOf(toReportRow(t, self.id), groupBy).includes(key),
  );
}

export function endOf(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
}

export function accountBalances(db: Conn, ownerId: string, month: string) {
  const end = endOf(month);
  const accs = db
    .select()
    .from(accounts)
    .where(and(eq(accounts.ownerId, ownerId), isNull(accounts.deletedAt)))
    .all();
  if (accs.length === 0) return [];
  const movs = db
    .select({
      accountId: transactions.accountId,
      type: transactions.type,
      amountCents: transactions.amountCents,
      status: transactions.status,
      direction: transactions.transferDirection,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.ownerId, ownerId),
        isNull(transactions.deletedAt),
        lte(transactions.date, end),
        inArray(
          transactions.accountId,
          accs.map((a) => a.id),
        ),
      ),
    )
    .all();
  const recv = db
    .select({
      accountId: receivablePayments.accountId,
      amountCents: receivablePayments.amountCents,
    })
    .from(receivablePayments)
    .where(
      and(
        eq(receivablePayments.ownerId, ownerId),
        isNull(receivablePayments.deletedAt),
        lte(receivablePayments.date, end),
      ),
    )
    .all();
  return accs.map((a) => {
    const mine = movs.filter((m) => m.accountId === a.id);
    const received = recv
      .filter((r) => r.accountId === a.id)
      .map((r) => ({ type: 'income', amountCents: r.amountCents }));
    const dir = (m: (typeof mine)[number]) => ({
      type: m.type,
      amountCents: m.amountCents,
      direction: m.direction === 'in' ? ('in' as const) : null,
    });
    const paid = mine.filter((m) => m.status === 'paid').map(dir);
    const pending = mine.filter((m) => m.status === 'pending').map(dir);
    const balance = accountBalance(a.openingBalanceCents, [...paid, ...received]);
    return {
      id: a.id,
      name: a.name,
      type: a.type,
      balanceCents: balance,
      projectedCents: accountBalance(balance, pending),
    };
  });
}

/** Resumo do dashboard num único request. */
export function dashboardSummary(db: Conn, ownerId: string, month: string, today: string) {
  const self = getSelfPerson(db, ownerId);
  const monthlyRows = loadTransactions(db, ownerId, `${month}-01`, endOf(month));
  const { selfExpenseCents: selfSpendCents } = summarizeReport(
    monthlyRows.map((t) => toReportRow(t, self.id)),
    'month',
    self.id,
  ).totals;

  const cardNames = new Map(
    db
      .select({ id: cards.id, name: cards.name })
      .from(cards)
      .where(eq(cards.ownerId, ownerId))
      .all()
      .map((c) => [c.id, c.name]),
  );
  const invRows = db
    .select({ id: invoices.id })
    .from(invoices)
    .where(and(eq(invoices.ownerId, ownerId), isNull(invoices.deletedAt)))
    .all();
  const openInvoices = invRows
    .map((r) => invoiceSummary(db, ownerId, r.id, today))
    .filter(
      (s) => s.status !== 'paid' && (s.items.length > 0 || s.invoice.carriedBalanceCents !== 0),
    )
    .map((s) => ({
      invoiceId: s.invoice.id,
      cardId: s.invoice.cardId,
      cardName: cardNames.get(s.invoice.cardId) ?? '',
      referenceMonth: s.invoice.referenceMonth,
      closingDate: s.invoice.closingDate,
      dueDate: s.invoice.dueDate,
      status: s.status,
      totalCents: s.totalCents,
      payableCents: s.payableCents,
      ownerCents: s.ownerCents,
      thirdPartyCents: s.totalCents - s.ownerCents,
      byPerson: s.byPerson,
      items: s.items,
    }))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

  const names = new Map(
    db
      .select({ id: people.id, name: people.name })
      .from(people)
      .where(eq(people.ownerId, ownerId))
      .all()
      .map((p) => [p.id, p.name]),
  );
  const due = new Map<string, { receivablesCents: number; openInvoicesCents: number }>();
  const bump = (id: string, k: 'receivablesCents' | 'openInvoicesCents', v: number) => {
    const cur = due.get(id) ?? { receivablesCents: 0, openInvoicesCents: 0 };
    cur[k] += v;
    due.set(id, cur);
  };
  const recs = db
    .select()
    .from(receivables)
    .where(and(eq(receivables.ownerId, ownerId), isNull(receivables.deletedAt)))
    .all();
  const receivableInvoices = new Set(recs.map((r) => r.invoiceId));
  for (const r of recs) bump(r.personId, 'receivablesCents', r.amountCents - r.receivedCents);
  for (const inv of openInvoices) {
    if (receivableInvoices.has(inv.invoiceId)) continue; // já virou recebível ao fechar
    for (const p of inv.byPerson)
      if (p.personId !== self.id) bump(p.personId, 'openInvoicesCents', p.amountCents);
  }
  const duePerPerson = [...due.entries()]
    .map(([personId, v]) => ({
      personId,
      name: names.get(personId) ?? '',
      ...v,
      totalCents: v.receivablesCents + v.openInvoicesCents,
    }))
    .filter((p) => p.totalCents !== 0);

  const next = addMonths(`${month}-01`, 1).slice(0, 7);
  const items: ProjectionItem[] = openInvoices.map((i) => ({
    dueDate: i.dueDate,
    splits: i.byPerson,
  }));
  const nextPending: TxRow[] = db
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.ownerId, ownerId),
        isNull(transactions.deletedAt),
        eq(transactions.status, 'pending'),
        eq(transactions.type, 'expense'),
        isNull(transactions.cardId),
        like(transactions.date, `${next}-%`),
      ),
    )
    .all();
  const pendingSplits = splitsOf(
    db,
    nextPending.map((t) => t.id),
  );
  for (const t of nextPending)
    items.push({ dueDate: t.date, splits: pendingSplits.filter((s) => s.transactionId === t.id) });

  const total = (k: 'totalCents' | 'ownerCents' | 'thirdPartyCents') =>
    openInvoices.reduce((a, i) => a + i[k], 0);
  return {
    month,
    accounts: accountBalances(db, ownerId, month),
    selfSpendCents,
    openInvoices: openInvoices.map(({ items: _i, byPerson: _b, ...rest }) => rest),
    openInvoicesTotal: {
      totalCents: total('totalCents'),
      ownerCents: total('ownerCents'),
      thirdPartyCents: total('thirdPartyCents'),
    },
    duePerPerson,
    nextMonth: projectMonth({ month: next, selfId: self.id, items }),
  };
}

export interface MonthlyExpensesQuery {
  month: string;
  cardId?: string | undefined;
  categoryId?: string | undefined;
  source?: 'all' | 'cards' | 'accounts' | undefined;
}

/**
 * Despesas do mês num único request: faturas pelo vencimento e contas pela
 * data do lançamento, com bruto e parte do titular.
 */
export function monthlyExpenses(
  db: Conn,
  ownerId: string,
  q: MonthlyExpensesQuery,
  today: string,
): MonthlyExpenseSummary {
  const monthInvoices = db
    .select()
    .from(invoices)
    .where(
      and(
        eq(invoices.ownerId, ownerId),
        invoiceDueInRange(`${q.month}-01`, endOf(q.month)),
        isNull(invoices.deletedAt),
        ...(q.cardId ? [eq(invoices.cardId, q.cardId)] : []),
      ),
    )
    .all();
  // Itens de todas as faturas do mês numa única query (evita N+1 por fatura).
  const invoiceIds = monthInvoices.map((inv) => inv.id);
  const invoiceItems =
    invoiceIds.length === 0
      ? []
      : db
          .select()
          .from(transactions)
          .where(
            and(
              eq(transactions.ownerId, ownerId),
              inArray(transactions.invoiceId, invoiceIds),
              isNull(transactions.deletedAt),
            ),
          )
          .orderBy(transactions.date)
          .all();
  const itemsByInvoice = new Map<string, TxRow[]>();
  for (const t of invoiceItems) {
    const list = itemsByInvoice.get(t.invoiceId as string) ?? [];
    list.push(t);
    itemsByInvoice.set(t.invoiceId as string, list);
  }
  const summaries = monthInvoices.map((invoice) => {
    const items = itemsByInvoice.get(invoice.id) ?? [];
    const paid = items
      .filter((t) => t.type === 'invoice_payment')
      .reduce((a, t) => a + t.amountCents, 0);
    const balance = invoiceBalance({
      charges: items.filter((t) => t.type === 'expense').map((t) => t.amountCents),
      credits: items.filter((t) => t.type === 'refund').map((t) => t.amountCents),
      carriedCents: invoice.carriedBalanceCents,
      paidCents: paid,
    });
    const status = invoiceStatus(
      {
        closingDate: invoice.closingDate,
        dueDate: invoice.dueDate,
        totalCents: balance.totalCents,
        paidCents: paid,
      },
      today,
    );
    return { invoice, status, payableCents: balance.payableCents, items };
  });
  const cardTxs = summaries.flatMap((s) => s.items);
  const accountTxs = q.cardId
    ? []
    : db
        .select()
        .from(transactions)
        .where(
          and(
            eq(transactions.ownerId, ownerId),
            isNull(transactions.deletedAt),
            isNull(transactions.cardId),
            isNull(transactions.invoiceId),
            inArray(transactions.type, ['expense', 'refund']),
            like(transactions.date, `${q.month}-%`),
          ),
        )
        .all();
  const all = [...cardTxs, ...accountTxs].filter(
    (t) => t.type === 'expense' || t.type === 'refund',
  );
  const self = getSelfPerson(db, ownerId);
  const selfShare = new Map<string, number>();
  const hasSplits = new Set<string>();
  const shares = new Map<string, { personId: string; amountCents: number }[]>();
  for (const s of splitsOf(
    db,
    all.map((t) => t.id),
  )) {
    hasSplits.add(s.transactionId);
    const rows = shares.get(s.transactionId) ?? [];
    rows.push({ personId: s.personId, amountCents: s.amountCents });
    shares.set(s.transactionId, rows);
    if (s.personId === self.id)
      selfShare.set(s.transactionId, (selfShare.get(s.transactionId) ?? 0) + s.amountCents);
  }
  return summarizeMonthlyExpenses({
    month: q.month,
    cardId: q.cardId,
    categoryId: q.categoryId,
    source: q.source,
    invoices: summaries.map((s) => ({
      id: s.invoice.id,
      cardId: s.invoice.cardId,
      // O agrupador recebe o mês de competência; a referência gravada identifica a fatura.
      referenceMonth: s.invoice.dueDate.slice(0, 7),
      status: s.status,
      payableCents: s.payableCents,
      dueDate: s.invoice.dueDate,
    })),
    transactions: all.map((t) => ({
      id: t.id,
      description: t.description,
      amountCents: t.amountCents,
      date: t.date,
      type: t.type,
      status: t.status,
      categoryId: t.categoryId,
      accountId: t.accountId,
      cardId: t.cardId,
      invoiceId: t.invoiceId,
      installmentNumber: t.installmentNumber,
      installmentCount: t.installmentCount,
      // splits de estorno são gravados com sinal; o core espera valor absoluto.
      selfShareCents: hasSplits.has(t.id) ? Math.abs(selfShare.get(t.id) ?? 0) : null,
      shares: shares.get(t.id) ?? [],
    })),
  });
}
