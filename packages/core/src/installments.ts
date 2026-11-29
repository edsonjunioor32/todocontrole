import { addMonths, type ISODate } from './dates.ts';
import { invoiceForPurchase, shiftInvoice, type CardCycle, type InvoiceWindow } from './invoice.ts';
import { assertCents, type Cents } from './money.ts';

/** Divide em N parcelas; o resto dos centavos vai para a 1ª. */
export function splitInstallments(totalCents: Cents, count: number): Cents[] {
  assertCents(totalCents);
  if (totalCents < 0) throw new RangeError('Total do parcelamento não pode ser negativo');
  if (!Number.isInteger(count) || count < 1 || count > 120) {
    throw new RangeError(`Quantidade de parcelas inválida: ${count}`);
  }
  const base = Math.floor(totalCents / count);
  const remainder = totalCents - base * count;
  return Array.from({ length: count }, (_, i) => (i === 0 ? base + remainder : base));
}

export interface InstallmentPlanItem {
  number: number;
  count: number;
  amountCents: Cents;
  date: ISODate;
  invoice: InvoiceWindow | null;
}

export function planInstallments(input: {
  totalCents: Cents;
  count: number;
  firstDate: ISODate;
  card?: CardCycle;
}): InstallmentPlanItem[] {
  const amounts = splitInstallments(input.totalCents, input.count);
  const firstInvoice = input.card ? invoiceForPurchase(input.firstDate, input.card) : null;
  return amounts.map((amountCents, i) => ({
    number: i + 1,
    count: input.count,
    amountCents,
    // sempre a partir da data original: não desliza
    date: addMonths(input.firstDate, i),
    invoice: firstInvoice && input.card ? shiftInvoice(firstInvoice, i, input.card) : null,
  }));
}
