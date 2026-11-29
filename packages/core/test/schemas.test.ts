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
