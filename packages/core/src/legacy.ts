import { z } from 'zod';
import { normalizeAlias } from './aliases.ts';
import { isISODate, parseISODate, type ISODate } from './dates.ts';
import { parseMoney, type Cents } from './money.ts';
import type { RecurrenceRule } from './recurrence.ts';

/** Formato `state` v3 do app antigo (dist/app.js). Campos desconhecidos são ignorados. */
const Str = z.string().optional().nullable();
const Num = z.union([z.number(), z.string()]).optional().nullable();
const Row = <T extends z.ZodRawShape>(shape: T) =>
  z.object({ id: z.string().min(1), ...shape }).loose();

export const LegacyStateSchema = z
  .object({
    version: z.literal(3),
    accounts: z
      .array(Row({ name: z.string(), type: Str, openingBalance: Num, color: Str }))
      .default([]),
    cards: z
      .array(
        Row({
          name: z.string(),
          brand: Str,
          limit: Num,
          closingDay: z.number().int().min(1).max(31),
          dueDay: z.number().int().min(1).max(31),
          color: Str,
        }),
      )
      .default([]),
    categories: z
      .array(
        Row({
          name: z.string(),
          parentId: Str,
          color: Str,
          excludeFromPersonalTotals: z.boolean().optional(),
        }),
      )
      .default([]),
    budgets: z.array(Row({ month: z.string(), categoryId: z.string(), amount: Num })).default([]),
    goals: z
      .array(Row({ name: z.string(), target: Num, saved: Num, dueDate: Str, color: Str }))
      .default([]),
    bills: z
      .array(
        Row({
          description: z.string(),
          amount: Num,
          dueDate: z.string(),
          categoryId: Str,
          status: Str,
          recurring: z.boolean().optional(),
        }),
      )
      .default([]),
    transactions: z
      .array(
        Row({
          date: z.string(),
          description: Str,
          type: z.string(),
          amount: Num,
          accountId: Str,
          cardId: Str,
          categoryId: Str,
          status: Str,
          billingMonth: Str,
          installmentNumber: z.number().optional().nullable(),
          installments: z.number().optional().nullable(),
          excludedFromPersonalTotals: z.boolean().optional(),
          fromAccountId: Str,
          toAccountId: Str,
          note: Str,
        }),
      )
      .default([]),
  })
  .loose();
export type LegacyState = z.infer<typeof LegacyStateSchema>;

/** Reais (número ou texto pt-BR) para centavos, sem acumular erro de float. */
export function reaisToCents(value: number | string | null | undefined): Cents {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.round(value * 100) : 0;
  if (typeof value === 'string') return parseMoney(value) ?? 0;
  return 0;
}

const ACCOUNT_TYPES: [RegExp, 'checking' | 'savings' | 'wallet' | 'investment'][] = [
  [/invest|tesouro|cdb|reserva/, 'investment'],
  [/poupan/, 'savings'],
  [/dinheiro|carteira|especie/, 'wallet'],
];
function accountType(
  raw: string | null | undefined,
): 'checking' | 'savings' | 'wallet' | 'investment' {
  const t = normalizeAlias(raw ?? '');
  return ACCOUNT_TYPES.find(([re]) => re.test(t))?.[1] ?? 'checking';
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const opt = (v: string | null | undefined): string | null => (v ? v : null);

export interface LegacyTransactionPlan {
  legacyId: string;
  type: 'income' | 'expense' | 'transfer';
  description: string;
  amountCents: Cents;
  date: ISODate;
  status: 'paid' | 'pending';
  legacyAccountId: string | null;
  legacyToAccountId: string | null;
  legacyCardId: string | null;
  legacyCategoryId: string | null;
  billingMonth: string | null;
  installmentNumber: number | null;
  installmentCount: number | null;
  /** Vira split 100% para a pessoa "Terceiros". */
  thirdParty: boolean;
  note: string | null;
}

export interface LegacyPlan {
  accounts: {
    legacyId: string;
    name: string;
    type: 'checking' | 'savings' | 'wallet' | 'investment';
    openingBalanceCents: Cents;
    color: string | null;
  }[];
  cards: {
    legacyId: string;
    name: string;
    brand: string | null;
    limitCents: Cents;
    closingDay: number;
    dueDay: number;
    color: string | null;
  }[];
  categories: {
    legacyId: string;
    legacyParentId: string | null;
    name: string;
    kind: 'income' | 'expense';
    color: string | null;
  }[];
  budgets: { legacyCategoryId: string; month: string; limitCents: Cents }[];
  goals: {
    name: string;
    targetCents: Cents;
    currentCents: Cents;
    deadline: ISODate | null;
    color: string | null;
  }[];
  recurrences: {
    legacyId: string;
    description: string;
    estimatedCents: Cents;
    rule: RecurrenceRule;
    startDate: ISODate;
    legacyCategoryId: string | null;
  }[];
  transactions: LegacyTransactionPlan[];
  report: {
    counts: Record<
      | 'accounts'
      | 'cards'
      | 'categories'
      | 'budgets'
      | 'goals'
      | 'recurrences'
      | 'transactions'
      | 'thirdParty',
      number
    >;
    skipped: number;
    warnings: string[];
  };
}

/** Converte o estado do app antigo num plano de criação no modelo v2 (sem IDs novos). */
export function convertLegacyState(state: LegacyState): LegacyPlan {
  const warnings: string[] = [];
  let skipped = 0;
  const skip = (msg: string) => {
    skipped += 1;
    warnings.push(msg);
  };

  const thirdCats = new Set(
    state.categories.filter((c) => c.excludeFromPersonalTotals).map((c) => c.id),
  );
  const accountIds = new Set(state.accounts.map((a) => a.id));
  const cardIds = new Set(state.cards.map((c) => c.id));
  const incomeUse = new Map<string, { income: number; other: number }>();
  for (const t of state.transactions) {
    if (!t.categoryId) continue;
    const u = incomeUse.get(t.categoryId) ?? { income: 0, other: 0 };
    if (t.type === 'income') u.income += 1;
    else u.other += 1;
    incomeUse.set(t.categoryId, u);
  }

  const categories = state.categories
    .filter((c) => !thirdCats.has(c.id))
    .map((c) => {
      const u = incomeUse.get(c.id);
      const kind: 'income' | 'expense' =
        (u && u.income > u.other) || (!u && /salari|rendiment|receita/.test(normalizeAlias(c.name)))
          ? 'income'
          : 'expense';
      return {
        legacyId: c.id,
        legacyParentId: c.parentId && !thirdCats.has(c.parentId) ? c.parentId : null,
        name: c.name,
        kind,
        color: opt(c.color),
      };
    });
  const catIds = new Set(categories.map((c) => c.legacyId));
  const catRef = (id: string | null | undefined) => (id && catIds.has(id) ? id : null);

  const budgets: LegacyPlan['budgets'] = [];
  for (const b of state.budgets) {
    if (!catIds.has(b.categoryId) || !MONTH_RE.test(b.month) || reaisToCents(b.amount) <= 0) {
      skip(`orçamento ${b.id} ignorado (categoria/mês/valor inválido)`);
      continue;
    }
    budgets.push({
      legacyCategoryId: b.categoryId,
      month: b.month,
      limitCents: reaisToCents(b.amount),
    });
  }

  const goals = state.goals.map((g) => ({
    name: g.name,
    targetCents: reaisToCents(g.target),
    currentCents: reaisToCents(g.saved),
    deadline: g.dueDate && isISODate(g.dueDate) ? g.dueDate : null,
    color: opt(g.color),
  }));

  const transactions: LegacyTransactionPlan[] = [];
  const recurrences: LegacyPlan['recurrences'] = [];
  const firstAccount = state.accounts[0]?.id ?? null;
  for (const b of state.bills) {
    const amount = reaisToCents(b.amount);
    if (!isISODate(b.dueDate) || amount <= 0) {
      skip(`conta a pagar ${b.id} ignorada (data/valor inválido)`);
      continue;
    }
    if (b.recurring) {
      recurrences.push({
        legacyId: b.id,
        description: b.description,
        estimatedCents: amount,
        rule: { freq: 'monthly', day: parseISODate(b.dueDate).day },
        startDate: b.dueDate,
        legacyCategoryId: catRef(b.categoryId),
      });
    } else if (b.status === 'paid') {
      skip(`conta a pagar ${b.id} já paga, ignorada`);
    } else if (!firstAccount) {
      skip(`conta a pagar ${b.id} sem conta para lançar`);
    } else {
      transactions.push({
        legacyId: `bill:${b.id}`,
        type: 'expense',
        description: b.description,
        amountCents: amount,
        date: b.dueDate,
        status: 'pending',
        legacyAccountId: firstAccount,
        legacyToAccountId: null,
        legacyCardId: null,
        legacyCategoryId: catRef(b.categoryId),
        billingMonth: null,
        installmentNumber: null,
        installmentCount: null,
        thirdParty: false,
        note: 'Conta a pagar importada do app antigo',
      });
    }
  }

  for (const t of state.transactions) {
    const amount = reaisToCents(t.amount);
    const type = t.type === 'income' ? 'income' : t.type === 'transfer' ? 'transfer' : 'expense';
    const accountId = type === 'transfer' ? opt(t.fromAccountId) : opt(t.accountId);
    const cardId = type === 'expense' && t.cardId && cardIds.has(t.cardId) ? t.cardId : null;
    if (!isISODate(t.date) || amount <= 0) {
      skip(`lançamento ${t.id} ignorado (data/valor inválido)`);
      continue;
    }
    if (!cardId && !(accountId && accountIds.has(accountId))) {
      skip(`lançamento ${t.id} ignorado (sem conta ou cartão válido)`);
      continue;
    }
    const third =
      Boolean(t.excludedFromPersonalTotals) || Boolean(t.categoryId && thirdCats.has(t.categoryId));
    transactions.push({
      legacyId: t.id,
      type,
      description: t.description || 'Lançamento importado',
      amountCents: amount,
      date: t.date,
      status: t.status === 'pending' ? 'pending' : 'paid',
      legacyAccountId: cardId ? null : accountId,
      legacyToAccountId:
        type === 'transfer' && t.toAccountId && accountIds.has(t.toAccountId)
          ? t.toAccountId
          : null,
      legacyCardId: cardId,
      legacyCategoryId: catRef(t.categoryId),
      billingMonth:
        cardId && t.billingMonth && MONTH_RE.test(t.billingMonth) ? t.billingMonth : null,
      installmentNumber:
        t.installmentNumber && t.installments && t.installments > 1 ? t.installmentNumber : null,
      installmentCount:
        t.installmentNumber && t.installments && t.installments > 1 ? t.installments : null,
      thirdParty: type === 'expense' && third,
      note: opt(t.note),
    });
  }

  return {
    accounts: state.accounts.map((a) => ({
      legacyId: a.id,
      name: a.name,
      type: accountType(a.type),
      openingBalanceCents: reaisToCents(a.openingBalance),
      color: opt(a.color),
    })),
    cards: state.cards.map((c) => ({
      legacyId: c.id,
      name: c.name,
      brand: opt(c.brand),
      limitCents: reaisToCents(c.limit),
      closingDay: c.closingDay,
      dueDay: c.dueDay,
      color: opt(c.color),
    })),
    categories,
    budgets,
    goals,
    recurrences,
    transactions,
    report: {
      counts: {
        accounts: state.accounts.length,
        cards: state.cards.length,
        categories: categories.length,
        budgets: budgets.length,
        goals: goals.length,
        recurrences: recurrences.length,
        transactions: transactions.length,
        thirdParty: transactions.filter((t) => t.thirdParty).length,
      },
      skipped,
      warnings,
    },
  };
}
