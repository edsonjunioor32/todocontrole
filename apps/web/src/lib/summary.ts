import { nextMonthKey, projectMonth, sumCents, type MonthProjection } from '@todocontrole/core';
import type { Account, InvoiceSummary, Receivable, Transaction } from './types.ts';

/** Efeito de um lançamento pago no saldo da conta (centavos inteiros). */
function accountDelta(t: Transaction): number {
  switch (t.type) {
    case 'income':
    case 'refund':
      return t.amountCents;
    default:
      return -t.amountCents;
  }
}

/** Saldo = saldo inicial + lançamentos pagos; pendentes aparecem como "previsto". */
export function accountBalances(accounts: readonly Account[], txs: readonly Transaction[]) {
  return accounts
    .filter((a) => !a.archived)
    .map((a) => {
      const mine = txs.filter((t) => t.accountId === a.id);
      const paid = sumCents(mine.filter((t) => t.status === 'paid').map(accountDelta));
      const pending = sumCents(mine.filter((t) => t.status === 'pending').map(accountDelta));
      const balanceCents = a.openingBalanceCents + paid;
      return { account: a, balanceCents, forecastCents: balanceCents + pending };
    });
}

/** Parte do titular nas despesas do mês (estornos abatem). */
export function ownerSpend(txs: readonly Transaction[], month: string, selfId: string): number {
  const vals: number[] = [];
  for (const t of txs) {
    if (!t.date.startsWith(month)) continue;
    if (t.type !== 'expense' && t.type !== 'refund') continue;
    for (const s of t.splits) if (s.personId === selfId) vals.push(s.amountCents);
  }
  return sumCents(vals);
}

/** Quanto cada pessoa ainda deve (recebíveis não quitados). */
export function owedByPerson(receivables: readonly Receivable[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const r of receivables) {
    const rest = r.amountCents - r.receivedCents;
    if (rest <= 0) continue;
    map.set(r.personId, (map.get(r.personId) ?? 0) + rest);
  }
  return map;
}

/** Projeção "vou pagar no próximo mês": faturas que vencem no mês + contas pendentes do mês. */
export function nextMonthProjection(
  txs: readonly Transaction[],
  invoices: readonly InvoiceSummary[],
  selfId: string,
  today: string,
): MonthProjection {
  const month = nextMonthKey(today);
  const due = new Map(invoices.map((i) => [i.invoice.id, i.invoice.dueDate]));
  const items: { dueDate: string; splits: { personId: string; amountCents: number }[] }[] = [];
  for (const t of txs) {
    if (t.type !== 'expense' && t.type !== 'refund') continue;
    if (t.invoiceId) {
      const d = due.get(t.invoiceId);
      if (d) items.push({ dueDate: d, splits: t.splits });
    } else if (t.accountId && t.status === 'pending') {
      items.push({ dueDate: t.date, splits: t.splits });
    }
  }
  return projectMonth({ month, selfId, items });
}

export function openInvoices(invoices: readonly InvoiceSummary[]): InvoiceSummary[] {
  return invoices.filter((i) => i.status !== 'paid');
}
