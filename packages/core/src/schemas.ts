import { z } from 'zod';
import { isISODate } from './dates.ts';
import { RecurrenceRuleSchema } from './recurrence.ts';

export const CentsSchema = z
  .number()
  .int()
  .refine(Number.isSafeInteger, 'centavos fora do intervalo');
export const PositiveCents = CentsSchema.refine((v) => v > 0, 'valor deve ser positivo');
export const ISODateSchema = z.string().refine(isISODate, 'data inválida (YYYY-MM-DD)');
export const Id = z.string().min(1).max(64);
export const Day = z.number().int().min(1).max(31);
export const Color = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/)
  .optional();

export const AccountType = z.enum(['checking', 'savings', 'wallet', 'investment']);
export const AccountInput = z.object({
  name: z.string().trim().min(1).max(80),
  type: AccountType,
  openingBalanceCents: CentsSchema.default(0),
  color: Color,
  archived: z.boolean().default(false),
});

export const CardInput = z.object({
  name: z.string().trim().min(1).max(80),
  brand: z.string().max(40).optional(),
  limitCents: CentsSchema.min(0).default(0),
  closingDay: Day,
  dueDay: Day,
  paymentAccountId: Id.optional().nullable(),
  color: Color,
  archived: z.boolean().default(false),
});

export const CategoryKind = z.enum(['income', 'expense']);
export const CategoryInput = z.object({
  name: z.string().trim().min(1).max(80),
  parentId: Id.optional().nullable(),
  kind: CategoryKind,
  icon: z.string().max(40).optional(),
  color: Color,
  budgetAlerts: z.boolean().default(true),
});

export const PersonInput = z.object({
  name: z.string().trim().min(1).max(80),
  pixKey: z.string().max(140).optional().nullable(),
  defaultCardId: Id.optional().nullable(),
});

export const AliasEntityType = z.enum(['card', 'account', 'category', 'person']);
export const AliasInput = z.object({
  entityType: AliasEntityType,
  entityId: Id,
  alias: z.string().trim().min(1).max(60),
});

export const SplitShareSchema = z
  .object({
    personId: Id,
    percent: z.number().min(0).max(100).optional(),
    amountCents: CentsSchema.min(0).optional(),
  })
  .refine((s) => (s.percent === undefined) !== (s.amountCents === undefined), {
    message: 'informe percent ou amountCents',
  });

export const TransactionType = z.enum([
  'income',
  'expense',
  'transfer',
  'invoice_payment',
  'refund',
]);
export const TransactionStatus = z.enum(['paid', 'pending']);
/**
 * Origem do lançamento. 'import' é legado (dados gravados antes de a origem
 * registrar o formato); importações novas usam ourocard/ofx/csv/legacy/backup.
 */
export const TransactionSource = z.enum([
  'app',
  'telegram',
  'mcp',
  'recurrence',
  'import',
  'ourocard',
  'ofx',
  'csv',
  'legacy',
  'backup',
]);
export type TransactionSourceT = z.infer<typeof TransactionSource>;

export const TransactionInput = z
  .object({
    clientId: Id.optional(),
    type: TransactionType,
    description: z.string().trim().min(1).max(200),
    amountCents: PositiveCents,
    date: ISODateSchema,
    accountId: Id.optional().nullable(),
    cardId: Id.optional().nullable(),
    categoryId: Id.optional().nullable(),
    status: TransactionStatus.default('paid'),
    installments: z.number().int().min(1).max(120).default(1),
    /** Usado ao importar uma parcela que já aparece em uma fatura existente. */
    installmentNumber: z.number().int().min(1).max(120).optional(),
    installmentCount: z.number().int().min(1).max(120).optional(),
    invoiceReferenceMonth: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'mês inválido (YYYY-MM)')
      .optional(),
    splits: z.array(SplitShareSchema).max(20).default([]),
    note: z.string().max(1000).optional(),
    source: TransactionSource.default('app'),
  })
  .refine(
    (t) =>
      (t.installmentNumber === undefined && t.installmentCount === undefined) ||
      (t.installmentNumber !== undefined &&
        t.installmentCount !== undefined &&
        t.installmentNumber <= t.installmentCount),
    { message: 'número e total de parcelas inválidos' },
  )
  .refine((t) => !t.invoiceReferenceMonth || Boolean(t.cardId), {
    message: 'mês de referência exige cartão',
  })
  .refine((t) => Boolean(t.accountId) !== Boolean(t.cardId) || t.type === 'transfer', {
    message: 'informe accountId ou cardId (apenas um)',
  });

export const Intent = z.enum([
  'create_transaction',
  'query_month_spend',
  'query_next_month',
  'query_invoice',
  'query_balance',
  'query_receivables',
  'query_budget',
  'edit_last',
  'delete_transaction',
  'confirm_recurrence_value',
  'unknown',
]);

/** Contrato de extração (seção 10.2): a IA só extrai campos, nunca calcula. */
export const ExtractionSchema = z.object({
  intent: Intent,
  type: z.enum(['income', 'expense']).nullable(),
  description: z.string().max(200).nullable(),
  amount_cents: CentsSchema.nullable(),
  date: ISODateSchema,
  payment: z
    .object({ kind: z.enum(['card', 'account', 'unknown']), hint: z.string().max(60) })
    .nullable(),
  installments: z.number().int().min(1).max(120),
  category_hint: z.string().max(60).nullable(),
  split: z.array(
    z.object({ person_hint: z.string().max(60), percent: z.number().min(0).max(100) }),
  ),
  confidence: z.record(z.string(), z.number().min(0).max(1)).optional(),
  missing: z.array(z.string()),
});

export type Extraction = z.infer<typeof ExtractionSchema>;
export type TransactionInputT = z.infer<typeof TransactionInput>;

export const MonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'mês inválido (YYYY-MM)');

export const BudgetInput = z.object({
  categoryId: Id,
  month: MonthSchema,
  limitCents: PositiveCents,
});

export const GoalInput = z.object({
  name: z.string().trim().min(1).max(80),
  targetCents: PositiveCents,
  currentCents: CentsSchema.min(0).default(0),
  deadline: ISODateSchema.optional().nullable(),
  color: Color.nullable(),
  accountId: Id.optional().nullable(),
});

/** Aporte (positivo) ou resgate (negativo) de uma meta. */
export const GoalContributionInput = z.object({
  amountCents: CentsSchema.refine((v) => v !== 0, 'valor não pode ser zero'),
  date: ISODateSchema.optional(),
  note: z.string().max(500).optional(),
});

export const RecurrenceInput = z
  .object({
    description: z.string().trim().min(1).max(200),
    type: z.enum(['expense', 'income']).default('expense'),
    rule: RecurrenceRuleSchema,
    estimatedCents: PositiveCents,
    accountId: Id.optional().nullable(),
    cardId: Id.optional().nullable(),
    categoryId: Id.optional().nullable(),
    splits: z.array(SplitShareSchema).max(20).default([]),
    startDate: ISODateSchema,
    endDate: ISODateSchema.optional().nullable(),
  })
  .refine((r) => Boolean(r.accountId) !== Boolean(r.cardId), {
    message: 'informe accountId ou cardId (apenas um)',
  })
  .refine((r) => !r.endDate || r.endDate >= r.startDate, { message: 'endDate antes de startDate' })
  .refine((r) => r.type === 'expense' || !r.cardId, { message: 'receita não pode ser no cartão' });

export type RecurrenceInputT = z.infer<typeof RecurrenceInput>;
