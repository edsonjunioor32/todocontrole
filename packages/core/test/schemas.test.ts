import { describe, expect, it } from 'vitest';
import { CardInput, ExtractionSchema, TransactionInput } from '../src/schemas.ts';

describe('schemas', () => {
  it('valida cartão', () => {
    expect(CardInput.safeParse({ name: 'Nu', closingDay: 3, dueDay: 10 }).success).toBe(true);
    expect(CardInput.safeParse({ name: 'Nu', closingDay: 32, dueDay: 10 }).success).toBe(false);
  });
  it('valida lançamento com splits e parcelas', () => {
    expect(
      TransactionInput.safeParse({
        type: 'expense',
        description: 'Tênis',
        amountCents: 60000,
        date: '2026-11-28',
        cardId: 'c1',
        installments: 3,
        splits: [{ personId: 'mae', percent: 100 }],
      }).success,
    ).toBe(true);
    const base = { type: 'expense', description: 'x', date: '2026-11-28' };
    expect(TransactionInput.safeParse({ ...base, amountCents: 1.5 }).success).toBe(false);
    expect(
      TransactionInput.safeParse({ ...base, amountCents: 1, date: '2026-02-30' }).success,
    ).toBe(false);
  });
  it('valida o contrato da IA', () => {
    expect(
      ExtractionSchema.safeParse({
        intent: 'create_transaction',
        type: 'expense',
        description: 'Mercado',
        amount_cents: 23000,
        date: '2026-11-28',
        payment: { kind: 'card', hint: 'nubank' },
        installments: 1,
        category_hint: 'mercado',
        split: [{ person_hint: 'esposa', percent: 50 }],
        missing: [],
      }).success,
    ).toBe(true);
    expect(ExtractionSchema.safeParse({ intent: 'hack' }).success).toBe(false);
  });
});

describe('schemas de planejamento', () => {
  it('BudgetInput, GoalInput, GoalContributionInput', async () => {
    const { BudgetInput, GoalInput, GoalContributionInput, MonthSchema } =
      await import('../src/schemas.ts');
    expect(MonthSchema.safeParse('2026-13').success).toBe(false);
    expect(
      BudgetInput.safeParse({ categoryId: 'c', month: '2026-11', limitCents: 100 }).success,
    ).toBe(true);
    expect(GoalInput.parse({ name: 'Viagem', targetCents: 1000 })).toMatchObject({
      currentCents: 0,
    });
    expect(GoalContributionInput.safeParse({ amountCents: 0 }).success).toBe(false);
    expect(GoalContributionInput.safeParse({ amountCents: -10 }).success).toBe(true);
  });
  it('RecurrenceInput exige conta xor cartão e datas coerentes', async () => {
    const { RecurrenceInput } = await import('../src/schemas.ts');
    const base = {
      description: 'Luz',
      rule: { freq: 'monthly', day: 10 },
      estimatedCents: 100,
      startDate: '2026-01-01',
    };
    expect(RecurrenceInput.safeParse({ ...base, accountId: 'a' }).success).toBe(true);
    expect(RecurrenceInput.safeParse(base).success).toBe(false);
    expect(
      RecurrenceInput.safeParse({ ...base, accountId: 'a', endDate: '2025-01-01' }).success,
    ).toBe(false);
    expect(RecurrenceInput.safeParse({ ...base, cardId: 'c', type: 'income' }).success).toBe(false);
  });
});
