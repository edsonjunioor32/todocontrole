/** Formatos devolvidos pela API (apps/api). Valores monetários sempre em centavos. */
export interface Account {
  id: string;
  name: string;
  type: 'checking' | 'savings' | 'wallet' | 'investment';
  openingBalanceCents: number;
  color: string | null;
  archived: boolean;
}

export interface Card {
  id: string;
  name: string;
  brand: string | null;
  limitCents: number;
  closingDay: number;
  dueDay: number;
  paymentAccountId: string | null;
  color: string | null;
  archived: boolean;
}

export interface Category {
  id: string;
  name: string;
  parentId: string | null;
  kind: 'income' | 'expense';
  icon: string | null;
  color: string | null;
  budgetAlerts: boolean;
}

export interface Person {
  id: string;
  name: string;
  isSelf: boolean;
  pixKey: string | null;
  defaultCardId: string | null;
}

export type AliasEntity = 'card' | 'account' | 'category' | 'person';
export interface Alias {
  id: string;
  entityType: AliasEntity;
  entityId: string;
  alias: string;
}

export type TransactionType = 'income' | 'expense' | 'transfer' | 'invoice_payment' | 'refund';

export interface SplitRow {
  id: string;
  transactionId: string;
  personId: string;
  amountCents: number;
}

export interface Transaction {
  id: string;
  type: TransactionType;
  description: string;
  amountCents: number;
  date: string;
  accountId: string | null;
  cardId: string | null;
  invoiceId: string | null;
  categoryId: string | null;
  status: 'paid' | 'pending';
  installmentGroupId: string | null;
  installmentNumber: number | null;
  installmentCount: number | null;
  source: string;
  note: string | null;
  splits: SplitRow[];
}

export interface SplitShareInput {
  personId: string;
  percent?: number;
  amountCents?: number;
}

export interface TransactionCreate {
  clientId?: string;
  type: TransactionType;
  description: string;
  amountCents: number;
  date: string;
  accountId?: string | null;
  cardId?: string | null;
  categoryId?: string | null;
  status?: 'paid' | 'pending';
  installments?: number;
  splits?: SplitShareInput[];
  note?: string;
}

export interface TransactionPatch {
  description?: string;
  categoryId?: string | null;
  status?: 'paid' | 'pending';
  note?: string | null;
  date?: string;
  invoiceId?: string;
  amountCents?: number;
  splits?: SplitShareInput[];
}

export interface CreatedTransactions {
  transactionIds: string[];
  installmentGroupId: string | null;
  idempotent: boolean;
}

export type InvoiceStatus = 'open' | 'closed' | 'paid' | 'partial' | 'overdue';

export interface InvoiceRow {
  id: string;
  cardId: string;
  referenceMonth: string;
  closingDate: string;
  dueDate: string;
  status: string;
  manualOverride: boolean;
  carriedBalanceCents: number;
}

export interface InvoiceSummary {
  invoice: InvoiceRow;
  status: InvoiceStatus;
  totalCents: number;
  paidCents: number;
  payableCents: number;
  ownerCents: number;
  byPerson: { personId: string; amountCents: number }[];
  limitAvailableCents: number;
  daysToClosing: number;
  daysToDue: number;
}

export interface InvoiceDetail extends InvoiceSummary {
  items: Omit<Transaction, 'splits'>[];
}

export interface Receivable {
  id: string;
  personId: string;
  invoiceId: string | null;
  amountCents: number;
  receivedCents: number;
  status: 'pending' | 'partial' | 'received';
  createdAt: string;
}
