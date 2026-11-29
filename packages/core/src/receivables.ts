import { assertCents, formatBRL, type Cents } from './money.ts';
import type { Split } from './splits.ts';

export type ReceivableStatus = 'pending' | 'partial' | 'received';

export interface ReceivableDraft {
  personId: string;
  invoiceId: string;
  amountCents: Cents;
}

/** Soma os splits de terceiros por pessoa e fatura (ignora o titular e saldos ≤ 0). */
export function receivablesByInvoice(
  transactions: readonly { invoiceId: string; splits: readonly Split[] }[],
  selfId: string,
): ReceivableDraft[] {
  const map = new Map<string, ReceivableDraft>();
  for (const t of transactions) {
    for (const s of t.splits) {
      if (s.personId === selfId) continue;
      const key = `${s.personId}|${t.invoiceId}`;
      const cur = map.get(key) ?? { personId: s.personId, invoiceId: t.invoiceId, amountCents: 0 };
      cur.amountCents += assertCents(s.amountCents);
      map.set(key, cur);
    }
  }
  return [...map.values()].filter((r) => r.amountCents > 0);
}

export function receivableStatus(amountCents: Cents, receivedCents: Cents): ReceivableStatus {
  if (receivedCents <= 0) return 'pending';
  return receivedCents >= amountCents ? 'received' : 'partial';
}

export function applyReceivablePayment(
  r: { amountCents: Cents; receivedCents: Cents },
  paymentCents: Cents,
): { receivedCents: Cents; status: ReceivableStatus } {
  assertCents(paymentCents);
  if (paymentCents <= 0) throw new RangeError('Recebimento deve ser positivo');
  const received = r.receivedCents + paymentCents;
  if (received > r.amountCents) throw new RangeError('Recebimento maior que o saldo devido');
  return { receivedCents: received, status: receivableStatus(r.amountCents, received) };
}

/** Texto pronto para copiar e encaminhar. */
export function billingSummary(input: {
  personName: string;
  invoiceLabel: string;
  items: readonly { description: string; amountCents: Cents }[];
  pixKey?: string | null;
}): string {
  const lines = [`Olá, ${input.personName}! Resumo da fatura ${input.invoiceLabel}:`];
  let total = 0;
  for (const it of input.items) {
    total += assertCents(it.amountCents);
    lines.push(`• ${it.description}: ${formatBRL(it.amountCents)}`);
  }
  lines.push(`Total: ${formatBRL(total)}`);
  if (input.pixKey) lines.push(`Pix: ${input.pixKey}`);
  return lines.join('\n');
}
