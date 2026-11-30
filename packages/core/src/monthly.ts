import type { Cents } from './money.ts';

/** Lançamento visto pela tela "Despesas do mês". */
export interface MonthlyExpenseTransaction {
  id: string;
  description: string;
  amountCents: Cents;
  date: string;
  type: string;
  status: string;
  categoryId: string | null;
  accountId: string | null;
  cardId: string | null;
  invoiceId: string | null;
  installmentNumber: number | null;
  installmentCount: number | null;
  /** Parte do titular (split is_self), sem sinal. null = sem divisão (100% titular). */
  selfShareCents: Cents | null;
  shares?: { personId: string; amountCents: Cents }[];
}

export interface MonthlyExpenseInvoice {
  id: string;
  cardId: string;
  referenceMonth: string;
  status: string;
  payableCents: Cents;
  dueDate?: string | undefined;
}

export interface MonthlyExpenseInput {
  month: string;
  cardId?: string | null | undefined;
  categoryId?: string | null | undefined;
  source?: 'all' | 'cards' | 'accounts' | undefined;
  transactions: readonly MonthlyExpenseTransaction[];
  invoices: readonly MonthlyExpenseInvoice[];
}

export interface MonthlyExpenseItem extends MonthlyExpenseTransaction {
  /** Valor com sinal: estornos negativos. */
  signedCents: Cents;
  /** Parte do titular com sinal. */
  selfCents: Cents;
}

export interface MonthlyExpenseGroup {
  key: string;
  source: 'card' | 'account';
  cardId: string | null;
  accountId: string | null;
  invoiceId: string | null;
  invoiceStatus: string | null;
  invoiceDueDate: string | null;
  /** Total bruto das faturas/contas. */
  totalCents: Cents;
  /** Somente a parte do titular. */
  selfCents: Cents;
  payableCents: Cents;
  items: MonthlyExpenseItem[];
}

export interface MonthlyExpenseSummary {
  month: string;
  totalCents: Cents;
  selfCents: Cents;
  payableCents: Cents;
  groups: MonthlyExpenseGroup[];
}

const isExpense = (t: { type: string }) => t.type === 'expense' || t.type === 'refund';

function toItem(t: MonthlyExpenseTransaction): MonthlyExpenseItem {
  const sign = t.type === 'refund' ? -1 : 1;
  return {
    ...t,
    signedCents: sign * t.amountCents,
    selfCents: sign * (t.selfShareCents ?? t.amountCents),
  };
}

const sum = (items: readonly MonthlyExpenseItem[], pick: (i: MonthlyExpenseItem) => number) =>
  items.reduce((total, item) => total + pick(item), 0);

const pendingCents = (items: readonly MonthlyExpenseItem[]) =>
  sum(
    items.filter((i) => i.status === 'pending'),
    (i) => i.signedCents,
  );

/**
 * Consolida as despesas de um mês: cartões pelo mês de referência da fatura
 * (vencimento) e contas pela data do lançamento. Devolve o total bruto e a
 * parte do titular separadamente.
 */
export function summarizeMonthlyExpenses(input: MonthlyExpenseInput): MonthlyExpenseSummary {
  const source = input.source ?? 'all';
  const matchesCategory = (t: MonthlyExpenseTransaction) =>
    !input.categoryId || t.categoryId === input.categoryId;
  const groups: MonthlyExpenseGroup[] = [];

  if (source !== 'accounts') {
    const monthInvoices = new Map(
      input.invoices
        .filter(
          (i) => i.referenceMonth === input.month && (!input.cardId || i.cardId === input.cardId),
        )
        .map((i) => [i.id, i] as const),
    );
    const byInvoice = new Map<string, MonthlyExpenseItem[]>();
    for (const t of input.transactions) {
      if (!t.invoiceId || !monthInvoices.has(t.invoiceId) || !isExpense(t) || !matchesCategory(t))
        continue;
      const list = byInvoice.get(t.invoiceId) ?? [];
      list.push(toItem(t));
      byInvoice.set(t.invoiceId, list);
    }
    for (const invoice of monthInvoices.values()) {
      const items = byInvoice.get(invoice.id);
      if (!items) continue;
      groups.push({
        key: `card:${invoice.id}`,
        source: 'card',
        cardId: invoice.cardId,
        accountId: null,
        invoiceId: invoice.id,
        invoiceStatus: invoice.status,
        invoiceDueDate: invoice.dueDate ?? null,
        totalCents: sum(items, (i) => i.signedCents),
        selfCents: sum(items, (i) => i.selfCents),
        payableCents: input.categoryId ? pendingCents(items) : invoice.payableCents,
        items,
      });
    }
  }

  if (source !== 'cards' && !input.cardId) {
    const byAccount = new Map<string, MonthlyExpenseItem[]>();
    for (const t of input.transactions) {
      if (t.cardId || !t.date.startsWith(input.month) || !isExpense(t) || !matchesCategory(t))
        continue;
      const key = t.accountId ?? 'none';
      const list = byAccount.get(key) ?? [];
      list.push(toItem(t));
      byAccount.set(key, list);
    }
    for (const [key, items] of byAccount) {
      groups.push({
        key: `account:${key}`,
        source: 'account',
        cardId: null,
        accountId: key === 'none' ? null : key,
        invoiceId: null,
        invoiceStatus: null,
        invoiceDueDate: null,
        totalCents: sum(items, (i) => i.signedCents),
        selfCents: sum(items, (i) => i.selfCents),
        payableCents: pendingCents(items),
        items,
      });
    }
  }

  return {
    month: input.month,
    totalCents: groups.reduce((t, g) => t + g.totalCents, 0),
    selfCents: groups.reduce((t, g) => t + g.selfCents, 0),
    payableCents: groups.reduce((t, g) => t + g.payableCents, 0),
    groups,
  };
}
