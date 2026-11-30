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
  /** Confirma alteração de parcelas em faturas já fechadas/pagas. */
  confirmClosedInvoices?: boolean;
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

// ---------------- planejamento ----------------
export interface Budget {
  id: string;
  categoryId: string;
  month: string;
  limitCents: number;
}

export type BudgetLevel = 'ok' | 'warning' | 'exceeded';

export interface BudgetStatusRow {
  budgetId: string;
  categoryId: string;
  categoryName: string;
  month: string;
  limitCents: number;
  spentCents: number;
  remainingCents: number;
  percent: number;
  level: BudgetLevel;
}

export interface GoalContribution {
  id: string;
  goalId: string;
  amountCents: number;
  date: string;
  note: string | null;
}

export interface Goal {
  id: string;
  name: string;
  targetCents: number;
  currentCents: number;
  deadline: string | null;
  color: string | null;
  accountId: string | null;
  progressPercent: number;
  contributions?: GoalContribution[];
}

export type RecurrenceRule =
  | { freq: 'monthly'; day: number }
  | { freq: 'weekly'; day: number }
  | { freq: 'yearly'; day: number; month: number };

export interface Recurrence {
  id: string;
  description: string;
  type: 'expense' | 'income';
  rule: RecurrenceRule;
  estimatedCents: number;
  accountId: string | null;
  cardId: string | null;
  categoryId: string | null;
  splits: SplitShareInput[];
  startDate: string;
  endDate: string | null;
}

export type RecurrenceInput = Omit<Recurrence, 'id'>;

// ---------------- relatórios / resumo ----------------
export type ReportGroupBy = 'category' | 'month' | 'card' | 'account' | 'person';

export interface ReportTotals {
  expenseCents: number;
  refundCents: number;
  netExpenseCents: number;
  incomeCents: number;
  selfExpenseCents: number;
  thirdPartyExpenseCents: number;
  count: number;
}

export interface ReportGroup extends ReportTotals {
  key: string;
  label: string;
}

export interface ReportSummary {
  from: string;
  to: string;
  groupBy: ReportGroupBy;
  totals: ReportTotals;
  groups: ReportGroup[];
}

export interface ReportQuery {
  from: string;
  to: string;
  groupBy: ReportGroupBy;
}

export interface DashboardInvoice {
  invoiceId: string;
  cardId: string;
  cardName: string;
  referenceMonth: string;
  closingDate: string;
  dueDate: string;
  status: InvoiceStatus;
  totalCents: number;
  payableCents: number;
  ownerCents: number;
  thirdPartyCents: number;
}

export interface DashboardSummary {
  month: string;
  accounts: {
    id: string;
    name: string;
    type: Account['type'];
    balanceCents: number;
    projectedCents: number;
  }[];
  selfSpendCents: number;
  openInvoices: DashboardInvoice[];
  openInvoicesTotal: { totalCents: number; ownerCents: number; thirdPartyCents: number };
  duePerPerson: {
    personId: string;
    name: string;
    receivablesCents: number;
    openInvoicesCents: number;
    totalCents: number;
  }[];
  nextMonth: { month: string; totalCents: number; ownerCents: number; receivableCents: number };
}

// ---------------- dados ----------------
export interface StatementImportInput {
  content: string;
  format?: 'ofx' | 'csv' | 'ourocard';
  accountId?: string | null;
  cardId?: string | null;
  categoryId?: string | null;
  invertSign?: boolean;
  invoiceReferenceMonth?: string | null;
  dryRun: boolean;
}

export interface StatementPreviewRow {
  date: string;
  description: string;
  amountCents: number;
  type: 'expense' | 'income' | 'refund';
  duplicate: boolean;
  reason: 'fitid' | 'hash' | null;
  fitId?: string;
  installmentNumber?: number;
  installmentCount?: number;
}

export interface StatementImportResult {
  dryRun: boolean;
  total: number;
  toImport: number;
  duplicates: number;
  created: number;
  errors: string[];
  rows: StatementPreviewRow[];
  referenceMonth?: string | null;
  ignoredRows?: number;
  expectedTotalCents?: number | null;
  calculatedTotalCents?: number | null;
  /** false quando o PDF não traz total/saldo anterior para conferir. */
  totalVerifiable?: boolean;
  /** null quando não verificável. */
  totalMatches?: boolean | null;
}

export interface LegacyImportResult {
  dryRun: boolean;
  report: { counts: Record<string, number>; skipped: number; warnings: string[] };
}

export interface BackupImportResult {
  mode: 'merge' | 'replace';
  inserted: Record<string, number>;
}

export interface TelegramStatus {
  linked: boolean;
  chatId: string | null;
  linkedAt: string | null;
}
