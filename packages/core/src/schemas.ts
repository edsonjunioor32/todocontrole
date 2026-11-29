import { z } from 'zod';
import { isISODate } from './dates.ts';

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
export const TransactionSource = z.enum(['app', 'telegram', 'recurrence', 'import']);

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
    splits: z.array(SplitShareSchema).max(20).default([]),
    note: z.string().max(1000).optional(),
    source: TransactionSource.default('app'),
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
