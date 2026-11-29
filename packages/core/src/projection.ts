import type { ISODate } from './dates.ts';
import { assertCents, type Cents } from './money.ts';
import type { Split } from './splits.ts';

export interface ProjectionItem {
  /** Vencimento da fatura, da recorrência ou da conta prevista. */
  dueDate: ISODate;
  splits: readonly Split[];
}

export interface MonthProjection {
  month: string;
  totalCents: Cents;
  ownerCents: Cents;
  receivableCents: Cents;
}

/** "Vou pagar no mês": total, parte do titular e quanto terceiros devolvem. */
export function projectMonth(input: {
  month: string;
  selfId: string;
  items: readonly ProjectionItem[];
}): MonthProjection {
  let total = 0;
  let owner = 0;
  for (const item of input.items) {
    if (!item.dueDate.startsWith(input.month)) continue;
    for (const s of item.splits) {
      total += assertCents(s.amountCents);
      if (s.personId === input.selfId) owner += s.amountCents;
    }
  }
  return {
    month: input.month,
    totalCents: total,
    ownerCents: owner,
    receivableCents: total - owner,
  };
}
