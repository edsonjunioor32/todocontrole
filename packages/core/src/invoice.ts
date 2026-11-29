import { addMonths, clampDay, parseISODate, type ISODate } from './dates.ts';
import { assertCents, sumCents, type Cents } from './money.ts';

export interface CardCycle {
  closingDay: number;
  dueDay: number;
}

export interface InvoiceWindow {
  /** Mês de referência = mês do vencimento (YYYY-MM). */
  referenceMonth: string;
  closingDate: ISODate;
  dueDate: ISODate;
}

export type InvoiceStatus = 'open' | 'closed' | 'paid' | 'partial' | 'overdue';

function assertCycle(card: CardCycle): void {
  for (const d of [card.closingDay, card.dueDay]) {
    if (!Number.isInteger(d) || d < 1 || d > 31) throw new RangeError(`Dia inválido: ${d}`);
  }
}

function windowFromClosing(
  closingYear: number,
  closingMonth: number,
  card: CardCycle,
): InvoiceWindow {
  const closingDate = clampDay(closingYear, closingMonth, card.closingDay);
  const dueMonthOffset = card.dueDay > card.closingDay ? 0 : 1;
  const dueDate = clampDay(closingYear, closingMonth + dueMonthOffset, card.dueDay);
  return { referenceMonth: dueDate.slice(0, 7), closingDate, dueDate };
}

/**
 * Fatura de uma compra: compra até o dia do fechamento (inclusive) fica no ciclo;
 * depois, vai para o próximo. Dia inexistente vira o último dia do mês.
 */
export function invoiceForPurchase(purchaseDate: ISODate, card: CardCycle): InvoiceWindow {
  assertCycle(card);
  const { year, month } = parseISODate(purchaseDate);
  const closingThisMonth = clampDay(year, month, card.closingDay);
  const offset = purchaseDate <= closingThisMonth ? 0 : 1;
  const normalized = parseISODate(clampDay(year, month + offset, 1));
  return windowFromClosing(normalized.year, normalized.month, card);
}

/** Desloca uma fatura em N ciclos, recalculando os dias pelo cartão. */
export function shiftInvoice(
  invoice: InvoiceWindow,
  cycles: number,
  card: CardCycle,
): InvoiceWindow {
  assertCycle(card);
  const base = parseISODate(addMonths(`${invoice.closingDate.slice(0, 7)}-01`, cycles));
  return windowFromClosing(base.year, base.month, card);
}

/** Monta a fatura pelo mês de referência (mês de vencimento). */
export function invoiceForReference(referenceMonth: string, card: CardCycle): InvoiceWindow {
  assertCycle(card);
  const offset = card.dueDay > card.closingDay ? 0 : 1;
  const base = parseISODate(addMonths(`${referenceMonth}-01`, -offset));
  return windowFromClosing(base.year, base.month, card);
}

export interface InvoiceBalanceInput {
  charges: readonly Cents[];
  credits: readonly Cents[];
  carriedCents?: Cents;
  paidCents?: Cents;
}

export interface InvoiceBalance {
  /** Cobranças − créditos + saldo anterior (pode ser negativo). */
  totalCents: Cents;
  /** Quanto ainda falta pagar (nunca negativo). */
  payableCents: Cents;
  /** Crédito que passa para a próxima fatura (≤ 0). */
  creditCarryCents: Cents;
}

export function invoiceBalance(input: InvoiceBalanceInput): InvoiceBalance {
  const total =
    sumCents(input.charges) - sumCents(input.credits) + assertCents(input.carriedCents ?? 0);
  const paid = assertCents(input.paidCents ?? 0);
  return {
    totalCents: total,
    payableCents: Math.max(0, total - paid),
    creditCarryCents: Math.min(0, total),
  };
}

export function invoiceStatus(
  inv: { closingDate: ISODate; dueDate: ISODate; totalCents: Cents; paidCents: Cents },
  today: ISODate,
): InvoiceStatus {
  if (today <= inv.closingDate) return 'open';
  const remaining = inv.totalCents - inv.paidCents;
  if (remaining <= 0) return 'paid';
  if (today > inv.dueDate) return 'overdue';
  return inv.paidCents > 0 ? 'partial' : 'closed';
}
