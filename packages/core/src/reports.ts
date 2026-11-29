import type { ISODate } from './dates.ts';
import type { Cents } from './money.ts';
import type { Split } from './splits.ts';

export type ReportGroupBy = 'category' | 'month' | 'card' | 'account' | 'person';
export const REPORT_GROUP_BY = ['category', 'month', 'card', 'account', 'person'] as const;

export interface ReportRow {
  id: string;
  type: string;
  amountCents: Cents;
  date: ISODate;
  categoryId: string | null;
  cardId: string | null;
  accountId: string | null;
  splits: readonly Split[];
}

export interface ReportTotals {
  expenseCents: Cents;
  refundCents: Cents;
  netExpenseCents: Cents;
  incomeCents: Cents;
  selfExpenseCents: Cents;
  thirdPartyExpenseCents: Cents;
  count: number;
}

export interface ReportGroup extends ReportTotals {
  key: string;
}

const REPORTABLE = new Set(['expense', 'refund', 'income']);
export const NO_GROUP = 'none';

export function groupKeysOf(row: ReportRow, groupBy: ReportGroupBy): string[] {
  switch (groupBy) {
    case 'category':
      return [row.categoryId ?? NO_GROUP];
    case 'month':
      return [row.date.slice(0, 7)];
    case 'card':
      return [row.cardId ?? NO_GROUP];
    case 'account':
      return [row.accountId ?? NO_GROUP];
    case 'person': {
      const ids = [...new Set(row.splits.map((s) => s.personId))];
      return ids.length > 0 ? ids : [NO_GROUP];
    }
  }
}

const emptyTotals = (): ReportTotals => ({
  expenseCents: 0,
  refundCents: 0,
  netExpenseCents: 0,
  incomeCents: 0,
  selfExpenseCents: 0,
  thirdPartyExpenseCents: 0,
  count: 0,
});

/** Soma uma linha (opcionalmente restrita às partes de uma pessoa). */
function add(t: ReportTotals, row: ReportRow, selfId: string, personId?: string): void {
  const splits = personId ? row.splits.filter((s) => s.personId === personId) : row.splits;
  const scoped = personId
    ? splits.reduce((a, s) => a + Math.abs(s.amountCents), 0)
    : row.amountCents;
  t.count += 1;
  if (row.type === 'income') {
    t.incomeCents += scoped;
    return;
  }
  const sign = row.type === 'refund' ? -1 : 1;
  if (sign > 0) t.expenseCents += scoped;
  else t.refundCents += scoped;
  t.netExpenseCents += sign * scoped;
  for (const s of splits) {
    const v = sign * Math.abs(s.amountCents);
    if (s.personId === selfId) t.selfExpenseCents += v;
    else t.thirdPartyExpenseCents += v;
  }
}

/** Relatório agregado: só despesa, estorno e receita (transferências e pagamentos ficam fora). */
export function summarizeReport(
  rows: readonly ReportRow[],
  groupBy: ReportGroupBy,
  selfId: string,
): { totals: ReportTotals; groups: ReportGroup[] } {
  const totals = emptyTotals();
  const groups = new Map<string, ReportGroup>();
  for (const row of rows) {
    if (!REPORTABLE.has(row.type)) continue;
    add(totals, row, selfId);
    for (const key of groupKeysOf(row, groupBy)) {
      let g = groups.get(key);
      if (!g) {
        g = { key, ...emptyTotals() };
        groups.set(key, g);
      }
      add(g, row, selfId, groupBy === 'person' && key !== NO_GROUP ? key : undefined);
    }
  }
  return {
    totals,
    groups: [...groups.values()].sort((a, b) => b.netExpenseCents - a.netExpenseCents),
  };
}

export interface BalanceMovement {
  type: string;
  amountCents: Cents;
  direction?: 'in' | 'out' | null;
}

/** Saldo de conta: receita, estorno e transferência de entrada somam; o resto subtrai. */
export function accountBalance(openingCents: Cents, movements: readonly BalanceMovement[]): Cents {
  let total = openingCents;
  for (const m of movements) {
    const inflow =
      m.type === 'income' || m.type === 'refund' || (m.type === 'transfer' && m.direction === 'in');
    total += inflow ? m.amountCents : -m.amountCents;
  }
  return total;
}
