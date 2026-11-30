import { formatBRL, parseISODate, toSaoPauloDate } from '@todocontrole/core';

export { formatBRL };

/** Centavos -> texto editável pt-BR sem "R$" (123456 -> "1.234,56"). */
export function centsToInput(cents: number): string {
  return formatBRL(cents).replace(/^-?R\$\s/, cents < 0 ? '-' : '');
}

export function today(): string {
  return toSaoPauloDate(new Date());
}

export function currentMonth(): string {
  return today().slice(0, 7);
}

/** "2026-03-05" -> "05/03/2026" */
export function formatDate(iso: string): string {
  const { year, month, day } = parseISODate(iso);
  return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
}

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** "2026-03" -> "mar/2026" */
export function formatMonth(key: string): string {
  const [y, m] = key.split('-');
  return `${MONTHS[Number(m) - 1] ?? m}/${y}`;
}

export const TYPE_LABEL: Record<string, string> = {
  income: 'Receita',
  expense: 'Despesa',
  transfer: 'Transferência',
  invoice_payment: 'Pagamento de fatura',
  refund: 'Estorno / crédito',
};

export const INVOICE_STATUS_LABEL: Record<string, string> = {
  open: 'Aberta',
  closed: 'Fechada',
  paid: 'Paga',
  partial: 'Parcialmente paga',
  overdue: 'Vencida',
};

export const RECEIVABLE_STATUS_LABEL: Record<string, string> = {
  pending: 'Pendente',
  partial: 'Parcial',
  received: 'Recebido',
};

export const ACCOUNT_TYPE_LABEL: Record<string, string> = {
  checking: 'Corrente',
  savings: 'Poupança',
  wallet: 'Carteira',
  investment: 'Investimento',
};

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Erro inesperado';
}

export function newClientId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
}

/** Percentual de `part` sobre `base`, limitado a 0–100; base ≤ 0 ou inválida → 0. */
export function pct(part: number, base: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(base) || base <= 0) return 0;
  return Math.min(100, Math.max(0, (part / base) * 100));
}
