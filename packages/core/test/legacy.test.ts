import { describe, expect, it } from 'vitest';
import { convertLegacyState, LegacyStateSchema, reaisToCents } from '../src/legacy.ts';

const state = {
  version: 3,
  accounts: [
    {
      id: 'acc1',
      name: 'Conta principal',
      type: 'Conta corrente',
      openingBalance: 4250.8,
      color: '#10b981',
    },
    { id: 'acc2', name: 'Reserva', type: 'Investimento', openingBalance: 100 },
    { id: 'acc3', name: 'Carteira', type: 'Dinheiro' },
  ],
  cards: [{ id: 'card1', name: 'Nubank', brand: 'Visa', limit: 8000, closingDay: 25, dueDay: 7 }],
  categories: [
    { id: 'cat-food', name: 'Alimentação', parentId: '' },
    { id: 'cat-food-mkt', name: 'Mercado', parentId: 'cat-food' },
    { id: 'cat-salary', name: 'Salário', parentId: '' },
    {
      id: 'cat-third',
      name: 'Despesas de terceiros',
      excludeFromPersonalTotals: true,
      system: true,
    },
  ],
  budgets: [
    { id: 'b1', month: '2026-11', categoryId: 'cat-food', amount: 1400 },
    { id: 'b2', month: '2026-11', categoryId: 'ghost', amount: 10 },
  ],
  goals: [
    {
      id: 'g1',
      name: 'Viagem',
      target: 6000,
      saved: 3200.5,
      dueDate: '2027-06-01',
      color: '#06b6d4',
    },
  ],
  bills: [
    {
      id: 'bill1',
      description: 'Internet',
      amount: 149.9,
      dueDate: '2026-11-15',
      categoryId: 'cat-food',
      recurring: true,
    },
    {
      id: 'bill2',
      description: 'IPTU',
      amount: 300,
      dueDate: '2026-12-05',
      status: 'open',
      recurring: false,
    },
    {
      id: 'bill3',
      description: 'Paga',
      amount: 10,
      dueDate: '2026-10-05',
      status: 'paid',
      recurring: false,
    },
  ],
  transactions: [
    {
      id: 't1',
      date: '2026-11-01',
      description: 'Salário',
      type: 'income',
      amount: 8500,
      accountId: 'acc1',
      categoryId: 'cat-salary',
      status: 'paid',
    },
    {
      id: 't2',
      date: '2026-11-03',
      description: 'Mercado',
      type: 'expense',
      amount: 489.3,
      cardId: 'card1',
      categoryId: 'cat-food-mkt',
      billingMonth: '2026-12',
      installmentNumber: 1,
      installments: 3,
    },
    {
      id: 't3',
      date: '2026-11-04',
      description: 'Presente mãe',
      type: 'expense',
      amount: 100,
      cardId: 'card1',
      categoryId: 'cat-food',
      excludedFromPersonalTotals: true,
    },
    {
      id: 't4',
      date: '2026-11-05',
      description: 'Algo terceiros',
      type: 'expense',
      amount: 50,
      cardId: 'card1',
      categoryId: 'cat-third',
    },
    {
      id: 't5',
      date: '2026-11-06',
      description: 'Transf',
      type: 'transfer',
      amount: 200,
      fromAccountId: 'acc1',
      toAccountId: 'acc2',
    },
    { id: 't6', date: 'ruim', description: 'x', type: 'expense', amount: 1, accountId: 'acc1' },
    { id: 't7', date: '2026-11-07', description: 'sem dono', type: 'expense', amount: 1 },
    {
      id: 't8',
      date: '2026-11-08',
      description: 'zero',
      type: 'expense',
      amount: 0,
      accountId: 'acc1',
    },
    {
      id: 't9',
      date: '2026-11-09',
      description: 'pendente',
      type: 'expense',
      amount: 12,
      accountId: 'acc1',
      status: 'pending',
      note: 'obs',
    },
  ],
};

describe('reaisToCents', () => {
  it('arredonda sem erro de float', () => {
    expect(reaisToCents(4250.8)).toBe(425080);
    expect(reaisToCents(0.1 + 0.2)).toBe(30);
    expect(reaisToCents('12,5')).toBe(1250);
    expect(reaisToCents(undefined)).toBe(0);
    expect(reaisToCents('abc')).toBe(0);
  });
});

describe('convertLegacyState', () => {
  const plan = convertLegacyState(LegacyStateSchema.parse(state));

  it('contas e cartões em centavos, tipos mapeados', () => {
    expect(plan.accounts).toEqual([
      {
        legacyId: 'acc1',
        name: 'Conta principal',
        type: 'checking',
        openingBalanceCents: 425080,
        color: '#10b981',
      },
      {
        legacyId: 'acc2',
        name: 'Reserva',
        type: 'investment',
        openingBalanceCents: 10000,
        color: null,
      },
      { legacyId: 'acc3', name: 'Carteira', type: 'wallet', openingBalanceCents: 0, color: null },
    ]);
    expect(plan.cards[0]).toMatchObject({
      legacyId: 'card1',
      limitCents: 800000,
      closingDay: 25,
      dueDay: 7,
    });
  });

  it('categorias com pai, tipo inferido e categoria de terceiros descartada', () => {
    expect(plan.categories.map((c) => [c.legacyId, c.legacyParentId, c.kind])).toEqual([
      ['cat-food', null, 'expense'],
      ['cat-food-mkt', 'cat-food', 'expense'],
      ['cat-salary', null, 'income'],
    ]);
  });

  it('orçamentos, metas e recorrências', () => {
    expect(plan.budgets).toEqual([
      { legacyCategoryId: 'cat-food', month: '2026-11', limitCents: 140000 },
    ]);
    expect(plan.goals).toEqual([
      {
        name: 'Viagem',
        targetCents: 600000,
        currentCents: 320050,
        deadline: '2027-06-01',
        color: '#06b6d4',
      },
    ]);
    expect(plan.recurrences).toEqual([
      {
        legacyId: 'bill1',
        description: 'Internet',
        estimatedCents: 14990,
        rule: { freq: 'monthly', day: 15 },
        startDate: '2026-11-15',
        legacyCategoryId: 'cat-food',
      },
    ]);
  });

  it('lançamentos: terceiros, parcelas, transferência, contas a pagar avulsas', () => {
    const byId = new Map(plan.transactions.map((t) => [t.legacyId, t]));
    expect(byId.get('t1')).toMatchObject({
      type: 'income',
      amountCents: 850000,
      legacyAccountId: 'acc1',
      thirdParty: false,
      status: 'paid',
    });
    expect(byId.get('t2')).toMatchObject({
      legacyCardId: 'card1',
      billingMonth: '2026-12',
      installmentNumber: 1,
      installmentCount: 3,
      legacyCategoryId: 'cat-food-mkt',
    });
    expect(byId.get('t3')).toMatchObject({ thirdParty: true });
    expect(byId.get('t4')).toMatchObject({ thirdParty: true, legacyCategoryId: null });
    expect(byId.get('t5')).toMatchObject({
      type: 'transfer',
      legacyAccountId: 'acc1',
      legacyToAccountId: 'acc2',
    });
    expect(byId.get('t9')).toMatchObject({ status: 'pending', note: 'obs' });
    expect(byId.get('bill:bill2')).toMatchObject({
      type: 'expense',
      status: 'pending',
      legacyAccountId: 'acc1',
      amountCents: 30000,
      date: '2026-12-05',
    });
    expect(byId.has('t6')).toBe(false);
    expect(byId.has('t7')).toBe(false);
    expect(byId.has('t8')).toBe(false);
    expect(byId.has('bill:bill3')).toBe(false);
  });

  it('relatório com contagens e avisos', () => {
    expect(plan.report.counts).toMatchObject({
      accounts: 3,
      cards: 1,
      categories: 3,
      budgets: 1,
      goals: 1,
      recurrences: 1,
      transactions: 7,
      thirdParty: 2,
    });
    expect(plan.report.skipped).toBe(5);
    expect(plan.report.warnings.length).toBeGreaterThanOrEqual(4);
  });

  it('estado mínimo e versão errada', () => {
    const empty = convertLegacyState(LegacyStateSchema.parse({ version: 3 }));
    expect(empty.report.counts.transactions).toBe(0);
    expect(LegacyStateSchema.safeParse({ version: 2 }).success).toBe(false);
    const noAcc = convertLegacyState(
      LegacyStateSchema.parse({
        version: 3,
        bills: [{ id: 'b', description: 'x', amount: 1, dueDate: '2026-01-01' }],
      }),
    );
    expect(noAcc.transactions).toHaveLength(0);
    expect(noAcc.report.skipped).toBe(1);
  });
});
